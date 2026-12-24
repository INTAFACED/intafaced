import { add, compare, dec, str, sumOf, ZERO, type Scaled } from '../../../data/decimal';
import type { MarketId, Position, Trade } from '../../plug';
import type { Did } from '../../plug/markets';

const total = (all: readonly string[]): Scaled => sumOf(all.map((one) => dec(one) ?? ZERO));

/** What one asset did for this person. Null: neither an open position nor a trade that is over. */
export function didOf(markets: readonly MarketId[], positions: readonly Position[], trades: readonly Trade[]): Did | null {
  const open = positions.filter((one) => markets.includes(one.market));
  const over = trades.filter((one) => markets.includes(one.market));
  if (open.length === 0 && over.length === 0) return null;
  const closed = total(over.map((one) => one.result));
  const profit = total(open.map((one) => one.profit));
  const by = over.map((one) => dec(one.result) ?? ZERO).sort(compare);
  const [worst, best] = [by[0], by.at(-1)];
  return {
    total: str(add(closed, profit)),
    closed: str(closed),
    open: str(profit),
    funding: str(total(open.map((one) => one.paid?.funding ?? '0'))),
    ...(open.some((one) => one.paid === null) ? { unread: ['funding'] as const } : {}),
    trades: over.length,
    won: by.filter((one) => one > ZERO).length,
    best: best === undefined ? null : str(best),
    worst: worst === undefined ? null : str(worst),
  };
}
