/**
 * What one press can do before somebody walks away: every order that could open something goes, and each trade gets the stop it lacks. Which those are says the
 * judge, and the same judge looks at the account as it would be then. It closes nothing, so what only a smaller trade would repair stays missing, and is said.
 */
import { dec, ZERO } from '../../../data/decimal';
import type { VenueOrder, VenuePosition } from '../../../features/trade/venue-api';
import type { WorstDay } from '../../night/rows';
import { text } from '../../night/sums';
import type { Dec, MarketId } from '../../plug';
import type { Walk } from '../../plug/waits';
import { accountOf, judged, nameOf, walkOf, type Own } from './walk';

const idOf = (one: VenueOrder): string => one.venueClientOrderId ?? one.venueOrderId ?? '';
const isStopOf = (one: VenueOrder, position: VenuePosition): boolean =>
  one.symbol === position.symbol &&
  one.reduceOnly &&
  one.waitsForEntry !== true &&
  one.trigger?.role === 'stop_loss' &&
  one.side !== (position.side === 'long' ? 'buy' : 'sell');

/** No stop comes further away by this press: where one stands nearer already, all of the trade is covered there. */
function nearest(own: Own, position: VenuePosition, wanted: bigint): bigint {
  const long = position.side === 'long';
  return own.orders
    .filter((one) => isStopOf(one, position))
    .map((one) => dec(one.trigger!.price) ?? wanted)
    .reduce((best, at) => (long ? (at > best ? at : best) : at < best ? at : best), wanted);
}
/** The account with this stop on all of the trade, in the place of those it had. */
function withStop(own: Own, position: VenuePosition, stop: Dec): Own {
  const long = position.side === 'long';
  const at = dec(stop)!;
  const order: VenueOrder = {
    symbol: position.symbol,
    venueClientOrderId: `new:${position.symbol}`,
    venueOrderId: null,
    side: long ? 'sell' : 'buy',
    type: 'market',
    timeInForce: 'IOC',
    // As far past its price as the exchange lets a stop of ours fill.
    price: text(long ? at - at / 10n : at + at / 10n),
    amount: position.size,
    filled: '0',
    remaining: position.size,
    averagePrice: null,
    locked: '0',
    lockedAsset: '',
    reduceOnly: true,
    status: 'open',
    trigger: { price: stop, source: 'mark', role: 'stop_loss', state: 'waiting', triggeredAt: null, failure: null },
  };
  const covers = new Map(own.covers);
  covers.delete(position.symbol);
  return {
    ...own,
    covers,
    orders: [...own.orders.filter((one) => !isStopOf(one, position)), order],
    placedAt: new Map([...own.placedAt, [idOf(order), own.now]]),
  };
}

/** Null: there is nothing that one press could do. */
export function readyOf(own: Own, worstDay?: Readonly<Record<MarketId, WorstDay>> | null): NonNullable<Walk['ready']> | null {
  const coins = new Map(own.markets.map((one) => [one.symbol, nameOf(one)]));
  const markets = new Map(own.markets.map((one) => [nameOf(one), one.symbol]));
  const can = (market: MarketId | undefined): market is MarketId =>
    market !== undefined && own.closed(market) === null && !own.silent(market);
  const going = new Set(
    judged(own, accountOf(own, coins), worstDay)
      .opens.filter(({ coin }) => !own.silent(markets.get(coin) ?? coin))
      .map(({ id }) => id),
  );
  let then: Own = { ...own, orders: own.orders.filter((one) => !going.has(idOf(one))) };
  const stops = new Map<MarketId, Dec>();
  // A stop can bring to light what stood behind it, such as all of them together taking too much. That is looked at again, and not for ever.
  for (let look = 0; look < 3; look += 1) {
    const { answer } = judged(then, accountOf(then, coins), worstDay);
    const wanted = answer.why.flatMap(({ market, price, each, tighten }) =>
      tighten
        ? tighten.stops.map((one) => ({ market: one.market, price: one.price }))
        : market && price && !each
          ? [{ market, price }]
          : [],
    );
    let moved = false;
    for (const { market: coin, price } of wanted) {
      const market = markets.get(coin);
      const position = then.positions.find((one) => one.symbol === market);
      const at = dec(price);
      if (!can(market) || !position || at === null || at <= ZERO) continue;
      const stop = text(nearest(then, position, at));
      if (stops.get(market) === stop) continue;
      stops.set(market, stop);
      then = withStop(then, position, stop);
      moved = true;
    }
    if (!moved) break;
  }
  if (going.size === 0 && stops.size === 0) return null;
  const { is, line } = walkOf(then, worstDay);
  return { orders: [...going], stops: [...stops].map(([market, stop]) => ({ market, stop })), after: { is, line } };
}
