import type { OverTime } from '../../plug';
import { OVER_TIME, UNREAD_OVER_TIME } from '../../base/spread';
import { stopNoun } from '../../base/stop-words';
import { compare, dec, str, sub, ZERO } from './amounts';
import { clock, coinOf, shown } from './words';

/** What the exchange works off over time in every market. Null: it couldn't be read. Absent: nobody has asked yet. */
export type Pieces = readonly OverTime[] | null | undefined;
type Side = 'long' | 'short';
type Said = { readonly field: 'market' | 'stop'; readonly code: string; readonly words: string; readonly weight: 'warns' };
const warns = (field: Said['field'], words: string): Said => ({ field, code: OVER_TIME, words, weight: 'warns' });
/** One that nobody could read may be running in any market. */
export const unreadPieces = (coin?: string): Said => warns('market', `${UNREAD_OVER_TIME}. One may still trade${coin ? ` ${coin}` : ''}.`);

/** What has traded only grows, so what is left is at most this, and all of it where nobody said what has traded. */
const leftOf = (one: OverTime) => sub(dec(one.size) ?? ZERO, one.filled === null ? ZERO : (dec(one.filled) ?? ZERO));
const does = (one: OverTime): string => {
  const what = `${one.side === 'buy' ? 'buys' : 'sells'} up to ${shown(str(leftOf(one)))} ${coinOf(one.market)}`;
  if (one.startsAt) return `A TWAP that starts ${one.startsAt.above ? 'above' : 'below'} ${shown(one.startsAt.price)} ${what}`;
  return `A TWAP still ${what}${one.ends !== null && one.ends > Date.now() ? ` until ${clock(one.ends)}` : ''}`;
};
const opens = (one: OverTime): Side => (one.side === 'buy' ? 'long' : 'short');
const inMarket = (pieces: readonly OverTime[], market: string) => pieces.filter((one) => one.market === market && leftOf(one) > ZERO);

/** What they do once a close is through. `rest`: what stays open then. Null: nothing. */
export function afterClosing(pieces: Pieces, market: string, rest: { readonly side: Side; readonly size: string } | null): Said[] {
  if (pieces === undefined) return [];
  if (pieces === null) return [unreadPieces(coinOf(market))];
  return inMarket(pieces, market).flatMap((one) => {
    const way = opens(one);
    if (!rest) return one.closesOnly ? [] : [warns('market', `${does(one)}, and can open a new ${way} after this close.`)];
    if (way === rest.side) return one.closesOnly ? [] : [warns('market', `${does(one)}, and can add to your ${rest.side}.`)];
    const turns = !one.closesOnly && compare(leftOf(one), dec(rest.size) ?? ZERO) > 0;
    return [
      warns('market', `${does(one)}, and ${turns ? `can turn your ${rest.side} into a ${way}` : `makes your ${rest.side} smaller`}.`),
    ];
  });
}

/** What they do to a stop, which is for what is open at this moment. One that only makes the trade smaller leaves nothing without it. */
export function besideStop(pieces: Pieces, market: string, { side, size }: { readonly side: Side; readonly size: string }): Said[] {
  if (pieces === undefined) return [];
  const coin = coinOf(market);
  const covers = `This ${stopNoun(side)} is for the ${shown(size)} ${coin} open now.`;
  if (pieces === null) return [warns('stop', `${unreadPieces(coin).words} ${covers}`)];
  return inMarket(pieces, market).flatMap((one) => {
    if (one.closesOnly) return [];
    if (opens(one) === side) return [warns('stop', `${does(one)}, and can add to your ${side}. ${covers}`)];
    return compare(leftOf(one), dec(size) ?? ZERO) > 0
      ? [warns('stop', `${does(one)}, and can turn your ${side} into a ${opens(one)}. That one has no stop.`)]
      : [];
  });
}
