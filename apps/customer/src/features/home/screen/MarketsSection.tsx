import { type Loadable, type TickerRow } from './deps';
import { type Listing } from './select';
import { priceText as marketPriceText } from '../../trade';

export type Tickers = Loadable<Record<string, TickerRow>>;

export function priceText(item: Listing, ticker: TickerRow | undefined): string {
  return marketPriceText(item.market, ticker?.last);
}
