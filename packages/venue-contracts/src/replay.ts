import type { Amount } from '@intafaced/ledger-client/money';
import type { VenueMarginMode } from './user-venue.js';

/** One 1-minute market bar in a ten-minute replay. Every price and volume is an exact scaled Amount. */
export interface ReplayCandle {
  readonly openMs: number;
  readonly openPrice: Amount;
  readonly highPrice: Amount;
  readonly lowPrice: Amount;
  readonly closePrice: Amount;
  readonly baseVolume: Amount;
}

/** Candles for one market symbol. Stored as an array of pairs so wire decoding visits every Amount field by name. */
export interface ReplayMarketCandles {
  readonly symbol: string;
  readonly candles: readonly ReplayCandle[];
}

/** One market's exact trading rules and prices at the starting minute T0 of a replay. */
export interface ReplayMarketInfo {
  readonly symbol: string;
  readonly coin: string;
  readonly szDecimals: number;
  readonly maxLeverage: number;
  readonly onlyIsolated: boolean;
  readonly tickSize: Amount;
  readonly lotSize: Amount;
  readonly markPrice: Amount;
  readonly bid: Amount;
  readonly ask: Amount;
  /** What this market charges the account at that minute. Without them it is the account's own rate. */
  readonly makerFeeBps?: Amount;
  readonly takerFeeBps?: Amount;
  /** What INTAFACED charges here on top of that, rounded by itself. Absent: nothing, as in a replay of an account of the real exchange. */
  readonly platformFeeBps?: Amount;
}

/** An open position at T0, during playback, or at T0 + 10 minutes. */
export interface ReplayPosition {
  readonly symbol: string;
  readonly side: 'long' | 'short';
  readonly size: Amount;
  readonly entryPrice: Amount;
  readonly markPrice: Amount;
  readonly value: Amount;
  readonly margin: Amount;
  readonly leverage: number;
  readonly marginMode: VenueMarginMode;
  readonly unrealisedPnl: Amount;
  /** Null alone means unknown. */
  readonly liquidationPrice: Amount | null;
  /** The engine ruled it out: no price takes this position, all else staying as it is. */
  readonly noLiquidation?: true;
}

/** A resting limit, stop, or target order inside an isolated replay. */
export interface ReplayOrder {
  readonly id: string;
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly kind: 'limit' | 'stop' | 'target';
  readonly price: Amount;
  readonly triggerPrice: Amount | null;
  readonly size: Amount;
  readonly reduceOnly: boolean;
  /** INTAFACED's own part that this order was placed with, where it may differ from its market's. */
  readonly platformFeeBps?: Amount;
}

export type ReplaySourceKind = 'recorded' | 'address' | 'borrowed' | 'practice';

/** Short listing entry for a built-in recorded replay scenario. */
export interface ReplayScenarioSummary {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly source: ReplaySourceKind;
  readonly startMs: number;
  readonly endMs: number;
  readonly markets: readonly string[];
  readonly startEquity: Amount;
}

/**
 * Everything a screen may see BEFORE running the ten minutes.
 * Contains ONLY leading candles strictly before startMs and the snapshot at startMs:
 * post-startMs prices and events are held back on the server until replayRun is called, so the ending stays hidden.
 */
export interface ReplayScenarioPublic {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly source: ReplaySourceKind;
  /** Shown only to the caller who pasted this address. Null for recorded and borrowed scenarios. */
  readonly address: string | null;
  /** True only when the service honored a caller-supplied single-trade scope. */
  readonly tradeScoped?: boolean;
  /** True when the search skipped part of the candle reach (candidate drops, budget cap, or >2,000-fill truncation). */
  readonly partialSearch?: boolean;
  readonly startMs: number;
  readonly endMs: number;
  readonly primaryMarket: string;
  readonly markets: readonly ReplayMarketInfo[];
  readonly leadCandles: readonly ReplayMarketCandles[];
  readonly startEquity: Amount;
  readonly startCash: Amount;
  readonly free: Amount;
  readonly marginUsed: Amount;
  readonly openProfit: Amount;
  readonly positions: readonly ReplayPosition[];
  readonly orders: readonly ReplayOrder[];
  /** Whether `orders` holds every stop, target and limit order that stood in these markets then. Absent: the source doesn't say. */
  readonly ordersWhole?: boolean;
  readonly makerFeeBps: Amount;
  readonly takerFeeBps: Amount;
  /** Plain-language statements of what Hyperliquid's public data does not show for this replay. */
  readonly gaps: readonly string[];
}

export type ReplayStopAction = 'set' | 'entry' | 'none' | 'keep';
export type ReplayTargetAction = 'set' | 'none' | 'keep';

/** One decision made on the desk at T0. Null means do nothing. */
export type ReplayDecision =
  | null
  | {
      readonly kind: 'protect';
      readonly symbol: string;
      readonly stopAction: ReplayStopAction;
      readonly stopPrice: Amount | null;
      readonly targetAction: ReplayTargetAction;
      readonly targetPrice: Amount | null;
    }
  | {
      readonly kind: 'close';
      readonly symbol: string;
      /** Fraction of the open position to close: "0.5" for half, "1" for all. */
      readonly share: Amount;
      readonly orderType: 'market' | 'limit';
      readonly price: Amount | null;
      readonly stopAction?: ReplayStopAction;
      readonly stopPrice?: Amount | null;
      readonly targetAction?: ReplayTargetAction;
      readonly targetPrice?: Amount | null;
    }
  | {
      readonly kind: 'open';
      readonly symbol: string;
      readonly side: 'long' | 'short';
      readonly size: Amount;
      readonly orderType: 'market' | 'limit';
      readonly price: Amount | null;
      readonly leverage: number | null;
      readonly stopPrice: Amount | null;
      readonly targetPrice: Amount | null;
      readonly reduceOnly: boolean;
    }
  | { readonly kind: 'flip'; readonly symbol: string }
  | { readonly kind: 'close_all' }
  | { readonly kind: 'leverage'; readonly symbol: string; readonly leverage: number; readonly marginMode: VenueMarginMode }
  | { readonly kind: 'margin'; readonly symbol: string; readonly direction: 'add' | 'remove'; readonly amount: Amount }
  | { readonly kind: 'cancel'; readonly orderIds: readonly string[] | 'all'; readonly symbol: string | null };

export interface ReplayEvent {
  readonly atMs: number;
  readonly symbol: string;
  readonly what: 'decision' | 'fill' | 'stop' | 'target' | 'liquidation' | 'funding' | 'refused';
  readonly side: 'buy' | 'sell' | null;
  readonly size: Amount | null;
  readonly price: Amount | null;
  readonly fee: Amount | null;
  readonly realisedPnl: Amount | null;
  readonly words: string;
}

export interface ReplayFrame {
  readonly atMs: number;
  readonly equity: Amount;
  readonly openProfit: Amount;
  readonly cash: Amount;
  readonly positions: readonly ReplayPosition[];
  readonly events: readonly ReplayEvent[];
}

/** Exact bigint decomposition of (endEquity - startEquity). Always satisfies pricePnl + liquidationPnl + feesTotal + fundingTotal === change. */
export interface ReplayBreakdown {
  readonly pricePnl: Amount;
  readonly liquidationPnl: Amount;
  readonly feesTotal: Amount;
  readonly fundingTotal: Amount;
}

export interface ReplayFutureOutcome {
  readonly label: string;
  readonly refused: string | null;
  readonly startEquity: Amount;
  readonly endEquity: Amount;
  readonly change: Amount;
  readonly breakdown: ReplayBreakdown;
  readonly endPositions: readonly ReplayPosition[];
  readonly events: readonly ReplayEvent[];
  readonly frames: readonly ReplayFrame[];
}

export interface ReplayReceiptLine {
  readonly key: string;
  readonly label: string;
  readonly detail: string;
  /** Exact 18-decimal difference contributed by this line (zero for a display-only sub-cent rounding row). */
  readonly amount: Amount;
  /** Exact cent-stepped display amount for this line; summing all lines equals differenceCents. */
  readonly cents: Amount;
}

export interface ReplayStepMark {
  readonly symbol: string;
  readonly markPrice: Amount;
}

export interface ReplayStepMarks {
  readonly atMs: number;
  readonly marks: readonly ReplayStepMark[];
}

export interface ReplayRunResult {
  readonly scenarioId: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly startEquity: Amount;
  readonly revealedCandles: readonly ReplayMarketCandles[];
  readonly stepMarks: readonly ReplayStepMarks[];
  readonly baseline: ReplayFutureOutcome;
  readonly changed: ReplayFutureOutcome;
  readonly difference: Amount;
  readonly differenceCents: Amount;
  readonly receipt: readonly ReplayReceiptLine[];
  /** Price and exit P&L since the opening mark, excluding liquidation, fees and funding. */
  readonly priceByMarket?: readonly { readonly symbol: string; readonly pricePnlA: Amount; readonly pricePnlB: Amount }[];
  readonly traderChangeBeforeFunding?: Amount;
  readonly identical: boolean;
  /** What the real public address actually executed during [startMs, endMs], revealed only after running. Never told of an account that is lent. */
  readonly actualEvents: readonly ReplayEvent[];
  readonly gaps: readonly string[];
}

export type ReplayAddressFailure =
  'not_an_address' | 'nothing_there' | 'no_window' | 'too_old' | 'no_answer' | 'unreadable' | 'too_many_waiting' | 'too_often';

export type ReplayAddressResult =
  | { readonly ok: true; readonly scenario: ReplayScenarioPublic }
  | { readonly ok: false; readonly failure: ReplayAddressFailure; readonly words: string };

export type ReplayFrom = { readonly address: string } | { readonly book: string };

/** Non-blocking public replay lookup progress state — never cuts off at an HTTP timeout. */
export interface ReplayLookupState {
  readonly id: string;
  readonly state: 'waiting' | 'reading' | 'done' | 'failed' | 'cancelled';
  readonly ahead: number;
  readonly phase: string;
  readonly outcome: ReplayAddressResult | null;
}

export type ReplayLookupRequest =
  { readonly kind: 'start'; readonly from: ReplayFrom } | { readonly kind: 'poll' } | { readonly kind: 'cancel' };

/** Optional closed-trade window scope for own-account replay. */
export interface ReplayTradeScope {
  readonly symbol: string;
  readonly openedAt: number;
  readonly closedAt: number;
}

/** INTAFACED's own part of the fee on a perpetual order of one account: in every market, and in those that have a rate of their own. */
export interface ReplayPlatformFees {
  readonly feeBps: Amount;
  readonly markets: readonly { readonly symbol: string; readonly feeBps: Amount }[];
}

export type ReplayOwnLookupRequest =
  /** Without `fees` no order of this account carries a part of ours. */
  | { readonly kind: 'start'; readonly trade?: ReplayTradeScope; readonly fees?: ReplayPlatformFees }
  | { readonly kind: 'poll' }
  | { readonly kind: 'cancel' };

export interface ReplayRunRequest {
  readonly scenarioId: string;
  readonly decisionB: ReplayDecision;
  readonly decisionA?: ReplayDecision;
}
