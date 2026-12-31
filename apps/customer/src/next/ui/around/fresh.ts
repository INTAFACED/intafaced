/** The examples to press carry prices, and prices grow old: each is worked out from the market as it stands when they press. */
import { add, div, mul, neg, plain, sign, toStep } from '../../base/dec.ts';
import type { Plug } from '../../plug.ts';
import type { Try } from './pages.ts';

export type Prices = Pick<Plug, 'markets' | 'quotes'>;

/** Where the price can't be read the same sentence says how far away instead, which the search line understands as well. */
export function fresh({ words, of }: Try, prices?: Prices): string {
  const markets = prices?.markets.read(),
    quotes = prices?.quotes.read(),
    market = markets?.is === 'known' ? markets.value.find((one) => one.base === of && one.kind === 'perp') : undefined,
    mark = market && quotes?.is === 'known' ? quotes.value[market.id]?.mark : undefined;
  return words.replace(/\{(-?[\d.]+)\}/g, (_, away: string) =>
    market && mark
      ? plain(toStep(mul(mark, add('1', div(away, '100', 'half-up')), 'half-up'), market.priceStep(mark), 'half-up'))
      : `${sign(away) < 0 ? neg(away) : away}%`,
  );
}
