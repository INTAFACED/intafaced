import type { Amount } from '@intafaced/ledger-client';
import type { OrderSide } from '../spot/types.js';
import { type PovBasis, POV_BASES } from '@intafaced/contracts/trade-call-schemas';

export type AlgoKind = 'twap' | 'vwap' | 'pov' | 'chase';

export type AlgoStatus = 'active' | 'paused' | 'cancelled' | 'completed' | 'halted';

export type AlgoScheduleStretchReason = 'user_pause' | 'tick_outage';

export type AlgoMissCode =
  | 'trade.algo_no_liquidity'
  | 'trade.algo_price_band'
  | 'trade.algo_mark_unusable'
  | 'trade.algo_mark_missing'
  | 'trade.algo_insufficient_balance'
  | 'trade.algo_market_closed'
  | 'trade.algo_principal_unavailable'
  | 'trade.algo_child_refused'
  | 'trade.algo_no_volume';

export interface AlgoChildRef {
  readonly sliceIndex: number;
  readonly orderId: string;
  readonly clientOrderId: string;
  readonly qty: Amount;
  readonly placedAt: Date;
  readonly basisQty?: Amount | null;
  readonly price?: Amount | null;
}

export interface AlgoMiss {
  readonly sliceIndex: number;
  readonly code: AlgoMissCode;
  readonly reason: string;
  readonly at: Date;
}

export interface TwapParent {
  readonly id: string;
  readonly userId: string;
  readonly subAccountId: string | null;
  readonly marketId: string;
  readonly symbol: string;
  readonly side: OrderSide;
  readonly kind: AlgoKind;
  readonly totalQty: Amount;
  readonly durationMs: number;
  readonly sliceIntervalMs: number;
  readonly limitPrice: Amount | null;
  readonly status: AlgoStatus;
  readonly createdAt: Date;
  readonly startedAt: Date;
  readonly nextDueAt: Date;
  readonly projectedEndsAt: Date;
  readonly scheduleStretchReason: AlgoScheduleStretchReason | null;
  readonly pausedAt: Date | null;
  readonly haltReason: string | null;
  readonly lotSize: Amount | null;
  readonly participationBps: number | null;
  readonly povBasis?: PovBasis | null;
  readonly slicesPlanned: number;
  readonly nextSliceIndex: number;
  readonly children: readonly AlgoChildRef[];
  readonly misses: readonly AlgoMiss[];
  readonly randomSeed?: number | null;
  readonly triggerPrice?: Amount | null;
  readonly triggerAbove?: boolean | null;
  readonly triggeredAt?: Date | null;
  readonly chaseMaxDistanceBps?: number | null;
  readonly chaseStartPrice?: Amount | null;
}

export function awaitingTrigger(parent: Pick<TwapParent, 'triggerPrice' | 'triggeredAt'>): boolean {
  return parent.triggerPrice != null && parent.triggeredAt == null;
}

export interface AlgoProgressView {
  readonly parentId: string;
  readonly status: AlgoStatus;
  readonly haltReason: string | null;
  readonly stopReason: import('./stop-reason.js').AlgoStopReason | null;
  readonly childrenEmitted: number;
  readonly missesRecorded: number;
  readonly slicesPlanned: number;
  readonly nextSliceIndex: number;
  readonly filledQty: string;
  readonly totalQty: string;
  readonly nextSliceAt: string | null;
  readonly scheduler: {
    readonly running: boolean | null;
    readonly reason: 'jobs_disabled' | 'heartbeat_unknown' | 'heartbeat_stale' | 'jobs_interval_unset' | null;
  };
}

export interface CreateTwapInput {
  readonly marketId: string;
  readonly symbol: string;
  readonly side: OrderSide;
  readonly totalQty: Amount;
  readonly durationMs: number;
  readonly sliceIntervalMs: number;
  readonly limitPrice: Amount | null;
  readonly subAccountId: string | null;
  readonly clientAlgoId?: string;
  readonly kind?: AlgoKind;
  readonly volumeProfile?: readonly Amount[];
  readonly participationBps?: number;
  readonly povBasis?: PovBasis;
  readonly oppositeBookQty?: Amount;
  readonly randomSeed?: number;
  readonly triggerPrice?: Amount;
  readonly triggerAbove?: boolean;
  readonly chaseMaxDistanceBps?: number;
  readonly chaseStartPrice?: Amount;
}

export type AlgoMarkQuality = 'mid' | 'last' | 'index';

export interface AlgoQuotedMark {
  readonly marketId: string;
  readonly price: Amount;
  readonly asOf: Date;
  readonly quality: AlgoMarkQuality;
}
export { type PovBasis, POV_BASES };
