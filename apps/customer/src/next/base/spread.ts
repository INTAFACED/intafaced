import { price, size } from './format.ts';
import { max, sign, sub } from './dec.ts';
import type { Known, OverTime, Plug, Spread, SpreadTerms } from '../plug';

export const workingSpread = (row: Spread) => ['active', 'sending', 'cancelling'].includes(row.status);
/** For an order the exchange itself works off over time. */
export const TWAP = 'TWAP';
export const TWAP_ORDERS = `${TWAP} orders`;
export const UNREAD_OVER_TIME = `${TWAP_ORDERS} couldn’t be read`;
/** The code of a warning that one still trades. It stands on the position's own row too, so it never makes a way out slower. */
export const OVER_TIME = 'next.over_time';
export const FIRST_SPREAD: SpreadTerms = { minutes: 30, vary: false };

/** A replay or somebody else's account must never inherit the signed-in person's schedules. */
export const ownTwaps = (plug: Plug) => (plug.replayAt === undefined && !plug.borrowed ? plug.overTime : undefined);

/** Maximum still able to trade. Without progress the full amount is a bound, never a claim that nothing filled. */
export const twapLeft = (one: OverTime) => (one.filled === null ? one.size : max('0', sub(one.size, one.filled)));

export const workingTwap = (one: OverTime) => sign(twapLeft(one)) > 0;

const twapSize = (amount: string) => size(amount, amount);

/** A previous list can describe the last reading. It can't establish today's open count. */
export function twapsIn(now: Known<readonly OverTime[]> | undefined) {
  const last = now?.is === 'old';
  const doubt = last
    ? `${TWAP_ORDERS} are being checked`
    : now?.is === 'unknown'
      ? UNREAD_OVER_TIME
      : now?.is === 'loading'
        ? `${TWAP_ORDERS} are still being read`
        : undefined;
  const rows = now && 'value' in now ? now.value.filter(workingTwap) : [];
  const current = last ? [] : rows;
  const unread = !rows.length && now?.is !== 'loading' ? doubt : undefined;
  return { rows, current, at: now?.is === 'known' ? now.at : null, prefix: last ? 'Last read · ' : '', doubt, unread };
}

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
  const total = twapSize(one.size);
  const progress =
    one.filled === null ? `${total} · filled unknown` : `${twapSize(twapLeft(one))} left · ${twapSize(one.filled)} of ${total} filled`;
  // The price has its own column on Home.
  const besidePrice = [name, progress, reduce, one.startsAt && `Starts ${direction(one.startsAt.above)}`].filter(Boolean).join(' · ');
  return { name, title, progress, reduce, starts, besidePrice };
}
