/**
 * Isolated ten-minute twin-future replay contract.
 * Replays two identical markets side-by-side (do nothing vs one changed decision) on isolated in-memory engines
 * that never touch any user's real account.
 */
import type { Dec, Live, MarketId, Side, Time } from '../plug.ts';

export type ReplaySourceKind = 'recorded' | 'address' | 'borrowed' | 'practice';

export interface ReplayOwnOwner {
  readonly address: string | null;
  readonly unknown: boolean;
}

export interface ReplayCandle {
  readonly openMs: Time;
  readonly openPrice: Dec;
  readonly highPrice: Dec;
  readonly lowPrice: Dec;
  readonly closePrice: Dec;
  readonly baseVolume: Dec;
}

export interface ReplayMarketCandles {
  readonly symbol: MarketId;
  readonly candles: readonly ReplayCandle[];
}

export interface ReplayMarketInfo {
  readonly symbol: MarketId;
  readonly coin: string;
  readonly szDecimals: number;
  readonly maxLeverage: number;
  readonly onlyIsolated: boolean;
  readonly tickSize: Dec;
  readonly lotSize: Dec;
  readonly markPrice: Dec;
  readonly bid: Dec;
  readonly ask: Dec;
  /** What this market charges the account at that minute. Without them it is the account's own rate. */
  readonly makerFeeBps?: Dec;
  readonly takerFeeBps?: Dec;
  /** Our own part on top of that, rounded by itself. Absent: this account pays none. */
  readonly platformFeeBps?: Dec;
}

export interface ReplayPosition {
  readonly symbol: MarketId;
  readonly side: Side;
  readonly size: Dec;
  readonly entryPrice: Dec;
  readonly markPrice: Dec;
  readonly margin: Dec;
  readonly leverage: number;
  readonly marginMode: 'cross' | 'isolated';
  readonly unrealisedPnl: Dec;
  /** Null alone means unknown. */
  readonly liquidationPrice: Dec | null;
  /** The engine ruled it out: no price takes this position. */
  readonly noLiquidation?: true;
}

export interface ReplayOrder {
  readonly id: string;
  readonly symbol: MarketId;
  readonly side: 'buy' | 'sell';
  readonly kind: 'limit' | 'stop' | 'target';
  readonly price: Dec;
  readonly triggerPrice: Dec | null;
  readonly size: Dec;
  readonly reduceOnly: boolean;
  /** Our own part that this order was placed with. Absent: its market's. */
  readonly platformFeeBps?: Dec;
}

export interface ReplayScenarioSummary {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly source: ReplaySourceKind;
  readonly startMs: Time;
  readonly endMs: Time;
  readonly markets: readonly MarketId[];
  readonly startEquity: Dec;
}

export interface ReplayScenarioPublic {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly source: ReplaySourceKind;
  readonly address: string | null;
  readonly tradeScoped?: boolean;
  readonly partialSearch?: boolean;
  readonly startMs: Time;
  readonly endMs: Time;
  readonly primaryMarket: MarketId;
  readonly markets: readonly ReplayMarketInfo[];
  readonly leadCandles: readonly ReplayMarketCandles[];
  readonly startEquity: Dec;
  readonly startCash: Dec;
  readonly free: Dec;
  readonly marginUsed: Dec;
  readonly openProfit: Dec;
  readonly makerFeeBps: Dec;
  readonly takerFeeBps: Dec;
  readonly positions: readonly ReplayPosition[];
  readonly orders: readonly ReplayOrder[];
  /** Whether `orders` holds every one that stood then. Absent: the service doesn't say. */
  readonly ordersWhole?: boolean;
  readonly gaps: readonly string[];
}

export type ReplayDecision =
  | null
  | {
      readonly kind: 'protect';
      readonly symbol: MarketId;
      readonly stopAction: 'keep' | 'none' | 'set' | 'entry';
      readonly stopPrice: Dec | null;
      readonly targetAction: 'keep' | 'none' | 'set';
      readonly targetPrice: Dec | null;
    }
  | {
      readonly kind: 'close';
      readonly symbol: MarketId;
      readonly share: Dec;
      readonly orderType: 'market' | 'limit';
      readonly price: Dec | null;
      readonly stopAction?: 'keep' | 'none' | 'set' | 'entry';
      readonly stopPrice?: Dec | null;
      readonly targetAction?: 'keep' | 'none' | 'set';
      readonly targetPrice?: Dec | null;
    }
  | {
      readonly kind: 'open';
      readonly symbol: MarketId;
      readonly side: Side;
      readonly size: Dec;
      readonly orderType: 'market' | 'limit';
      readonly price: Dec | null;
      readonly leverage: number | null;
      readonly stopPrice: Dec | null;
      readonly targetPrice: Dec | null;
      readonly reduceOnly: boolean;
    }
  | { readonly kind: 'flip'; readonly symbol: MarketId }
  | { readonly kind: 'close_all' }
  | { readonly kind: 'leverage'; readonly symbol: MarketId; readonly leverage: number; readonly marginMode: 'cross' | 'isolated' }
  | { readonly kind: 'margin'; readonly symbol: MarketId; readonly direction: 'add' | 'remove'; readonly amount: Dec }
  | { readonly kind: 'cancel'; readonly orderIds: readonly string[] | 'all'; readonly symbol: MarketId | null };

export interface ReplayEvent {
  readonly atMs: Time;
  readonly symbol: MarketId;
  readonly what: 'decision' | 'fill' | 'stop' | 'target' | 'liquidation' | 'funding' | 'refused';
  readonly side: 'buy' | 'sell' | null;
  readonly size: Dec | null;
  readonly price: Dec | null;
  readonly fee: Dec | null;
  readonly realisedPnl: Dec | null;
  readonly words: string;
}

export interface ReplayFrame {
  readonly atMs: Time;
  readonly equity: Dec;
  readonly openProfit: Dec;
  readonly cash: Dec;
  readonly positions: readonly ReplayPosition[];
  readonly events: readonly ReplayEvent[];
}

export interface ReplayBreakdown {
  readonly pricePnl: Dec;
  readonly liquidationPnl: Dec;
  readonly feesTotal: Dec;
  readonly fundingTotal: Dec;
}

export interface ReplayFutureOutcome {
  readonly label: string;
  readonly refused: string | null;
  readonly startEquity: Dec;
  readonly endEquity: Dec;
  readonly change: Dec;
  readonly breakdown: ReplayBreakdown;
  readonly endPositions: readonly ReplayPosition[];
  readonly events: readonly ReplayEvent[];
  readonly frames: readonly ReplayFrame[];
}

export interface ReplayReceiptLine {
  readonly key: string;
  readonly label: string;
  readonly detail: string;
  readonly amount: Dec;
  readonly cents: Dec;
}

export interface ReplayStepMarks {
  readonly atMs: Time;
  readonly marks: readonly { readonly symbol: MarketId; readonly markPrice: Dec }[];
}

export interface ReplayRunResult {
  readonly scenarioId: string;
  readonly startMs: Time;
  readonly endMs: Time;
  readonly startEquity: Dec;
  readonly revealedCandles: readonly ReplayMarketCandles[];
  readonly stepMarks: readonly ReplayStepMarks[];
  readonly baseline: ReplayFutureOutcome;
  readonly changed: ReplayFutureOutcome;
  readonly difference: Dec;
  readonly differenceCents: Dec;
  readonly receipt: readonly ReplayReceiptLine[];
  readonly priceByMarket?: readonly { readonly symbol: string; readonly pricePnlA: Dec; readonly pricePnlB: Dec }[];
  readonly traderChangeBeforeFunding?: Dec;
  readonly identical: boolean;
  readonly actualEvents: readonly ReplayEvent[];
  readonly gaps: readonly string[];
}

export type ReplayAddressFailure =
  | 'not_an_address'
  | 'nothing_there'
  | 'no_window'
  | 'too_old'
  | 'no_answer'
  | 'unreadable'
  | 'too_many_waiting'
  | 'too_often';

export type ReplayAddressResult =
  | { readonly ok: true; readonly scenario: ReplayScenarioPublic }
  | { readonly ok: false; readonly failure: ReplayAddressFailure; readonly words: string };

export type ReplayFrom = { readonly address: string } | { readonly book: string };

export type ReplayCallResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly words: string };

export interface ReplayTrade {
  readonly market: MarketId;
  readonly openedAt: Time;
  readonly closedAt: Time;
}

export interface ReplayLookupOptions {
  readonly onProgress?: (phase: string) => void;
  readonly signal?: AbortSignal;
}

export interface ReplayOwnLookupOptions extends ReplayLookupOptions {
  readonly trade?: ReplayTrade;
}

export interface ReplayPart {
  scenarios(): Promise<ReplayCallResult<readonly ReplayScenarioSummary[]>>;
  scenario(scenarioId: string): Promise<ReplayCallResult<ReplayScenarioPublic>>;
  fromAddress(from: ReplayFrom, opts?: ReplayLookupOptions): Promise<ReplayCallResult<ReplayAddressResult>>;
  /**
   * Looks for the ten minutes of the account that stands on screen before anybody asks for them, and says when they began, or null: it has none to
   * show. The room takes over what was begun or found here. Unknown: nobody could say, so they are looked for again when somebody asks.
   */
  ahead?(from: ReplayFrom): Live<Time | null>;
  ownAccount?(opts?: ReplayOwnLookupOptions): Promise<ReplayCallResult<ReplayAddressResult>>;
  readonly ownOwner?: Live<ReplayOwnOwner>;
  run(args: {
    readonly scenarioId: string;
    readonly decisionB: ReplayDecision;
    readonly decisionA?: ReplayDecision;
  }): Promise<ReplayCallResult<ReplayRunResult>>;
}
