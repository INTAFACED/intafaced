import { askNow } from '../../base/ask-ahead.ts';
import type { MarketId, Plug, Step } from '../../plug.ts';

export type Span = '1D' | '1W' | '1M' | '1Y';
export const WAY: Record<Span, readonly [Step, number, number]> = {
  '1D': ['15m', 96, 900_000],
  '1W': ['1h', 168, 3_600_000],
  '1M': ['4h', 180, 14_400_000],
  '1Y': ['1d', 365, 86_400_000],
};

/** At the press that opens a coin, before its page is drawn. `span`: the one the page opens with. */
export function askChart(plug: Plug, market: MarketId | null | undefined, span: Span): void {
  if (market) askNow(plug.candles(market, WAY[span][0]));
}
