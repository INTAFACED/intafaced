/** What each market did before now, as our service keeps it for everybody: the last day by the half hour, and three months by the day. */
import { TRADE_MARKET_DAYS, type MarketDays } from '@intafaced/contracts/trade-market-days-procedures';
import { TRADE_DAY_LINES, type DayLine } from '@intafaced/contracts/trade-day-lines-procedures';
import { dec, ratio, sub, ZERO, type Scaled } from '../../../data/decimal';
import { keptDayLines } from '../../../data/venue-day-lines';
import type { MarketId, Time } from '../../plug';
import type { Asset } from '../../plug/markets';
import { polled } from '../services';
import { map, type Answer, type Store } from '../store';
import { derive } from '../store';

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
/** Days that are over don't change. Often enough to notice the day that just ended, and a market that was read for the first time. */
const AGAIN_MS = 5 * 60_000;
/** Our service reads a few markets every minute. */
const SLICES_AGAIN_MS = 60_000;

/** One market's days, worked out once. The same place in each list is the same day. */
export interface Days {
  /** When the first of these days began. */
  from: Time;
  closes: readonly (Scaled | null)[];
  /** How far each day went from the close before it. The first is null, and so is one beside a day without a price. */
  moves: readonly (Scaled | null)[];
  since: Time;
  top: { at: Time; price: Scaled } | null;
  weekAgo: Scaled | null;
}
const worked = new WeakMap<MarketDays, Days>();
export function daysOf(one: MarketDays): Days {
  const known = worked.get(one);
  if (known) return known;
  const closes = one.close.map(dec);
  const moves = closes.map((close, i) => {
    const before = i > 0 ? closes[i - 1] : null;
    const share = close !== null && before ? ratio(sub(close, before), before) : null;
    return share;
  });
  const top = dec(one.top.price);
  const days = {
    from: Date.parse(one.firstDay),
    closes,
    moves,
    since: Date.parse(one.since),
    top: top === null ? null : { at: Date.parse(one.top.at), price: top },
    weekAgo: dec(one.weekAgo?.price),
  };
  worked.set(one, days);
  return days;
}
/** The close of the day that ended nearest to `t`. Null when nobody knows it. */
export function closeNear(days: Days, t: Time): Scaled | null {
  const close = days.closes[Math.round((t - days.from) / DAY) - 1] ?? null;
  return close !== null && close > ZERO ? close : null;
}

export interface Pasts {
  days: Readonly<Record<MarketId, MarketDays>>;
  /** The last day in half hours. A line that was read before our service kept those is still by the hour. */
  slices: Readonly<Record<MarketId, DayLine>>;
}
export const NO_PAST: Pasts = { days: {}, slices: {} };
/** Of all its markets the first that has one: the one that speaks for its price stands in front. */
export const pastOf = <T>(all: Readonly<Record<MarketId, T>>, asset: Pick<Asset, 'markets'>): T | null => {
  for (const id of asset.markets) if (all[id]) return all[id];
  return null;
};

const days = polled(
  (env) =>
    env.poller.source('venue-market-days', (signal) => env.api.call(TRADE_MARKET_DAYS, undefined, { signal }), { intervalMs: AGAIN_MS }),
  'The past prices could not be read.',
);
const hours = polled(keptDayLines, 'The prices of the last day could not be read.');
export const everyDay: Store<Answer<Pasts['days']>> = derive((get) => map(get(days), (now) => now.markets));
/** Whole hours, for the lists that count on them. */
export const everyHour: Store<Answer<Pasts['slices']>> = derive((get) => map(get(hours), (now) => now.lines ?? {}));
const slices = polled(
  (env) =>
    env.poller.source('venue-half-hours', (signal) => env.api.call(TRADE_DAY_LINES, { every: '30m' }, { signal }), {
      intervalMs: SLICES_AGAIN_MS,
    }),
  'The prices of the last day could not be read.',
);
export const everySlice: Store<Answer<Pasts['slices']>> = derive((get) => map(get(slices), (now) => now.lines));
