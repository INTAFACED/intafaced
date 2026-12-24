import { add, compare, dec, ratio, str, sub, times, ZERO, type Scaled } from '../../data/decimal';
import type { VenueFill, VenueFundingPayment } from '../../features/trade/venue-api';
import type { Trade } from '../plug';

const size = (value: Scaled) => (value < ZERO ? -value : value);

/** A trade that ended and that `tradesOf` can't tell, because it began before the fills we read. A sum over that time leaves it out. */
export interface Untold {
  market: string;
  at: number;
}
export function untoldOf(fills: readonly VenueFill[]): Untold[] {
  /** The markets whose open trade was seen from its first fill. */
  const seen = new Set<string>();
  const ends: Untold[] = [];
  for (const one of [...fills].sort((a, b) => Date.parse(a.filledAt) - Date.parse(b.filledAt))) {
    // Buying and selling a coin opens and closes nothing. The exchange says a position before a fill only for futures.
    if (one.positionBefore === undefined && !/-PERP$/i.test(one.symbol)) continue;
    const before = one.positionBefore === undefined ? null : dec(one.positionBefore);
    const [amount, price] = [dec(one.amount), dec(one.price)];
    const readable = before !== null && amount !== null && price !== null;
    if (readable && before === ZERO) {
      seen.add(one.symbol);
      continue;
    }
    const after = readable ? (one.side === 'buy' ? add(before, amount) : sub(before, amount)) : null;
    if (before !== null && after !== null && after !== ZERO && before > ZERO === after > ZERO) continue;
    // One that can't be read may have ended it. The rest of a fill that turned opened a trade `tradesOf` doesn't tell either.
    if (!seen.has(one.symbol) || !readable) ends.push({ market: one.symbol, at: Date.parse(one.filledAt) });
    seen.delete(one.symbol);
  }
  return ends;
}

function byMarket<T extends { readonly symbol: string }>(rows: readonly T[]): Map<string, T[]> {
  const by = new Map<string, T[]>();
  for (const one of rows) {
    const known = by.get(one.symbol);
    if (known) known.push(one);
    else by.set(one.symbol, [one]);
  }
  return by;
}
/** What the order was that ended it. The exchange itself closing one for other reasons than its loss has no word here. */
const ENDS: Record<NonNullable<VenueFill['origin']>, Trade['ended']> = {
  user: 'by hand',
  stop: 'stop',
  take_profit: 'target',
  liquidation: 'liquidation',
  adl: 'unknown',
};
/**
 * One trade is everything between flat and flat. Only one whose first fill the venue showed from flat is told: what
 * began before the fills we read has an entry nobody here knows. What it earned counts its fees and the funding of its own time.
 */
export function tradesOf(fills: readonly VenueFill[], payments: readonly VenueFundingPayment[]): Trade[] {
  // months of both are thousands of rows, so each is read once and lies with its market
  const paid = byMarket(payments.map((one) => ({ symbol: one.symbol, at: Date.parse(one.periodAt), amount: dec(one.amount) ?? ZERO })));
  const fundingIn = (market: string, from: number, to: number) =>
    (paid.get(market) ?? []).reduce((sum, one) => (one.at >= from && one.at <= to ? add(sum, one.amount) : sum), ZERO);
  const done: Trade[] = [];
  for (const [market, rows] of byMarket(fills)) {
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
      if (entry !== null && exit !== null) {
        const [openedAt, closedAt] = [Date.parse(open.first.filledAt), Date.parse(one.filledAt)];
        done.push({
          id: `${market}:${open.first.fillId}`,
          market,
          side: open.side,
          size: str(open.in),
          entry: str(entry),
          exit: str(exit),
          openedAt,
          closedAt,
          result: str(add(open.result, fundingIn(market, openedAt, closedAt))),
          ended: one.origin ? ENDS[one.origin] : 'unknown',
        });
      }
      // the rest of a fill that turned opened another trade, whose own fee the venue doesn't tell apart
      open = null;
    }
  }
  return done.sort((a, b) => compare(BigInt(b.closedAt), BigInt(a.closedAt)));
}
