import type { Queryable } from '@intafaced/db';
import type { Sql } from 'postgres';
import type { Principal } from '@intafaced/auth';
import {
  consumeApproval,
  loadRequest,
  payloadHash,
  requireClientRequestId,
  requireOperator,
  requireOperatorWrite,
  requireReason,
  storeRequest,
  TradeOpsError,
  writeOperatorAudit,
  type ApprovalBook,
} from './common.js';
import {
  ELIGIBILITY_TIERS,
  validateEligibilityRules,
  type EligibilityQuestion,
  type EligibilityTier,
} from '../futures/derivatives-eligibility.js';

export interface EligibilityRulesAdminDeps {
  readonly sql: Sql;
  readonly approvals: ApprovalBook;
  readonly now: () => Date;
}

export interface EligibilityRulesView {
  readonly version: number | null;
  readonly reason: 'trade.identity_level_unset' | null;
  readonly questions: readonly EligibilityQuestion[];
  readonly passMark: number | null;
  readonly minKycTier: EligibilityTier | null;
  readonly publishedAt: string | null;
  readonly operatorId: string | null;
  readonly approverId: string | null;
}

const MAX_QUESTIONS = 100;

function requireApprovalId(value: string | undefined): string {
  const trimmed = (value ?? '').trim();
  if (trimmed.length < 1 || trimmed.length > 128) {
    throw new TradeOpsError('approval_required', 'approvalId is required: this write needs a second operator (1-128 chars)');
  }
  return trimmed;
}

export class EligibilityRulesAdmin {
  constructor(private readonly deps: EligibilityRulesAdminDeps) {}

  async get(principal: Principal): Promise<EligibilityRulesView> {
    requireOperator(principal);
    return this.readRules(this.deps.sql);
  }

  async set(
    principal: Principal,
    input: {
      readonly questions: readonly EligibilityQuestion[];
      readonly passMark: number;
      readonly minKycTier: EligibilityTier;
      readonly expectedVersion: string;
      readonly reason: string;
      readonly approvalId: string;
      readonly clientRequestId: string;
    },
  ): Promise<EligibilityRulesView> {
    requireOperatorWrite(principal);
    const approvalId = requireApprovalId(input.approvalId);
    const clientRequestId = requireClientRequestId(input.clientRequestId);
    const reason = requireReason(input.reason);
    if (input.questions.length > MAX_QUESTIONS) {
      throw new TradeOpsError('eligibility_rules_incomplete', `at most ${MAX_QUESTIONS} questions`);
    }
    const checked = validateEligibilityRules(input);
    if (!checked.ok) throw new TradeOpsError('eligibility_rules_incomplete', checked.reason);
    if (!(ELIGIBILITY_TIERS as readonly string[]).includes(input.minKycTier)) {
      throw new TradeOpsError('eligibility_rules_incomplete', 'minKycTier is required');
    }
    const content = { questions: input.questions, passMark: input.passMark, minKycTier: input.minKycTier };
    const fingerprint = payloadHash({ kind: 'eligibility_rules_set', expectedVersion: input.expectedVersion, ...content });
    const prior = await loadRequest(this.deps.sql, clientRequestId, 'eligibility_rules_set', fingerprint);
    if (prior) return prior as EligibilityRulesView;
    const current = await this.readRules(this.deps.sql);
    const version = String(current.version ?? 0);
    if (version !== input.expectedVersion) {
      throw new TradeOpsError('eligibility_rules_stale', `expectedVersion ${input.expectedVersion} is stale; current is ${version}`);
    }
    const consumed = await consumeApproval(this.deps.approvals, {
      approvalId,
      actionType: 'trade.derivatives_eligibility_rules_set',
      targetId: 'derivatives_eligibility_rules',
      expectedVersion: version,
      payloadHash: payloadHash({ actionType: 'trade.derivatives_eligibility_rules_set', expectedVersion: version, ...content, reason }),
      operationId: clientRequestId,
    });
    const next = Number(version) + 1;
    const at = this.deps.now();
    let result: EligibilityRulesView | undefined;
    try {
      await this.deps.sql.begin(async (q) => {
        await q`INSERT INTO trade.derivatives_eligibility_rules (
          version, questions, pass_mark, min_kyc_tier, operator_id, approver_id, approval_id, reason, created_at
        ) VALUES (
          ${next}, ${q.json(input.questions as never)}, ${input.passMark}, ${input.minKycTier},
          ${principal.userId}, ${consumed.approverId}, ${approvalId}, ${reason}, ${at.toISOString()}
        )`;
        result = await this.readRules(q);
        await storeRequest(q, clientRequestId, 'eligibility_rules_set', fingerprint, result);
        await writeOperatorAudit(
          q,
          {
            kind: 'derivatives_eligibility_rules.set',
            operatorId: principal.userId,
            accountId: null,
            objectId: 'derivatives_eligibility_rules',
            approverId: consumed.approverId,
            reason,
            detail: {
              version: next,
              questionCount: input.questions.length,
              passMark: input.passMark,
              minKycTier: input.minKycTier,
              contentSha256: payloadHash(input.questions),
            },
          },
          at,
        );
      });
    } catch (error) {
      if ((error as { code?: string }).code === '23505') {
        throw new TradeOpsError('eligibility_rules_stale', 'another operator published newer rules first');
      }
      throw error;
    }
    return result!;
  }

  private async readRules(sql: Queryable): Promise<EligibilityRulesView> {
    const [row] = await sql<
      {
        version: number;
        questions: EligibilityQuestion[];
        pass_mark: number;
        min_kyc_tier: EligibilityTier;
        operator_id: string;
        approver_id: string;
        created_at: Date;
      }[]
    >`SELECT version::int AS version, questions, pass_mark, min_kyc_tier, operator_id, approver_id, created_at
        FROM trade.derivatives_eligibility_rules ORDER BY version DESC LIMIT 1`;
    if (!row) {
      return {
        version: null,
        reason: 'trade.identity_level_unset',
        questions: [],
        passMark: null,
        minKycTier: null,
        publishedAt: null,
        operatorId: null,
        approverId: null,
      };
    }
    return {
      version: row.version,
      reason: null,
      questions: row.questions,
      passMark: row.pass_mark,
      minKycTier: row.min_kyc_tier,
      publishedAt: row.created_at.toISOString(),
      operatorId: row.operator_id,
      approverId: row.approver_id,
    };
  }
}
