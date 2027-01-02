import { price, size } from './format.ts';
import { max, sign, sub } from './dec.ts';
import type { Known, OverTime, Plug, Spread, SpreadTerms } from '../plug';

export const workingSpread = (row: Spread) => ['active', 'sending', 'cancelling'].includes(row.status) && workingTwap(inPieces(row));
export const SPREAD_ORDERS = 'Spread orders';
/** For an order the exchange itself works off over time. */
export const TWAP = 'TWAP';
export const TWAP_ORDERS = `${TWAP} orders`;
export const UNREAD_OVER_TIME = `${TWAP_ORDERS} couldn’t be read`;
/** The code of a warning that one still trades. It stands on the position's own row too, so it never makes a way out slower. */
export const OVER_TIME = 'next.over_time';
export const FIRST_SPREAD: SpreadTerms = { minutes: 30, vary: false };

/** A replay or somebody else's account must never inherit the signed-in person's schedules. */
export const ownSchedules = (plug: Plug) => plug.replayAt === undefined && !plug.borrowed;
export const ownTwaps = (plug: Plug) => (ownSchedules(plug) ? plug.overTime : undefined);
export const ownSpreads = (plug: Plug) => (ownSchedules(plug) ? plug.spreads?.orders : undefined);

/** Read-only quantities shared with TWAPs. Keep the spread itself for its stop and what happens on exit. */
export type Local = OverTime & { readonly spread: Spread };
export function inPieces(row: Spread): Local {
  return {
    spread: row,
    id: 'spread:' + row.id,
    market: row.symbol,
    side: row.side,
    size: row.totalQty,
    filled: row.filled,
    closesOnly: false,
    startsAt: null,
    ends: row.endsAt && !row.paused && !row.pausedByPlatform && row.status !== 'cancelling' ? Date.parse(row.endsAt) : null,
  };
}

/** Maximum still able to trade. Without progress the full amount is a bound, never a claim that nothing filled. */
export const twapLeft = (one: Pick<OverTime, 'size' | 'filled'>) => (one.filled === null ? one.size : max('0', sub(one.size, one.filled)));

export const workingTwap = (one: OverTime) => sign(twapLeft(one)) > 0;

const twapSize = (amount: string) => size(amount, amount);
function progressOf(one: OverTime) {
  const total = twapSize(one.size);
  return one.filled === null ? `${total} · filled unknown` : `${twapSize(twapLeft(one))} left · ${twapSize(one.filled)} of ${total} filled`;
}

/** A previous list can describe the last reading. It can't establish today's open count. */
function reading<T, R>(now: Known<readonly T[]> | undefined, name: string, working: (list: readonly T[]) => R[]) {
  const last = now?.is === 'old';
  const doubt = last
    ? `${name} are being checked`
    : now?.is === 'unknown'
      ? `${name} couldn’t be read`
      : now?.is === 'loading'
        ? `${name} are still being read`
        : undefined;
  const rows = now && 'value' in now ? working(now.value) : [];
  const current = last ? [] : rows;
  const unread = !rows.length && now?.is !== 'loading' ? doubt : undefined;
  return { rows, current, at: now?.is === 'known' ? now.at : null, prefix: last ? 'Last read · ' : '', doubt, unread };
}

export const twapsIn = (now: Known<readonly OverTime[]> | undefined) => reading(now, TWAP_ORDERS, (list) => list.filter(workingTwap));
export const spreadsIn = (now: Known<readonly Spread[]> | undefined) =>
  reading(now, SPREAD_ORDERS, (list) => list.filter(workingSpread).map(inPieces));

const direction = (above: boolean) => (above ? 'above' : 'below');
export const twapStart = ({ startsAt }: OverTime) =>
  startsAt ? `${direction(startsAt.above)} ${price(startsAt.price, startsAt.price)}` : null;

/** Home and Search put the coin in the name. The order list already has it beside the name. */
export function twapWords(one: OverTime, coin?: string) {
  const name = [one.side === 'buy' ? 'Buy' : 'Sell', coin, TWAP].filter(Boolean).join(' ');
  const start = twapStart(one);
  const reduce = one.closesOnly ? 'Reduce only' : null;
  const starts = start && `Starts ${start}`;
  const title = [name, reduce, starts].filter(Boolean).join(' · ');
  const progress = progressOf(one);
  // The price has its own column on Home.
  const besidePrice = [name, progress, reduce, one.startsAt && `Starts ${direction(one.startsAt.above)}`].filter(Boolean).join(' · ');
  return { name, title, progress, reduce, starts, besidePrice };
}

export function scheduleWords(one: OverTime | Local, coin: string) {
  if (!('spread' in one)) return twapWords(one, coin);
  const row = one.spread;
  const name = `${row.side === 'buy' ? 'Buy' : 'Sell'} ${coin} spread`;
  const state =
    row.status === 'cancelling'
      ? 'Stopping · a piece may still fill'
      : row.status === 'sending'
        ? 'Piece pending'
        : row.paused
          ? 'Paused'
          : row.pausedByPlatform
            ? 'Market paused'
            : null;
  const title = [name, state].filter(Boolean).join(' · ');
  const progress = progressOf(one);
  return { title, progress, besidePrice: `${title} · ${progress}` };
}
