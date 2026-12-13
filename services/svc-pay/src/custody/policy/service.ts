import { createHash } from 'node:crypto';
import { transaction } from '@intafaced/db';
import { parseAmount, type Amount } from '@intafaced/ledger-client';
import type { Sql } from 'postgres';
import { usedInWindow } from '../../limits/allowance.js';
import { CustodyTaskExecutionError } from '../approvals/errors.js';
import type { TaskExecutor } from '../approvals/service.js';
import { evaluatePolicy, validateRules, type PolicyProblem, type PolicyTx, type UsedInWindow } from './engine.js';
import { CustodyPolicyError } from './errors.js';
import type { PolicyDecisionView, PolicyDraftInput, PolicyRule, PolicySimulateInput, PolicyVersionView } from './schemas.js';

interface Row {
  version: number;
  status: 'draft' | 'published' | 'superseded';
  rules: PolicyRule[];
  note: string;
  edited_by: string;
  edited_at: Date;
  published_by: string | null;
  published_at: Date | null;
  approval_task_id: string | null;
  approved_by: string[] | null;
}

const LOCK = 'pay.custody_policy';

function rulesHashOf(rules: readonly PolicyRule[]): string {
  return createHash('sha256').update(JSON.stringify(rules)).digest('hex');
}

function view(r: Row): PolicyVersionView {
  return {
    version: r.version,
    status: r.status,
    rules: r.rules,
    note: r.note,
    editedBy: r.edited_by,
    editedAt: r.edited_at.toISOString(),
    publishedBy: r.published_by,
    publishedAt: r.published_at?.toISOString() ?? null,
    approvalTaskId: r.approval_task_id,
    approvedBy: r.approved_by ?? [],
    rulesHash: rulesHashOf(r.rules),
  };
}

export async function loadPublishedPolicy(q: Sql): Promise<{ version: number; rules: PolicyRule[] } | null> {
  const rows = await q<Row[]>`SELECT version, rules FROM pay.custody_policy_versions WHERE status = 'published'`;
  const row = rows[0];
  return row ? { version: row.version, rules: row.rules } : null;
}

export function withdrawalsUsedInWindow(q: Sql, exceptClientRef = ''): UsedInWindow {
  return async ({ initiator, assetId, windowSeconds }): Promise<Amount> => {
    return usedInWindow(q, { userId: initiator, assetId, exceptClientRef, windowSeconds });
  };
}

export class CustodyPolicyService {
  constructor(private readonly deps: { readonly sql: Sql }) {}

  validate(rules: readonly PolicyRule[]): { valid: boolean; problems: PolicyProblem[] } {
    const problems = validateRules(rules);
    return { valid: problems.length === 0, problems };
  }

  async list(limit: number): Promise<PolicyVersionView[]> {
    const rows = await this.deps.sql<Row[]>`SELECT * FROM pay.custody_policy_versions ORDER BY version DESC LIMIT ${limit}`;
    return rows.map(view);
  }

  async current(): Promise<PolicyVersionView> {
    const rows = await this.deps.sql<Row[]>`SELECT * FROM pay.custody_policy_versions WHERE status = 'published'`;
    if (!rows[0])
      throw new CustodyPolicyError('custody_policy.unset', 'no custody policy is published; every withdrawal it guards refuses');
    return view(rows[0]);
  }

  async saveDraft(actor: string, input: PolicyDraftInput): Promise<PolicyVersionView> {
    const problems = validateRules(input.rules);
    if (problems.length > 0) throw new CustodyPolicyError('custody_policy.draft_invalid', 'the draft has invalid rules', problems);
    return transaction(this.deps.sql, async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtext(${LOCK}))`;
      const [draft] = await tx<Row[]>`SELECT * FROM pay.custody_policy_versions WHERE status = 'draft'`;
      if ((draft?.version ?? null) !== input.expectedDraftVersion) {
        throw new CustodyPolicyError(
          'custody_policy.draft_differs',
          `the open draft is ${draft ? `version ${draft.version}` : 'none'}, not ${input.expectedDraftVersion ?? 'none'}`,
        );
      }
      const rules = tx.json(input.rules as never);
      const rows = draft
        ? await tx<
            Row[]
          >`UPDATE pay.custody_policy_versions SET rules = ${rules}, note = ${input.note}, edited_by = ${actor}, edited_at = now()
                           WHERE version = ${draft.version} RETURNING *`
        : await tx<Row[]>`INSERT INTO pay.custody_policy_versions (version, rules, status, edited_by, note)
                           SELECT COALESCE(MAX(version), 0) + 1, ${rules}, 'draft', ${actor}, ${input.note} FROM pay.custody_policy_versions
                           RETURNING *`;
      return view(rows[0]!);
    });
  }

  readonly publishApplier: TaskExecutor = async (task) => {
    const version = task.payload.version;
    const hash = task.payload.rulesHash;
    if (typeof version !== 'number' || !Number.isInteger(version) || version < 1 || typeof hash !== 'string') {
      throw new CustodyTaskExecutionError('custody_policy.task_payload_invalid', 'a policy task needs { version, rulesHash }');
    }
    await transaction(this.deps.sql, async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtext(${LOCK}))`;
      const [row] = await tx<Row[]>`SELECT * FROM pay.custody_policy_versions WHERE version = ${version}`;
      if (!row) throw new CustodyTaskExecutionError('custody_policy.version_not_found', `no policy version ${version}`);
      if (row.status !== 'draft') {
        if (row.approval_task_id === task.taskId) return;
        throw new CustodyTaskExecutionError('custody_policy.not_draft', `policy version ${version} is ${row.status}, not the open draft`);
      }
      if (rulesHashOf(row.rules) !== hash) {
        throw new CustodyTaskExecutionError('custody_policy.draft_differs', 'the draft changed after the task was proposed');
      }
      const problems = validateRules(row.rules);
      if (problems.length > 0) throw new CustodyTaskExecutionError('custody_policy.draft_invalid', 'the draft has invalid rules');
      const approvers = await tx<Array<{ approver_id: string }>>`
        SELECT approver_id FROM pay.custody_task_decisions
         WHERE task_id = ${task.taskId} AND decision = 'approve' AND payload_hash = ${task.payloadHash}
         ORDER BY decided_at, approver_id`;
      if (approvers.length === 0) {
        throw new CustodyTaskExecutionError('custody_policy.approvers_missing', 'the task carries no recorded approval');
      }
      await tx`UPDATE pay.custody_policy_versions SET status = 'superseded' WHERE status = 'published'`;
      await tx`UPDATE pay.custody_policy_versions
                  SET status = 'published', published_by = ${task.initiator}, published_at = now(), approval_task_id = ${task.taskId},
                      approved_by = ${approvers.map((a) => a.approver_id)}
                WHERE version = ${version}`;
    });
  };

  async simulate(input: PolicySimulateInput): Promise<PolicyDecisionView> {
    const rows =
      input.version === undefined
        ? await this.deps.sql<Row[]>`SELECT * FROM pay.custody_policy_versions WHERE status = 'published'`
        : await this.deps.sql<Row[]>`SELECT * FROM pay.custody_policy_versions WHERE version = ${input.version}`;
    const row = rows[0];
    if (!row) {
      throw input.version === undefined
        ? new CustodyPolicyError('custody_policy.unset', 'no custody policy is published')
        : new CustodyPolicyError('custody_policy.version_not_found', `no policy version ${input.version}`);
    }
    let amount: Amount;
    try {
      amount = parseAmount(input.amount);
    } catch {
      throw new CustodyPolicyError('custody_policy.draft_invalid', 'amount must be a decimal string');
    }
    const tx: PolicyTx = {
      initiator: input.userId,
      assetId: input.assetId,
      amount,
      network: input.network,
      destinationKind: input.destinationKind,
      destinationRef: input.destinationRef,
      txType: input.txType,
    };
    const decision = await evaluatePolicy(row.rules, tx, withdrawalsUsedInWindow(this.deps.sql));
    return {
      version: row.version,
      outcome: decision.outcome,
      ruleId: decision.ruleId,
      matchedRuleIds: [...decision.matchedRuleIds],
      approval: decision.approval ? { ...decision.approval, members: [...decision.approval.members] } : null,
    };
  }
}
