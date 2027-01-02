import type { RealCoins, RealFill, RealFunding, RealLines } from '@intafaced/address-reader';
import { abs, div, mul, sum, ZERO, type Amount } from '@intafaced/ledger-client/money';
import {
  fundingMatchesTrade,
  fundingUnclear,
  type AccountBefore,
  type AccountClosedTrade,
  type AccountTradeBefore,
  type FundingPaymentWindow,
} from '@intafaced/venue-contracts';
import { coinSymbol } from './coins.js';
import { ASSET } from './engine.js';
import { symbolOf } from './market.js';
import { coinTraded, isCoin } from './past.js';

const CLOSED_MOST = 100;
const FILLS_MOST = 300;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
/** Holding is paid for on the hour, and written down some milliseconds behind it. In that moment nobody can say which came first. */
const ON_THE_HOUR_MS = 10_000;

interface Trip {
  readonly side: 'long' | 'short';
  readonly openAt: Date;
  /** Below zero for a short. */
  held: Amount;
  made: Amount;
  /** False: a part of it isn't in the list, or it was paid in something else. What it made in all isn't known, so nobody is told. */
  whole: boolean;
  /** Size and dollars of what was opened, and of what was closed. */
  readonly opened: Sum;
  readonly closed: Sum;
  before: Amount;
  fees: Amount;
  fills: number;
}
interface Sum {
  size: Amount;
  dollars: Amount;
}
/** A trade that is over, and how it went. */
export type WholeTrade = AccountClosedTrade & { readonly trade: AccountTradeBefore };

/** Every trade in futures that began and ended in this list, the oldest end first. Each fee goes to the trade it was paid for. */
export const closedOf = (fills: readonly RealFill[]): AccountClosedTrade[] =>
  wholeOf(fills).map(({ symbol, side, result, filledAt }) => ({ symbol, side, result, filledAt }));

/** The same trades with their prices and fees. What holding them cost isn't in a fill, so it isn't known here. */
export const wholeOf = (fills: readonly RealFill[]): WholeTrade[] => tripsOf(fills).closed;

/** `cut`: how many ended and can't be told whole. `open`: how many this list leaves open. */
export function tripsOf(fills: readonly RealFill[]): { readonly closed: WholeTrade[]; readonly cut: number; readonly open: number } {
  let cut = 0;
  const open = new Map<string, Trip>();
  const closed: WholeTrade[] = [];
  const begin = (coin: string, atMs: number, from: Pick<Trip, 'held' | 'made' | 'whole'>): Trip => {
    const trip: Trip = {
      ...from,
      side: from.held > ZERO ? 'long' : 'short',
      openAt: new Date(atMs),
      opened: { size: ZERO, dollars: ZERO },
      closed: { size: ZERO, dollars: ZERO },
      before: ZERO,
      fees: -from.made,
      fills: 1,
    };
    open.set(coin, trip);
    return trip;
  };
  const took = (sum: Sum, size: Amount, price: Amount): void => {
    sum.size += size;
    sum.dollars += mul(size, price, 'half-up');
  };
  for (const { coin, side, size, price, before, made, fee, feeCoin, atMs } of fills) {
    if (size === ZERO) continue;
    const after = before + (side === 'buy' ? size : -size);
    const dollars = feeCoin === ASSET;
    if (before === ZERO) {
      took(begin(coin, atMs, { held: after, made: -fee, whole: dollars }).opened, size, price);
      continue;
    }
    const was = open.get(coin);
    // It holds something else than the fills before this one say: one of them is missing.
    const trip = was?.held === before ? was : begin(coin, atMs, { held: before, made: ZERO, whole: false });
    trip.whole &&= dollars;
    const turns = after !== ZERO && after > ZERO !== before > ZERO;
    const own = turns ? div(mul(fee, abs(before)), size, 'half-up') : fee;
    const less = abs(after) < abs(before) || turns;
    if (less && made === null) trip.whole = false;
    trip.made += (made ?? ZERO) - own;
    trip.before += made ?? ZERO;
    trip.fees += own;
    trip.fills += 1;
    took(less ? trip.closed : trip.opened, turns ? abs(before) : size, price);
    trip.held = after;
    if (after !== ZERO && !turns) continue;
    open.delete(coin);
    if (!trip.whole) cut += 1;
    else
      closed.push({
        symbol: symbolOf(coin),
        side: trip.side,
        result: trip.made,
        filledAt: new Date(atMs),
        trade: {
          openAt: trip.openAt,
          size: trip.opened.size,
          entryPrice: div(trip.opened.dollars, trip.opened.size, 'half-up'),
          closePrice: div(trip.closed.dollars, trip.closed.size, 'half-up'),
          pricePnl: trip.before,
          feesTotal: trip.fees,
          fills: trip.fills,
        },
      });
    // What was paid for the other half belongs to the trade that begins with it.
    if (turns) took(begin(coin, atMs, { held: after, made: own - fee, whole: dollars }).opened, abs(after), price);
  }
  return { closed, cut, open: open.size };
}

/** From here on the exchange's list of a trade's funding is asked for: older hours are summed up to a day, and such a row stands at the day's beginning. */
export const heldFrom = ({ trade }: WholeTrade): number => dayOf(trade.openAt).getTime();

/** A row of the account's own list, as the shared rule about whose funding it is reads it. */
export const fundingWindow = ({ atMs, size, samples }: Pick<RealFunding, 'atMs' | 'size' | 'samples'>): FundingPaymentWindow => ({
  periodAtMs: atMs,
  side: size > ZERO ? 'long' : 'short',
  ...(samples && { samples }),
});

/**
 * What holding a trade cost, from the account's own list. It is paid once on every full hour, so their number says whether one is missing. Then nobody
 * is told a sum, and neither where a day's row is another trade's too. `others`: the other closed ones, whose hours may lie in the same day.
 * `lines` null: there are more of them than we ask for.
 */
export function heldFor(
  one: WholeTrade,
  others: readonly WholeTrade[],
  lines: readonly Pick<RealFunding, 'coin' | 'size' | 'amount' | 'atMs' | 'samples'>[] | null,
): Amount | null {
  const span = ({ side, filledAt, trade }: WholeTrade) => ({ side, openedAt: trade.openAt.getTime(), closedAt: filledAt.getTime() });
  const own = span(one);
  const beside = others.filter(({ symbol, side }) => symbol === one.symbol && side === one.side).map(span);
  const rows = lines?.filter(({ coin }) => symbolOf(coin) === one.symbol);
  if (!rows || rows.some((row) => row.amount !== ZERO && fundingUnclear(fundingWindow(row), own, beside))) return null;
  const paid = rows.filter((row) => fundingMatchesTrade(fundingWindow(row), own, beside));
  const hours = (a: number, b: number): number => Math.max(0, Math.floor(b / HOUR_MS) - Math.floor(a / HOUR_MS));
  const known = paid.reduce((all, { samples }) => all + (samples ?? 1), 0);
  const [least, most] = [hours(own.openedAt, own.closedAt - ON_THE_HOUR_MS), hours(own.openedAt - ON_THE_HOUR_MS, own.closedAt)];
  return known >= least && known <= most ? sum(paid.map(({ amount }) => amount)) : null;
}

const dayOf = (at: Date): Date => new Date(Math.floor(at.getTime() / DAY_MS) * DAY_MS);

/** `lent`: whose account it is nobody may find out, so no fill, no hour and no beginning of the list leaves this function. */
export function beforeOf(
  { lines, fromMs }: RealLines<RealFill>,
  { coins, lent, untilMs }: { readonly coins: RealCoins; readonly lent: boolean; readonly untilMs: number },
): AccountBefore {
  const listed = lines.filter(({ atMs }) => atMs <= untilMs);
  const futures = listed.filter((one) => !isCoin(one, coins));
  const all: readonly AccountClosedTrade[] = lent ? closedOf(futures) : wholeOf(futures);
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
