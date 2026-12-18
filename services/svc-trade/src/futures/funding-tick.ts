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

export interface FundingMemberSnapshot {
  readonly positionId: string;
  readonly userId: string;
  readonly side: 'long' | 'short';
  readonly size: string;
  readonly entryPrice: string;
  readonly marginAsset: string;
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

export interface FundingRateQuote {
  rate: string;
  periodId: string;
  marketId: string;
}

export interface FundingRateSource {
  quote(input: { marketId: string; at: Date }): Promise<FundingRateQuote | null>;
}

export interface FundingPositionLoader {
  listOpenForMarket(marketId: string): Promise<readonly FundingOpenPosition[]>;
}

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
  readonly unrecoverable?: boolean;
  readonly unrecoverableMemberIds?: readonly string[];
}

export interface FundingPeriodStore {
  isSettled(periodId: string): Promise<boolean>;
  markSettled(periodId: string, meta: { legCount: number; totalPosted: number }): Promise<void>;
  freezeMembership(periodId: string, candidates: readonly FundingOpenPosition[]): Promise<readonly FundingOpenPosition[]>;
  freezeRate(periodId: string, rate: string): Promise<string>;
  peekRate(periodId: string): Promise<string | null>;
  recordSkip?(periodId: string, meta: { marketId: string; reason: FundingSkipReason }): Promise<void>;
  lastSkip?(periodId: string): Promise<{ reason: FundingSkipReason; marketId: string } | null>;
  settledLegCount?(periodId: string): Promise<number | null>;
  listUnsettledForMarket?(marketId: string): Promise<readonly UnsettledFundingPeriod[]>;
  getAttemptState?(periodId: string): Promise<{ frozenAt: Date; lastAttemptAt: Date | null } | null>;
  markAttempted?(periodId: string, at: Date): Promise<void>;
  recordShortfalls?(shortfalls: readonly FundingShortfallRecord[]): Promise<void>;
  listShortfalls?(periodId: string): Promise<readonly FundingShortfallRecord[]>;
}

export interface FundingMarginApplier {
  applyFundingNets(nets: readonly { positionId: string; paid: Amount }[], periodId: string): Promise<void>;
}

export interface FundingTickDeps {
  rates: FundingRateSource;
  positions: FundingPositionLoader;
  periods: FundingPeriodStore;
  ledger: RecipePoster;
  margins: FundingMarginApplier;
  maxAbsRate: string | null;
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
      shortfalls?: readonly FundingShortfallRecord[];
      unrecoverablePeriods?: readonly UnrecoverableFundingPeriod[];
    }
  | {
      status: 'settled';
      periodId: string;
      marketId: string;
      rate: string;
      legCount: number;
      summary: string;
      refusedLegs?: readonly FundingRefusedLeg[];
      shortfalls?: readonly FundingShortfallRecord[];
      unrecoverablePeriods?: readonly UnrecoverableFundingPeriod[];
    };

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

function netFundingPaid(legs: readonly FundingLeg[]): { positionId: string; paid: Amount }[] {
  const byId = new Map<string, Amount>();
  for (const leg of legs) {
    byId.set(leg.payerPositionId, (byId.get(leg.payerPositionId) ?? 0n) + leg.amount);
    byId.set(leg.payeePositionId, (byId.get(leg.payeePositionId) ?? 0n) - leg.amount);
  }
  return [...byId.entries()].map(([positionId, paid]) => ({ positionId, paid }));
}

function assertFundingNetsZero(nets: readonly { positionId: string; paid: Amount }[]): void {
  let sum = 0n;
  for (const n of nets) sum += n.paid;
  if (sum !== 0n) {
    throw new Error(`funding nets must sum to zero (long/short conservation); got sum=${sum} across ${nets.length} position(s)`);
  }
}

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
