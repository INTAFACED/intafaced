/** What a market did long ago, for practising on its own chart: `ui/desk/past`. */
import type { Dec, MarketId, Step, Time } from '../plug.ts';

/** One candle with its exact prices: a practice order is filled at them, so they are never plain numbers. */
export interface PastCandle {
  readonly t: Time;
  readonly o: Dec;
  readonly h: Dec;
  readonly l: Dec;
  readonly c: Dec;
  readonly v: Dec;
}
export interface PastPart {
  /** The last candles that opened before a moment, oldest first. Empty: the exchange keeps none of that time. Null: no answer, ask again. */
  page(market: MarketId, step: Step, before: Time): Promise<readonly PastCandle[] | null>;
}
