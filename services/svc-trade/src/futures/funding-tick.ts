/**
 * Funding settlement tick (trade.futures residual).
 *
 * JOB SHAPE (not a wall-clock cron): one callable tick that:
 *  1. asks an external FundingRateSource for the period rate (never invents)
 *  2. loads open positions for the market
 *  3. plans legs via planFundingSettlement (rate frozen per periodId on first sight)
 *  4. posts ledger recipes + records period settled (idempotent)
 *
 * Out of scope: rate oracle, 8h scheduler host, mark price, insurance.
 * Wire a real rate source + setInterval/cron in ops when ready — this file
 * only proves the tick cannot invent money.
 */
import type { Amount } from '@intafaced/ledger-client';
import type { RecipePoster } from '@intafaced/ledger-client/post-recipe';
import { POST_IN_FLIGHT_BOUND_SECONDS, formatAmount, parseAmount, refusedWith } from '@intafaced/ledger-client';
import {
  planFundingSettlementWithShortfalls,
  summarizeFundingPlan,
  type FundingOpenPosition,
  type FundingLeg,
} from './funding-settlement.js';
import { assertFundingRateWithinBound } from './funding-rate-bound.js';

/**
 * Wire shape stored in `funding_period_membership.member_snapshots`.
 * Amounts are decimal strings — never JSON numbers (18 dp).
 */
export interface FundingMemberSnapshot {
  readonly positionId: string;
  readonly userId: string;
  readonly side: 'long' | 'short';
  readonly size: string;
  readonly entryPrice: string;
  readonly marginAsset: string;
  /** Payer's available collateral pot at freeze time (decimal string; absent on pre-cap rows). */
  readonly margin?: string;
}

export function snapshotFundingMembers(positions: readonly FundingOpenPosition[]): FundingMemberSnapshot[] {
  return positions.map((p) => ({
    positionId: p.positionId,
    userId: p.userId,
    side: p.side,
    size: formatAmount(p.size),
    entryPrice: formatAmount(p.entryPrice),
    marginAsset: p.marginAsset,
    ...(p.margin !== undefined ? { margin: formatAmount(p.margin) } : {}),
  }));
}

export function positionsFromFundingSnapshots(snaps: readonly FundingMemberSnapshot[]): FundingOpenPosition[] {
  return snaps.map((s) => ({
    positionId: s.positionId,
    userId: s.userId,
    side: s.side,
    size: parseAmount(s.size),
    entryPrice: parseAmount(s.entryPrice),
    marginAsset: s.marginAsset,
    ...(s.margin !== undefined ? { margin: parseAmount(s.margin) } : {}),
  }));
}

/** External period rate. Null / refuse → tick skips; never synthesize a rate. */
export interface FundingRateQuote {
  /** Absolute period rate as decimal string (e.g. "0.0001"). */
  rate: string;
  /** Unique period id, e.g. marketId + ISO period start. */
  periodId: string;
  marketId: string;
}

export interface FundingRateSource {
  /**
   * Return the rate for this market/period window, or null if no rate is
   * available (oracle down, market not funding-enabled, period already unknown).
   * Implementations MUST NOT invent a placeholder rate.
   */
  quote(input: { marketId: string; at: Date }): Promise<FundingRateQuote | null>;
}

export interface FundingPositionLoader {
  /** Open futures positions for one market (any user). */
  listOpenForMarket(marketId: string): Promise<readonly FundingOpenPosition[]>;
}

/**
 * Period ledger — prevents double-settling the same periodId.
 *
 * ADR done bar §5: skips are **recorded** and distinguishable from zero-rate
 * periods. Zero-rate / one-sided books use `markSettled` with `legCount: 0`
 * (period blocked). Oracle-down / empty book use `recordSkip` (audit only —
 * does not block a later settle when a rate appears).
 */
export type FundingSkipReason = 'no_rate' | 'no_positions';

export type FundingShortfallReason = 'margin_capped' | 'ledger_insufficient_funds';

export interface FundingShortfallRecord {
  readonly periodId: string;
  readonly marketId: string;
  readonly payerPositionId: string;
  readonly payeePositionId: string;
  readonly reason: FundingShortfallReason;
  readonly amount: string;
}

export type UnrecoverableFundingReason = 'missing_member_snapshots' | 'missing_rate';

export interface UnrecoverableFundingPeriod {
  readonly periodId: string;
  readonly marketId: string;
  readonly reason: UnrecoverableFundingReason;
  readonly memberPositionIds: readonly string[];
}

export interface UnsettledFundingPeriod {
  readonly periodId: string;
  readonly marketId: string;
  readonly members: readonly FundingOpenPosition[];
  readonly rate: string | null;
  readonly frozenAt: Date;
  readonly lastAttemptAt: Date | null;
  /** True for a pre-0020 ids-only row that has no snapshots and cannot be re-planned safely. */
  readonly unrecoverable?: boolean;
  /** Position ids stored on an unrecoverable pre-0020 membership row, surfaced for operator alerting. */
  readonly unrecoverableMemberIds?: readonly string[];
}

export interface FundingPeriodStore {
  isSettled(periodId: string): Promise<boolean>;
  markSettled(periodId: string, meta: { legCount: number; totalPosted: number }): Promise<void>;
  /**
   * Freeze period membership + size/notional on first plan for `periodId`.
   *
   * First call stores the candidate **snapshots** (id, side, size, entry, user,
   * margin asset) as the only plan inputs for this period. Later calls return
   * that frozen set and ignore new candidates and live size changes.
   *
   * Required: without id freeze, a mid-gap opener mints a new ledger key (C14).
   * Without size freeze, a partial close re-plans different amounts under the
   * same keys — ledger first-wins vs margin re-net (W6/W7 residual).
   */
  freezeMembership(periodId: string, candidates: readonly FundingOpenPosition[]): Promise<readonly FundingOpenPosition[]>;
  /**
   * Freeze the period RATE on first sight of `periodId`; ALWAYS return the first
   * stored rate, ignoring `rate` on every later call (decimal string, never number).
   *
   * Required for the same reason as membership: leg recipe keys are
   * (period, payer, payee) but their amounts depend on the rate. A replay that
   * re-asks the oracle after it republished the period (or after a restart lost
   * its rate book) re-posts leg 1 under the same key with a different amount —
   * the ledger either keeps r1 while later legs book r2, or refuses the reused
   * key and the period can never settle.
   */
  freezeRate(periodId: string, rate: string): Promise<string>;
  /** The rate already frozen for this period, or null when none has been. Read only; never freezes. */
  peekRate(periodId: string): Promise<string | null>;
  /**
   * Record a skip that is NOT a settled zero-leg period.
   * Optional on older stores — tick still returns skipped; production wires it.
   */
  recordSkip?(periodId: string, meta: { marketId: string; reason: FundingSkipReason }): Promise<void>;
  /** Latest skip for a period, if any. Distinguishes skip audit from settled_no_legs. */
  lastSkip?(periodId: string): Promise<{ reason: FundingSkipReason; marketId: string } | null>;
  /** Settled leg_count when period is settled; null if not settled. */
  settledLegCount?(periodId: string): Promise<number | null>;
  /** Frozen periods for this market not yet recorded in `funding_periods`, oldest first. */
  listUnsettledForMarket?(marketId: string): Promise<readonly UnsettledFundingPeriod[]>;
  /** Durable timestamps for a frozen period, used to bound replays after an unknown ledger outcome. */
  getAttemptState?(periodId: string): Promise<{ frozenAt: Date; lastAttemptAt: Date | null } | null>;
  /** Record the wall-clock time of a posting attempt (initial or after an unknown outcome). */
  markAttempted?(periodId: string, at: Date): Promise<void>;
  /** Durably record funding shortfalls (margin-capped or ledger-refused) before marking the period settled. */
  recordShortfalls?(shortfalls: readonly FundingShortfallRecord[]): Promise<void>;
  /** Read recorded funding shortfalls for one period. */
  listShortfalls?(periodId: string): Promise<readonly FundingShortfallRecord[]>;
}

/**
 * After ledger posts, move the position row with the money.
 *
 * Payers: margin_current -= paid, funding_paid += paid.
 * Payees: funding_paid -= received (receipt goes to available, not re-margin).
 *
 * `periodId` is not decoration. This runs between an idempotent ledger post and
 * the settle marker that stops the tick re-running, so a restart in that gap
 * replays it — and a decrement replayed is a trader's margin charged twice for
 * one funding period. The implementation must be idempotent on
 * (position, period), which is why it is given the period. See 0014.
 */
export interface FundingMarginApplier {
  applyFundingNets(nets: readonly { positionId: string; paid: Amount }[], periodId: string): Promise<void>;
}

export interface FundingTickDeps {
  rates: FundingRateSource;
  positions: FundingPositionLoader;
  periods: FundingPeriodStore;
  /** The ledger's `postRecipe` door: the tick names `futuresFundingPay` and its inputs, and the ledger builds the post. */
  ledger: RecipePoster;
  /**
   * REQUIRED, and the requirement is the fix.
   *
   * This was `margins?`, with `if (deps.margins)` at the call site. #1047 made
   * the applier idempotent on `(position, period)` and closed the double-debit —
   * but only for a wire that passes one. A wire that omits it skipped the step
   * entirely and silently: `margin_current` never moved with funding, so close
   * and liquidation read open-time margin and over-release collateral. That is
   * the Tier-1 defect #1034 existed to close, reachable again through an
   * omission the compiler was happy with and nothing logged at boot.
   *
   * A runtime throw was the other option and is worse: it fails at the first
   * funding tick, which may be hours after the deploy that caused it, on a
   * market that then stops settling. Required in the type fails at build.
   *
   * What the type still cannot state: the applier must be IDEMPOTENT on
   * (position, period), because this call sits between an idempotent ledger post
   * and the settle marker written after it. `sqlFundingMarginApplier` gets that
   * from 0014's claim table; a hand-rolled applier that decrements twice is
   * still a double-debit, so the interface says so above and the memory helper
   * below models it.
   */
  margins: FundingMarginApplier;
  /**
   * Absolute max |period rate| (TRADE_FUTURES_FUNDING_MAX_ABS_RATE).
   * REQUIRED on the deps object (may be null = unconfigured).
   * Null refuses settlement before any ledger post — unpublished bound is not
   * a silent free pass. No product default invented here (owner residual D2).
   */
  maxAbsRate: string | null;
  /** Optional clock for tests. */
  now?: () => Date;
}

export interface FundingRefusedLeg {
  readonly payerPositionId: string;
  readonly payeePositionId: string;
  readonly amount: string;
}

export type FundingTickResult =
  | {
      status: 'skipped';
      reason: 'no_rate' | 'already_settled' | 'no_positions' | 'no_legs';
      periodId?: string;
      /** Shortfalls durably recorded during this tick (including recovered periods). Absent when none. */
      shortfalls?: readonly FundingShortfallRecord[];
      /** Unrecoverable frozen periods settled as zero to unwedge the market, surfaced for operator alerting. */
      unrecoverablePeriods?: readonly UnrecoverableFundingPeriod[];
    }
  | {
      status: 'settled';
      periodId: string;
      marketId: string;
      rate: string;
      legCount: number;
      summary: string;
      /** Legs the ledger refused for insufficient funds (payer pot below leg amount). Absent when none refused. */
      refusedLegs?: readonly FundingRefusedLeg[];
      /** All durably recorded shortfalls (margin-capped and ledger-refused) from this tick. Absent when none. */
      shortfalls?: readonly FundingShortfallRecord[];
      /** Unrecoverable frozen periods settled as zero to unwedge the market, surfaced for operator alerting. */
      unrecoverablePeriods?: readonly UnrecoverableFundingPeriod[];
    };

/**
 * Run one funding settlement tick for a market.
 * Idempotent on periodId via FundingPeriodStore + ledger recipe keys.
 * Recovers any previously frozen unsettled periods for the market before handling the current quote.
 */
export async function runFundingTick(deps: FundingTickDeps, marketId: string): Promise<FundingTickResult> {
  const at = (deps.now ?? (() => new Date()))();
  const quote = await deps.rates.quote({ marketId, at });
  const validQuote = quote && quote.marketId === marketId ? quote : null;

  const recoveredShortfalls: FundingShortfallRecord[] = [];
  const recoveredUnrecoverable: UnrecoverableFundingPeriod[] = [];
  const unsettled = (await deps.periods.listUnsettledForMarket?.(marketId)) ?? [];
  for (const item of unsettled) {
    if (validQuote && item.periodId === validQuote.periodId) continue;
    if (item.unrecoverable) {
      recoveredUnrecoverable.push({
        periodId: item.periodId,
        marketId: item.marketId,
        reason: 'missing_member_snapshots',
        memberPositionIds: item.unrecoverableMemberIds ?? [],
      });
      await deps.periods.markSettled(item.periodId, { legCount: 0, totalPosted: 0 });
      continue;
    }
    if (item.members.length === 0) {
      await deps.periods.markSettled(item.periodId, { legCount: 0, totalPosted: 0 });
      continue;
    }
    if (item.rate === null) {
      recoveredUnrecoverable.push({
        periodId: item.periodId,
        marketId: item.marketId,
        reason: 'missing_rate',
        memberPositionIds: item.members.map((m) => m.positionId),
      });
      await deps.periods.markSettled(item.periodId, { legCount: 0, totalPosted: 0 });
      continue;
    }
    const recovered = await settleFrozenPeriod(deps, {
      periodId: item.periodId,
      marketId: item.marketId,
      rate: item.rate,
      members: item.members,
      at,
    });
    if (recovered.shortfalls) recoveredShortfalls.push(...recovered.shortfalls);
  }

  const withRecovered = <T extends FundingTickResult>(res: T): T => {
    const combinedShortfalls = [...recoveredShortfalls, ...(res.shortfalls ?? [])];
    const combinedUnrecoverable = [...recoveredUnrecoverable, ...(res.unrecoverablePeriods ?? [])];
    return {
      ...res,
      ...(combinedShortfalls.length > 0 ? { shortfalls: combinedShortfalls } : {}),
      ...(combinedUnrecoverable.length > 0 ? { unrecoverablePeriods: combinedUnrecoverable } : {}),
    };
  };

  if (!validQuote) {
    const skipId = `${marketId}:no_rate:${at.toISOString()}`;
    await deps.periods.recordSkip?.(skipId, { marketId, reason: 'no_rate' });
    return withRecovered({ status: 'skipped', reason: 'no_rate', periodId: skipId });
  }

  if (await deps.periods.isSettled(validQuote.periodId)) {
    return withRecovered({ status: 'skipped', reason: 'already_settled', periodId: validQuote.periodId });
  }

  const alreadyFrozen = unsettled.find((u) => u.periodId === validQuote.periodId);
  if (alreadyFrozen?.unrecoverable) {
    recoveredUnrecoverable.push({
      periodId: validQuote.periodId,
      marketId: alreadyFrozen.marketId,
      reason: 'missing_member_snapshots',
      memberPositionIds: alreadyFrozen.unrecoverableMemberIds ?? [],
    });
    await deps.periods.markSettled(validQuote.periodId, { legCount: 0, totalPosted: 0 });
    return withRecovered({ status: 'skipped', reason: 'no_legs', periodId: validQuote.periodId });
  }
  const prior = await deps.periods.peekRate(validQuote.periodId);
  const open = alreadyFrozen ? [] : await deps.positions.listOpenForMarket(marketId);
  if (!alreadyFrozen && prior === null && open.length === 0) {
    await deps.periods.recordSkip?.(validQuote.periodId, { marketId, reason: 'no_positions' });
    return withRecovered({ status: 'skipped', reason: 'no_positions', periodId: validQuote.periodId });
  }

  assertFundingRateWithinBound(prior ?? validQuote.rate, deps.maxAbsRate);

  const rate = prior ?? (await deps.periods.freezeRate(validQuote.periodId, validQuote.rate));
  const members = await deps.periods.freezeMembership(validQuote.periodId, open);
  if (members.length === 0) {
    await deps.periods.markSettled(validQuote.periodId, { legCount: 0, totalPosted: 0 });
    return withRecovered({ status: 'skipped', reason: 'no_legs', periodId: validQuote.periodId });
  }

  return withRecovered(
    await settleFrozenPeriod(deps, {
      periodId: validQuote.periodId,
      marketId: validQuote.marketId,
      rate,
      members,
      at,
    }),
  );
}

async function settleFrozenPeriod(
  deps: FundingTickDeps,
  input: { periodId: string; marketId: string; rate: string; members: readonly FundingOpenPosition[]; at: Date },
): Promise<FundingTickResult> {
  assertFundingRateWithinBound(input.rate, deps.maxAbsRate);

  const { legs, cappedShortfalls } = planFundingSettlementWithShortfalls({
    periodId: input.periodId,
    marketId: input.marketId,
    rate: input.rate,
    maxAbsRate: deps.maxAbsRate,
    positions: input.members,
  });

  const cappedRecords: FundingShortfallRecord[] = cappedShortfalls.map((s) => ({
    periodId: input.periodId,
    marketId: input.marketId,
    payerPositionId: s.payerPositionId,
    payeePositionId: s.payeePositionId,
    reason: s.reason,
    amount: formatAmount(s.amount),
  }));

  if (legs.length === 0) {
    if (cappedRecords.length > 0) {
      await deps.periods.recordShortfalls?.(cappedRecords);
    }
    await deps.periods.markSettled(input.periodId, { legCount: 0, totalPosted: 0 });
    return {
      status: 'skipped',
      reason: 'no_legs',
      periodId: input.periodId,
      ...(cappedRecords.length > 0 ? { shortfalls: cappedRecords } : {}),
    };
  }

  const attemptState = await deps.periods.getAttemptState?.(input.periodId);
  const priorAttemptAt = attemptState?.lastAttemptAt ?? null;
  const allowRefusalSkip = priorAttemptAt === null || input.at.getTime() - priorAttemptAt.getTime() >= POST_IN_FLIGHT_BOUND_SECONDS * 1000;
  if (priorAttemptAt === null) {
    await deps.periods.markAttempted?.(input.periodId, input.at);
  }

  let posted: FundingLeg[];
  let refused: FundingLeg[];
  try {
    ({ posted, refused } = await postLegs(deps.ledger, legs, allowRefusalSkip));
  } catch (err) {
    if (!refusedWith(err, ['ledger.insufficient_funds'], { singleAttempt: true })) {
      await deps.periods.markAttempted?.(input.periodId, input.at);
    }
    throw err;
  }

  if (posted.length > 0) {
    const nets = netFundingPaid(posted);
    assertFundingNetsZero(nets);
    await deps.margins.applyFundingNets(nets, input.periodId);
  }

  const refusedLegs: FundingRefusedLeg[] = refused.map((leg) => ({
    payerPositionId: leg.payerPositionId,
    payeePositionId: leg.payeePositionId,
    amount: formatAmount(leg.amount),
  }));
  const refusedRecords: FundingShortfallRecord[] = refused.map((leg) => ({
    periodId: input.periodId,
    marketId: input.marketId,
    payerPositionId: leg.payerPositionId,
    payeePositionId: leg.payeePositionId,
    reason: 'ledger_insufficient_funds',
    amount: formatAmount(leg.amount),
  }));
  const shortfalls = [...cappedRecords, ...refusedRecords];
  if (shortfalls.length > 0) {
    await deps.periods.recordShortfalls?.(shortfalls);
  }

  await deps.periods.markSettled(input.periodId, {
    legCount: posted.length,
    totalPosted: posted.length,
  });

  const baseSummary = summarizeFundingPlan(posted);
  const summary = shortfalls.length > 0 ? `${baseSummary} (${shortfalls.length} shortfall(s) recorded)` : baseSummary;

  return {
    status: 'settled',
    periodId: input.periodId,
    marketId: input.marketId,
    rate: input.rate,
    legCount: posted.length,
    summary,
    ...(refusedLegs.length > 0 ? { refusedLegs } : {}),
    ...(shortfalls.length > 0 ? { shortfalls } : {}),
  };
}

/**
 * Post each planned leg to the ledger.
 *
 * When `allowRefusalSkip` holds (first attempt under this period's keys, or a replay past
 * `POST_IN_FLIGHT_BOUND_SECONDS` since the last unknown outcome), a definite single-attempt
 * `ledger.insufficient_funds` refusal is recorded and skipped instead of throwing part-way,
 * so booked legs still get their margin updates and the period settles cleanly. Retried refusals,
 * replays inside the in-flight bound, and any other error rethrow so the period stays unsettled.
 */
async function postLegs(
  ledger: RecipePoster,
  legs: readonly FundingLeg[],
  allowRefusalSkip: boolean,
): Promise<{ posted: FundingLeg[]; refused: FundingLeg[] }> {
  const posted: FundingLeg[] = [];
  const refused: FundingLeg[] = [];
  for (const leg of legs) {
    try {
      await ledger.postRecipe(leg.call);
      posted.push(leg);
    } catch (err) {
      if (allowRefusalSkip && refusedWith(err, ['ledger.insufficient_funds'], { singleAttempt: true })) {
        refused.push(leg);
        continue;
      }
      throw err;
    }
  }
  return { posted, refused };
}

/** Net paid per position: positive = paid out of collateral, negative = received to available. */
export function netFundingPaid(legs: readonly FundingLeg[]): { positionId: string; paid: Amount }[] {
  const byId = new Map<string, Amount>();
  for (const leg of legs) {
    byId.set(leg.payerPositionId, (byId.get(leg.payerPositionId) ?? 0n) + leg.amount);
    byId.set(leg.payeePositionId, (byId.get(leg.payeePositionId) ?? 0n) - leg.amount);
  }
  return [...byId.entries()].map(([positionId, paid]) => ({ positionId, paid }));
}

/**
 * D26-P1-T1f done bar: funding is a zero-sum transfer between longs and shorts.
 * Sum of per-position nets MUST be 0 — otherwise the tick would mint or burn
 * collateral. Called on the real tick path before margin apply.
 */
export function assertFundingNetsZero(nets: readonly { positionId: string; paid: Amount }[]): void {
  let sum = 0n;
  for (const n of nets) sum += n.paid;
  if (sum !== 0n) {
    throw new Error(`funding nets must sum to zero (long/short conservation); got sum=${sum} across ${nets.length} position(s)`);
  }
}

/** Sum of paid nets — 0n when the book conserves (MVP-6). */
export function sumFundingNets(nets: readonly { positionId: string; paid: Amount }[]): Amount {
  let sum = 0n;
  for (const n of nets) sum += n.paid;
  return sum;
}

/** In-memory period store for unit tests and single-process dev. */
/**
 * In-memory margin applier, with the production idempotency rule modelled.
 *
 * Exists because `margins` is now required, and the honest way to satisfy a
 * required money dependency in a test is a working one, not `{ async
 * applyFundingNets() {} }`. A no-op stub would let a test pass while asserting
 * the opposite of production: it is exactly the shape of the `if (deps.margins)`
 * skip this change removes.
 *
 * Claims `(positionId, periodId)` before applying, the same key and the same
 * order as 0014's claim table, so a replay is a no-op here for the same reason it
 * is a no-op against Postgres. `paidByPosition` lets a test read the effect
 * without a database.
 */
export function memoryFundingMarginApplier(): FundingMarginApplier & {
  paidByPosition(positionId: string): Amount;
  applied(): ReadonlyArray<{ positionId: string; periodId: string }>;
} {
  const claimed = new Map<string, Amount>();
  const paid = new Map<string, Amount>();
  const log: Array<{ positionId: string; periodId: string }> = [];

  return {
    async applyFundingNets(nets, periodId) {
      for (const net of nets) {
        const key = `${net.positionId}:${periodId}`;
        const prev = claimed.get(key) ?? 0n;
        const delta = net.paid - prev;
        if (delta === 0n) continue;
        claimed.set(key, net.paid);
        paid.set(net.positionId, (paid.get(net.positionId) ?? 0n) + delta);
        log.push({ positionId: net.positionId, periodId });
      }
    },
    paidByPosition(positionId) {
      return paid.get(positionId) ?? 0n;
    },
    applied() {
      return log;
    },
  };
}

export function memoryFundingPeriodStore(): FundingPeriodStore {
  const settled = new Map<string, number>();
  const skips = new Map<string, { reason: FundingSkipReason; marketId: string }>();
  const membership = new Map<string, readonly FundingOpenPosition[]>();
  const frozenAt = new Map<string, Date>();
  const lastAttemptAt = new Map<string, Date>();
  const rates = new Map<string, string>();
  const shortfallsByPeriod = new Map<string, Map<string, FundingShortfallRecord>>();
  return {
    async isSettled(periodId) {
      return settled.has(periodId);
    },
    async markSettled(periodId, meta) {
      settled.set(periodId, meta.legCount);
    },
    async freezeMembership(periodId, candidates) {
      if (!membership.has(periodId)) {
        membership.set(
          periodId,
          candidates.map((p) => ({
            positionId: p.positionId,
            userId: p.userId,
            side: p.side,
            size: p.size,
            entryPrice: p.entryPrice,
            marginAsset: p.marginAsset,
            ...(p.margin !== undefined ? { margin: p.margin } : {}),
          })),
        );
        frozenAt.set(periodId, new Date());
      }
      return membership.get(periodId)!;
    },
    async freezeRate(periodId, rate) {
      if (!rates.has(periodId)) rates.set(periodId, rate);
      return rates.get(periodId)!;
    },
    async peekRate(periodId) {
      return rates.get(periodId) ?? null;
    },
    async recordSkip(periodId, meta) {
      skips.set(periodId, { reason: meta.reason, marketId: meta.marketId });
    },
    async lastSkip(periodId) {
      return skips.get(periodId) ?? null;
    },
    async settledLegCount(periodId) {
      return settled.has(periodId) ? (settled.get(periodId) ?? 0) : null;
    },
    async listUnsettledForMarket(marketId) {
      const out: UnsettledFundingPeriod[] = [];
      for (const [periodId, members] of membership.entries()) {
        if (settled.has(periodId)) continue;
        const prefix = periodId.includes(':') ? periodId.slice(0, periodId.indexOf(':')) : periodId;
        if (prefix !== marketId) continue;
        out.push({
          periodId,
          marketId: prefix,
          members,
          rate: rates.get(periodId) ?? null,
          frozenAt: frozenAt.get(periodId) ?? new Date(0),
          lastAttemptAt: lastAttemptAt.get(periodId) ?? null,
        });
      }
      return out;
    },
    async getAttemptState(periodId) {
      const frozen = frozenAt.get(periodId);
      if (!frozen) return null;
      return { frozenAt: frozen, lastAttemptAt: lastAttemptAt.get(periodId) ?? null };
    },
    async markAttempted(periodId, at) {
      lastAttemptAt.set(periodId, at);
    },
    async recordShortfalls(shortfalls) {
      for (const s of shortfalls) {
        let map = shortfallsByPeriod.get(s.periodId);
        if (!map) {
          map = new Map();
          shortfallsByPeriod.set(s.periodId, map);
        }
        const key = `${s.payerPositionId}:${s.payeePositionId}:${s.reason}`;
        if (!map.has(key)) map.set(key, s);
      }
    },
    async listShortfalls(periodId) {
      return [...(shortfallsByPeriod.get(periodId)?.values() ?? [])];
    },
  };
}
