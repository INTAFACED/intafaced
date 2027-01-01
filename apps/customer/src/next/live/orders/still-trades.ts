import type { OverTime } from '../../plug';
import { OVER_TIME, twapLeft, UNREAD_OVER_TIME } from '../../base/spread';
import { stopNoun } from '../../base/stop-words';
import { add, cmp, min, sign } from '../../base/dec';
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

/** Orders that add can fill later, so never net them against the opposite side. Reduce-only orders can fill first, but only to flat. */
function effects(pieces: readonly OverTime[], market: string, rest: Position | null, field: Said['field']): Said[] {
  const out: Said[] = [];
  const against: OverTime[] = [];
  for (const one of pieces) {
    if (one.market !== market || sign(twapLeft(one)) <= 0) continue;
    const way = opens(one);
    if (rest && way !== rest.side) {
      against.push(one);
      continue;
    }
    if (one.closesOnly) continue;
    const effect = rest ? `add to your ${rest.side}` : `open a new ${way} after this close`;
    const covers =
      field === 'stop' && rest ? ` This ${stopNoun(rest.side)} is for the ${shown(rest.size)} ${coinOf(market)} open now.` : '';
    out.push(warns(field, `${does(one)}, and can ${effect}.${covers}`));
  }
  const first = against[0];
  if (!rest || !first) return out;
  let reduces = '0',
    other = '0';
  for (const one of against) {
    if (one.closesOnly) reduces = add(reduces, twapLeft(one));
    else other = add(other, twapLeft(one));
  }
  const total = add(min(reduces, rest.size), other);
  if (cmp(total, rest.size) > 0) {
    const what =
      against.length === 1
        ? `${does(first)},`
        : `${against.length} TWAPs can ${first.side} up to ${shown(total)} ${coinOf(market)} together`;
    const when =
      against.length === 1
        ? ''
        : against
            .flatMap(({ startsAt }) => (startsAt ? [` One starts ${startsAt.above ? 'above' : 'below'} ${shown(startsAt.price)}.`] : []))
            .join('');
    out.push(
      warns(
        field,
        `${what} and can turn your ${rest.side} into a ${opens(first)}.${field === 'stop' ? ' That one has no stop.' : ''}${when}`,
      ),
    );
  } else if (field === 'market') {
    for (const one of against) out.push(warns(field, `${does(one)}, and makes your ${rest.side} smaller.`));
  }
  return out;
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
  const coin = coinOf(market);
  return [
    warns('stop', `${unreadPieces(coin).words} This ${stopNoun(position.side)} is for the ${shown(position.size)} ${coin} open now.`),
  ];
}
