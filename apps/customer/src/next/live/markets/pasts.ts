/** What each market did before now, as our service keeps it for everybody: the last day by the half hour, and three months by the day. */
import {
  TRADE_MARKET_DAYS,
  decodeCompactMarketDays,
  marketDaysAnswer,
  type EveryMarketsDays,
  type MarketDays,
} from '@intafaced/contracts/trade-market-days-procedures';
import type { DayLine } from '@intafaced/contracts/trade-day-lines-procedures';
import { z } from 'zod';
import { chartValue } from '../../../shared/chart-value';
import { dec, ratio, sub, ZERO, type Scaled } from '../../../data/decimal';
import type { Outcome } from '../../../data/poll';
import type { DataEnv } from '../../../data/types';
import { halfHourLinesSource, hourlyDayLines } from '../../../data/venue-day-lines';
import type { MarketId, Time } from '../../plug';
import type { Asset } from '../../plug/markets';
import { keptList } from '../lists-kept';
import { polled } from '../services';
import { derive, has, map, type Answer, type Store } from '../store';

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
/** Days that are over don't change. Often enough to notice the day that just ended, and keep retry backoff bounded after a failed start. */
const AGAIN_MS = 5 * 60_000;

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
/** The days that are over stay the same list when a new answer comes, which happens to four hundred markets at once just while the app opens. */
const lines = new WeakMap<MarketDays['close'], Pick<Days, 'from' | 'closes' | 'moves'>>();
function lineOf({ close, firstDay }: MarketDays): Pick<Days, 'from' | 'closes' | 'moves'> {
  const from = Date.parse(firstDay);
  const known = lines.get(close);
  if (known?.from === from) return known;
  const closes = close.map(dec);
  const moves = closes.map((now, i) => {
    const before = i > 0 ? closes[i - 1] : null;
    return now !== null && before ? ratio(sub(now, before), before) : null;
  });
  const line = { from, closes, moves };
  lines.set(close, line);
  return line;
}
export function daysOf(one: MarketDays): Days {
  const known = worked.get(one);
  if (known) return known;
  const top = dec(one.top.price);
  const days = {
    ...lineOf(one),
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

/** Decodes a `facts.marketDays` reply (compact, legacy, or mixed) into exact `MarketDays` records. */
export function decodeMarketDaysAnswer(answer: EveryMarketsDays): Readonly<Record<MarketId, MarketDays>> {
  const markets: Record<MarketId, MarketDays> = { ...answer.markets };
  if (answer.compact) {
    for (const [symbol, compact] of Object.entries(answer.compact)) {
      const decoded = decodeCompactMarketDays(compact);
      if (decoded !== null) markets[symbol] = decoded;
    }
  }
  return markets;
}

async function fetchMarketDays(env: DataEnv, signal: AbortSignal): Promise<Outcome<Readonly<Record<MarketId, MarketDays>>>> {
  const res = await env.api.call(TRADE_MARKET_DAYS, { compact: true }, { signal });
  if (!res.ok) return res;
  return { ok: true, data: decodeMarketDaysAnswer(res.data) };
}

const days = polled(
  (env) => env.poller.source('venue-market-days', (signal) => fetchMarketDays(env, signal), { intervalMs: AGAIN_MS }),
  'The past prices could not be read.',
);
const slices = polled(halfHourLinesSource, 'The prices of the last day could not be read.');
export const everyDay: Store<Answer<Pasts['days']>> = days;
/** What this device keeps of them. The price of a week ago is left out: that hour moves on, and the days that are over don't. */
export function daysKept(was: unknown): Pasts['days'] | null {
  const now = marketDaysAnswer.shape.markets.safeParse(was);
  return now.success ? Object.fromEntries(Object.entries(now.data).map(([id, one]) => [id, { ...one, weekAgo: null }])) : null;
}
/** For the picture of the market: what a usual day is stands at once after a reload. What somebody made is only worked out from `everyDay`. */
export const usualDays: Store<Answer<Pasts['days']>> = keptList('days', days, daysKept);
/** Whole hours, derived locally from `everySlice` using exact decimal math so `facts.dayLines` is polled only once. */
export const everyHour: Store<Answer<Pasts['slices']>> = derive((get) => {
  const now = get(slices);
  if (!has(now)) return now;
  return { ...now, value: now.value.kept ? hourlyDayLines(now.value.lines, now.value.asOf ?? now.at) : {} };
});
export const everySlice: Store<Answer<Pasts['slices']>> = derive((get) => map(get(slices), (now) => now.lines));

/** As long as an hourly line may be shown (`data/venue-day-lines.ts`). */
const SLICES_GOOD_MS = 2 * HOUR;
const HALF_HOUR = HOUR / 2;
/**
 * Home shows what is traded most, and among what is traded enough what moved most: 69 of 340 markets on the day this was measured (29 Dec 2026). All of
 * them would take too long to read before the first picture. One that isn't kept has its line when the newest are here, as before.
 */
const MOST_TRADED = 80;
const FIGURES = ['open', 'high', 'low', 'close', 'volume'] as const;
/**
 * One line as this device keeps it: its times in half hours since 1970, and its figures as they are written, each list as one text. The short form of the
 * line has to be worked out again digit by digit, which took a slow phone 40 ms before its first picture, and this is only cut apart.
 */
const figures = z.string().regex(/^\d+(?:\.\d+)?(?: \d+(?:\.\d+)?)*$/);
const packedLines = z.record(
  z.string(),
  z
    .object({
      readAt: z.string().datetime(),
      times: z.string().regex(/^\d{6}(?: \d{6})*$/),
      open: figures,
      high: figures,
      low: figures,
      close: figures,
      volume: figures,
    })
    .strict(),
);
type Packed = z.infer<typeof packedLines>;
export function slicesPacked(all: Pasts['slices']): Packed {
  // Only to choose which: nobody sees this number.
  const traded = ({ close, volume }: DayLine) => close.reduce((sum, one, i) => sum + chartValue(one) * chartValue(volume[i] ?? '0'), 0);
  return Object.fromEntries(
    Object.entries(all)
      .map(([id, line]) => ({ id, line, traded: traded(line) }))
      .sort((a, b) => b.traded - a.traded)
      .slice(0, MOST_TRADED)
      .flatMap(({ id, line }) => {
        const times = line.openAt.map((at) => Date.parse(at) / HALF_HOUR);
        if (!times.length || !times.every(Number.isInteger)) return [];
        const [open, high, low, close, volume] = FIGURES.map((name) => line[name].join(' ')) as [string, string, string, string, string];
        return [[id, { readAt: line.readAt, times: times.join(' '), open, high, low, close, volume }]];
      }),
  );
}
/** Null when it isn't in the form of now. A line our service itself read more than two hours ago is left out. */
export function slicesKept(was: unknown): Pasts['slices'] | null {
  const now = packedLines.safeParse(was);
  if (!now.success) return null;
  const oldest = Date.now() - SLICES_GOOD_MS;
  /** All markets have the same fifty times. */
  const said = new Map<string, string>();
  const timeOf = (half: string): string => {
    let time = said.get(half);
    if (time === undefined) said.set(half, (time = new Date(Number(half) * HALF_HOUR).toISOString()));
    return time;
  };
  const out: Record<MarketId, DayLine> = {};
  for (const [id, one] of Object.entries(now.data)) {
    if (Date.parse(one.readAt) < oldest) continue;
    const openAt = one.times.split(' ').map(timeOf);
    const [open, high, low, close, volume] = FIGURES.map((name) => one[name].split(' ')) as [
      string[],
      string[],
      string[],
      string[],
      string[],
    ];
    if ([open, high, low, close, volume].some((list) => list.length !== openAt.length)) return null;
    out[id] = { readAt: one.readAt, openAt, open, high, low, close, volume };
  }
  return out;
}
/** For drawing the small charts, which stand at once after a reload. What somebody made is only worked out from `everySlice`. */
export const usualSlices: Store<Answer<Pasts['slices']>> = keptList('slices', everySlice, slicesKept, {
  goodMs: SLICES_GOOD_MS,
  packs: slicesPacked,
});
