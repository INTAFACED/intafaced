import { exitProtectsNow, standsAsExit } from '@intafaced/venue-contracts';
import { isVenueOrderWorking } from './order-status';
import type { VenueOrder } from '../../../features/trade/plain';
import type { OverTime, Spread } from '../../plug';
import { type Local, OVER_TIME, TWAP, twapLeft, twapStart, UNREAD_OVER_TIME, workingTwap } from '../../base/spread';
import { stopNoun } from '../../base/stop-words';
import { add, cmp, min } from '../../base/dec';
import { clock, coinOf, shown } from './words';

/** Separate when the exchange reports these fills independently of the position. */
type Piece = OverTime & { readonly separate?: true; readonly spread?: Spread };
/** Null: it couldn't be read. Absent: nobody has asked yet. */
export type Pieces = readonly Piece[] | null | undefined;
export interface Schedules {
  readonly overTime?: Pieces;
  readonly spreads?: { readonly rows: readonly Local[]; readonly doubt: string | undefined } | undefined;
}
type Side = 'long' | 'short';
type Said = { readonly field: 'market' | 'stop'; readonly code: string; readonly words: string; readonly weight: 'warns' };
const warns = (field: Said['field'], words: string): Said => ({ field, code: OVER_TIME, words, weight: 'warns' });
/** One that nobody could read may be running in any market. */
export const unreadPieces = (coin?: string): Said => warns('market', `${UNREAD_OVER_TIME}. One may still trade${coin ? ` ${coin}` : ''}.`);

/** `most`: what it can still trade here. A reduce-only order never trades more than is open, however much of it is left. */
const does = (one: Piece, most: string): string => {
  if (one.spread) {
    const row = one.spread;
    const when = row.paused || row.pausedByPlatform ? ' is paused. If it resumes, it' : '';
    return `Your spread${when} can ${one.side} up to ${shown(most)} ${coinOf(one.market)}`;
  }
  const what = `${one.side === 'buy' ? 'buys' : 'sells'} up to ${shown(most)} ${coinOf(one.market)}`;
  const start = twapStart(one);
  if (start) return `A ${TWAP} that starts ${start} ${what}`;
  return `A ${TWAP} still ${what}${one.ends !== null && one.ends > Date.now() ? ` until ${clock(one.ends)}` : ''}`;
};
const opens = (one: OverTime): Side => (one.side === 'buy' ? 'long' : 'short');
type Position = { readonly side: Side; readonly size: string };

const covers = (rest: Position, market: string) => `This ${stopNoun(rest.side)} is for the ${shown(rest.size)} ${coinOf(market)} open now.`;

/** Orders that add can fill later, so never net them against the opposite side. Reduce-only orders can fill first, but only to flat. */
function effects(pieces: readonly Piece[], market: string, rest: Position | null, field: Said['field']): Said[] {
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
    const local = rows.filter((one) => one.spread);
    const mixed = local.length > 0 && local.length !== rows.length;
    const kind = !local.length ? `${TWAP}s` : mixed ? 'orders' : 'spreads';
    const what =
      rows.length === 1 ? does(first, total) : `${rows.length} ${kind} can ${side} up to ${shown(total)} ${coinOf(market)} together`;
    const when =
      rows.length === 1
        ? ''
        : rows
            .map(twapStart)
            .map((start) => (start ? ` One starts ${start}.` : ''))
            .join('');
    const details = rows
      .map((one) => {
        const row = one.spread;
        if (!row)
          return mixed ? ` ${TWAP}${one.closesOnly ? ' (reduce only)' : ''} · up to ${shown(twapLeft(one))} ${coinOf(market)}.` : '';
        const part =
          rows.length > 1
            ? ` Spread${row.paused || row.pausedByPlatform ? ' (paused)' : ''} · ${shown(twapLeft(one))} ${coinOf(market)} left.`
            : '';
        const pending = row.status === 'sending' ? ' A piece is pending.' : '';
        const stop = row.stop
          ? ` The spread was set with its own stop at ${shown(row.stop)}. Changing or removing it stops the remaining pieces.`
          : '';
        return part + pending + stop;
      })
      .join('');
    const say = (effect: string, before = '') => [
      warns(field, `${before}${what}${rows.length === 1 ? ',' : ''} and ${effect}${when}${details}`),
    ];
    if (!rest) return say(`can open a new ${way} after this close.`);
    // Neither read proves which fills the position includes. Never add a fill back or subtract it a second time.
    const source = mixed ? 'scheduled' : local.length ? 'spread' : TWAP;
    const apart =
      rows.some((one) => one.separate || one.spread) && cmp(other, '0') > 0
        ? `Your position and ${source} fills were read separately. `
        : '';
    if (way === rest.side) return say(`can add to your ${way}.${field === 'stop' ? ' ' + covers(rest, market) : ''}`, apart);
    if (cmp(total, rest.size) > 0) {
      const ifCurrent = apart ? ' if both figures still hold' : '';
      return say(
        `can turn your ${rest.side} into a ${way}${ifCurrent}.${field === 'stop' ? (local.length ? ' This stop wouldn’t cover it.' : ' That one has no stop.') : ''}`,
        apart,
      );
    }
    if (apart) {
      const unknown = `We can’t tell whether a fill could leave you ${way}.${field === 'stop' ? ' This stop wouldn’t cover it.' : ''}`;
      return [warns(field, `${what}.${when} ${apart}${unknown}${details}`)];
    }
    if (field === 'stop') return [];
    return say(`${rows.length === 1 ? 'makes' : 'can make'} your ${rest.side} smaller.`);
  });
}

const leftOf = (one: Local) => `${shown(twapLeft(one))} ${coinOf(one.market)}`;
const isStopping = (one: Local) => `Your ${one.side} spread is stopping with ${leftOf(one)} unfilled. A piece may still fill.`;
const alsoStops = (one: Local) =>
  `This also stops your spread with ${leftOf(one)} left to ${one.side}. A piece already on its way may still fill.`;

// Only a full market exit in this market stops our spread. A limit can fill without stopping it.
export function scheduled(
  { overTime, spreads }: Schedules,
  market: string,
  rest: Position | null,
  action: 'close' | 'limit' | 'stop' | 'untouched',
  changed?: ChangedStops,
): Said[] {
  const field = action === 'stop' ? 'stop' : 'market';
  const coin = coinOf(market);
  const out: Said[] = [];
  const live: Piece[] = [...(overTime ?? [])];
  const cover = field === 'stop' && rest ? ' ' + covers(rest, market) : '';
  if (action !== 'untouched') {
    if (overTime === null) out.push(warns(field, unreadPieces(coin).words + cover));
    if (spreads?.doubt) out.push(warns(field, `${spreads.doubt}. A spread may still trade ${coin}.${cover}`));
  }
  for (const one of spreads?.rows ?? []) {
    if (one.market !== market) continue;
    if (one.spread.status === 'cancelling') out.push(warns(field, isStopping(one) + cover));
    else if (action === 'close' && !rest) out.push(warns(field, alsoStops(one)));
    else if (changed && stopEffect(one, changed) === 'ends') out.push(warns(field, alsoStops(one)));
    else live.push(one);
  }
  return [...out, ...effects(live, market, rest, field)];
}

/** What they do once a close is through. `rest`: what stays open then. Null: nothing. */
export function afterClosing(
  overTime: Pieces,
  market: string,
  rest: Position | null,
  spreads?: Schedules['spreads'],
  limit = false,
): Said[] {
  return scheduled({ overTime, spreads }, market, rest, limit ? 'limit' : 'close');
}

export function besideStop(
  overTime: Pieces,
  market: string,
  position: Position,
  spreads?: Schedules['spreads'],
  changed?: ChangedStops,
): Said[] {
  return scheduled({ overTime, spreads }, market, position, 'stop', changed);
}

type Stop = Pick<VenueOrder, 'symbol' | 'side' | 'trigger' | 'waitsForEntry' | 'venueClientOrderId' | 'status' | 'reduceOnly'>;
interface ChangedStops {
  readonly gone: readonly Stop[];
  readonly stay: readonly Stop[];
}

/** The price must still agree with the original instruction. It never establishes identity, even for a lone stop. */
function stopEffect(one: Local, { gone, stay }: ChangedStops) {
  const { stop, monitoredStopId: id } = one.spread;
  if (!stop || id === null) return;
  const matches = (order: Stop) => id && order.venueClientOrderId?.toLowerCase() === id;
  if (stay.some(matches)) return;
  const trade = { symbol: one.market, side: opens(one) };
  let possible = false;
  for (const order of gone) {
    if (!isVenueOrderWorking(order.status) || !standsAsExit(trade, order, 'stop_loss') || cmp(order.trigger!.price, stop) !== 0) continue;
    if (matches(order)) return 'ends';
    if (!id || !order.venueClientOrderId) possible = true;
  }
  return possible ? 'maybe' : undefined;
}

export function withoutStops(spreads: Schedules['spreads'], market: string, changed: ChangedStops): Said[] {
  const unread = spreads?.doubt;
  if (unread) {
    if (
      !changed.gone.some(
        (order) =>
          order.symbol === market && isVenueOrderWorking(order.status) && exitProtectsNow(order) && order.trigger?.role === 'stop_loss',
      )
    )
      return [];
    return [warns('market', `${unread}. Removing the stop loss a spread was set with stops its remaining pieces.`)];
  }
  return (spreads?.rows ?? []).flatMap((one) => {
    if (one.market !== market) return [];
    const effect = stopEffect(one, changed);
    if (!effect) return [];
    return [
      warns(
        'market',
        one.spread.status === 'cancelling'
          ? isStopping(one)
          : effect === 'maybe'
            ? `This can also stop your spread with ${leftOf(one)} left to ${one.side}.`
            : alsoStops(one),
      ),
    ];
  });
}
