/** What moved: only what really trades, at a price that can be trusted. */
import { add, compare, dec, str, sub, ZERO, type Scaled } from '../../../data/decimal';
import { dayOf } from '../../base/day';
import type { Dec, Market, MarketId, Quote, Time } from '../../plug';
import type { Asset, Moved } from '../../plug/markets';

/** Traded in 24 hours: below that one order makes a "winner". On a test network one order always does, and there a little is a lot. */
const ENOUGH: Readonly<Record<'real' | 'test', Dec>> = { real: '1000000', test: '1000' };
/** Further than a fiftieth from the real price, and the change is this market's own noise. */
const FIFTY = 50n;
const ROWS = 20;
/** Whether the prices are the real market's or a test network's own. */
export type Prices = keyof typeof ENOUGH;

export interface Counted {
  change: Scaled;
  volume: Scaled;
}
/** Null: it doesn't count. */
export function counted(quote: Quote | undefined, prices: Prices): Counted | null {
  const [change, volume, mark, index] = [dec(quote?.change24h), dec(quote?.volume24h), dec(quote?.mark), dec(quote?.index)];
  if (change === null || volume === null || mark === null || volume < (dec(ENOUGH[prices]) ?? ZERO)) return null;
  const apart = index === null ? ZERO : sub(mark, index);
  if (index !== null && index > ZERO && (apart < ZERO ? -apart : apart) * FIFTY > index) return null;
  return { change, volume };
}

export function movedOf(
  assets: readonly Asset[],
  quotes: Readonly<Record<MarketId, Quote>>,
  prices: Prices,
  group?: Market['group'],
  now: Time = Date.now(),
): Moved {
  const all = assets.flatMap((asset) => {
    const seen = !group || asset.group === group ? counted(quotes[asset.main], prices) : null;
    return seen ? [{ asset, ...seen, shown: dec(dayOf(quotes[asset.main], now).move) ?? seen.change }] : [];
  });
  // The order goes by the figure that stands beside each name. How many rose and fell is counted over the same 24 hours for all of them.
  const by = [...all].sort((a, b) => compare(b.shown, a.shown));
  const up = by.filter((x) => x.shown > ZERO);
  const down = by.filter((x) => x.shown < ZERO).reverse();
  const take = (list: typeof all): Asset[] => list.slice(0, ROWS).map((x) => x.asset);
  return {
    up: take(up),
    down: take(down),
    busy: take([...all].sort((a, b) => compare(b.volume, a.volume))),
    rose: all.filter((x) => x.change > ZERO).length,
    fell: all.filter((x) => x.change < ZERO).length,
    traded: str(all.reduce((sum, x) => add(sum, x.volume), ZERO)),
  };
}
