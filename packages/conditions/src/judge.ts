/**
 * Whether a condition holds, on candles as the chart has them. What can't be worked out is `null`, "nobody can tell", and it never counts as a change:
 * a condition rings when it was known not to hold and is known to hold now.
 */
import { WATCH_FRAME_MS, type Watch, type WatchSide } from '@intafaced/contracts/alert-watch';
import { ANCHORED_VWAP } from './anchored.js';
import { looksBack, needs, ownFormula, startsAt, workedOut } from './own-line.js';
import { columns, DEPENDS_ON_START, studyOf, type Candle, type Columns, type Line } from './studies.js';

export type Where = 'below' | 'at_or_above';
export interface Seen {
  /** The candle's own start. */
  readonly t: number;
  readonly what: number;
  readonly than: number;
  readonly price: number;
}

const DAY = 86_400_000;
/** So many times its longest length, and a study that remembers everything says what a chart with a year of candles says, to the ninth digit. */
const MEMORY = 20;
const LEAST = 300;
/** What is ever read for one condition: three pages of the exchange's candles. */
export const MOST_CANDLES = 2160;
/**
 * A VWAP from one candle on needs every candle since, so it grows. It is only begun while it takes what every other condition does, and then it is read for as
 * long as the exchange lists the candles: its newest 5,000.
 */
const MOST_ANCHORED = 4900;
const isAnchored = (side: WatchSide): boolean => side.is === 'study' && side.id === ANCHORED_VWAP.id;
export const mostFor = ({ what, than }: Watch): number => (isAnchored(what) || isAnchored(than) ? MOST_ANCHORED : MOST_CANDLES);
/** An alert is worked out again with every price, for everybody: a formula with fifty long averages would hold up the others. */
const MOST_LOOKS = 2000;
const needsOf = (side: Extract<WatchSide, { is: 'own' }>): number => {
  const one = ownFormula(side.text);
  return 'wrong' in one ? 0 : needs(one.is) / 3;
};
/** Until when it can be followed. Null: for good. */
export function followedUntil({ what, than, frame }: Watch): number | null {
  const ends = [what, than].flatMap((side) =>
    frame !== null && side.is === 'study' && isAnchored(side) ? [(side.set[0] ?? 0) + (MOST_ANCHORED - 2) * WATCH_FRAME_MS[frame]] : [],
  );
  return ends.length ? Math.min(...ends) : null;
}

/** Why this side can't be watched, or null. `set` has to be what the chart itself would accept. */
export function wrongWith(side: WatchSide): string | null {
  if (side.is === 'own') {
    const one = ownFormula(side.text);
    return 'wrong' in one ? one.wrong : looksBack(one.is) > MOST_LOOKS ? 'its averages look back over too many candles for an alert' : null;
  }
  if (side.is !== 'study') return null;
  const study = studyOf(side.id);
  if (!study) return 'no such study';
  if (DEPENDS_ON_START.has(side.id)) return 'it depends on where the chart begins';
  const trace = study.traces[side.line];
  if (!trace) return 'no such line';
  if ((trace.ahead?.(side.set) ?? 0) !== 0) return 'it is drawn beside its own candle';
  if (side.set.length !== study.inputs.length) return 'not the numbers it takes';
  const outside = (value: number | undefined, { min, max }: { min: number; max: number }): boolean =>
    value === undefined || !(value >= min && value <= max);
  if (study.inputs.some((input, i) => outside(side.set[i], input))) return 'not the numbers it takes';
  if (study.inputs.some((input, i) => !input.step && !Number.isInteger(side.set[i]))) return 'not the numbers it takes';
  return null;
}

/** Why this condition can't be watched, or null. A period that is longer than what is read would begin in its middle and say another number. */
export function wrongWithWatch(watch: Watch, now = Date.now()): string | null {
  const wrong = wrongWith(watch.what) ?? wrongWith(watch.than);
  if (wrong !== null || watch.frame === null) return wrong;
  const frameMs = WATCH_FRAME_MS[watch.frame];
  return [watch.what, watch.than].some((side) => leastFor(side, frameMs, now) > MOST_CANDLES - 2)
    ? 'it looks further back than this timeframe is read'
    : null;
}
/** The candles of the period a VWAP adds up. 30 days are the calendar's month, which can be 31. */
const periodOf = (days = 1, frameMs: number): number => Math.ceil(((days === 30 ? 31 : days) * DAY) / frameMs);
/** The candles since the one that somebody picked. */
const sinceStart = ([from = 0]: readonly number[], frameMs: number, now: number): number => Math.max(1, Math.ceil((now - from) / frameMs));
/** Without so many candles a study has no number at all, or a wrong one. */
function leastFor(side: WatchSide, frameMs: number, now: number): number {
  if (side.is === 'own') return 4 * Math.ceil(needsOf(side));
  if (side.is !== 'study') return 1;
  if (isAnchored(side)) return sinceStart(side.set, frameMs, now);
  // An average that remembers everything still holds a hundredth of where it began after four lengths and a bit.
  return side.id === 'vwap' ? periodOf(side.set[0], frameMs) : 4 * side.set.reduce((sum, one) => sum + one, 0);
}

/** How many candles this condition has to see so that it says the chart's number. */
export function candlesFor({ what, than }: Watch, frameMs: number, now = Date.now()): number {
  const of = (side: WatchSide): number => {
    if (side.is === 'own') return Math.max(LEAST, MEMORY * Math.ceil(needsOf(side)));
    if (side.is !== 'study') return 2;
    if (side.id === 'vwap') return periodOf(side.set[0], frameMs) + 2;
    if (isAnchored(side)) return sinceStart(side.set, frameMs, now) + 2;
    return Math.max(LEAST, MEMORY * side.set.reduce((sum, one) => sum + one, 0));
  };
  return Math.max(of(what), of(than));
}

const flat = (n: number, value: number): Line => new Float64Array(n).fill(value);
function lineOf(side: Extract<WatchSide, { is: 'line' }>, c: Columns): Line {
  const bend = side.log ? Math.log : (v: number) => v,
    unbend = side.log ? Math.exp : (v: number) => v,
    from = bend(side.from.p),
    per = (bend(side.to.p) - from) / (side.to.t - side.from.t);
  return Float64Array.from(c.t, (t) => unbend(from + per * (t - side.from.t)));
}
/** This side on every candle, exactly as the chart draws it. */
export function valuesOf(side: WatchSide, c: Columns): Line {
  switch (side.is) {
    case 'price':
      return c.c;
    case 'level':
      return flat(c.n, Number(side.value));
    case 'line':
      return lineOf(side, c);
    case 'study':
      return (wrongWith(side) === null ? studyOf(side.id)?.run(c, side.set)[side.line] : undefined) ?? flat(c.n, Number.NaN);
    case 'own': {
      const one = ownFormula(side.text);
      if (wrongWith(side) !== null || 'wrong' in one) return flat(c.n, Number.NaN);
      const from = startsAt(one.is);
      return workedOut(one.is, c).map((v, i) => (i < from ? Number.NaN : v));
    }
    case 'fact':
      return flat(c.n, Number.NaN);
  }
}

export const whereOf = (what: number, than: number): Where | null =>
  Number.isFinite(what) && Number.isFinite(than) ? (what < than ? 'below' : 'at_or_above') : null;

/** Whether going from one side to the other is what this condition waits for. */
export const rings = (way: Watch['way'], was: Where | null, is: Where | null): boolean =>
  was !== null && is !== null && was !== is && (way === 'through' || (way === 'above') === (is === 'at_or_above'));

/** The condition on every candle, oldest first. */
export function readings(watch: Watch, candles: readonly Candle[]): readonly Seen[] {
  const c = columns(candles),
    what = valuesOf(watch.what, c),
    than = valuesOf(watch.than, c);
  return candles.map((one, i) => ({ t: one.t, what: what[i] ?? Number.NaN, than: than[i] ?? Number.NaN, price: one.c }));
}

/** Every finished candle that turned the condition round, against the one before it: when it would have rung. */
export function ringsIn(watch: Watch, candles: readonly Candle[]): readonly Seen[] {
  let was: Where | null = null;
  return readings(watch, candles).filter((seen) => {
    const where = whereOf(seen.what, seen.than),
      rang = rings(watch.way, was, where);
    was = where;
    return rang;
  });
}

export type Verdict =
  | { readonly is: 'rings'; readonly seen: Seen; readonly where: Where }
  | { readonly is: 'quiet'; readonly where: Where; readonly seen: Seen }
  | { readonly is: 'unknown' };

/**
 * On the close: the first finished candle that began at `since` or later and turned the condition round, against the candle before it.
 * `candles` holds finished ones only. One that can't be worked out, before a study has enough candles, is stepped over: it never can be, later on either.
 */
export function atClose(watch: Watch, candles: readonly Candle[], since: number): Verdict {
  let last: Verdict = { is: 'unknown' },
    before: Seen | null = null;
  for (const seen of readings(watch, candles)) {
    const was = before;
    before = seen;
    if (!was || seen.t < since) continue;
    const where = whereOf(seen.what, seen.than);
    if (where === null) {
      last = { is: 'unknown' };
      continue;
    }
    if (rings(watch.way, whereOf(was.what, was.than), where)) return { is: 'rings', seen, where };
    last = { is: 'quiet', where, seen };
  }
  return last;
}

/** Right now: the last candle is the one that isn't finished, with the price of this moment as its close. `was` is where it stood at the last look. */
export function atTouch(watch: Watch, candles: readonly Candle[], was: Where | null): Verdict {
  const seen = readings(watch, candles).at(-1);
  return seen ? judged(watch, seen, was) : { is: 'unknown' };
}
/** The same for what the market says about itself, which no candle holds. */
export function ofFact(
  watch: Watch,
  now: { readonly t: number; readonly value: number; readonly price: number },
  was: Where | null,
): Verdict {
  if (watch.than.is !== 'level') return { is: 'unknown' };
  return judged(watch, { t: now.t, what: now.value, than: Number(watch.than.value), price: now.price }, was);
}
function judged(watch: Watch, seen: Seen, was: Where | null): Verdict {
  const where = whereOf(seen.what, seen.than);
  if (where === null) return { is: 'unknown' };
  return { is: rings(watch.way, was, where) ? 'rings' : 'quiet', seen, where };
}
