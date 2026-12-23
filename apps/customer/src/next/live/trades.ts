import { add, compare, dec, ratio, str, sub, times, ZERO, type Scaled } from '../../data/decimal';
import type { VenueFill } from '../../features/trade/venue-api';
import type { Live, Trade } from '../plug';
import { endings, readFills, whose } from './account';
import { live, map } from './store';

const size = (value: Scaled) => (value < ZERO ? -value : value);

/**
 * One trade is everything between flat and flat. Only one whose first fill the venue showed from flat is told: what
 * began before the fills we read has an entry nobody here knows.
 */
export function tradesOf(fills: readonly VenueFill[], ended: ReadonlyMap<string, 'stop' | 'target'>): Trade[] {
  const done: Trade[] = [];
  const by = new Map<string, VenueFill[]>();
  for (const one of fills) by.set(one.symbol, [...(by.get(one.symbol) ?? []), one]);
  for (const [market, rows] of by) {
    rows.sort((a, b) => Date.parse(a.filledAt) - Date.parse(b.filledAt));
    let open: {
      first: VenueFill;
      side: 'long' | 'short';
      in: Scaled;
      inValue: Scaled;
      out: Scaled;
      outValue: Scaled;
      result: Scaled;
    } | null = null;
    for (const one of rows) {
      const before = one.positionBefore === undefined ? null : dec(one.positionBefore);
      const amount = dec(one.amount);
      const price = dec(one.price);
      if (before === null || amount === null || price === null) {
        open = null;
        continue;
      }
      const after = one.side === 'buy' ? add(before, amount) : sub(before, amount);
      if (before === ZERO)
        open = {
          first: one,
          side: one.side === 'buy' ? 'long' : 'short',
          in: ZERO,
          inValue: ZERO,
          out: ZERO,
          outValue: ZERO,
          result: ZERO,
        };
      if (!open) continue;
      const turns = before !== ZERO && after !== ZERO && before > ZERO !== after > ZERO;
      const grows = size(after) > size(before) && !turns;
      const part = turns ? size(before) : amount;
      if (grows) {
        open.in = add(open.in, part);
        open.inValue = add(open.inValue, times(part, price));
      } else {
        open.out = add(open.out, part);
        open.outValue = add(open.outValue, times(part, price));
      }
      const fees = add(dec(one.venueFee) ?? ZERO, dec(one.builderFee) ?? ZERO);
      open.result = sub(add(open.result, dec(one.realisedPnl) ?? ZERO), fees);
      if (after !== ZERO && !turns) continue;
      const entry = open.in > ZERO ? ratio(open.inValue, open.in) : null;
      const exit = open.out > ZERO ? ratio(open.outValue, open.out) : null;
      if (entry !== null && exit !== null)
        done.push({
          id: `${market}:${open.first.fillId}`,
          market,
          side: open.side,
          size: str(open.in),
          entry: str(entry),
          exit: str(exit),
          openedAt: Date.parse(open.first.filledAt),
          closedAt: Date.parse(one.filledAt),
          result: str(open.result),
          ended: (one.venueClientOrderId && ended.get(one.venueClientOrderId)) || 'by hand',
        });
      // the rest of a fill that turned opened another trade, whose own fee the venue doesn't tell apart
      open = null;
    }
  }
  return done.sort((a, b) => compare(BigInt(b.closedAt), BigInt(a.closedAt)));
}

export const trades: Live<readonly Trade[]> = live(whose, (get) => map(readFills(get), (rows) => tradesOf(rows, endings(get))));
