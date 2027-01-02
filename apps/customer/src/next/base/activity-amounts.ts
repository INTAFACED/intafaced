/** The amounts a person reads on an Activity row, also used when looking for it. */
import { noBetter } from './cents.ts';
import { abs, cmp, isDec, isZero, mul, places, round } from './dec.ts';
import { money } from './format.ts';
import type { Dec, Trade } from '../plug.ts';
import type { Day, Line } from '../plug/money.ts';

/** The exchange tells every part of an order by itself. The last part of each trade that is over opens the whole of it. Newest line first. */
export function lastOf(lines: readonly Line[], byId: ReadonlyMap<string, Trade>): ReadonlySet<string> {
  const seen = new Set<string>(),
    out = new Set<string>();
  for (const l of lines) {
    const t = l.trade ? byId.get(l.trade) : undefined;
    if (t && !seen.has(t.id) && l.at >= t.closedAt - 1000) {
      seen.add(t.id);
      out.add(l.id);
    }
  }
  return out;
}
/** All but that last one: it says what it did itself. */
export const partOf = (l: Line, trade: Trade | undefined, last: boolean): boolean =>
  !!trade && / (bought|sold|liquidated)$/.test(l.words) && !last;
export const starts = (l: Line): boolean => / opened| increased/.test(l.words);
/** Follows the words of a line that the exchange closed by force: "ETH sold" alone reads as an order of their own. */
export const byForce = (l: Pick<Line, 'liquidation'> | null): string => (l?.liquidation ? ' · Liquidation' : '');
const isPerp = (l: Line): boolean => l.what === 'trade' && /-PERP$/i.test(l.market ?? '');
/** It closed the trade alone. Where others closed parts of it before, the whole result beside theirs would count those twice. */
export const closesAll = (l: Line, trade: Trade): boolean => {
  const size = /^(\d+(?:\.\d+)?) at /.exec(l.more ?? '')?.[1];
  return size === undefined || cmp(size, trade.traded ?? trade.size) >= 0;
};
/** Its figure is the result of the whole trade, with the fees and the funding that lines before it tell of. */
export const tellsWhole = (l: Line, trade: Trade | undefined, part: boolean): boolean =>
  !!trade && !part && !starts(l) && closesAll(l, trade);
/** The exchange's own figure for a fill leaves its fee out: a trade that lost by its fees would read as won. So a trade closed at once says its result, and a part of one what it did, fee and all. */
export const madeBy = (l: Line, trade: Trade | undefined, part: boolean): Dec | null => {
  const ends = trade && !part && !starts(l);
  return tellsWhole(l, trade, part) ? trade!.result : isPerp(l) || part || ends ? l.effect : l.amount;
};
/** It only made a trade larger, so it cost its fee and neither won nor lost. */
export const onlyFee = (l: Line, trade: Trade | undefined, part: boolean): boolean =>
  starts(l) || (isPerp(l) && (part || !trade) && (l.amount === null || isZero(l.amount)));
/** To the nearest cent; under a dime to more digits, so that a small fee is neither doubled by rounding nor shown as none. */
export const cut = (v: Dec, least: number): Dec =>
  round(v, Math.max(least, cmp(abs(v), '0.1') >= 0 ? 2 : cmp(abs(v), '0.001') >= 0 ? 4 : 6), 'half-up');

/** What went into savings or came back, as a list says it: to the cent below, the same as in the Savings room. Less than a cent keeps its digits, never $0.00. */
export const savingsMoved = (v: Dec): Dec => {
  const cents = noBetter(v);
  return isZero(cents) ? v : cents;
};

/** A day's rounding belongs to its only result. Never replace a transfer, the value of a sale or a multi-day result with one day's earnings. */
export const dayResult = (sum: Dec | null, day?: Pick<Day, 'booked' | 'cents'>): Dec | null =>
  day && sum !== null && cmp(sum, day.booked) === 0 ? day.cents : sum;

/** A spot fill can arrive with only the quantity and unit price. */
export function coinFill(l: Line) {
  const pair = /^([^\s-]+)-(?!PERP)\S+ (bought|sold)$/.exec(l.words),
    did = /^([\d.]+) at ([\d.]+)$/.exec(l.more ?? '');
  return pair && did && isDec(did[1]!) && isDec(did[2]!)
    ? { size: did[1]!, asset: pair[1]!, way: pair[2]!, price: did[2]!, usd: l.amount ? null : mul(did[1]!, did[2]!, 'half-up') }
    : null;
}

/** The unit price under an Activity line, to at most six decimal places. */
export const fillPrice = (value: Dec): string => {
  if (!isDec(value)) return '–';
  const rounded = round(value, 6, 'half-up');
  return money(rounded, { places: places(rounded) });
};

/** It hasn't arrived, and its words don't say so themselves. What is set aside hasn't even left. */
export const isUnderway = ({ state, words }: Pick<Line, 'state' | 'words'>): boolean =>
  state === 'on its way' && !/on its way|^Set aside/i.test(words);
/** What a day made isn't what came in and went out: where both stand under it, its figure says which of them it is. */
export const isBesideCash = (lines: readonly Pick<Line, 'what'>[]): boolean =>
  lines.some(({ what }) => what === 'deposit' || what === 'withdrawal' || what === 'transfer');
export const MADE_BY_TRADING = 'trades and fees';
