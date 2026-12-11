import { createHash } from 'node:crypto';
import type { Sql } from 'postgres';
import { transaction, type Queryable } from '@intafaced/db';
import type { PayHaltErrorCode, PayHaltPendingClear, PayHaltPendingClearListInput } from '@intafaced/contracts';
import { payMerchantIdSchema } from '@intafaced/contracts/merchant-control';
import type {
  PayHaltEvent,
  PayHaltMerchantState,
  PayHaltOperatorStatus,
  PayHaltScope,
  PayHaltSetInput,
  PayHaltSetResult,
  PayHaltState,
  PayHaltStatus,
  PayHaltTarget,
} from './types.js';
import { PAY_HALT_SCOPES } from './types.js';
import { dualControlRefuse } from '../dual-control.js';
import type { PayHaltAutoTripConfig } from './config.js';

export class PayHaltError extends Error {
  constructor(
    readonly code: PayHaltErrorCode,
    options?: { cause?: unknown },
  ) {
    super(code, options);
    this.name = 'PayHaltError';
  }
}

const CLEAR_PROPOSAL_TTL_MS = 60 * 60 * 1000;

export const userHaltKey = (userId: string): string => `user:${userId.toLowerCase()}`;
export const railHaltKey = (railId: string): string => `rail:${railId}`;

export const targetKey = (target: PayHaltTarget): string => {
  if (target.level === 'global') return 'global';
  if (target.level === 'merchant') return target.merchantId.toLowerCase();
  if (target.level === 'user') return userHaltKey(target.userId);
  return railHaltKey(target.railId);
};
const targetOf = (key: string): PayHaltTarget => {
  if (key === 'global') return { level: 'global' };
  if (key.startsWith('user:')) return { level: 'user', userId: key.slice('user:'.length) };
  if (key.startsWith('rail:')) return { level: 'rail', railId: key.slice('rail:'.length) };
  return { level: 'merchant', merchantId: key };
};
const iso = (value: unknown): string | null => (value == null ? null : new Date(value as string | Date).toISOString());

interface HaltRow {
  scope: PayHaltScope;
  target: string;
  halted: boolean;
  reason: string | null;
  source: 'operator' | 'auto_trip';
  actor_user_id: string | null;
  version: string | number | bigint;
  changed_at: Date | string;
}

function stateOf(row: HaltRow): PayHaltState {
  return {
    scope: row.scope,
    target: targetOf(row.target),
    halted: row.halted,
    reason: row.reason,
    source: row.source,
    actorUserId: row.actor_user_id,
    version: String(row.version),
    changedAt: iso(row.changed_at),
  };
}

const neverHalted = (scope: PayHaltScope, target: PayHaltTarget): PayHaltState => ({
  scope,
  target,
  halted: false,
  reason: null,
  source: null,
  actorUserId: null,
  version: '0',
  changedAt: null,
});

const merchantSafe = (state: PayHaltState): PayHaltMerchantState => ({
  scope: state.scope,
  target: state.target,
  halted: state.halted,
  changedAt: state.changedAt,
});

export const payoutRailSourceKey = (railId: string): string => `rail:${railId}`;

export interface BlockingHalt {
  readonly scope: PayHaltScope;
  readonly target: string;
}

export async function findBlockingHalt(
  conn: Queryable,
  scope: PayHaltScope,
  merchantId?: string,
  railId?: string,
): Promise<BlockingHalt | null> {
  const targets = [merchantId?.toLowerCase() ?? 'global'];
  if (railId) targets.push(railHaltKey(railId));
  return findBlockingHaltForTargets(conn, scope, targets);
}

export async function findBlockingHaltForTargets(
  conn: Queryable,
  scope: PayHaltScope,
  targets: readonly string[],
): Promise<BlockingHalt | null> {
  const rows = await conn<Array<{ scope: PayHaltScope; target: string }>>`
    SELECT scope, target FROM pay.halts
     WHERE scope = ${scope} AND halted AND target IN ${conn(['global', ...targets])}
     LIMIT 1
  `;
  return rows[0] ?? null;
}

export interface PayHaltRailLookup {
  has(railId: string): boolean;
}

export class PayHaltStore {
  constructor(
    private readonly sql: Sql,
    private readonly autoTrip: PayHaltAutoTripConfig,
    private readonly rails: PayHaltRailLookup = { has: () => false },
  ) {}

  autoTripPosture() {
    return this.autoTrip.failures === null
      ? { enabled: false, consecutiveFailures: null }
      : { enabled: true, consecutiveFailures: this.autoTrip.failures };
  }

  async status(merchantId?: string): Promise<PayHaltStatus> {
    try {
      const merchant = merchantId?.toLowerCase();
      const rows = await this.sql<HaltRow[]>`
        SELECT * FROM pay.halts
         WHERE target = 'global'
            OR target = ${merchant ?? 'global'}
            OR (halted AND target LIKE 'rail:%')
      `;
      const states: PayHaltState[] = [];
      for (const scope of PAY_HALT_SCOPES) {
        const targets: PayHaltTarget[] = [{ level: 'global' }];
        if (merchant) targets.push({ level: 'merchant', merchantId: merchant });
        for (const target of targets) {
          const row = rows.find((r) => r.scope === scope && r.target === targetKey(target));
          states.push(row ? stateOf(row) : neverHalted(scope, target));
        }
      }
      for (const row of rows) {
        if (row.halted && row.target.startsWith('rail:')) states.push(stateOf(row));
      }
      return { readable: true, states: states.map(merchantSafe) };
    } catch {
      return {
        readable: false,
        states: PAY_HALT_SCOPES.map((scope) => ({ scope, target: { level: 'global' as const }, halted: true, changedAt: null })),
      };
    }
  }

  async operatorStatusForMerchant(merchantId: string): Promise<PayHaltOperatorStatus> {
    const autoTrip = this.autoTripPosture();
    const merchant = merchantId.toLowerCase();
    try {
      const rows = await this.sql<HaltRow[]>`
        SELECT * FROM pay.halts WHERE target = 'global' OR target = ${merchant} ORDER BY scope, target
      `;
      const states = rows.map(stateOf);
      for (const scope of PAY_HALT_SCOPES) {
        if (!states.some((s) => s.scope === scope && s.target.level === 'global')) states.push(neverHalted(scope, { level: 'global' }));
        if (!states.some((s) => s.scope === scope && s.target.level === 'merchant' && s.target.merchantId === merchant)) {
          states.push(neverHalted(scope, { level: 'merchant', merchantId: merchant }));
        }
      }
      return { readable: true, autoTrip, states };
    } catch {
      return { readable: false, autoTrip, states: [] };
    }
  }

  async operatorStatus(): Promise<PayHaltOperatorStatus> {
    const autoTrip = this.autoTripPosture();
    try {
      const rows = await this.sql<HaltRow[]>`SELECT * FROM pay.halts ORDER BY scope, target`;
      const states = rows.map(stateOf);
      for (const scope of PAY_HALT_SCOPES) {
        if (!states.some((s) => s.scope === scope && s.target.level === 'global')) states.push(neverHalted(scope, { level: 'global' }));
      }
      return { readable: true, autoTrip, states };
    } catch {
      return { readable: false, autoTrip, states: [] };
    }
  }

  async history(input: { scope?: PayHaltScope; target?: PayHaltTarget; limit: number }): Promise<PayHaltEvent[]> {
    const scope = input.scope ?? null;
    const target = input.target ? targetKey(input.target) : null;
    const rows = await this.sql<Array<HaltRow & { confirmed_by_user_id: string | null; occurred_at: Date | string }>>`
      SELECT scope, target, halted, reason, source, actor_user_id, confirmed_by_user_id, version, occurred_at AS changed_at, occurred_at
        FROM pay.halt_events
       WHERE (${scope}::text IS NULL OR scope = ${scope}) AND (${target}::text IS NULL OR target = ${target})
       ORDER BY id DESC
       LIMIT ${input.limit}
    `;
    return rows.map((row) => ({ ...stateOf(row), confirmedByUserId: row.confirmed_by_user_id }));
  }

  async pendingClears(input: PayHaltPendingClearListInput): Promise<{ proposals: PayHaltPendingClear[]; nextCursor: string | null }> {
    const cursor = input.cursor ?? null;
    const oldest = new Date(Date.now() - CLEAR_PROPOSAL_TTL_MS);
    const rows = await this.sql<
      Array<{
        request_id: string;
        scope: PayHaltScope;
        target: string;
        expected_version: string | number | bigint;
        reason: string;
        requested_by_user_id: string;
        requested_at: Date | string;
      }>
    >`
      SELECT r.request_id, r.scope, r.target, r.expected_version, r.reason, r.requested_by_user_id, r.requested_at
        FROM pay.halt_clear_requests r
        JOIN pay.halts h
          ON h.scope = r.scope AND h.target = r.target AND h.halted AND h.version = r.expected_version
       WHERE r.status = 'pending'
         AND r.requested_at >= ${oldest}
         AND (${cursor}::uuid IS NULL OR r.request_id > ${cursor}::uuid)
       ORDER BY r.request_id ASC
       LIMIT ${input.limit + 1}
    `;
    const page = rows.slice(0, input.limit);
    return {
      proposals: page.map((row) => ({
        requestId: row.request_id,
        scope: row.scope,
        target: targetOf(row.target),
        expectedVersion: String(row.expected_version),
        reason: row.reason,
        requestedByUserId: row.requested_by_user_id,
        requestedAt: new Date(row.requested_at).toISOString(),
      })),
      nextCursor: rows.length > input.limit ? page[page.length - 1]!.request_id : null,
    };
  }

  async set(actorUserId: string, input: PayHaltSetInput): Promise<PayHaltSetResult> {
    const actor = actorUserId.toLowerCase();
    const key = targetKey(input.target);
    this.assertOperatorTarget(input);
    if (input.target.level === 'merchant') {
      const found = await this.sql`SELECT 1 FROM pay.merchants WHERE id = ${key}`;
      if (found.length === 0) throw new PayHaltError('pay.halt_target_not_found');
    }
    return transaction(
      this.sql,
      async (tx) => {
        if (!input.halted) await this.lockAutoTrip(tx);
        await tx`SELECT pg_advisory_xact_lock(hashtext(${`pay.halt:${input.scope}:${key}`}))`;
        const requestId = input.requestId.toLowerCase();
        const repeated = await tx<HaltRow[]>`
          SELECT scope, target, halted, reason, source, actor_user_id, version, occurred_at AS changed_at
            FROM pay.halt_events WHERE request_id = ${requestId}
        `;
        if (repeated[0]) {
          const same = repeated[0].scope === input.scope && repeated[0].target === key && repeated[0].halted === input.halted;
          return {
            requestId,
            outcome: same ? ('noop' as const) : ('conflict' as const),
            state: await this.current(tx, input.scope, input.target),
          };
        }
        const state = await this.current(tx, input.scope, input.target);
        const done = (outcome: PayHaltSetResult['outcome'], current: PayHaltState): PayHaltSetResult => ({
          requestId,
          outcome,
          state: current,
        });
        if (!input.halted) return this.clear(tx, actor, requestId, input, key, state, done);

        if (String(input.expectedVersion) !== state.version) return done('conflict', state);
        if (state.halted) return done('noop', state);
        const next = await this.write(tx, {
          scope: input.scope,
          key,
          halted: true,
          reason: input.reason,
          source: 'operator',
          actor,
          confirmedBy: null,
          requestId,
        });
        return done('changed', next);
      },
      { isolation: 'read committed' },
    );
  }

  private assertOperatorTarget(input: PayHaltSetInput): void {
    const target = input.target;
    if ((target.level === 'user' || target.level === 'rail') && input.scope !== 'payout') {
      throw new PayHaltError('pay.halt_target_unsupported');
    }
    if (target.level === 'user' && !payMerchantIdSchema.safeParse(target.userId).success) {
      throw new PayHaltError('pay.halt_target_unsupported');
    }
    if (input.halted && target.level === 'rail' && !this.rails.has(target.railId)) {
      throw new PayHaltError('pay.halt_target_unknown_rail');
    }
  }

  private async clear(
    tx: Queryable,
    actor: string,
    requestId: string,
    input: PayHaltSetInput,
    key: string,
    state: PayHaltState,
    done: (outcome: PayHaltSetResult['outcome'], current: PayHaltState) => PayHaltSetResult,
  ): Promise<PayHaltSetResult> {
    if (String(input.expectedVersion) !== state.version) return done('conflict', state);
    if (!state.halted) return done('noop', state);
    const fingerprint = createHash('sha256')
      .update(JSON.stringify([input.scope, key, input.expectedVersion]))
      .digest('hex');
    const proposals = await tx<
      Array<{
        scope: string;
        target: string;
        expected_version: string | number;
        requested_by_user_id: string;
        requested_at: Date;
        status: string;
      }>
    >`SELECT * FROM pay.halt_clear_requests WHERE request_id = ${requestId} FOR UPDATE`;
    const proposal = proposals[0];
    if (!proposal) {
      await tx`
        INSERT INTO pay.halt_clear_requests (request_id, scope, target, expected_version, reason, requested_by_user_id)
        VALUES (${requestId}, ${input.scope}, ${key}, ${String(input.expectedVersion)}, ${input.reason}, ${actor})
      `;
      return done('pending_confirmation', state);
    }
    const theirs = createHash('sha256')
      .update(JSON.stringify([proposal.scope, proposal.target, String(proposal.expected_version)]))
      .digest('hex');
    if (theirs !== fingerprint || proposal.status !== 'pending') return done('conflict', state);
    if (Date.now() - new Date(proposal.requested_at).getTime() > CLEAR_PROPOSAL_TTL_MS) return done('conflict', state);
    if (dualControlRefuse(proposal.requested_by_user_id, actor)) return done('pending_confirmation', state);
    const next = await this.write(tx, {
      scope: input.scope,
      key,
      halted: false,
      reason: input.reason,
      source: 'operator',
      actor: proposal.requested_by_user_id.toLowerCase(),
      confirmedBy: actor,
      requestId,
    });
    await tx`UPDATE pay.halt_clear_requests SET status = 'applied' WHERE request_id = ${requestId}`;
    await this.lockWindow(tx);
    await tx`DELETE FROM pay.halt_failure_streaks WHERE scope = ${input.scope} AND target = ${key}`;
    return done('changed', next);
  }

  private async current(tx: Queryable, scope: PayHaltScope, target: PayHaltTarget): Promise<PayHaltState> {
    const rows = await tx<HaltRow[]>`SELECT * FROM pay.halts WHERE scope = ${scope} AND target = ${targetKey(target)}`;
    return rows[0] ? stateOf(rows[0]) : neverHalted(scope, target);
  }

  private async write(
    tx: Queryable,
    w: {
      scope: PayHaltScope;
      key: string;
      halted: boolean;
      reason: string;
      source: 'operator' | 'auto_trip';
      actor: string | null;
      confirmedBy: string | null;
      requestId: string | null;
    },
  ): Promise<PayHaltState> {
    const rows = await tx<HaltRow[]>`
      INSERT INTO pay.halts (scope, target, halted, reason, source, actor_user_id, version)
      VALUES (${w.scope}, ${w.key}, ${w.halted}, ${w.reason}, ${w.source}, ${w.actor}, 1)
      ON CONFLICT (scope, target) DO UPDATE
         SET halted = EXCLUDED.halted, reason = EXCLUDED.reason, source = EXCLUDED.source,
             actor_user_id = EXCLUDED.actor_user_id, version = pay.halts.version + 1, changed_at = now()
      RETURNING *
    `;
    const row = rows[0]!;
    await tx`
      INSERT INTO pay.halt_events (scope, target, halted, reason, source, actor_user_id, confirmed_by_user_id, request_id, version)
      VALUES (${w.scope}, ${w.key}, ${w.halted}, ${w.reason}, ${w.source}, ${w.actor}, ${w.confirmedBy}, ${w.requestId}, ${String(row.version)})
    `;
    return stateOf(row);
  }

  async adoptConfig(): Promise<void> {
    await transaction(
      this.sql,
      async (tx) => {
        await this.lockAutoTrip(tx);
        await this.disarmUnset(tx);
      },
      { isolation: 'read committed' },
    );
  }

  async recordFailure(
    scope: PayHaltScope,
    target: PayHaltTarget,
    sourceKey: string,
    conn?: Sql,
    eventKey?: string,
  ): Promise<{ tripped: boolean; consecutiveFailures: number }> {
    if (target.level === 'global') return { tripped: false, consecutiveFailures: 0 };
    if (this.autoTripOff()) return { tripped: false, consecutiveFailures: 0 };
    const run = async (tx: Queryable) => {
      await this.boundAccountingLock(tx);
      return this.applyFailure(tx, scope, target, sourceKey, eventKey);
    };
    if (!conn) return transaction(this.sql, run, { isolation: 'read committed' });
    await conn`BEGIN ISOLATION LEVEL READ COMMITTED`;
    try {
      const result = await run(conn);
      await conn`COMMIT`;
      return result;
    } catch (error) {
      try {
        await conn`ROLLBACK`;
      } catch {
      }
      throw error;
    }
  }

  async recordSuccess(scope: PayHaltScope, target: PayHaltTarget, sourceKey: string, conn?: Sql): Promise<void> {
    if (target.level !== 'merchant' && target.level !== 'user') return;
    if (this.autoTripOff()) return;
    const run = async (tx: Queryable) => {
      await this.boundAccountingLock(tx);
      return this.applySuccess(tx, scope, target, sourceKey);
    };
    if (!conn) {
      await transaction(this.sql, run, { isolation: 'read committed' });
      return;
    }
    await conn`BEGIN ISOLATION LEVEL READ COMMITTED`;
    try {
      await run(conn);
      await conn`COMMIT`;
    } catch (error) {
      try {
        await conn`ROLLBACK`;
      } catch {
      }
      throw error;
    }
  }

  private autoTripOff(): boolean {
    return this.autoTrip.failures === null && this.autoTrip.railFailures === null;
  }

  private async boundAccountingLock(tx: Queryable): Promise<void> {
    await tx`SET LOCAL lock_timeout = '1s'`;
  }

  private async lockAutoTrip(tx: Queryable): Promise<void> {
    await tx`SELECT pg_advisory_xact_lock(hashtext('pay.halt:autotrip'))`;
  }

  private async lockTargets(tx: Queryable, scope: PayHaltScope, keys: readonly string[]): Promise<void> {
    const names = [...new Set(keys)].map((key) => `pay.halt:${scope}:${key}`).sort();
    for (const name of names) await tx`SELECT pg_advisory_xact_lock(hashtext(${name}))`;
  }

  private async lockWindow(tx: Queryable): Promise<void> {
    await tx`SELECT singleton FROM pay.halt_autotrip_window WHERE singleton = 'autotrip' FOR UPDATE`;
  }

  private async disarmUnset(tx: Queryable): Promise<void> {
    if (this.autoTrip.failures === null) await this.disarmSide(tx, 'merchant');
    if (this.autoTrip.railFailures === null) await this.disarmSide(tx, 'rail');
  }

  private async disarmSide(tx: Queryable, side: 'merchant' | 'rail'): Promise<void> {
    await this.lockWindow(tx);
    if (side === 'merchant') {
      const updated = await tx`
        UPDATE pay.halt_autotrip_window
           SET failures = NULL, effective_at = NULL, disarmed_at = now()
         WHERE singleton = 'autotrip' AND failures IS NOT NULL
        RETURNING singleton
      `;
      if (updated.length === 0) return;
      await tx`
        UPDATE pay.halt_failure_streaks
           SET consecutive_failures = 0, last_failure_at = NULL, updated_at = now()
         WHERE target NOT LIKE 'rail:%'
      `;
      return;
    }
    const updated = await tx`
      UPDATE pay.halt_autotrip_window
         SET rail_failures = NULL, rail_effective_at = NULL, rail_disarmed_at = now()
       WHERE singleton = 'autotrip' AND rail_failures IS NOT NULL
      RETURNING singleton
    `;
    if (updated.length === 0) return;
    await tx`
      UPDATE pay.halt_failure_streaks
         SET consecutive_failures = 0, last_failure_at = NULL, updated_at = now()
       WHERE target LIKE 'rail:%'
    `;
  }

  private async armSide(tx: Queryable, side: 'merchant' | 'rail', limit: number): Promise<void> {
    await this.lockWindow(tx);
    if (side === 'merchant') {
      const rows = await tx<Array<{ failures: string | number | null; disarmed_at: Date | null }>>`
        INSERT INTO pay.halt_autotrip_window (singleton, failures, effective_at)
        VALUES ('autotrip', ${limit}, now())
        ON CONFLICT (singleton) DO UPDATE
          SET singleton = pay.halt_autotrip_window.singleton
        RETURNING failures, disarmed_at
      `;
      const row = rows[0]!;
      if (row.disarmed_at == null && row.failures != null && Number(row.failures) === limit) return;
      await tx`
        UPDATE pay.halt_autotrip_window
           SET failures = ${limit}, effective_at = now(), disarmed_at = NULL
         WHERE singleton = 'autotrip'
      `;
      await tx`
        UPDATE pay.halt_failure_streaks
           SET consecutive_failures = 0, last_failure_at = NULL, updated_at = now()
         WHERE target NOT LIKE 'rail:%'
      `;
      return;
    }
    const rows = await tx<Array<{ rail_failures: string | number | null; rail_disarmed_at: Date | null }>>`
      INSERT INTO pay.halt_autotrip_window (singleton, rail_failures, rail_effective_at)
      VALUES ('autotrip', ${limit}, now())
      ON CONFLICT (singleton) DO UPDATE
        SET singleton = pay.halt_autotrip_window.singleton
      RETURNING rail_failures, rail_disarmed_at
    `;
    const row = rows[0]!;
    if (row.rail_disarmed_at == null && row.rail_failures != null && Number(row.rail_failures) === limit) return;
    await tx`
      UPDATE pay.halt_autotrip_window
         SET rail_failures = ${limit}, rail_effective_at = now(), rail_disarmed_at = NULL
       WHERE singleton = 'autotrip'
    `;
    await tx`
      UPDATE pay.halt_failure_streaks
         SET consecutive_failures = 0, last_failure_at = NULL, updated_at = now()
       WHERE target LIKE 'rail:%'
    `;
  }

  private countPlan(
    scope: PayHaltScope,
    target: PayHaltTarget,
    sourceKey: string,
  ): { merchant: boolean; rail: boolean; merchantKey: string | null; railKey: string | null } {
    const merchant = this.autoTrip.failures !== null && (target.level === 'merchant' || target.level === 'user');
    const rail =
      this.autoTrip.railFailures !== null &&
      scope === 'payout' &&
      sourceKey.startsWith('rail:') &&
      (target.level === 'merchant' || target.level === 'user');
    return {
      merchant,
      rail,
      merchantKey: merchant ? targetKey(target) : null,
      railKey: rail ? sourceKey : null,
    };
  }

  private async applyFailure(
    tx: Queryable,
    scope: PayHaltScope,
    target: PayHaltTarget,
    sourceKey: string,
    eventKey?: string,
  ): Promise<{ tripped: boolean; consecutiveFailures: number }> {
    if (this.autoTripOff()) return { tripped: false, consecutiveFailures: 0 };
    const plan = this.countPlan(scope, target, sourceKey);
    await this.lockAutoTrip(tx);
    const keys = [plan.merchantKey, plan.railKey].filter((key): key is string => key !== null);
    await this.lockTargets(tx, scope, keys);
    await this.disarmUnset(tx);
    if (!plan.merchant && !plan.rail) return { tripped: false, consecutiveFailures: 0 };
    if (plan.merchant && this.autoTrip.failures !== null) await this.armSide(tx, 'merchant', this.autoTrip.failures);
    if (plan.rail && this.autoTrip.railFailures !== null) await this.armSide(tx, 'rail', this.autoTrip.railFailures);
    if (eventKey) {
      const inserted =
        await tx`INSERT INTO pay.halt_autotrip_counted (event_key) VALUES (${eventKey}) ON CONFLICT DO NOTHING RETURNING event_key`;
      if (inserted.length === 0) {
        const key = plan.merchantKey ?? plan.railKey;
        const rows = await tx<Array<{ consecutive_failures: string | number }>>`
          SELECT consecutive_failures FROM pay.halt_failure_streaks
           WHERE scope = ${scope} AND target = ${key!} AND source_key = ${sourceKey}
        `;
        return { tripped: false, consecutiveFailures: Number(rows[0]?.consecutive_failures ?? 0) };
      }
    }
    let primary = { tripped: false, consecutiveFailures: 0 };
    if (plan.merchant && plan.merchantKey && this.autoTrip.failures !== null) {
      primary = await this.bump(tx, scope, plan.merchantKey, sourceKey, this.autoTrip.failures, 'merchant');
    }
    if (plan.rail && plan.railKey && this.autoTrip.railFailures !== null) {
      const railResult = await this.bump(tx, scope, plan.railKey, sourceKey, this.autoTrip.railFailures, 'rail');
      if (!plan.merchant) primary = railResult;
    }
    return primary;
  }

  private async applySuccess(tx: Queryable, scope: PayHaltScope, target: PayHaltTarget, sourceKey: string): Promise<void> {
    if (this.autoTripOff()) return;
    const plan = this.countPlan(scope, target, sourceKey);
    await this.lockAutoTrip(tx);
    const keys = [plan.merchantKey, plan.railKey].filter((key): key is string => key !== null);
    await this.lockTargets(tx, scope, keys);
    if (this.autoTrip.failures === null) await this.disarmSide(tx, 'merchant');
    else if (plan.merchantKey) {
      await tx`
        UPDATE pay.halt_failure_streaks SET consecutive_failures = 0, updated_at = now()
         WHERE scope = ${scope} AND target = ${plan.merchantKey} AND source_key = ${sourceKey} AND consecutive_failures <> 0
      `;
    }
    if (scope === 'payout' && sourceKey.startsWith('rail:')) {
      if (this.autoTrip.railFailures === null) await this.disarmSide(tx, 'rail');
      else {
        await tx`
          UPDATE pay.halt_failure_streaks SET consecutive_failures = 0, updated_at = now()
           WHERE scope = ${scope} AND target = ${sourceKey} AND source_key = ${sourceKey} AND consecutive_failures <> 0
        `;
      }
    }
  }

  private async bump(
    tx: Queryable,
    scope: PayHaltScope,
    key: string,
    sourceKey: string,
    limit: number,
    side: 'merchant' | 'rail',
  ): Promise<{ tripped: boolean; consecutiveFailures: number }> {
    const rows =
      side === 'rail'
        ? await tx<Array<{ consecutive_failures: string | number }>>`
            INSERT INTO pay.halt_failure_streaks (scope, target, source_key, consecutive_failures, last_failure_at)
            VALUES (${scope}, ${key}, ${sourceKey}, 1, now())
            ON CONFLICT (scope, target, source_key) DO UPDATE
               SET consecutive_failures = CASE
                     WHEN pay.halt_failure_streaks.last_failure_at IS NULL
                       OR pay.halt_failure_streaks.last_failure_at < (
                         SELECT rail_effective_at FROM pay.halt_autotrip_window WHERE singleton = 'autotrip'
                       )
                     THEN 1
                     ELSE pay.halt_failure_streaks.consecutive_failures + 1
                   END,
                   last_failure_at = now(),
                   updated_at = now()
            RETURNING consecutive_failures
          `
        : await tx<Array<{ consecutive_failures: string | number }>>`
            INSERT INTO pay.halt_failure_streaks (scope, target, source_key, consecutive_failures, last_failure_at)
            VALUES (${scope}, ${key}, ${sourceKey}, 1, now())
            ON CONFLICT (scope, target, source_key) DO UPDATE
               SET consecutive_failures = CASE
                     WHEN pay.halt_failure_streaks.last_failure_at IS NULL
                       OR pay.halt_failure_streaks.last_failure_at < (
                         SELECT effective_at FROM pay.halt_autotrip_window WHERE singleton = 'autotrip'
                       )
                     THEN 1
                     ELSE pay.halt_failure_streaks.consecutive_failures + 1
                   END,
                   last_failure_at = now(),
                   updated_at = now()
            RETURNING consecutive_failures
          `;
    const count = Number(rows[0]!.consecutive_failures);
    if (count < limit) return { tripped: false, consecutiveFailures: count };
    const reason =
      side === 'rail'
        ? `auto_trip: ${count} consecutive rail-health failures across merchants of ${sourceKey}`
        : `auto_trip: ${count} consecutive failures of ${sourceKey}`;
    return { tripped: await this.tripLocked(tx, scope, key, reason), consecutiveFailures: count };
  }

  private async tripLocked(tx: Queryable, scope: PayHaltScope, key: string, reason: string): Promise<boolean> {
    const rows = await tx<HaltRow[]>`SELECT * FROM pay.halts WHERE scope = ${scope} AND target = ${key}`;
    if (rows[0]?.halted) return false;
    await this.write(tx, { scope, key, halted: true, reason, source: 'auto_trip', actor: null, confirmedBy: null, requestId: null });
    return true;
  }
}
