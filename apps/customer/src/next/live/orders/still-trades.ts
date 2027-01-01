import type { OverTime } from '../../plug';
import { OVER_TIME, twapLeft, UNREAD_OVER_TIME, workingTwap } from '../../base/spread';
import { stopNoun } from '../../base/stop-words';
import { add, cmp, min } from '../../base/dec';
import { clock, coinOf, shown } from './words';

/** What the exchange works off over time in every market. Null: it couldn't be read. Absent: nobody has asked yet. */
export type Pieces = readonly OverTime[] | null | undefined;
type Side = 'long' | 'short';
type Said = { readonly field: 'market' | 'stop'; readonly code: string; readonly words: string; readonly weight: 'warns' };
const warns = (field: Said['field'], words: string): Said => ({ field, code: OVER_TIME, words, weight: 'warns' });
/** One that nobody could read may be running in any market. */
export const unreadPieces = (coin?: string): Said => warns('market', `${UNREAD_OVER_TIME}. One may still trade${coin ? ` ${coin}` : ''}.`);

const does = (one: OverTime): string => {
  const what = `${one.side === 'buy' ? 'buys' : 'sells'} up to ${shown(twapLeft(one))} ${coinOf(one.market)}`;
  if (one.startsAt) return `A TWAP that starts ${one.startsAt.above ? 'above' : 'below'} ${shown(one.startsAt.price)} ${what}`;
  return `A TWAP still ${what}${one.ends !== null && one.ends > Date.now() ? ` until ${clock(one.ends)}` : ''}`;
};
const opens = (one: OverTime): Side => (one.side === 'buy' ? 'long' : 'short');
type Position = { readonly side: Side; readonly size: string };

const covers = (rest: Position, market: string) => `This ${stopNoun(rest.side)} is for the ${shown(rest.size)} ${coinOf(market)} open now.`;

/** Orders that add can fill later, so never net them against the opposite side. Reduce-only orders can fill first, but only to flat. */
function effects(pieces: readonly OverTime[], market: string, rest: Position | null, field: Said['field']): Said[] {
  const here = pieces.filter((one) => one.market === market && workingTwap(one));
  return (['buy', 'sell'] as const).flatMap((side) => {
    const rows = here.filter((one) => one.side === side && (!one.closesOnly || (rest && opens(one) !== rest.side)));
    const first = rows[0];
    if (!first) return [];
    const way = opens(first);
    let reduces = '0',
      other = '0';
    for (const one of rows) {
      if (one.closesOnly) reduces = add(reduces, twapLeft(one));
      else other = add(other, twapLeft(one));
    }
    const total = add(min(reduces, rest?.size ?? '0'), other);
    const what =
      rows.length === 1 ? `${does(first)},` : `${rows.length} TWAPs can ${side} up to ${shown(total)} ${coinOf(market)} together`;
    const when =
      rows.length === 1
        ? ''
        : rows
            .flatMap(({ startsAt }) => (startsAt ? [` One starts ${startsAt.above ? 'above' : 'below'} ${shown(startsAt.price)}.`] : []))
            .join('');
    const say = (effect: string) => [warns(field, `${what} and ${effect}${when}`)];
    if (!rest) return say(`can open a new ${way} after this close.`);
    if (way === rest.side) return say(`can add to your ${way}.${field === 'stop' ? ' ' + covers(rest, market) : ''}`);
    if (cmp(total, rest.size) > 0)
      return say(`can turn your ${rest.side} into a ${way}.${field === 'stop' ? ' That one has no stop.' : ''}`);
    if (field === 'stop') return [];
    return say(`${rows.length === 1 ? 'makes' : 'can make'} your ${rest.side} smaller.`);
  });
}

/** What they do once a close is through. `rest`: what stays open then. Null: nothing. */
export function afterClosing(pieces: Pieces, market: string, rest: Position | null): Said[] {
  if (pieces === undefined) return [];
  return pieces === null ? [unreadPieces(coinOf(market))] : effects(pieces, market, rest, 'market');
}

/** A stop is for what is open now. A reduction alone leaves nothing uncovered. */
export function besideStop(pieces: Pieces, market: string, position: Position): Said[] {
  if (pieces === undefined) return [];
  if (pieces !== null) return effects(pieces, market, position, 'stop');
  return [warns('stop', `${unreadPieces(coinOf(market)).words} ${covers(position, market)}`)];
}
