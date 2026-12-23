import type { Queryable } from '@intafaced/db';
import { z } from 'zod';
import type { ReservedSql, Sql } from 'postgres';
import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client';
import { CopyError } from './errors.js';
import { drawdownDecision, mirrorOccupiesConcurrencySlot } from './follow-limits-extra.js';
import { canonicalizeCopyFillId } from './fee-share.js';
import {
  copyFollowHoldsLeader,
  STATES_HOLDING_LEADER,
  followRelationshipState,
  parseCopyRelationshipState,
  type CopyRelationshipState,
} from './copy-lifecycle.js';
import { copyReserveKey, type CopyCursor, type CopyEnvelope, type CopyFollow } from './follows.js';
import { parseAlgoPlaceGrant } from '../algo/durable-principal.js';
import { dropFollowSessionKey, overlayFollowSessionKey, persistFollowSessionKey } from './session-key.js';

export function isPgUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === '23505';
}

export const COPY_FOLLOW_LIVE_INDEX = 'copy_follows_follower_leader_live_idx';

export function rethrowCopyFollowUnique(err: unknown): never {
  const constraint = typeof err === 'object' && err !== null && 'constraint_name' in err ? err.constraint_name : undefined;
  if (isPgUniqueViolation(err) && (constraint === undefined || constraint === COPY_FOLLOW_LIVE_INDEX)) {
    throw new CopyError('Already following this leader', 'trade.copy_already_following');
  }
  throw err;
}

export type AddExposureResult = { readonly ok: true; readonly newExposure: Amount } | { readonly ok: false; readonly current: Amount };

export interface StoredMirrorPlan {
  readonly fillId: string;
  readonly followId: string;
  readonly followerId: string;
  readonly leaderId: string;
  readonly marketId: string;
  readonly side: 'buy' | 'sell';
  readonly qty: Amount;
  readonly notional: Amount;
  readonly nextExposure: Amount;
}

export type ClaimMirrorFillResult =
  | { readonly status: 'duplicate'; readonly plan: StoredMirrorPlan }
  | { readonly status: 'claimed'; readonly plan: StoredMirrorPlan }
  | { readonly status: 'cap_exceeded'; readonly current: Amount }
  | { readonly status: 'drawdown_stop'; readonly peak: Amount };

export interface StoredPlacedMirror {
  readonly followId: string;
  readonly fillId: string;
  readonly orderId: string;
  readonly clientOrderId: string;
  readonly price: Amount;
}

export type RunPlaceMirrorOnceResult =
  | { readonly status: 'duplicate'; readonly record: StoredPlacedMirror }
  | { readonly status: 'claimed'; readonly record: StoredPlacedMirror };

export interface CopyFollowStore {
  runFollowExclusive<T>(followId: string, run: (lockedStore: CopyFollowStore) => Promise<T>): Promise<T>;
  saveFollow(follow: CopyFollow, exposure?: Amount): Promise<void>;
  getFollow(followId: string): Promise<CopyFollow | null>;
  deleteFollow(followId: string): Promise<void>;
  listFollows(): Promise<CopyFollow[]>;
  listCopyingFollows(now: Date, states?: readonly CopyRelationshipState[]): Promise<CopyFollow[]>;
  setCopyCursor(followId: string, cursor: CopyCursor, mode: 'forward' | 'reset'): Promise<void>;
  listFollowsByFollower(followerId: string, limit?: number): Promise<CopyFollow[]>;
  countFollowsHoldingLeader(leaderId: string, now: Date): Promise<number>;
  sumUnusedReserves(followerId: string, asset: string): Promise<Amount>;
  lockReserves(followerId: string, asset: string): Promise<void>;
  lockFollowerLeader(followerId: string, leaderId: string): Promise<void>;
  getExposure(followId: string): Promise<Amount>;
  setExposure(followId: string, amount: Amount): Promise<void>;
  addExposureIfUnderCap(followId: string, delta: Amount, maxAggregate: Amount): Promise<AddExposureResult>;
  getMirroredFill(followId: string, fillId: string): Promise<StoredMirrorPlan | null>;
  sumCopiedBuys(followId: string, scope: { readonly marketId?: string; readonly since?: Date }): Promise<Amount>;
  claimMirrorFill(input: {
    followId: string;
    fillId: string;
    maxAggregate: Amount;
    plan: Omit<StoredMirrorPlan, 'nextExposure'>;
    at?: Date;
    drawdown?: { readonly current: Amount; readonly cap: Amount };
  }): Promise<ClaimMirrorFillResult>;
  releaseRefusedMirror(followId: string, fillId: string): Promise<Amount>;
  countOpenMirrors(followId: string): Promise<number>;
  runPlaceMirrorOnce(followId: string, fillId: string, run: () => Promise<StoredPlacedMirror>): Promise<RunPlaceMirrorOnceResult>;
  getPlacedMirror(followId: string, fillId: string): Promise<StoredPlacedMirror | null>;
}

function createExclusiveQueue() {
  const tails = new Map<string, Promise<void>>();
  return async function exclusive<T>(key: string, fn: () => Promise<T> | T): Promise<T> {
    const prev = tails.get(key) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    tails.set(
      key,
      prev.then(
        () => gate,
        () => gate,
      ),
    );
    await prev.catch(() => {});
    try {
      return await fn();
    } finally {
      release();
    }
  };
}

function mirrorKey(followId: string, fillId: string): string {
  return `${followId}\0${fillId}`;
}

function reserveEnds(follow: CopyFollow): boolean {
  const state = followRelationshipState(follow);
  return state === 'STOPPING' || state === 'CLOSE_ONLY' || state === 'DETACHED';
}

export class MemoryCopyFollowStore implements CopyFollowStore {
  private readonly follows = new Map<string, CopyFollow>();
  readonly releasedReserves = new Map<string, NonNullable<CopyFollow['reserve']>>();
  private readonly exposure = new Map<string, Amount>();
  private readonly mirrored = new Map<string, StoredMirrorPlan>();
  private readonly mirroredAt = new Map<string, Date>();
  private readonly placed = new Map<string, StoredPlacedMirror>();
  private readonly orderState = new Map<string, string | null>();
  private readonly exclusive = createExclusiveQueue();

  async runFollowExclusive<T>(followId: string, run: (lockedStore: CopyFollowStore) => Promise<T>): Promise<T> {
    return this.exclusive(`follow:${followId}`, () => run(this));
  }

  async saveFollow(follow: CopyFollow, exposure: Amount = 0n): Promise<void> {
    for (const existing of this.follows.values()) {
      if (
        existing.followerId === follow.followerId &&
        existing.leaderId === follow.leaderId &&
        existing.followId !== follow.followId &&
        copyFollowHoldsLeader(existing) &&
        copyFollowHoldsLeader(follow)
      ) {
        throw new CopyError('Already following this leader', 'trade.copy_already_following');
      }
    }
    const held = this.follows.get(follow.followId)?.reserve ?? follow.reserve;
    const reserve = held && held.releasedAt === null && reserveEnds(follow) ? { ...held, releasedAt: new Date() } : held;
    const copyCursor = this.follows.get(follow.followId)?.copyCursor;
    const { copyCursor: _ignored, ...saved } = follow;
    this.follows.set(follow.followId, { ...saved, ...(reserve ? { reserve } : {}), ...(copyCursor ? { copyCursor } : {}) });
    persistFollowSessionKey(follow);
    if (!this.exposure.has(follow.followId)) {
      this.exposure.set(follow.followId, exposure);
    }
  }

  async getFollow(followId: string): Promise<CopyFollow | null> {
    const follow = this.follows.get(followId);
    return follow ? overlayFollowSessionKey(follow) : null;
  }

  async deleteFollow(followId: string): Promise<void> {
    const reserve = this.follows.get(followId)?.reserve;
    if (reserve) this.releasedReserves.set(copyReserveKey(followId), { ...reserve, releasedAt: reserve.releasedAt ?? new Date() });
    this.follows.delete(followId);
    dropFollowSessionKey(followId);
    this.exposure.delete(followId);
    for (const map of [this.mirrored, this.placed]) {
      for (const key of [...map.keys()]) if (key.startsWith(`${followId}\0`)) map.delete(key);
    }
  }

  async listFollows(): Promise<CopyFollow[]> {
    return [...this.follows.values()].map(overlayFollowSessionKey);
  }

  async listCopyingFollows(now: Date, states: readonly CopyRelationshipState[] = ['ACTIVE']): Promise<CopyFollow[]> {
    return (await this.listFollows()).filter((f) => isCopying(f, now, states));
  }

  async setCopyCursor(followId: string, cursor: CopyCursor, mode: 'forward' | 'reset'): Promise<void> {
    const follow = this.follows.get(followId);
    if (!follow) return;
    if (mode === 'forward' && follow.copyCursor && compareCopyCursor(cursor, follow.copyCursor) <= 0) return;
    this.follows.set(followId, { ...follow, copyCursor: cursor });
  }

  async listFollowsByFollower(followerId: string, limit?: number): Promise<CopyFollow[]> {
    const rows = [...this.follows.values()].filter((f) => f.followerId === followerId).map(overlayFollowSessionKey);
    return limit === undefined ? rows : rows.slice(0, limit);
  }

  async sumUnusedReserves(followerId: string, asset: string): Promise<Amount> {
    const now = Date.now();
    let total = 0n;
    for (const follow of this.follows.values()) {
      const r = follow.reserve;
      if (follow.followerId !== followerId || r?.asset !== asset || r.releasedAt !== null) continue;
      if (reserveEnds(follow) || follow.envelope.expiresAt.getTime() <= now) continue;
      const unused = r.amount - (this.exposure.get(follow.followId) ?? 0n);
      if (unused > 0n) total += unused;
    }
    return total;
  }

  async lockReserves(): Promise<void> {}

  async lockFollowerLeader(): Promise<void> {}

  async countFollowsHoldingLeader(leaderId: string, now: Date): Promise<number> {
    let n = 0;
    for (const follow of this.follows.values()) {
      if (follow.leaderId === leaderId && copyFollowHoldsLeader(follow) && follow.envelope.expiresAt > now) n += 1;
    }
    return n;
  }

  async getExposure(followId: string): Promise<Amount> {
    return this.exposure.get(followId) ?? 0n;
  }

  async setExposure(followId: string, amount: Amount): Promise<void> {
    this.exposure.set(followId, amount);
  }

  async addExposureIfUnderCap(followId: string, delta: Amount, maxAggregate: Amount): Promise<AddExposureResult> {
    return this.exclusive(`exp:${followId}`, () => {
      const current = this.exposure.get(followId) ?? 0n;
      const next = current + delta;
      if (delta < 0n || next > maxAggregate) return { ok: false as const, current };
      this.exposure.set(followId, next);
      return { ok: true as const, newExposure: next };
    });
  }

  async getMirroredFill(followId: string, fillId: string): Promise<StoredMirrorPlan | null> {
    return this.mirrored.get(mirrorKey(followId, canonicalizeCopyFillId(fillId))) ?? null;
  }

  async sumCopiedBuys(followId: string, scope: { readonly marketId?: string; readonly since?: Date }): Promise<Amount> {
    let total = 0n;
    for (const [key, plan] of this.mirrored) {
      if (plan.followId !== followId || plan.side !== 'buy') continue;
      if (scope.marketId !== undefined && plan.marketId !== scope.marketId) continue;
      if (scope.since !== undefined && (this.mirroredAt.get(key)?.getTime() ?? 0) < scope.since.getTime()) continue;
      total += plan.notional;
    }
    return total;
  }

  async claimMirrorFill(input: {
    followId: string;
    fillId: string;
    maxAggregate: Amount;
    plan: Omit<StoredMirrorPlan, 'nextExposure'>;
    at?: Date;
    drawdown?: { readonly current: Amount; readonly cap: Amount };
  }): Promise<ClaimMirrorFillResult> {
    const fillId = canonicalizeCopyFillId(input.fillId);
    return this.exclusive(`exp:${input.followId}`, () => {
      const key = mirrorKey(input.followId, fillId);
      const existing = this.mirrored.get(key);
      if (existing) {
        return { status: 'duplicate' as const, plan: existing };
      }

      const current = this.exposure.get(input.followId) ?? 0n;
      const nextExposure = current + input.plan.notional;
      if (input.plan.notional < 0n || nextExposure > input.maxAggregate) return { status: 'cap_exceeded' as const, current };

      const follow = this.follows.get(input.followId);
      let nextPeak: Amount | null = null;
      if (input.drawdown && follow) {
        const decision = drawdownDecision(follow.peakResult ?? null, input.drawdown.current, input.drawdown.cap);
        if (decision.stop) {
          return { status: 'drawdown_stop' as const, peak: follow.peakResult ?? decision.peak };
        }
        nextPeak = decision.peak;
      }

      const plan: StoredMirrorPlan = { ...input.plan, fillId, nextExposure };
      this.exposure.set(input.followId, nextExposure);
      this.mirrored.set(key, plan);
      this.mirroredAt.set(key, input.at ?? new Date());
      if (follow && nextPeak !== null) {
        this.follows.set(input.followId, { ...follow, peakResult: nextPeak });
      }
      return { status: 'claimed' as const, plan };
    });
  }

  async releaseRefusedMirror(followId: string, fillId: string): Promise<Amount> {
    const key = mirrorKey(followId, canonicalizeCopyFillId(fillId));
    return this.exclusive(`exp:${followId}`, () => {
      const plan = this.mirrored.get(key);
      if (!plan || this.placed.has(key)) return 0n;
      this.mirrored.delete(key);
      this.mirroredAt.delete(key);
      this.exposure.set(followId, (this.exposure.get(followId) ?? 0n) - plan.notional);
      return plan.notional;
    });
  }

  noteMirrorOrderState(orderId: string, status: string | null): void {
    this.orderState.set(orderId, status);
  }

  async countOpenMirrors(followId: string): Promise<number> {
    let open = 0;
    for (const [key, placed] of this.placed) {
      if (!key.startsWith(`${followId}\0`)) continue;
      const status = this.orderState.has(placed.orderId) ? this.orderState.get(placed.orderId) : undefined;
      if (mirrorOccupiesConcurrencySlot(status)) open += 1;
    }
    return open;
  }

  async runPlaceMirrorOnce(followId: string, fillId: string, run: () => Promise<StoredPlacedMirror>): Promise<RunPlaceMirrorOnceResult> {
    const id = canonicalizeCopyFillId(fillId);
    return this.exclusive(`place:${followId}`, async () => {
      const key = mirrorKey(followId, id);
      const existing = this.placed.get(key);
      if (existing) {
        return { status: 'duplicate' as const, record: existing };
      }
      const record = await run();
      this.placed.set(key, record);
      return { status: 'claimed' as const, record };
    });
  }

  async getPlacedMirror(followId: string, fillId: string): Promise<StoredPlacedMirror | null> {
    return this.placed.get(mirrorKey(followId, canonicalizeCopyFillId(fillId))) ?? null;
  }
}

function compareCopyCursor(a: CopyCursor, b: CopyCursor): number {
  const byTime = a.at.getTime() - b.at.getTime();
  if (byTime !== 0) return byTime;
  const x = a.fillId ?? '';
  const y = b.fillId ?? '';
  return x < y ? -1 : x > y ? 1 : 0;
}

function isCopying(follow: CopyFollow, now: Date, states: readonly CopyRelationshipState[] = ['ACTIVE']): boolean {
  return (
    follow.placeGrant !== undefined &&
    Boolean(follow.sessionKeyHash) &&
    follow.sessionKeyRevoked !== true &&
    states.includes(followRelationshipState(follow)) &&
    follow.envelope.expiresAt.getTime() > now.getTime() &&
    follow.copyCursor !== undefined
  );
}

type FollowRow = {
  follow_id: string;
  follower_id: string;
  leader_id: string;
  region: string;
  permitted_markets: unknown;
  max_notional_per_order: string;
  max_aggregate_exposure: string;
  max_loss: string | null;
  max_slippage_bps: number | string | null;
  max_concurrent: number | string | null;
  max_drawdown: string | null;
  peak_result: string | null;
  expires_at: Date;
  fee_share_killed: boolean;
  relationship_state?: string | null;
  exposure: string;
  created_at: Date;
  fixed_order_size?: string | null;
  copy_rules?: unknown;
  place_grant?: unknown;
  session_key_hash?: string | null;
  session_key_prefix?: string | null;
  session_key_revoked?: boolean | null;
  copy_cursor_at?: Date | string | null;
  copy_cursor_fill?: string | null;
  reserve?: { asset: string; amount: string; heldAt: string | Date; releasedAt: string | Date | null } | null;
};

type MirroredFillRow = {
  fill_id: string;
  follow_id: string;
  follower_id: string;
  leader_id: string;
  market_id: string;
  side: string;
  qty: string;
  notional: string;
  next_exposure: string;
};

export function marketsFromJson(raw: unknown): string[] {
  let value = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(value)) return [];
  return value.map((m) => String(m));
}

type CopyRulesJson = {
  sizingMode?: string;
  smartSync?: { followerTotal: string; leaderEquity: string };
  maxPerMarket?: string;
  maxPerDay?: string;
};

function copyRulesToJson(envelope: CopyEnvelope): CopyRulesJson {
  return {
    ...(envelope.sizingMode ? { sizingMode: envelope.sizingMode } : {}),
    ...(envelope.smartSync
      ? {
          smartSync: {
            followerTotal: formatAmount(envelope.smartSync.followerTotal),
            leaderEquity: formatAmount(envelope.smartSync.leaderEquity),
          },
        }
      : {}),
    ...(envelope.maxPerMarket !== undefined ? { maxPerMarket: formatAmount(envelope.maxPerMarket) } : {}),
    ...(envelope.maxPerDay !== undefined ? { maxPerDay: formatAmount(envelope.maxPerDay) } : {}),
  };
}

function copyRulesFromJson(raw: unknown): Partial<CopyEnvelope> {
  let value = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return {};
    }
  }
  if (!value || typeof value !== 'object') return {};
  const rules = value as CopyRulesJson;
  return {
    ...(rules.sizingMode === 'smart_sync' || rules.sizingMode === 'fixed_amount' ? { sizingMode: rules.sizingMode } : {}),
    ...(rules.smartSync
      ? {
          smartSync: { followerTotal: parseAmount(rules.smartSync.followerTotal), leaderEquity: parseAmount(rules.smartSync.leaderEquity) },
        }
      : {}),
    ...(rules.maxPerMarket ? { maxPerMarket: parseAmount(rules.maxPerMarket) } : {}),
    ...(rules.maxPerDay ? { maxPerDay: parseAmount(rules.maxPerDay) } : {}),
  };
}

function rowToFollow(row: FollowRow): CopyFollow {
  return {
    followId: row.follow_id,
    followerId: row.follower_id,
    leaderId: row.leader_id,
    region: row.region,
    envelope: {
      permittedMarkets: marketsFromJson(row.permitted_markets),
      maxNotionalPerOrder: parseAmount(String(row.max_notional_per_order)),
      maxAggregateExposure: parseAmount(String(row.max_aggregate_exposure)),
      expiresAt: row.expires_at instanceof Date ? row.expires_at : new Date(row.expires_at),
      ...(row.max_loss ? { maxLoss: parseAmount(String(row.max_loss)) } : {}),
      ...(row.max_slippage_bps != null && row.max_slippage_bps !== '' ? { maxSlippageBps: Number(row.max_slippage_bps) } : {}),
      ...(row.max_concurrent != null && row.max_concurrent !== '' ? { maxConcurrent: Number(row.max_concurrent) } : {}),
      ...(row.max_drawdown ? { maxDrawdown: parseAmount(String(row.max_drawdown)) } : {}),
      ...(row.fixed_order_size ? { fixedOrderSize: parseAmount(String(row.fixed_order_size)) } : {}),
      ...copyRulesFromJson(row.copy_rules),
    },
    ...(row.reserve
      ? {
          reserve: {
            asset: row.reserve.asset,
            amount: parseAmount(String(row.reserve.amount)),
            heldAt: new Date(row.reserve.heldAt),
            releasedAt: row.reserve.releasedAt === null ? null : new Date(row.reserve.releasedAt),
          },
        }
      : {}),
    ...(parseAlgoPlaceGrant(row.place_grant) ? { placeGrant: parseAlgoPlaceGrant(row.place_grant)! } : {}),
    ...(row.session_key_hash
      ? {
          sessionKeyHash: row.session_key_hash,
          sessionKeyPrefix: row.session_key_prefix ?? null,
          sessionKeyRevoked: row.session_key_revoked === true,
        }
      : {}),
    ...(row.copy_cursor_at ? { copyCursor: { at: new Date(row.copy_cursor_at), fillId: row.copy_cursor_fill ?? null } } : {}),
    createdAt: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
    feeShareKilled: row.fee_share_killed,
    relationshipState: parseCopyRelationshipState(row.relationship_state),
    ...(row.peak_result != null && row.peak_result !== '' ? { peakResult: parseAmount(String(row.peak_result)) } : {}),
  };
}

function followFromRow(row: FollowRow): CopyFollow {
  return overlayFollowSessionKey(rowToFollow(row));
}

function rowToMirrored(row: MirroredFillRow): StoredMirrorPlan {
  const side = row.side === 'sell' ? 'sell' : 'buy';
  return {
    fillId: row.fill_id,
    followId: row.follow_id,
    followerId: row.follower_id,
    leaderId: row.leader_id,
    marketId: row.market_id,
    side,
    qty: parseAmount(String(row.qty)),
    notional: parseAmount(String(row.notional)),
    nextExposure: parseAmount(String(row.next_exposure)),
  };
}

const ReleasedPlanRow = z.object({ notional: z.string() });

async function holdAdvisoryLock<T>(connection: ReservedSql, key: string, run: () => Promise<T>): Promise<T> {
  let locked = false;
  try {
    await connection`SELECT pg_advisory_lock(hashtext(${key}))`;
    locked = true;
    return await run();
  } finally {
    try {
      if (locked) {
        await connection`SELECT pg_advisory_unlock(hashtext(${key}))`;
      }
    } finally {
      connection.release();
    }
  }
}

export class SqlCopyFollowStore implements CopyFollowStore {
  constructor(
    private readonly sql: Sql,
    private readonly lockedFollowId?: string,
  ) {}

  private async withSessionTxn<T>(run: (sql: Queryable) => Promise<T>): Promise<T> {
    const begin = (this.sql as { begin?: Sql['begin'] }).begin;
    if (typeof begin === 'function') {
      return (await begin(async (tx) => run(tx))) as T;
    }
    try {
      await this.sql.unsafe('BEGIN');
      const result = await run(this.sql);
      await this.sql.unsafe('COMMIT');
      return result;
    } catch (err) {
      try {
        await this.sql.unsafe('ROLLBACK');
      } catch {}
      throw err;
    }
  }

  private async withAdvisoryLock<T>(key: string, run: () => Promise<T>, onThisConnection = false): Promise<T> {
    if (onThisConnection || typeof this.sql.reserve !== 'function') {
      await this.sql`SELECT pg_advisory_lock(hashtext(${key}))`;
      try {
        return await run();
      } finally {
        await this.sql`SELECT pg_advisory_unlock(hashtext(${key}))`;
      }
    }
    return holdAdvisoryLock(await this.sql.reserve(), key, run);
  }

  async runFollowExclusive<T>(followId: string, run: (lockedStore: CopyFollowStore) => Promise<T>): Promise<T> {
    const connection = await this.sql.reserve();
    return holdAdvisoryLock(connection, `copy-follow:${followId}`, () => run(new SqlCopyFollowStore(connection, followId)));
  }

  async saveFollow(follow: CopyFollow, exposure: Amount = 0n): Promise<void> {
    const markets = JSON.stringify([...follow.envelope.permittedMarkets]);
    let inserted = false;
    try {
      const [row] = await this.sql<Array<{ inserted: boolean }>>`
      INSERT INTO copy_follows (
        follow_id, follower_id, leader_id, region, permitted_markets,
        max_notional_per_order, max_aggregate_exposure, max_loss,
        max_slippage_bps, max_concurrent, max_drawdown, expires_at,
        fee_share_killed, relationship_state, exposure, created_at, updated_at, fixed_order_size, place_grant,
        session_key_hash, session_key_prefix, session_key_revoked, copy_rules
      ) VALUES (
        ${follow.followId},
        ${follow.followerId},
        ${follow.leaderId},
        ${follow.region},
        ${markets}::text::jsonb,
        ${formatAmount(follow.envelope.maxNotionalPerOrder)},
        ${formatAmount(follow.envelope.maxAggregateExposure)},
        ${follow.envelope.maxLoss !== undefined ? formatAmount(follow.envelope.maxLoss) : null},
        ${follow.envelope.maxSlippageBps ?? null},
        ${follow.envelope.maxConcurrent ?? null},
        ${follow.envelope.maxDrawdown !== undefined ? formatAmount(follow.envelope.maxDrawdown) : null},
        ${follow.envelope.expiresAt},
        ${follow.feeShareKilled},
        ${followRelationshipState(follow)},
        ${formatAmount(exposure)},
        ${follow.createdAt},
        now(),
        ${follow.envelope.fixedOrderSize !== undefined ? formatAmount(follow.envelope.fixedOrderSize) : null},
        ${follow.placeGrant ? this.sql.json(follow.placeGrant as never) : null},
        ${follow.sessionKeyHash ?? null},
        ${follow.sessionKeyPrefix ?? null},
        ${follow.sessionKeyRevoked === true},
        ${this.sql.json(copyRulesToJson(follow.envelope) as never)}
      )
      ON CONFLICT (follow_id) DO UPDATE SET
        fee_share_killed = EXCLUDED.fee_share_killed,
        relationship_state = EXCLUDED.relationship_state,
        permitted_markets = EXCLUDED.permitted_markets,
        max_notional_per_order = EXCLUDED.max_notional_per_order,
        max_aggregate_exposure = EXCLUDED.max_aggregate_exposure,
        max_loss = EXCLUDED.max_loss,
        max_slippage_bps = EXCLUDED.max_slippage_bps,
        max_concurrent = EXCLUDED.max_concurrent,
        max_drawdown = EXCLUDED.max_drawdown,
        expires_at = EXCLUDED.expires_at,
        region = EXCLUDED.region,
        fixed_order_size = EXCLUDED.fixed_order_size,
        copy_rules = EXCLUDED.copy_rules,
        place_grant = EXCLUDED.place_grant,
        session_key_hash = EXCLUDED.session_key_hash,
        session_key_prefix = EXCLUDED.session_key_prefix,
        session_key_revoked = EXCLUDED.session_key_revoked,
        updated_at = now()
      RETURNING (xmax = 0) AS inserted
    `;
      inserted = row?.inserted === true;
    } catch (err) {
      rethrowCopyFollowUnique(err);
    }
    await this.writeReserve(follow, inserted);
    persistFollowSessionKey(follow);
  }

  private async writeReserve(follow: CopyFollow, newFollowRow: boolean): Promise<void> {
    if (follow.reserve) {
      await this.sql`
        INSERT INTO copy_follow_reserves (reserve_key, follow_id, follower_id, asset, amount, held_at)
        VALUES (${copyReserveKey(follow.followId)}, ${follow.followId}, ${follow.followerId}, ${follow.reserve.asset},
                ${formatAmount(follow.reserve.amount)}, ${follow.reserve.heldAt})
        ON CONFLICT (reserve_key) DO UPDATE SET
          asset = EXCLUDED.asset, amount = EXCLUDED.amount, held_at = EXCLUDED.held_at, released_at = NULL
        WHERE copy_follow_reserves.released_at IS NOT NULL AND ${newFollowRow}
      `;
    }
    if (reserveEnds(follow)) await this.releaseReserve(follow.followId);
  }

  private async releaseReserve(followId: string): Promise<void> {
    await this.sql`
      UPDATE copy_follow_reserves SET released_at = now()
       WHERE follow_id = ${followId} AND released_at IS NULL
    `;
  }

  private followColumns() {
    return this
      .sql`follow_id, follower_id, leader_id, region, permitted_markets, max_notional_per_order::text, max_aggregate_exposure::text,
      max_loss::text, max_slippage_bps, max_concurrent, max_drawdown::text,
      peak_result::text, expires_at, fee_share_killed, relationship_state,
      exposure::text, created_at, fixed_order_size::text, place_grant, copy_rules,
      session_key_hash, session_key_prefix, session_key_revoked, copy_cursor_at, copy_cursor_fill,
      (SELECT json_build_object('asset', r.asset, 'amount', r.amount::text, 'heldAt', r.held_at, 'releasedAt', r.released_at)
         FROM copy_follow_reserves r WHERE r.follow_id = copy_follows.follow_id) AS reserve`;
  }

  async sumUnusedReserves(followerId: string, asset: string): Promise<Amount> {
    const [row] = await this.sql<Array<{ total: string | null }>>`
      SELECT sum(greatest(r.amount - f.exposure, 0))::text AS total
        FROM copy_follow_reserves r
        JOIN copy_follows f ON f.follow_id = r.follow_id
       WHERE r.follower_id = ${followerId} AND r.asset = ${asset} AND r.released_at IS NULL
         AND coalesce(f.relationship_state, 'ACTIVE') NOT IN ('STOPPING', 'CLOSE_ONLY', 'DETACHED')
         AND f.expires_at > now()
    `;
    return row?.total ? parseAmount(row.total) : 0n;
  }

  async lockReserves(followerId: string, asset: string): Promise<void> {
    await this.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`copy.reserve:${followerId}:${asset}`}, 0))`;
  }

  async lockFollowerLeader(followerId: string, leaderId: string): Promise<void> {
    await this.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`copy.follow-live:${followerId}:${leaderId}`}, 0))`;
  }

  async getFollow(followId: string): Promise<CopyFollow | null> {
    const [row] = await this.sql<FollowRow[]>`
      SELECT ${this.followColumns()}
        FROM copy_follows
       WHERE follow_id = ${followId}
       LIMIT 1
    `;
    return row ? followFromRow(row) : null;
  }

  async deleteFollow(followId: string): Promise<void> {
    await this.sql`DELETE FROM copy_mirrored_fills WHERE follow_id = ${followId}`;
    await this.sql`DELETE FROM copy_placed_mirrors WHERE follow_id = ${followId}`;
    await this.sql`DELETE FROM copy_follows WHERE follow_id = ${followId}`;
    await this.releaseReserve(followId);
    dropFollowSessionKey(followId);
  }

  async listFollows(): Promise<CopyFollow[]> {
    const rows = await this.sql<FollowRow[]>`SELECT ${this.followColumns()} FROM copy_follows`;
    return rows.map(followFromRow);
  }

  async listCopyingFollows(now: Date, states: readonly CopyRelationshipState[] = ['ACTIVE']): Promise<CopyFollow[]> {
    const rows = await this.sql<FollowRow[]>`
      SELECT ${this.followColumns()}
        FROM copy_follows
       WHERE place_grant IS NOT NULL AND session_key_hash IS NOT NULL AND NOT session_key_revoked
         AND coalesce(relationship_state, 'ACTIVE') IN ${this.sql([...states])} AND expires_at > ${now} AND copy_cursor_at IS NOT NULL
    `;
    return rows.map(followFromRow).filter((f) => isCopying(f, now, states));
  }

  async setCopyCursor(followId: string, cursor: CopyCursor, mode: 'forward' | 'reset'): Promise<void> {
    const fill = cursor.fillId ?? '';
    await this.sql`
      UPDATE copy_follows SET copy_cursor_at = ${cursor.at}, copy_cursor_fill = ${cursor.fillId}
       WHERE follow_id = ${followId}
         AND (${mode === 'reset'} OR copy_cursor_at IS NULL
              OR (copy_cursor_at, coalesce(copy_cursor_fill, '')) < (${cursor.at}::timestamptz, ${fill}::text))
    `;
  }

  async listFollowsByFollower(followerId: string, limit?: number): Promise<CopyFollow[]> {
    const rows = await this.sql<FollowRow[]>`
      SELECT ${this.followColumns()}
        FROM copy_follows
       WHERE follower_id = ${followerId}
       ${limit === undefined ? this.sql`` : this.sql`LIMIT ${limit}`}
    `;
    return rows.map(followFromRow);
  }

  async countFollowsHoldingLeader(leaderId: string, now: Date): Promise<number> {
    const [row] = await this.sql<Array<{ n: number }>>`
      SELECT count(*)::int AS n
        FROM trade.copy_follows
       WHERE leader_id = ${leaderId}
         AND relationship_state IN ${this.sql([...STATES_HOLDING_LEADER])}
         AND expires_at > ${now}
    `;
    return row?.n ?? 0;
  }

  async getExposure(followId: string): Promise<Amount> {
    const [row] = await this.sql<Array<{ exposure: string }>>`
      SELECT exposure::text FROM copy_follows WHERE follow_id = ${followId} LIMIT 1
    `;
    if (!row) return 0n;
    return parseAmount(String(row.exposure));
  }

  async setExposure(followId: string, amount: Amount): Promise<void> {
    await this.sql`
      UPDATE copy_follows
         SET exposure = ${formatAmount(amount)}, updated_at = now()
       WHERE follow_id = ${followId}
    `;
  }

  async addExposureIfUnderCap(followId: string, delta: Amount, maxAggregate: Amount): Promise<AddExposureResult> {
    if (delta < 0n) {
      const current = await this.getExposure(followId);
      return { ok: false, current };
    }
    const deltaStr = formatAmount(delta);
    const maxStr = formatAmount(maxAggregate);
    const [row] = await this.sql<Array<{ exposure: string }>>`
      UPDATE copy_follows
         SET exposure = exposure + ${deltaStr}::numeric,
             updated_at = now()
       WHERE follow_id = ${followId}
         AND exposure + ${deltaStr}::numeric <= ${maxStr}::numeric
      RETURNING exposure::text
    `;
    if (row) {
      return { ok: true, newExposure: parseAmount(String(row.exposure)) };
    }
    return { ok: false, current: await this.getExposure(followId) };
  }

  async getMirroredFill(followId: string, fillId: string): Promise<StoredMirrorPlan | null> {
    const id = canonicalizeCopyFillId(fillId);
    const [row] = await this.sql<MirroredFillRow[]>`
      SELECT fill_id, follow_id, follower_id, leader_id, market_id, side,
             qty::text, notional::text, next_exposure::text
        FROM copy_mirrored_fills
       WHERE follow_id = ${followId} AND fill_id = ${id}
       LIMIT 1
    `;
    return row ? rowToMirrored(row) : null;
  }

  async sumCopiedBuys(followId: string, scope: { readonly marketId?: string; readonly since?: Date }): Promise<Amount> {
    const [row] = await this.sql<Array<{ total: string | null }>>`
      SELECT sum(notional)::text AS total
        FROM copy_mirrored_fills
       WHERE follow_id = ${followId} AND side = 'buy'
         AND (${scope.marketId ?? null}::text IS NULL OR market_id = ${scope.marketId ?? null})
         AND (${scope.since ?? null}::timestamptz IS NULL OR created_at >= ${scope.since ?? null})
    `;
    return row?.total ? parseAmount(row.total) : 0n;
  }

  async claimMirrorFill(input: {
    followId: string;
    fillId: string;
    maxAggregate: Amount;
    plan: Omit<StoredMirrorPlan, 'nextExposure'>;
    at?: Date;
    drawdown?: { readonly current: Amount; readonly cap: Amount };
  }): Promise<ClaimMirrorFillResult> {
    if (input.plan.notional < 0n) {
      return { status: 'cap_exceeded', current: await this.getExposure(input.followId) };
    }
    const fillId = canonicalizeCopyFillId(input.fillId);
    const notionalStr = formatAmount(input.plan.notional);
    const maxStr = formatAmount(input.maxAggregate);

    return await this.withSessionTxn(async (tx) => {
      const [followRow] = await tx<Array<{ exposure: string; peak_result: string | null }>>`
        SELECT exposure::text, peak_result::text AS peak_result
          FROM copy_follows
         WHERE follow_id = ${input.followId}
         FOR UPDATE
      `;
      if (!followRow) {
        return { status: 'cap_exceeded' as const, current: 0n };
      }

      const [existing] = await tx<MirroredFillRow[]>`
        SELECT fill_id, follow_id, follower_id, leader_id, market_id, side,
               qty::text, notional::text, next_exposure::text
          FROM copy_mirrored_fills
         WHERE follow_id = ${input.followId} AND fill_id = ${fillId}
         LIMIT 1
      `;
      if (existing) {
        return { status: 'duplicate' as const, plan: rowToMirrored(existing) };
      }

      const storedPeak = followRow.peak_result != null && followRow.peak_result !== '' ? parseAmount(String(followRow.peak_result)) : null;
      let nextPeak: Amount | null = null;
      if (input.drawdown) {
        const decision = drawdownDecision(storedPeak, input.drawdown.current, input.drawdown.cap);
        if (decision.stop) {
          return { status: 'drawdown_stop' as const, peak: storedPeak ?? decision.peak };
        }
        nextPeak = decision.peak;
      }

      const current = parseAmount(String(followRow.exposure));
      const nextExposure = current + input.plan.notional;
      if (nextExposure > input.maxAggregate) {
        return { status: 'cap_exceeded' as const, current };
      }

      await tx`
        UPDATE copy_follows
           SET exposure = ${formatAmount(nextExposure)},
               peak_result = CASE WHEN ${nextPeak === null} THEN peak_result ELSE ${nextPeak === null ? null : formatAmount(nextPeak)}::numeric END,
               updated_at = now()
         WHERE follow_id = ${input.followId}
           AND exposure + ${notionalStr}::numeric <= ${maxStr}::numeric
      `;

      const plan: StoredMirrorPlan = { ...input.plan, fillId, nextExposure };
      await tx`
        INSERT INTO copy_mirrored_fills (
          follow_id, fill_id, follower_id, leader_id, market_id, side,
          qty, notional, next_exposure, created_at
        ) VALUES (
          ${plan.followId},
          ${plan.fillId},
          ${plan.followerId},
          ${plan.leaderId},
          ${plan.marketId},
          ${plan.side},
          ${formatAmount(plan.qty)},
          ${formatAmount(plan.notional)},
          ${formatAmount(plan.nextExposure)},
          coalesce(${input.at ?? null}::timestamptz, now())
        )
      `;
      return { status: 'claimed' as const, plan };
    });
  }

  async releaseRefusedMirror(followId: string, fillId: string): Promise<Amount> {
    const id = canonicalizeCopyFillId(fillId);
    return await this.withSessionTxn(async (tx) => {
      await tx`SELECT 1 FROM copy_follows WHERE follow_id = ${followId} FOR UPDATE`;
      const released = ReleasedPlanRow.array().parse(
        await tx`
        DELETE FROM copy_mirrored_fills mf
         WHERE mf.follow_id = ${followId} AND mf.fill_id = ${id}
           AND NOT EXISTS (SELECT 1 FROM copy_placed_mirrors p WHERE p.follow_id = ${followId} AND p.fill_id = ${id})
        RETURNING mf.notional::text AS notional
      `,
      );
      const row = released[0];
      if (!row) return 0n;
      const notional = parseAmount(String(row.notional));
      await tx`
        UPDATE copy_follows
           SET exposure = exposure - ${formatAmount(notional)}::numeric, updated_at = now()
         WHERE follow_id = ${followId}
      `;
      return notional;
    });
  }

  async countOpenMirrors(followId: string): Promise<number> {
    const rows = await this.sql<Array<{ status: string | null }>>`
      SELECT o.status::text AS status
        FROM copy_placed_mirrors p
        LEFT JOIN trade.orders o ON o.id::text = p.order_id
       WHERE p.follow_id = ${followId}
    `;
    let open = 0;
    for (const row of rows) {
      if (mirrorOccupiesConcurrencySlot(row.status)) open += 1;
    }
    return open;
  }

  async getPlacedMirror(followId: string, fillId: string): Promise<StoredPlacedMirror | null> {
    const id = canonicalizeCopyFillId(fillId);
    const [row] = await this.sql<PlacedMirrorRow[]>`
      SELECT follow_id, fill_id, order_id, client_order_id, price::text
        FROM copy_placed_mirrors
       WHERE follow_id = ${followId} AND fill_id = ${id}
       LIMIT 1
    `;
    return row ? rowToPlacedMirror(row) : null;
  }

  async runPlaceMirrorOnce(followId: string, fillId: string, run: () => Promise<StoredPlacedMirror>): Promise<RunPlaceMirrorOnceResult> {
    const id = canonicalizeCopyFillId(fillId);
    const placeOnce = async () => {
      const existing = await this.getPlacedMirror(followId, id);
      if (existing) {
        return { status: 'duplicate' as const, record: existing };
      }
      const record = await run();
      try {
        await this.sql`
          INSERT INTO copy_placed_mirrors (
            follow_id, fill_id, order_id, client_order_id, price, created_at
          ) VALUES (
            ${record.followId},
            ${canonicalizeCopyFillId(record.fillId)},
            ${record.orderId},
            ${record.clientOrderId},
            ${formatAmount(record.price)},
            now()
          )
        `;
      } catch (err) {
        if (isPgUniqueViolation(err)) {
          const saved = await this.getPlacedMirror(followId, id);
          if (saved) {
            return { status: 'duplicate' as const, record: saved };
          }
        }
        throw err;
      }
      return { status: 'claimed' as const, record };
    };
    return this.withAdvisoryLock(`copy-place:${followId}`, placeOnce);
  }
}

type PlacedMirrorRow = {
  follow_id: string;
  fill_id: string;
  order_id: string;
  client_order_id: string;
  price: string;
};

function rowToPlacedMirror(row: PlacedMirrorRow): StoredPlacedMirror {
  return {
    followId: row.follow_id,
    fillId: row.fill_id,
    orderId: row.order_id,
    clientOrderId: row.client_order_id,
    price: parseAmount(String(row.price)),
  };
}
