import type { RealCoins, RealFill, RealLines } from '@intafaced/address-reader';
import { abs, div, mul, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { AccountBefore, AccountClosedTrade } from '@intafaced/venue-contracts';
import { coinSymbol } from './coins.js';
import { ASSET } from './engine.js';
import { symbolOf } from './market.js';
import { coinTraded, isCoin } from './past.js';

const CLOSED_MOST = 100;
const FILLS_MOST = 300;
const DAY_MS = 86_400_000;

interface Trip {
  readonly side: 'long' | 'short';
  /** Below zero for a short. */
  held: Amount;
  made: Amount;
  /** False: a part of it isn't in the list, or it was paid in something else. What it made in all isn't known, so nobody is told. */
  whole: boolean;
}

/** Every trade in futures that began and ended in this list, the oldest end first. Each fee goes to the trade it was paid for. */
export function closedOf(fills: readonly RealFill[]): AccountClosedTrade[] {
  const open = new Map<string, Trip>();
  const closed: AccountClosedTrade[] = [];
  const begin = (coin: string, from: Omit<Trip, 'side'>): Trip => {
    const trip: Trip = { ...from, side: from.held > ZERO ? 'long' : 'short' };
    open.set(coin, trip);
    return trip;
  };
  for (const { coin, side, size, before, made, fee, feeCoin, atMs } of fills) {
    if (size === ZERO) continue;
    const after = before + (side === 'buy' ? size : -size);
    const dollars = feeCoin === ASSET;
    if (before === ZERO) {
      begin(coin, { held: after, made: -fee, whole: dollars });
      continue;
    }
    const was = open.get(coin);
    // It holds something else than the fills before this one say: one of them is missing.
    const trip = was?.held === before ? was : begin(coin, { held: before, made: ZERO, whole: false });
    trip.whole &&= dollars;
    const turns = after !== ZERO && after > ZERO !== before > ZERO;
    const own = turns ? div(mul(fee, abs(before)), size, 'half-up') : fee;
    const less = abs(after) < abs(before) || turns;
    if (less && made === null) trip.whole = false;
    trip.made += (made ?? ZERO) - own;
    trip.held = after;
    if (after !== ZERO && !turns) continue;
    open.delete(coin);
    if (trip.whole) closed.push({ symbol: symbolOf(coin), side: trip.side, result: trip.made, filledAt: new Date(atMs) });
    // What was paid for the other half belongs to the trade that begins with it.
    if (turns) begin(coin, { held: after, made: own - fee, whole: dollars });
  }
  return closed;
}

const dayOf = (at: Date): Date => new Date(Math.floor(at.getTime() / DAY_MS) * DAY_MS);

/** `lent`: whose account it is nobody may find out, so no fill, no hour and no beginning of the list leaves this function. */
export function beforeOf(
  { lines, fromMs }: RealLines<RealFill>,
  { coins, lent, untilMs }: { readonly coins: RealCoins; readonly lent: boolean; readonly untilMs: number },
): AccountBefore {
  const listed = lines.filter(({ atMs }) => atMs <= untilMs);
  const all = closedOf(listed.filter((one) => !isCoin(one, coins)));
  const closed = all.slice(-CLOSED_MOST).reverse();
  // The list is cut here, so nothing is missing only since the newest one that was left out.
  const cut = all.at(-CLOSED_MOST - 1)?.filledAt.getTime();
  const since = cut === undefined ? fromMs : Math.max(fromMs ?? 0, cut + 1);
  if (lent)
    return {
      state: 'here',
      lent,
      tradesFrom: since === null ? null : new Date(Math.ceil(since / DAY_MS) * DAY_MS),
      closed: closed.map((one) => ({ ...one, filledAt: dayOf(one.filledAt) })),
      fills: [],
    };
  const fills = listed.flatMap((one) => {
    const coin = isCoin(one, coins) ? coinTraded(one, coins) : undefined;
    if (coin === null) return [];
    const { id, side, size, price, fee, feeCoin, made, atMs } = one;
    const symbol = coin ? coinSymbol(coin) : symbolOf(one.coin);
    return [
      {
        id: `${id}:${side}`,
        symbol,
        side,
        size,
        price,
        fee: feeCoin === ASSET ? fee : null,
        realisedPnl: coin ? null : made,
        filledAt: new Date(atMs),
      },
    ];
  });
  return { state: 'here', lent, tradesFrom: since === null ? null : new Date(since), closed, fills: fills.slice(-FILLS_MOST).reverse() };
}
