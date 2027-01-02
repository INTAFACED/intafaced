/** What one line of a trade says at its right: the same figure on the Mac and on the phone, with every fee inside. */
import { cmp, isZero, neg } from '../../base/dec.ts';
import { stopNoun } from '../../base/stop-words.ts';
import type { Dec, Event, Trade } from '../../plug.ts';
import type { Line } from '../../plug/money.ts';

export { lastOf, madeBy, onlyFee, partOf, starts, tellsWhole } from '../../base/activity-amounts.ts';
/** Under a day whose trades began before it: their results aren't parts of what the day made. */
export const WHOLE_TRADE = 'What a trade made counts everything it paid since its first day, also before this one.';
/** The same where the trade it belongs to isn't at hand: a close counts after its fee, as its receipt does. */
export const brought = (l: Pick<Event, 'what' | 'amount' | 'effect'>): Dec | null =>
  l.what === 'trade' && l.effect && l.amount && !isZero(l.amount) ? l.effect : l.amount;
/** All it did to what somebody has is what it cost, so the fee says it once. */
export const onlyPaid = (l: Pick<Line, 'effect' | 'fee'>): boolean =>
  !!l.effect && !!l.fee && !isZero(l.fee) && cmp(l.effect, neg(l.fee)) === 0;
/**
 * "ETH hit its stop loss" or "ETH liquidated": of the line that ended a trade, where the exchange says that its own stop did it or that it closed it by
 * force. Null: something else ended it, it ended nothing, or nobody can say, and then the line keeps its own words. `b`: what the coin is called.
 */
export function byItsStop(
  l: Pick<Line, 'id' | 'what'> & Partial<Pick<Line, 'parts'>>,
  trades: readonly Trade[] | null,
  b: string,
): string | null {
  if (l.what !== 'trade') return null;
  const t = trades?.find((x) => x.closingFillId !== undefined && (x.closingFillId === l.id || !!l.parts?.includes(x.closingFillId)));
  return t?.ended === 'stop' ? `${b} hit its ${stopNoun(t.side)}` : t?.ended === 'liquidation' ? `${b} liquidated` : null;
}

/** Older activity can still arrive with the previous exit names. */
export const briefTrade = (text: string): string =>
  text
    .replace(/closed at its (?:target|take profit)/, 'hit its take profit')
    .replace(/closed by its (?:auto-sell|auto-close|stop(?: loss)?)/, 'hit its stop loss')
    .replace(/ at [\d.,]+$/, '')
    .replace(/ · \d+ h$/, '');
