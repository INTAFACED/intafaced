import { compare, formatAmount, parseAmount } from '@intafaced/ledger-client';
import type { Sql } from 'postgres';
import { transaction } from '@intafaced/db';
import { CustodyTaskExecutionError } from '../approvals/errors.js';
import type { TaskExecutor } from '../approvals/service.js';
import { CustodySweepError } from './errors.js';
import { SWEEP_TRIGGERS } from './schemas.js';
import type { SweepDueView, SweepPolicySetInput, SweepPolicyView, SweepView } from './schemas.js';

export type SweepBroadcastResult =
  { readonly state: 'broadcast'; readonly txHash: string } | { readonly state: 'failed'; readonly error: string };

export interface SweepBroadcaster {
  send(input: {
    readonly idempotencyKey: string;
    readonly networkId: string;
    readonly assetId: string;
    readonly fromAddress: string;
    readonly toAddress: string;
    readonly amount: string;
  }): Promise<SweepBroadcastResult>;
}

const TIER = 'treasury' as const;
export const SWEEP_POLICY_KIND = 'sweep_policy' as const;

export interface SweepPolicyFields {
  readonly networkId: string;
  readonly assetId: string;
  readonly trigger: SweepPolicyView['trigger'];
  readonly thresholdAmount: string | null;
  readonly thresholdCount: number | null;
  readonly scheduleMinutes: number | null;
  readonly treasuryAddress: string;
  readonly reason: string;
}
const sweepKey = (depositId: string, intentNo = 1) =>
  intentNo === 1 ? `sweep:${depositId}:${TIER}` : `sweep:${depositId}:${TIER}:${intentNo}`;

interface PolicyRow {
  network_id: string;
  asset_id: string;
  trigger: SweepPolicyView['trigger'];
  threshold_amount: string | null;
  threshold_count: number | null;
  schedule_minutes: number | null;
  treasury_address: string;
  reason: string;
  set_by: string;
  approved_by: string[];
  approval_task_id: string;
  set_at: Date;
}

interface SweepRow {
  id: string;
  idempotency_key: string;
  deposit_id: string;
  tier: typeof TIER;
  network_id: string;
  asset_id: string;
  from_address: string;
  to_address: string;
  amount: string;
  status: SweepView['status'];
  tx_hash: string | null;
  intent_no: number;
  attempts: number;
  last_error: string | null;
  created_by: string;
  last_executed_by: string | null;
  created_at: Date;
  updated_at: Date;
}

const policyView = (r: PolicyRow): SweepPolicyView => ({
  networkId: r.network_id,
  assetId: r.asset_id,
  trigger: r.trigger,
  thresholdAmount: r.threshold_amount === null ? null : decimal(r.threshold_amount),
  thresholdCount: r.threshold_count,
  scheduleMinutes: r.schedule_minutes,
  treasuryAddress: r.treasury_address,
  reason: r.reason,
  setBy: r.set_by,
  approvedBy: r.approved_by,
  approvalTaskId: r.approval_task_id,
  setAt: r.set_at.toISOString(),
});

const sweepView = (r: SweepRow): SweepView => ({
  id: r.id,
  idempotencyKey: r.idempotency_key,
  depositId: r.deposit_id,
  tier: r.tier,
  networkId: r.network_id,
  assetId: r.asset_id,
  fromAddress: r.from_address,
  toAddress: r.to_address,
  amount: decimal(r.amount),
  status: r.status,
  txHash: r.tx_hash,
  intentNo: r.intent_no,
  attempts: r.attempts,
  lastError: r.last_error,
  createdBy: r.created_by,
  lastExecutedBy: r.last_executed_by,
  createdAt: r.created_at.toISOString(),
  updatedAt: r.updated_at.toISOString(),
});

function decimal(v: string): string {
  return formatAmount(parseAmount(String(v)));
}

function invalid(message: string): never {
  throw new CustodySweepError('custody_sweep.policy_invalid', message);
}

export class CustodySweepService {
  constructor(
    private readonly deps: {
      readonly sql: Sql;
      readonly broadcaster?: SweepBroadcaster;
      readonly staleAfterSeconds?: number | null;
    },
  ) {}

  private normalize(input: SweepPolicySetInput): SweepPolicyFields {
    const address = input.treasuryAddress.trim();
    if (
      typeof input.networkId !== 'string' ||
      typeof input.assetId !== 'string' ||
      typeof input.reason !== 'string' ||
      !input.reason.trim()
    ) {
      invalid('networkId, assetId and reason are required');
    }
    if (!input.networkId.trim() || !input.assetId.trim()) invalid('networkId and assetId are required');
    if (!(SWEEP_TRIGGERS as readonly string[]).includes(input.trigger)) invalid(`trigger must be one of ${SWEEP_TRIGGERS.join(', ')}`);
    if (address === '' || /\s/.test(address)) invalid('treasuryAddress is required and has no spaces');
    let amount: string | null = null;
    const others = { amount: input.thresholdAmount, count: input.thresholdCount, schedule: input.scheduleMinutes };
    for (const [k, v] of Object.entries(others)) {
      if (k !== input.trigger && v !== null) invalid(`trigger ${input.trigger} takes no ${k} figure`);
    }
    if (input.trigger === 'amount') {
      let parsed: bigint;
      try {
        parsed = parseAmount((input.thresholdAmount ?? '').trim());
      } catch {
        invalid('thresholdAmount must be a positive decimal string');
      }
      if (parsed <= 0n) invalid('thresholdAmount must be a positive decimal string');
      amount = formatAmount(parsed);
    }
    if (input.trigger === 'count' && (input.thresholdCount ?? 0) < 1) invalid('thresholdCount must be at least 1');
    if (input.trigger === 'schedule' && (input.scheduleMinutes ?? 0) < 1) invalid('scheduleMinutes must be at least 1');
    return {
      networkId: input.networkId,
      assetId: input.assetId,
      trigger: input.trigger,
      thresholdAmount: amount,
      thresholdCount: input.trigger === 'count' ? input.thresholdCount : null,
      scheduleMinutes: input.trigger === 'schedule' ? input.scheduleMinutes : null,
      treasuryAddress: address,
      reason: input.reason,
    };
  }

  validatePolicy(input: SweepPolicySetInput): SweepPolicyFields & { kind: typeof SWEEP_POLICY_KIND } {
    return { kind: SWEEP_POLICY_KIND, ...this.normalize(input) };
  }

  readonly policyApplier: TaskExecutor = async (task) => {
    let p: SweepPolicyFields;
    try {
      const raw = task.payload as Record<string, unknown>;
      const orNull = (v: unknown) => (v === undefined ? null : v);
      p = this.normalize({
        ...(raw as unknown as SweepPolicySetInput),
        thresholdAmount: orNull(raw.thresholdAmount) as string | null,
        thresholdCount: orNull(raw.thresholdCount) as number | null,
        scheduleMinutes: orNull(raw.scheduleMinutes) as number | null,
        treasuryAddress: typeof raw.treasuryAddress === 'string' ? raw.treasuryAddress : '',
      });
    } catch (error) {
      throw new CustodyTaskExecutionError('custody_sweep.policy_invalid', error instanceof Error ? error.message : 'invalid sweep policy');
    }
    await transaction(this.deps.sql, async (tx) => {
      const done = await tx`SELECT 1 FROM pay.custody_sweep_policy_events WHERE approval_task_id = ${task.taskId}`;
      if (done.length > 0) return;
      const approvers = await tx<Array<{ approver_id: string }>>`
        SELECT approver_id FROM pay.custody_task_decisions
         WHERE task_id = ${task.taskId} AND decision = 'approve' AND payload_hash = ${task.payloadHash}
         ORDER BY decided_at, approver_id`;
      if (approvers.length === 0)
        throw new CustodyTaskExecutionError('custody_sweep.approvers_missing', 'the task carries no recorded approval');
      await tx`
        INSERT INTO pay.custody_sweep_policy_events
          (network_id, asset_id, trigger, threshold_amount, threshold_count, schedule_minutes, treasury_address, reason, set_by,
           approved_by, approval_task_id)
        VALUES (${p.networkId}, ${p.assetId}, ${p.trigger}, ${p.thresholdAmount}, ${p.thresholdCount}, ${p.scheduleMinutes},
                ${p.treasuryAddress}, ${p.reason}, ${task.initiator}, ${approvers.map((a) => a.approver_id)}, ${task.taskId})`;
    });
  };

  async getPolicy(networkId: string, assetId: string): Promise<SweepPolicyView> {
    return policyView(await this.policy(networkId, assetId));
  }

  private async policy(networkId: string, assetId: string): Promise<PolicyRow> {
    const [row] = await this.deps.sql<PolicyRow[]>`
      SELECT * FROM pay.custody_sweep_policy_events WHERE network_id = ${networkId} AND asset_id = ${assetId} ORDER BY seq DESC LIMIT 1`;
    if (!row) throw new CustodySweepError('custody_sweep.policy_unset', `no sweep policy for ${assetId} on ${networkId}`);
    return row;
  }

  async due(networkId: string, assetId: string): Promise<SweepDueView> {
    const policy = await this.policy(networkId, assetId);
    const [agg] = await this.deps.sql<Array<{ n: number; total: string; last: Date | null }>>`
      SELECT (SELECT count(*)::int FROM pay.custody_deposits d
               WHERE d.network_id = ${networkId} AND d.asset_id = ${assetId} AND d.status = 'credited'
                 AND NOT EXISTS (SELECT 1 FROM pay.custody_sweeps s
                                 WHERE s.deposit_id = d.id AND s.status NOT IN ('failed', 'canceled'))) AS n,
             (SELECT COALESCE(SUM(d.amount::numeric), 0)::text FROM pay.custody_deposits d
               WHERE d.network_id = ${networkId} AND d.asset_id = ${assetId} AND d.status = 'credited'
                 AND NOT EXISTS (SELECT 1 FROM pay.custody_sweeps s
                                 WHERE s.deposit_id = d.id AND s.status NOT IN ('failed', 'canceled'))) AS total,
             (SELECT MAX(created_at) FROM pay.custody_sweeps
               WHERE network_id = ${networkId} AND asset_id = ${assetId} AND status NOT IN ('failed', 'canceled')) AS last`;
    const n = agg!.n;
    const total = parseAmount(agg!.total);
    let due = false;
    if (n > 0) {
      switch (policy.trigger) {
        case 'immediate':
          due = true;
          break;
        case 'amount':
          due = compare(total, parseAmount(policy.threshold_amount!)) >= 0;
          break;
        case 'count':
          due = n >= policy.threshold_count!;
          break;
        case 'schedule':
          due = agg!.last === null || Date.now() - agg!.last.getTime() >= policy.schedule_minutes! * 60_000;
          break;
      }
    }
    return {
      networkId,
      assetId,
      trigger: policy.trigger,
      due,
      unsweptCount: n,
      unsweptAmount: formatAmount(total),
      lastSweepAt: agg!.last?.toISOString() ?? null,
    };
  }

  /**
   * Write the intent row for one credited deposit. Idempotent on `sweep:<depositId>:treasury`.
   *
   * `custody_sweeps.deposit_id` has no foreign key (the deposit record tables are truncated as a group by their own
   * tests), so this read is the existence check. It runs outside the insert's transaction on purpose: a credited
   * deposit row is never deleted and a credit is never undone into another status by the deposit book except
   * `reversed` (W-deposit-06), and a sweep row moves no customer balance, so a race here can at worst sweep coins that
   * already arrived on chain, never change what a customer holds.
   */
  async create(actor: string, depositId: string): Promise<SweepView> {
    const [dep] = await this.deps.sql<
      Array<{ id: string; network_id: string; asset_id: string; address: string; amount: string; status: string }>
    >`
      SELECT id, network_id, asset_id, address, amount, status FROM pay.custody_deposits WHERE id = ${depositId}`;
    if (!dep) throw new CustodySweepError('custody_sweep.deposit_not_found', `no deposit ${depositId}`);
    const [latest] = await this.deps.sql<SweepRow[]>`
      SELECT * FROM pay.custody_sweeps WHERE deposit_id = ${dep.id} AND tier = ${TIER} ORDER BY intent_no DESC LIMIT 1`;
    if (latest && latest.status !== 'failed' && latest.status !== 'canceled') return sweepView(latest);
    if (dep.status !== 'credited') {
      throw new CustodySweepError(
        'custody_sweep.deposit_not_credited',
        `deposit ${depositId} is ${dep.status}; only a credited deposit is swept`,
      );
    }
    const policy = await this.policy(dep.network_id, dep.asset_id);
    const intentNo = latest ? latest.intent_no + 1 : 1;
    await this.deps.sql`
      INSERT INTO pay.custody_sweeps
        (idempotency_key, deposit_id, tier, intent_no, network_id, asset_id, from_address, to_address, amount, created_by)
      VALUES (${sweepKey(dep.id, intentNo)}, ${dep.id}, ${TIER}, ${intentNo}, ${dep.network_id}, ${dep.asset_id}, ${dep.address},
              ${policy.treasury_address}, ${dep.amount}, ${actor})
      ON CONFLICT DO NOTHING`;
    const [now] = await this.deps.sql<SweepRow[]>`
      SELECT * FROM pay.custody_sweeps WHERE deposit_id = ${dep.id} AND tier = ${TIER} ORDER BY intent_no DESC LIMIT 1`;
    return sweepView(now!);
  }

  async list(input: { networkId?: string; assetId?: string; limit: number }): Promise<SweepView[]> {
    const rows = await this.deps.sql<SweepRow[]>`
      SELECT * FROM pay.custody_sweeps
       WHERE (${input.networkId ?? null}::text IS NULL OR network_id = ${input.networkId ?? null})
         AND (${input.assetId ?? null}::text IS NULL OR asset_id = ${input.assetId ?? null})
       ORDER BY created_at DESC, id LIMIT ${input.limit}`;
    return rows.map(sweepView);
  }

  async execute(actor: string, sweepId: string): Promise<SweepView> {
    const [row] = await this.deps.sql<SweepRow[]>`SELECT * FROM pay.custody_sweeps WHERE id = ${sweepId}`;
    if (!row) throw new CustodySweepError('custody_sweep.sweep_not_found', `no sweep ${sweepId}`);
    if (row.status === 'broadcast') return sweepView(row);
    if (row.status === 'failed' || row.status === 'canceled') {
      throw new CustodySweepError(
        'custody_sweep.sweep_final',
        `this sweep intent is ${row.status}; its key is not sent again. Create the sweep again for a new intent`,
      );
    }
    const broadcaster = this.deps.broadcaster;
    if (!broadcaster)
      throw new CustodySweepError('rail.crypto', 'Sweeping to treasury needs rail.crypto. It is switched off in this build.');
    const ttl = this.deps.staleAfterSeconds ?? null;
    if (row.status === 'broadcasting') {
      if (ttl === null) {
        throw new CustodySweepError(
          'custody_sweep.stale_ttl_unset',
          'this sweep is marked as being sent; taking over a stalled send needs the owner-set stale time, which is not set',
        );
      }
      if (Date.now() - row.updated_at.getTime() < ttl * 1000) {
        throw new CustodySweepError('custody_sweep.in_flight', 'this sweep is being sent; its outcome is read back with the same key');
      }
    }
    await this.refuseIfStale(row);
    const [claimed] = await this.deps.sql<SweepRow[]>`
      UPDATE pay.custody_sweeps SET status = 'broadcasting', attempts = attempts + 1, last_executed_by = ${actor}, updated_at = now()
       WHERE id = ${sweepId}
         AND (status IN ('pending', 'unknown')
              OR (status = 'broadcasting' AND ${ttl}::int IS NOT NULL AND updated_at < now() - make_interval(secs => ${ttl}::int)))
         -- Re-checked inside the claim: the deposit is still credited, and an unsent intent still matches the treasury.
         AND EXISTS (SELECT 1 FROM pay.custody_deposits d WHERE d.id = custody_sweeps.deposit_id AND d.status = 'credited')
         AND (status <> 'pending' OR to_address = (
               SELECT p.treasury_address FROM pay.custody_sweep_policy_events p
                WHERE p.network_id = custody_sweeps.network_id AND p.asset_id = custody_sweeps.asset_id
                ORDER BY p.seq DESC LIMIT 1))
       RETURNING *`;
    if (!claimed) {
      const now = await this.byId(sweepId);
      if (now.status === 'broadcast') return sweepView(now);
      await this.refuseIfStale(now);
      throw new CustodySweepError('custody_sweep.in_flight', 'this sweep is being sent; its outcome is read back with the same key');
    }
    let result: SweepBroadcastResult;
    try {
      result = await broadcaster.send({
        idempotencyKey: claimed.idempotency_key,
        networkId: claimed.network_id,
        assetId: claimed.asset_id,
        fromAddress: claimed.from_address,
        toAddress: claimed.to_address,
        amount: decimal(claimed.amount),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const [unknown] = await this.deps.sql<SweepRow[]>`
        UPDATE pay.custody_sweeps SET status = 'unknown', last_error = ${`unknown: ${message}`.slice(0, 500)}, updated_at = now()
         WHERE id = ${sweepId} AND status = 'broadcasting' RETURNING *`;
      return sweepView(unknown ?? (await this.byId(sweepId)));
    }
    const [done] =
      result.state === 'broadcast'
        ? await this.deps.sql<SweepRow[]>`
            UPDATE pay.custody_sweeps SET status = 'broadcast', tx_hash = ${result.txHash}, last_error = NULL, updated_at = now()
             WHERE id = ${sweepId} AND status = 'broadcasting' RETURNING *`
        : await this.deps.sql<SweepRow[]>`
            UPDATE pay.custody_sweeps SET status = 'failed', last_error = ${result.error.slice(0, 500)}, updated_at = now()
             WHERE id = ${sweepId} AND status = 'broadcasting' RETURNING *`;
    return sweepView(done ?? (await this.byId(sweepId)));
  }

  private async refuseIfStale(row: SweepRow): Promise<void> {
    const [dep] = await this.deps.sql<Array<{ status: string }>>`
      SELECT status FROM pay.custody_deposits WHERE id = ${row.deposit_id}`;
    const depositStatus = dep?.status ?? 'missing';
    let code: 'custody_sweep.deposit_not_credited' | 'custody_sweep.policy_changed' | null = null;
    let message = '';
    if (depositStatus !== 'credited') {
      code = 'custody_sweep.deposit_not_credited';
      message = `deposit ${row.deposit_id} is ${depositStatus}; it is not swept`;
    } else if (row.status === 'pending') {
      const policy = await this.policy(row.network_id, row.asset_id);
      if (policy.treasury_address !== row.to_address) {
        code = 'custody_sweep.policy_changed';
        message = 'the treasury address changed after this sweep was created; create the sweep again to send to the current one';
      }
    }
    if (!code) return;
    if (row.status === 'pending') {
      await this.deps.sql`
        UPDATE pay.custody_sweeps SET status = 'canceled', last_error = ${code}, updated_at = now()
         WHERE id = ${row.id} AND status = 'pending'`;
    }
    throw new CustodySweepError(code, message);
  }

  private async byId(id: string): Promise<SweepRow> {
    const [row] = await this.deps.sql<SweepRow[]>`SELECT * FROM pay.custody_sweeps WHERE id = ${id}`;
    return row!;
  }
}

export function loadSweepStaleAfterSeconds(env: Readonly<Record<string, string | undefined>>): number | null {
  const raw = (env.PAY_CUSTODY_SWEEP_STALE_SECONDS ?? '').trim();
  if (raw === '') return null;
  if (!/^[1-9][0-9]{0,6}$/.test(raw)) throw new Error('PAY_CUSTODY_SWEEP_STALE_SECONDS must be a positive whole number of seconds');
  return Number(raw);
}
