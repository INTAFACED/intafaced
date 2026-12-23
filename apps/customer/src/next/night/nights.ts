/**
 * The last thirty nights: the positions of now, taken through the same hours of each of the last thirty days, with stops, targets, funding
 * at today's rate and forced closes (`walk.ts`). A look back and never a forecast.
 */
import type { PublicCandle } from '@intafaced/account-reader';
import { chartValue } from '../../shared/chart-value';
import type { NightEvent, Nights, OneNight } from './answer';
import type { Facts } from './facts';
import type { Calls, Mark } from './judge';
import {
  DAY,
  HOUR,
  copyOf,
  figures,
  max,
  min,
  markOf,
  parse,
  shortName,
  sum,
  text,
  valueAt,
  type Amount,
  type Dec,
  type Look,
  type MarketId,
  type Place,
  type Time,
} from './sums';
import { walk } from './walk';
import { clockOf, some } from './words';

type Candles = ReadonlyMap<MarketId, readonly PublicCandle[]>;

const DAYS = 30;
/** So many hours of past prices are needed, back from now. */
export const NEEDS = (DAYS + 2) * 24;
/** By day "tonight" is the eight hours before the person comes back. A whole day would be no night. */
const LONG = 13 * HOUR;
const NIGHT = 8 * HOUR;
/** Before this hour of the morning it is night. */
const MORNING = 5;

/** What is open, the largest first: its past prices are read first too. */
export const biggest = ({ places, look }: Pick<Facts, 'places' | 'look'>): MarketId[] =>
  places
    .flatMap(({ pos }) => pos.map((p) => ({ id: p.market, value: valueAt(p, markOf(p, look)) })))
    .sort((a, b) => (a.value > b.value ? -1 : 1))
    .map(({ id }) => id);

const still = (openMs: Time, price: Amount): PublicCandle => ({ openMs, open: price, high: price, low: price, close: price });
/** The stretch that begins at `from`. */
interface Stretch {
  from: Time;
  hours: number;
}
const everyHour = ({ from, hours }: Stretch): Time[] => Array.from({ length: hours }, (_, i) => from + i * HOUR);

/** The hours of one past day, moved to tonight and to the price of now. Null: they weren't all read, and nobody knows what is missing. */
function moved(past: ReadonlyMap<Time, PublicCandle>, tonight: Stretch, back: number, mark: Amount): PublicCandle[] | null {
  const first = past.get(tonight.from - back);
  const end = tonight.from - back + (tonight.hours - 1) * HOUR;
  if (first === undefined || first.open <= 0n || end > [...past.keys()].reduce((a, b) => Math.max(a, b), 0)) return null;
  const to = (price: Amount): Amount => (price * mark) / first.open;
  let last = first.open;
  return everyHour(tonight).map((openMs) => {
    // Nobody traded, because there are prices after it: it keeps its own.
    const c = past.get(openMs - back) ?? still(openMs, last);
    last = c.close;
    return { openMs, open: to(c.open), high: to(c.high), low: to(c.low), close: to(c.close) };
  });
}

interface Moment {
  market: MarketId;
  what: NightEvent['what'];
  at: Time;
  price: Amount;
  /** What the place was worth then. */
  worth: Amount;
}
interface Run {
  place: Place;
  from: Amount;
  /** At the end of each hour, and at the worst prices inside it. */
  ends: Amount[];
  lows: Amount[];
  events: Moment[];
}
/** One place through one night. */
function runOf(asIs: Place, look: Look, tonight: Stretch, candles: Candles, marks: Calls['marks']): Run {
  const place = copyOf(asIs);
  const run: Run = { place: asIs, from: figures(place, look).equity, ends: [], lows: [], events: [] };
  /** Where it rings, once each. */
  const rings = new Map<MarketId, Mark>(
    place.pos.flatMap((p): [MarketId, Mark][] => (marks[p.market] ? [[p.market, marks[p.market]!]] : [])),
  );
  let there = new Set(place.pos.map(({ market }) => market));
  let told = 0;
  walk({
    place,
    look,
    from: tonight.from,
    candles,
    also: (id) => (rings.has(id) ? [rings.get(id)!.price] : []),
    seen(then, happened, hour) {
      const worth = figures(place, then).equity;
      // It rings for a position that is still there at that moment, not for one that its stop took out before.
      for (const [market, { price, up }] of rings) {
        const mark = then.mark(market);
        if (mark === null || (up ? mark < price : mark > price)) continue;
        rings.delete(market);
        if (there.has(market)) run.events.push({ market, what: 'ring', at: then.now, price, worth });
      }
      for (const { market, what, at, price, part } of happened.slice(told)) {
        if (part || !run.events.some((e) => e.market === market && e.what === what)) run.events.push({ market, what, at, price, worth });
      }
      told = happened.length;
      there = new Set(place.pos.map(({ market }) => market));
      if (hour === null) return;
      run.ends.push(worth);
      // What is still open stood at its worst price at some time in this hour.
      const lowest = new Map(
        place.pos.map((p) => {
          const c = candles.get(p.market)?.[hour];
          return [p.market, c === undefined ? then.mark(p.market) : p.dir === 1 ? c.low : c.high];
        }),
      );
      run.lows.push(figures(place, { ...then, mark: (id) => lowest.get(id) ?? then.mark(id) }).equity);
    },
  });
  return run;
}

/** A market that has no past prices stands still, so that its margin still counts. */
const standing = (tonight: Stretch, price: Amount): PublicCandle[] => everyHour(tonight).map((at) => still(at, price));

const textOf = (a: Amount | null | undefined): Dec | null => (a === null || a === undefined ? null : text(a));
/** For drawing only. */
const drawn = (a: Amount): number => chartValue(text(a));

/** All places together, on the night so many ms ago. */
function nightOf(runs: readonly Run[], { from, hours }: Stretch, back: number): OneNight {
  const against = (r: Run, hour: number): Amount => (r.ends[hour] ?? r.ends.at(-1) ?? r.from) - r.from;
  const hourOf = (at: Time): number => Math.min(hours - 1, Math.floor((at - from) / HOUR));
  const all = Array.from({ length: hours }, (_, hour) => sum(runs.map((r) => against(r, hour))));
  const lows = all.map((end, hour) => min(end, sum(runs.map((r) => (r.lows[hour] ?? r.ends.at(-1) ?? r.from) - r.from))));
  const deepest = lows.reduce((best, low, hour) => (low < lows[best]! ? hour : best), 0);
  const events = runs
    .flatMap((run) =>
      run.events.map(({ market, what, at, price, worth }): NightEvent => {
        const hour = hourOf(at);
        const others = sum(runs.filter((r) => r !== run).map((r) => against(r, hour)));
        return { market, what, at: at - back, hour, price: text(price), value: drawn(worth - run.from + others) };
      }),
    )
    .sort((a, b) => a.at - b.at);
  return {
    day: from - back,
    path: all.map(drawn),
    cut: events.find(({ what }) => what === 'forced')?.hour ?? null,
    end: text(all.at(-1) ?? 0n),
    low: { hour: deepest, value: text(lows[deepest] ?? 0n) },
    events,
  };
}

/**
 * A ring less than an hour before the forced close leaves no time to do anything. Past prices only say in which hour each of them came, so
 * a whole hour has to lie between. It counts for all positions that share their money.
 */
function tooLate({ place, events }: Run, marks: Calls['marks']): Set<MarketId> {
  const own = new Set(place.pos.filter(({ iso }) => iso !== null).map(({ market }) => market));
  const together = (a: MarketId, b: MarketId): boolean => a === b || (!own.has(a) && !own.has(b));
  const out = new Set<MarketId>();
  for (const end of events) {
    if (end.what !== 'forced') continue;
    if (events.some(({ what, market, at }) => what === 'ring' && together(market, end.market) && at + HOUR < end.at)) continue;
    for (const { market } of place.pos) if (marks[market] !== undefined && together(market, end.market)) out.add(market);
  }
  return out;
}

const timesOf = (n: number): string => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);
function wordsOf(nights: readonly OneNight[], noun: Nights['noun'], rings: boolean): string[] {
  const of = some(nights.length, noun);
  const having = (what: NightEvent['what']): OneNight[] => nights.filter(({ events }) => events.some((e) => e.what === what));
  const [rang, stopped, forced] = [having('ring').length, having('stop').length, having('forced')];
  const how = noun === 'night' ? 'woken you' : 'rung';
  const ring = rang > 0 ? `In ${of} I’d have ${how} ${timesOf(rang)}.` : `In ${of} I’d never have ${how}.`;
  const stop =
    stopped > 0 ? `In ${of} a stop would have fired on ${stopped === 1 ? 'one' : stopped}.` : `In ${of} no stop would have fired.`;
  const words = [rings ? ring : stop];
  const first = forced[0]?.events.find(({ what }) => what === 'forced');
  if (first === undefined) return words;
  const alone = `On one of them the exchange would have closed your ${shortName(first.market)} by force, after ${clockOf(Math.floor(first.at / HOUR) * HOUR)}.`;
  return [...words, forced.length === 1 ? alone : `On ${forced.length} of them the exchange would have closed something by force.`];
}

function tonightOf({ now, until }: Facts): Stretch {
  const from = Math.floor((until - now > LONG ? until - NIGHT : now) / HOUR) * HOUR;
  return { from, hours: Math.max(1, Math.min(24, Math.ceil((until - from) / HOUR))) };
}

/** Finish in one sitting for callers outside the live room. */
export function nightsOf(f: Facts, marks: Calls['marks'], candles: Candles): Nights {
  const run = eachNight(f, marks, candles);
  let step = run.next();
  while (!step.done) step = run.next();
  return step.value;
}

const daysOf = (candles: Candles, ids: readonly MarketId[]): Nights['day'] =>
  Object.fromEntries(
    ids.map((id) => [
      id,
      candles
        .get(id)!
        .slice(-25)
        .map(({ close }) => drawn(close)),
    ]),
  );

/**
 * The live room can give the screen back between any two nights. A market that isn't in `candles` is still being read: until then no night
 * is counted, because without it each of them would look better than it was. An empty list means that the exchange has no past prices.
 */
export function* eachNight(f: Facts, marks: Calls['marks'], candles: Candles): Generator<void, Nights> {
  const { look } = f;
  const tonight = tonightOf(f);
  const noun = everyHour(tonight).some((at) => new Date(at).getHours() < MORNING) ? 'night' : 'day';
  const wanted = biggest(f);
  const have = wanted.filter((id) => (candles.get(id)?.length ?? 0) > 0);
  const reading = wanted.filter((id) => !candles.has(id));
  const open = f.places.flatMap(({ pos }) => pos);
  const past = new Map(have.map((id) => [id, new Map(candles.get(id)!.map((c) => [c.openMs, c]))]));
  const nights: OneNight[] = [];
  const late: Record<MarketId, number> = {};
  let tried = 0;
  const far: Record<MarketId, Dec[]> = Object.fromEntries(have.map((id) => [id, []]));
  for (let day = 1; have.length > 0 && reading.length === 0 && day <= DAYS; day += 1) {
    const back = day * DAY;
    const prices = new Map<MarketId, PublicCandle[]>();
    for (const [id, bars] of past) {
      const then = moved(bars, tonight, back, look.mark(id) ?? 0n);
      if (then !== null) prices.set(id, then);
    }
    if (prices.size === 0) {
      yield;
      continue;
    }
    // On that night one of them had no price, and nobody knows what it would have done. It isn't shown. But what the others did is enough to
    // speak against a ring, or one new coin would hide every night on which it came too late.
    const complete = prices.size === have.length;
    for (const { market, dir } of open) {
      const then = prices.get(market);
      if (then === undefined) prices.set(market, standing(tonight, look.mark(market) ?? 0n));
      else if (complete)
        far[market]!.push(text(dir === 1 ? then.map(({ low }) => low).reduce(min) : then.map(({ high }) => high).reduce(max)));
    }
    const runs = f.places
      .filter(({ pos }) => pos.length > 0)
      .map((place) => runOf(place, look, tonight, new Map(place.pos.map(({ market }) => [market, prices.get(market)!])), marks));
    for (const run of runs) for (const id of tooLate(run, marks)) late[id] = (late[id] ?? 0) + 1;
    tried += 1;
    if (complete) nights.push(nightOf(runs, tonight, back));
    yield;
  }
  const count = (what: NightEvent['what']): number => nights.filter(({ events }) => events.some((e) => e.what === what)).length;
  const ends = nights.map(({ end }) => parse(end)).sort((a, b) => (a < b ? -1 : 1));
  const middle = ends.length === 0 ? null : (ends[ends.length >> 1]! + ends[(ends.length - 1) >> 1]!) / 2n;
  return {
    nights,
    ...tonight,
    noun,
    rang: count('ring'),
    stopped: count('stop'),
    forced: count('forced'),
    late,
    tried,
    worst: textOf(ends[0]),
    best: textOf(ends.at(-1)),
    middle: textOf(middle),
    words:
      nights.length === 0
        ? []
        : wordsOf(
            nights,
            noun,
            open.some(({ market }) => marks[market] !== undefined),
          ),
    without: wanted.filter((id) => candles.get(id)?.length === 0),
    reading,
    read: { have: wanted.length - reading.length, of: wanted.length },
    touched: Object.fromEntries(
      have.map((id) => [id, nights.filter(({ events }) => events.some((e) => e.market === id && e.what !== 'ring')).length]),
    ),
    far,
    day: daysOf(candles, have),
  };
}
