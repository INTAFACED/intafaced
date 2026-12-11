export interface ReputationCounters {
  readonly tradesTotal: number;
  readonly completed: number;
  readonly cancelled: number;
  readonly disputed: number;
  readonly disputesLost: number;
  readonly totalReleaseSecs: number;
  readonly releaseSamples: number;
}

export const EMPTY_COUNTERS: ReputationCounters = {
  tradesTotal: 0,
  completed: 0,
  cancelled: 0,
  disputed: 0,
  disputesLost: 0,
  totalReleaseSecs: 0,
  releaseSamples: 0,
};

export interface ReputationSnapshot extends ReputationCounters {
  readonly completionRate: number;
  readonly avgReleaseSecs: number;
  readonly badges: readonly string[];
}

function completionRate(counters: ReputationCounters): number {
  if (counters.tradesTotal <= 0) return 0;
  return Math.round((counters.completed / counters.tradesTotal) * 10_000) / 10_000;
}

function avgReleaseSecs(counters: ReputationCounters): number {
  if (counters.releaseSamples <= 0) return 0;
  return Math.round(counters.totalReleaseSecs / counters.releaseSamples);
}

export interface BadgeRule {
  readonly id: string;
  readonly test: (snapshot: Omit<ReputationSnapshot, 'badges'>) => boolean;
  readonly description: string;
}

const BADGE_RULES: readonly BadgeRule[] = [
  {
    id: 'first-trade',
    test: (s) => s.completed >= 1,
    description: 'Completed a P2P trade',
  },
  {
    id: 'reliable',
    test: (s) => s.completed >= 10 && s.completionRate >= 0.95,
    description: '10+ trades at 95%+ completion',
  },
  {
    id: 'fast-release',
    test: (s) => s.releaseSamples >= 10 && s.avgReleaseSecs > 0 && s.avgReleaseSecs <= 300,
    description: 'Releases escrow in under 5 minutes on average',
  },
  {
    id: 'spotless',
    test: (s) => s.completed >= 50 && s.completionRate >= 0.98 && s.disputesLost === 0,
    description: '50+ trades, 98%+ completion, no dispute ever lost',
  },
];

function badgesFor(snapshot: Omit<ReputationSnapshot, 'badges'>): string[] {
  return BADGE_RULES.filter((r) => r.test(snapshot)).map((r) => r.id);
}

export function snapshotOf(counters: ReputationCounters): ReputationSnapshot {
  const base = {
    ...counters,
    completionRate: completionRate(counters),
    avgReleaseSecs: avgReleaseSecs(counters),
  };
  return { ...base, badges: badgesFor(base) };
}

export interface XpPolicy {
  readonly tradeCompletedSeller: number;
  readonly tradeCompletedBuyer: number;
  readonly disputeLost: number;
}

export const DEFAULT_XP_POLICY: XpPolicy = {
  tradeCompletedSeller: 30,
  tradeCompletedBuyer: 20,
  disputeLost: -100,
};

export type P2pXpAction = 'trade.completed.seller' | 'trade.completed.buyer' | 'dispute.lost';

export function xpFor(action: P2pXpAction, policy: XpPolicy = DEFAULT_XP_POLICY): number {
  switch (action) {
    case 'trade.completed.seller':
      return policy.tradeCompletedSeller;
    case 'trade.completed.buyer':
      return policy.tradeCompletedBuyer;
    case 'dispute.lost':
      return policy.disputeLost;
  }
}

export function xpKey(tradeId: string, userId: string, action: P2pXpAction): string {
  return `p2p:${action}:${tradeId}:${userId}`;
}

export type TradeOutcome = 'escrowed' | 'completed' | 'cancelled' | 'disputed' | 'dispute_lost';

export function applyOutcome(counters: ReputationCounters, outcome: TradeOutcome, releaseSecs?: number): ReputationCounters {
  switch (outcome) {
    case 'escrowed':
      return { ...counters, tradesTotal: counters.tradesTotal + 1 };

    case 'completed': {
      const sample = releaseSecs !== undefined && releaseSecs >= 0;
      return {
        ...counters,
        completed: counters.completed + 1,
        totalReleaseSecs: sample ? counters.totalReleaseSecs + Math.round(releaseSecs) : counters.totalReleaseSecs,
        releaseSamples: sample ? counters.releaseSamples + 1 : counters.releaseSamples,
      };
    }

    case 'cancelled':
      return { ...counters, cancelled: counters.cancelled + 1 };

    case 'disputed':
      return { ...counters, disputed: counters.disputed + 1 };

    case 'dispute_lost':
      return { ...counters, disputesLost: counters.disputesLost + 1 };
  }
}
