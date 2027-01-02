/**
 * Pure input/output types for the SAFE MONEY engine (`live/lines/safe/`).
 * Every input is plain data with explicit `now`, so the engine is 100% pure, deterministic, and replayable.
 */
import type { Bill, Dec, Holding, Time, Trade } from '../../../plug.ts';
import type { Gap, Place, Where } from '../../../plug/money.ts';
import type { SafePot } from '../../../plug/safe-money.ts';
import type { MarginTier } from '../../risk/draft-impact.ts';

export type ExchangeAccountMode = 'standard' | 'unified' | 'portfolio_margin' | null;

export interface SafeMarketFact {
  readonly symbol: string;
  readonly kind: 'perp' | 'spot';
  /** Empty string for main Hyperliquid DEX; operator name (e.g. "xyz") for separate HIP-3 DEXs. */
  readonly dex: string;
  /** Collateral/quote asset backing this market (e.g. "USDC"). */
  readonly collateralAsset: string;
  readonly mark: Dec | null;
  readonly tickSize: Dec;
  readonly tiers: readonly MarginTier[] | null;
  readonly takerFeeRate: Dec | null;
  readonly makerFeeRate: Dec | null;
  /** Signed hourly funding rate (positive = longs pay shorts). Null when unread. */
  readonly hourlyFundingRate: Dec | null;
}

export interface SafePositionFact {
  readonly symbol: string;
  readonly side: 'long' | 'short';
  readonly size: Dec;
  readonly markPrice: Dec | null;
  readonly marginMode: 'cross' | 'isolated';
  readonly leverage: number;
  readonly margin: Dec;
  readonly unrealisedPnl: Dec;
  readonly isolatedEquity?: Dec | null;
  readonly liquidationPrice: { readonly known: true; readonly value: Dec } | { readonly known: false; readonly none?: true };
}

export interface SafeOrderFact {
  readonly id: string;
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly kind: 'limit' | 'stop' | 'target';
  readonly remaining: Dec;
  readonly price: Dec;
  readonly reduceOnly: boolean;
  readonly lockedMargin: Dec | null;
  readonly waitsForEntry?: boolean;
}

export interface SafeWithdrawWayFact {
  /** Destination outside trading (`wallet` or `spending`). */
  readonly to: 'wallet' | 'spending';
  /** Withdrawal fee in USDC (null if unknown). */
  readonly fee: Dec | null;
  /** Minimum withdrawal amount in USDC (null if none/unknown). */
  readonly least: Dec | null;
  /** Maximum withdrawable on this way now (null if unknown). */
  readonly most: Dec | null;
  /** True when the route is switched off or unavailable. */
  readonly off: boolean;
}

export interface SafeDraftMoveFact {
  readonly do: 'move' | 'send';
  readonly asset: string;
  /** Exact amount leaving `from` (fee included), already resolved (not `'all'`). */
  readonly amount: Dec | null;
  readonly from: Where;
  readonly to: Where | string;
}

/**
 * Complete pure snapshot for SAFE MONEY evaluation.
 * Same input always yields the exact same output (zero `Date.now()`, zero randomness, zero floats).
 */
export interface SafeAccountFacts {
  /** Current clock in UTC ms. */
  readonly now: Time;
  /** Signed in as a real person (false for visitors or read-only watched accounts). */
  readonly signedIn: boolean;
  readonly mode: 'practice' | 'test' | 'watching';
  /** Explicit safe-money figure saved by the person (`null` if unset). */
  readonly explicitTarget: Dec | null;
  /** The names they gave to parts of it. */
  readonly pots?: readonly SafePot[];
  /** Upcoming bills from `live/risk/bills.ts`. */
  readonly bills: readonly Bill[];
  /** Non-null when safe money or bills could not be read from the account service (offline/failed — never act as if unset). */
  readonly settingUnreadReason?: string | null;
  /** Whether the full money snapshot is fresh (`known` and not `stands`). */
  readonly haveFresh: boolean;
  /** True when viewing a copied account (`Have.copied`). */
  readonly copied: boolean;
  readonly places: readonly Place[] | null;
  readonly holdings: readonly Holding[] | null;
  readonly gaps: readonly Gap[] | null;
  /** Exchange margin account mode (`standard`, `unified`, `portfolio_margin`, or `null` when unknown). */
  readonly accountMode: ExchangeAccountMode;
  /** True when trading balance cannot leave the exchange (e.g., closed play account without route). */
  readonly tradingStays: boolean;
  /** Main USDC trading withdrawable cash reported by the exchange (`null` when unread). */
  readonly tradingWithdrawable: Dec | null;
  /** Total value lying in trading (for stake/context only — NEVER counted as safe!). */
  readonly inTradingValue: Dec | null;
  /** Reconstructed exact `shared:USDC` cross pool equity (`E_pool`), or `null` when unknown. */
  readonly mainCrossPoolEquity: Dec | null;
  /** Open perp positions (`null` when unread). */
  readonly positions: readonly SafePositionFact[] | null;
  /** Working open orders (`null` when unread). */
  readonly orders: readonly SafeOrderFact[] | null;
  /** Market metadata for positions & orders. */
  readonly markets: readonly SafeMarketFact[];
  /** Available withdrawal route from trading to wallet/spending (`null` if unavailable/unread). */
  readonly withdrawWay: SafeWithdrawWayFact | null;
  /** Closed trades (newest first or any order, with exact net `result` and `closedAt`), or `null` when unread. */
  readonly recentTrades: readonly Pick<Trade, 'id' | 'result' | 'closedAt'>[] | null;
  /** Timestamp when the person last dismissed or acted on a win sweep, or `null`. */
  readonly winHandledAt: Time | null;
  /** Timestamp of most recent withdrawal to wallet/spending (so a win already withdrawn isn't offered again), or `null`. */
  readonly lastWithdrawalToSafeAt: Time | null | undefined;
  /** Optional in-progress money transfer draft (for `moment: 'loss'`). */
  readonly moveDraft?: SafeDraftMoveFact | null;
}

export interface SafeOutsideCashResult {
  readonly status: 'known' | 'unknown';
  /** Settled usable par-USD cash strictly outside trading (`wallet` + `spending`). `null` when `status === 'unknown'`. */
  readonly amount: bigint | null;
  /** `amount` in the cents that Home writes for those places (`Holding.cents`), and where only a part of one is free, rounded down. Left out: not known. */
  readonly cents?: bigint;
  /** Settled par-USD currently in transit from trading to wallet/spending (NOT included in `amount`). */
  readonly inTransitToSafe: bigint;
  readonly reason: string | null;
}

export interface SafeTargetResult {
  readonly status: 'unset' | 'known' | 'unknown';
  readonly explicitTarget: bigint | null;
  readonly billsTotal: bigint | null;
  readonly effectiveTarget: bigint | null;
  readonly suggestedFromBills: bigint | null;
  readonly extraCushion: bigint;
  readonly reason: string | null;
}

export interface MaxSafeWithdrawResult {
  readonly known: boolean;
  /** Exact maximum USDC withdrawal from `shared:USDC` proven not to move any forced close nearer. */
  readonly max: bigint | null;
  readonly why: string | null;
}
