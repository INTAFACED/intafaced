/** What each closed trade was, in the few figures the reading compares. Money stays exact; a `ChartValue` is only compared and never said as money. */
import { add, compare, dec, ratio, str, sub, times, ZERO, type Scaled } from '../../../data/decimal';
import { chartValue, type ChartValue } from '../../../shared/chart-value';
import type { MarketId, Side, Time, Trade } from '../../plug';
import { coinOf } from '../orders/words';
import type { Ended } from '../trades-of';

export interface Fact {
  readonly id: string;
  readonly market: MarketId;
  readonly coin: string;
  readonly side: Side;
  readonly ended: Trade['ended'];
  readonly from: Time;
  readonly to: Time;
  readonly result: Scaled;
  readonly closed: Scaled;
  readonly fees: Scaled;
  /** The most it was worth at once, at its average entry. */
  readonly peak: Scaled;
  /** What was added to it while it stood behind by more than `BEHIND`, as a share of the most it was worth. */
  readonly behind: ChartValue;
  /** What was opened, by whether it took the price of the market or waited for it, and the exchange's fee for each. */
  readonly took: Entered;
  readonly waited: Entered;
  /** The result as a share of the most it was worth: so that a small trade counts as much as a large one where trades are compared. */
  readonly share: ChartValue;
}
export interface Entered {
  readonly value: Scaled;
  readonly fees: Scaled;
}
/** An add a hair below the entry is one order that filled in parts. From here on it is another decision: 0.3 %. */
const BEHIND = dec('0.003')!;
const NOTHING: Entered = { value: ZERO, fees: ZERO };

export function factOf({ trade, closed, fees, steps }: Ended): Fact {
  let [held, entry, peak, behind] = [ZERO, ZERO, ZERO, ZERO];
  let [took, waited] = [NOTHING, NOTHING];
  for (const one of steps) {
    if (!one.adds) {
      held = sub(held, one.amount);
      continue;
    }
    const value = times(one.amount, one.price);
    const worse = trade.side === 'long' ? sub(entry, one.price) : sub(one.price, entry);
    if (held > ZERO && worse > times(entry, BEHIND)) behind = add(behind, value);
    entry = ratio(add(times(held, entry), value), add(held, one.amount)) ?? entry;
    held = add(held, one.amount);
    const worth = times(held, entry);
    if (worth > peak) peak = worth;
    const all = dec(one.fill.amount) ?? ZERO;
    const fee = all > ZERO ? ((dec(one.fill.venueFee) ?? ZERO) * one.amount) / all : ZERO;
    if (one.fill.role === 'taker') took = { value: add(took.value, value), fees: add(took.fees, fee) };
    else waited = { value: add(waited.value, value), fees: add(waited.fees, fee) };
  }
  const result = dec(trade.result) ?? ZERO;
  const part = (value: Scaled) => chartValue(str(ratio(value, peak) ?? ZERO));
  return {
    id: trade.id,
    market: trade.market,
    coin: coinOf(trade.market),
    side: trade.side,
    ended: trade.ended,
    from: trade.openedAt,
    to: trade.closedAt,
    result,
    closed,
    fees,
    peak,
    behind: part(behind),
    took,
    waited,
    share: part(result),
  };
}
/** The one that closed first stands first. */
export const factsOf = (ended: readonly Ended[]): Fact[] => ended.map(factOf).sort((a, b) => a.to - b.to || a.from - b.from);

export const resultOf = (facts: readonly Pick<Fact, 'result'>[]): Scaled => facts.reduce((sum, one) => add(sum, one.result), ZERO);
export const bySize = (a: Fact, b: Fact): number => compare(a.result, b.result);
