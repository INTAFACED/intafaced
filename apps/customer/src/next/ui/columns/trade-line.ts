/** What one line of a trade says at its right: the same figure on the Mac and on the phone, with every fee inside. */
import { cmp, isZero, neg } from '../../base/dec.ts';
import { stopNoun } from '../../base/stop-words.ts';
import type { Dec, Event, Trade } from '../../plug.ts';
import type { Line } from '../../plug/money.ts';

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
const isPerp = (l: Line): boolean => l.what === 'trade' && /-PERP$/i.test(l.market ?? '');
/** It closed the trade alone. Where others closed parts of it before, the whole result beside theirs would count those twice. */
export const closesAll = (l: Line, trade: Trade): boolean => {
  const size = /^(\d+(?:\.\d+)?) at /.exec(l.more ?? '')?.[1];
  return size === undefined || cmp(size, trade.traded ?? trade.size) >= 0;
};
/** The exchange's own figure for a fill leaves its fee out: a trade that lost by its fees would read as won. So a trade closed at once says its result, and a part of one what it did, fee and all. */
export const madeBy = (l: Line, trade: Trade | undefined, part: boolean): Dec | null => {
  const ends = trade && !part && !starts(l);
  return ends && closesAll(l, trade) ? trade.result : isPerp(l) || part || ends ? l.effect : l.amount;
};
/** The same where the trade it belongs to isn't at hand: a close counts after its fee, as its receipt does. */
export const brought = (l: Pick<Event, 'what' | 'amount' | 'effect'>): Dec | null =>
  l.what === 'trade' && l.effect && l.amount && !isZero(l.amount) ? l.effect : l.amount;
/** It only made a trade larger, so it cost its fee and neither won nor lost. */
export const onlyFee = (l: Line, trade: Trade | undefined, part: boolean): boolean =>
  starts(l) || (isPerp(l) && (part || !trade) && (l.amount === null || isZero(l.amount)));
/** All it did to what somebody has is what it cost, so the fee says it once. */
export const onlyPaid = (l: Pick<Line, 'effect' | 'fee'>): boolean =>
  !!l.effect && !!l.fee && !isZero(l.fee) && cmp(l.effect, neg(l.fee)) === 0;
/**
 * "ETH hit its auto-sell": of the line that ended a trade, where the exchange says that its own stop did it. Null: something else ended it, it ended
 * nothing, or nobody can say, and then the line keeps its own words. `b`: what the coin is called.
 */
export function byItsStop(
  l: Pick<Line, 'id' | 'what'> & Partial<Pick<Line, 'parts'>>,
  trades: readonly Trade[] | null,
  b: string,
): string | null {
  if (l.what !== 'trade') return null;
  const t = trades?.find((x) => x.closingFillId !== undefined && (x.closingFillId === l.id || !!l.parts?.includes(x.closingFillId)));
  return t?.ended === 'stop' ? `${b} hit its ${stopNoun(t.side)}` : null;
}
