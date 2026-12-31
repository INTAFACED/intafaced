import { compare, dec, str, sumOf, ZERO, type Scaled } from '../../../data/decimal';
import type { MarketId, Position, Trade } from '../../plug';
import type { Did } from '../../plug/markets';
import type { Untold } from '../trades-of';

const total = (all: readonly string[]): Scaled => sumOf(all.map((one) => dec(one) ?? ZERO));

export interface Mine {
  positions: readonly Position[];
  trades: readonly Trade[];
  untold: readonly Untold[];
  /** What came of the coins that were sold, by market. Null: what some of them cost isn't known. */
  sold: Readonly<Record<MarketId, string | null>>;
}

/** What one asset did for this person. Null: neither an open position, nor a trade that is over, nor a coin that was sold. */
export function didOf(markets: readonly MarketId[], mine: Mine): Did | null {
  const isIts = (one: { market: string }) => markets.includes(one.market);
  const [open, over, missing] = [mine.positions.filter(isIts), mine.trades.filter(isIts), mine.untold.some(isIts)];
  const sales = markets.flatMap((one) => (one in mine.sold ? [mine.sold[one] ?? null] : []));
  if (open.length === 0 && over.length === 0 && !missing && sales.length === 0) return null;
  const blind = sales.includes(null);
  const unread = [...(missing ? (['trades'] as const) : []), ...(blind ? (['coins'] as const) : [])];
  const sold = blind || sales.length === 0 ? null : total(sales.flatMap((one) => one ?? []));
  const closed = total(over.map((one) => one.result));
  const by = over.map((one) => dec(one.result) ?? ZERO).sort(compare);
  const [worst, best] = [by[0], by.at(-1)];
  return {
    closed: str(closed),
    ...(sold === null ? {} : { sold: str(sold) }),
    ...(unread.length > 0 ? { unread } : {}),
    trades: over.length,
    won: by.filter((one) => one > ZERO).length,
    best: best === undefined ? null : str(best),
    worst: worst === undefined ? null : str(worst),
  };
}
