/**
 * Shared pure unprotected-trade cost & wording for Home, Desk, Search line (⌘K / ASK), Raycast, and REPLAY.
 *
 * Uses the coin's own worst 24-hour adverse move over the past year from the daily prices the app already reads,
 * strictly capped so the figure is never above what the person can really lose. When daily history cannot be read,
 * names the 10% move explicitly instead of inventing "a bad night".
 *
 * Pure exact decimal math (`base/dec.ts`, zero floats, zero DOM/network/wallet code).
 */
import { noBetter, noLess, usd } from './cents.ts';
import { NEAR_LIQUIDATION, NO_STOP_FALLBACK_MOVE, worstDayEnds } from '@intafaced/contracts/no-stop-gate';
import type { Dec, Position, Time } from '../plug.ts';
import type { WorstDayMove } from '../plug/lines.ts';
import { behindEnd, onOurServer } from './cover.ts';
import { add, cmp, div, inUnits, isDec, max, min, mul, round, sign, sub, toStep } from './dec.ts';
import { stopNoun } from './stop-words.ts';

export { NO_STOP_FALLBACK_MOVE, worstDayEnds };
export type { WorstDayMove };

const DAY_MS = 86_400_000;
const TWO_DAYS_MS = 2 * DAY_MS;
const YEAR_MS = 365 * DAY_MS;
/** Require at least a week of daily history so a fresh listing never understates a bad day. */
const MIN_DAYS = 7;
/** Explicit 10% fallback divisor when daily history cannot be read. */
const TEN = '10';
const TEN_SHARE = '0.1';
const HUNDRED = '100';
const HALF = '0.5';
const ROOM_SAFETY_CAP = '0.85';
const MIN_STOP_AWAY = '0.0015';
const MAX_LONG_STOP_AWAY = '0.95';

/** One daily OHLC price bar in exact decimals. */
export interface DailyPriceBar {
  readonly t: Time;
  readonly open: Dec;
  readonly high: Dec;
  readonly low: Dec;
  readonly close: Dec;
}

/** Compact `facts.pastPrices` shape (`@intafaced/contracts/trade-past-prices-procedures`). */
export interface PastDailyPrices {
  readonly from: string;
  readonly at: string;
  readonly open: string;
  readonly high: string;
  readonly low: string;
  readonly close: string;
}

/** Raw venue daily candle shape (`VenueCandle`). */
export interface VenueDailyCandle {
  readonly openAt: string;
  readonly openPrice: string;
  readonly highPrice: string;
  readonly lowPrice: string;
  readonly closePrice: string;
}

export const UNKNOWN_WORST_DAY: WorstDayMove = { down: null, up: null };

const posDec = (value: Dec | null | undefined): value is Dec => value !== null && value !== undefined && isDec(value) && sign(value) > 0;

/** One day's farthest price from the close before it, as a positive share, and which day that was. */
export interface FarthestDay {
  readonly move: Dec;
  readonly at: Time;
}
export interface FarthestDays {
  readonly down: FarthestDay | null;
  readonly up: FarthestDay | null;
}

/** What was found in these days, and for how long it holds: as time goes on, until the first of them is over a year old or one still to come begins. */
interface Found {
  readonly at: Time;
  readonly until: Time;
  readonly before: Time;
  readonly is: FarthestDays;
}
const found = new WeakMap<readonly DailyPriceBar[], Found>();

/**
 * What "worst day" means everywhere: from the close of the day before down to the lowest price of the day (for a short up to the highest), because
 * that is what somebody who held through it saw. The search, Home, the desk and the page of a coin all count it here, over the past year.
 * Where the day opened further away than the day before had closed, it counts from the open, so stocks and commodities are covered too.
 *
 * It is asked at every new price, so the same list of days is gone through once, and again only when another set of them is the past year.
 */
export function farthestDays(bars: readonly DailyPriceBar[], now: Time): FarthestDays {
  const known = found.get(bars);
  if (known && now >= known.at && now <= known.until && now < known.before) return known.is;

  const cutoff = now - YEAR_MS;
  let [first, before] = [Infinity, Infinity];
  const valid: ExactBar[] = [];
  for (const bar of bars) {
    if (!Number.isFinite(bar.t) || bar.t < cutoff) continue;
    if (bar.t > now) {
      before = Math.min(before, bar.t);
      continue;
    }
    const exact = exactBar(bar);
    if (!exact) continue;
    first = Math.min(first, bar.t);
    valid.push(exact);
  }
  const is = valid.length < MIN_DAYS ? { down: null, up: null } : farthestOf(valid.sort((a, b) => a.t - b.t));
  found.set(bars, { at: now, until: first + YEAR_MS, before, is });
  return is;
}

/** A day's prices as whole numbers of 10^-18: each is read from its text once, however often it is compared. */
interface ExactBar {
  readonly t: Time;
  readonly open: bigint;
  readonly high: bigint;
  readonly low: bigint;
  readonly close: bigint;
  readonly bar: DailyPriceBar;
}

const EXACT_PLACES = 18;
/** Null: a price of this day can't be read or isn't above zero, or its highest is below its lowest. */
function exactBar(bar: DailyPriceBar): ExactBar | null {
  const { t, open, high, low, close } = bar;
  if (![open, high, low, close].every((one) => one !== null && one !== undefined && isDec(one))) return null;
  const [o, h, l, c] = [open, high, low, close].map((one) => inUnits(one, EXACT_PLACES, 'floor')) as [bigint, bigint, bigint, bigint];
  return o > 0n && l > 0n && c > 0n && h >= l ? { t, open: o, high: h, low: l, close: c, bar } : null;
}

/** The farthest day so far, with the exact two numbers its share was made of. */
interface Farthest extends FarthestDay {
  readonly way: bigint;
  readonly from: bigint;
}
/** Only a day that went farther than all before it is divided, as every share is: exactly, and rounded up. */
function farther(best: Farthest | null, way: bigint, from: bigint, at: Time, share: () => Dec): Farthest | null {
  if (way <= 0n || (best && way * best.from <= best.way * from)) return best;
  const move = share();
  return best && cmp(move, best.move) <= 0 ? best : { move, at, way, from };
}

function farthestOf(days: readonly ExactBar[]): FarthestDays {
  let down: Farthest | null = null;
  let up: Farthest | null = null;
  let prev: ExactBar | null = null;
  for (const day of days) {
    const before = prev !== null && day.t - prev.t > 0 && day.t - prev.t <= TWO_DAYS_MS ? prev : null;
    prev = day;

    const high = before && before.close > day.open ? before : null;
    const [topFrom, topText] = high ? [high.close, high.bar.close] : [day.open, day.bar.open];
    down = farther(down, topFrom - day.low, topFrom, day.t, () => div(sub(topText, day.bar.low), topText, 'ceil'));

    const low = before && before.close < day.open ? before : null;
    const [lowFrom, lowText] = low ? [low.close, low.bar.close] : [day.open, day.bar.open];
    up = farther(up, day.high - lowFrom, lowFrom, day.t, () => div(sub(day.bar.high, lowText), lowText, 'ceil'));
  }
  const said = (one: Farthest | null): FarthestDay | null => one && { move: one.move, at: one.at };
  return { down: said(down), up: said(up) };
}

/** A coin's worst 24-hour drop (`down`) and rise (`up`) over the past year. */
export function worstDayFromBars(bars: readonly DailyPriceBar[], now: Time): WorstDayMove {
  const { down, up } = farthestDays(bars, now);
  return { down: down?.move ?? null, up: up?.move ?? null };
}

const splitList = (text: string): readonly string[] => (text === '' ? [] : text.split(' '));

const barsOf = new WeakMap<PastDailyPrices | readonly VenueDailyCandle[], readonly DailyPriceBar[]>();
/**
 * The days in either shape they arrive in: `facts.pastPrices` (`every: '1d'`), or the exchange's own candles (`1d`). The same answer gives the same list,
 * so that whoever asks for its worst day next, such as the page of a coin after the person's own trades, finds it worked out.
 */
export function dailyBars(raw: PastDailyPrices | readonly VenueDailyCandle[]): readonly DailyPriceBar[] {
  const known = barsOf.get(raw);
  if (known) return known;
  const bars = readBars(raw);
  barsOf.set(raw, bars);
  return bars;
}

function readBars(raw: PastDailyPrices | readonly VenueDailyCandle[]): readonly DailyPriceBar[] {
  const bars: DailyPriceBar[] = [];
  if (!('from' in raw)) {
    for (const c of raw) {
      const t = Date.parse(c.openAt);
      if (!Number.isFinite(t)) continue;
      bars.push({ t, open: c.openPrice, high: c.highPrice, low: c.lowPrice, close: c.closePrice });
    }
    return bars;
  }
  const from = Date.parse(raw.from);
  if (!Number.isFinite(from)) return bars;
  const [at, open, high, low, close] = [raw.at, raw.open, raw.high, raw.low, raw.close].map(splitList) as [
    readonly string[],
    readonly string[],
    readonly string[],
    readonly string[],
    readonly string[],
  ];
  if ([open, high, low, close].some((one) => one.length !== at.length)) return bars;
  for (let i = 0; i < at.length; i++) {
    const step = Number(at[i]);
    if (!Number.isFinite(step)) continue;
    bars.push({ t: from + step * DAY_MS, open: open[i]!, high: high[i]!, low: low[i]!, close: close[i]! });
  }
  return bars;
}

/** Parse `facts.pastPrices` (`every: '1d'`) into the coin's worst 24-hour moves over the past year. */
export const worstDayFromPastPrices = (past: PastDailyPrices, now: Time): WorstDayMove => worstDayFromBars(dailyBars(past), now);

/** Parse raw `VenueCandle[]` (`1d`) into the coin's worst 24-hour moves over the past year. */
export const worstDayFromVenueCandles = (candles: readonly VenueDailyCandle[], now: Time): WorstDayMove =>
  worstDayFromBars(dailyBars(candles), now);

/** What an isolated trade has behind it: its margin and what it made since, or its margin where that isn't read. */
export function ownBehind({ margin, profit }: Pick<Position, 'margin' | 'profit'>): Dec | null {
  if (!isDec(margin)) return null;
  const now = isDec(profit) ? add(margin, profit) : margin;
  return sign(now) > 0 ? now : margin;
}
/**
 * What the cross trades among `open` share: the worth of the account without what lies behind its isolated trades. That is in the worth too, and only its own
 * trade can lose it. Null: nobody knows.
 */
export function sharedOf(worth: Dec | null, open: readonly Pick<Position, 'marginMode' | 'margin' | 'profit'>[]): Dec | null {
  if (worth === null || !isDec(worth)) return null;
  const own = open.filter((one) => one.marginMode === 'isolated').map(ownBehind);
  return own.includes(null) ? null : max('0', sub(worth, add('0', ...(own as Dec[]))));
}

/**
 * Maximum dollar amount the person can really lose from right now on `bareSize` of `pos`: what stands behind it, and for a long never more than
 * `bareSize` is worth, because no price falls below 0. Null: nobody knows what stands behind it. The size of the trade is no answer then, because it can
 * be many times what there is. The notice while the app is closed counts by the same rule (`maxRealLoss` in svc-trade's `urgent-notice-math.ts`).
 * - `behind`: what the money is worth that a cross trade in this market shares with the others (`sharedOf`). An isolated trade has its own.
 *   '0' or less: the figures don't fit together, and nobody knows either.
 * - `liqCap`: what the exchange can keep at the liquidation price, where that could be worked out. It comes from the exchange's own price, which counts
 *   the money behind the trade already, so it is an answer by itself too.
 */
export function maxRealLossForPosition(
  pos: Pick<Position, 'side' | 'mark' | 'marginMode' | 'margin' | 'profit'>,
  bareSize: Dec,
  behind: Dec | null,
  liqCap: Dec | null = null,
): Dec | null {
  if (!posDec(bareSize) || !posDec(pos.mark)) return null;
  const [one, ...more] = [pos.marginMode === 'isolated' ? ownBehind(pos) : behind, liqCap].filter(posDec);
  if (one === undefined) return null;
  return [...more, ...(pos.side === 'long' ? [mul(bareSize, pos.mark, 'ceil')] : [])].reduce(min, one);
}

/**
 * Format an exact positive dollar cost for plain sentences without ever rounding UP past `cap`.
 * Amounts >= $100 display as whole dollars ("$2,050") unless exact capping requires cents ("$4,189.41").
 */
export function cappedUsd(raw: Dec, cap: Dec | null): { readonly shown: string; readonly cost: Dec } {
  const capped = cap !== null && cmp(raw, cap) > 0;
  if (capped) {
    // Strictly never exceed what the person can really lose.
    const floored = noBetter(cap);
    const exact = sign(floored) > 0 ? floored : cap;
    return {
      cost: exact,
      // The most it can take. Closed in the order book something is left, as the curve of all prices beside it shows.
      shown: `up to ${usd(exact, { bare: true })}`,
    };
  }

  const wholeCandidate = cmp(raw, HUNDRED) >= 0 ? round(raw, 0, 'ceil') : null;
  if (wholeCandidate !== null && (cap === null || cmp(wholeCandidate, cap) <= 0)) {
    return { cost: wholeCandidate, shown: usd(wholeCandidate, { bare: true }) };
  }

  const centCandidate = sign(raw) > 0 ? noLess(raw) : '0.01';
  const safe = cap !== null && cmp(centCandidate, cap) > 0 ? noBetter(cap) : centCandidate;
  const finalCost = sign(safe) > 0 ? safe : cap !== null ? cap : centCandidate;
  return { cost: finalCost, shown: usd(finalCost, { bare: true }) };
}

export interface UnprotectedLineInput {
  readonly coin: string;
  readonly side: 'long' | 'short';
  /** Uncovered size in base units. */
  readonly bareSize: Dec;
  readonly mark: Dec;
  readonly kind: 'no-stop' | 'late-stop' | 'part-stop' | 'unsure-stop' | 'server-stop';
  /** For `part-stop`, human-readable covered share (e.g. "half" or "40%"). */
  readonly coveredShare?: string;
  /** Maximum dollar loss the person can really suffer on this position (`maxRealLossForPosition`). Null: not known, and then no sum is said. */
  readonly maxLoss: Dec | null;
  /** Coin's worst 24-hour adverse move over the past year, when daily history could be read. */
  readonly worstDay?: WorstDayMove | null;
  /** True when `kind === 'no-stop'` is speaking proactively because a worst day would force-close the trade (`no_stop_prod_wd_liq`). */
  readonly wouldClose?: boolean;
}

export interface UnprotectedLineResult {
  readonly words: string;
  /** Exact capped dollar figure (never above `maxLoss`), or `null` when mark/size could not be read. */
  readonly cost: Dec | null;
  /** Move share used: real worst 24-hour share or `'0.1'` (10% fallback), or `null` when unread. */
  readonly move: Dec | null;
  readonly source: 'worst-day' | 'fallback-10pct' | 'unread';
}

/** Under 2% the phone rings and the screen doesn't speak again: on public accounts a sentence that late was no clear help. */
export const nearSteps = (): readonly Dec[] => NEAR_LIQUIDATION.slice(0, 2);

/** What is said once a trade comes near its liquidation after its first sentence was put off. Null: it isn't near, or nobody knows. */
export function nearLiquidationLine(
  input: Pick<UnprotectedLineInput, 'coin' | 'side' | 'bareSize' | 'mark' | 'maxLoss'> & {
    readonly late: boolean;
    readonly room: Dec | null;
  },
): { readonly words: string; readonly cost: Dec; readonly step: Dec } | null {
  const { coin, side, bareSize, mark, maxLoss, late, room } = input;
  const step = posDec(room) ? nearSteps().findLast((one) => cmp(room, one) < 0) : undefined;
  if (!step || !posDec(bareSize) || !posDec(mark) || !posDec(maxLoss)) return null;
  const value = mul(bareSize, mark, 'ceil');
  // All that can go there is said, because nobody knows at which price the exchange gets it closed.
  const most = side === 'long' ? min(value, maxLoss) : maxLoss;
  const { cost, shown } = cappedUsd(add(most, '1'), most);
  const has = late ? `a ${stopNoun(side)} that comes after it` : `no ${stopNoun(side)}`;
  return {
    words: `${coin} is under ${mul(step, HUNDRED, 'half-up')}% from liquidation, with ${has}. That would cost ${shown}.`,
    cost,
    step,
  };
}

/** What is wrong with its protection, without what that could cost. */
export function protectionLead({
  coin,
  side,
  kind,
  coveredShare,
}: Pick<UnprotectedLineInput, 'coin' | 'side' | 'kind' | 'coveredShare'>): string {
  const guard = stopNoun(side);
  return kind === 'late-stop'
    ? `${coin} ${guard} doesn’t clear liquidation.`
    : kind === 'part-stop'
      ? `${coin} ${guard} only covers ${coveredShare ?? 'part of it'}.`
      : kind === 'unsure-stop'
        ? `${coin} ${guard} may not hold.`
        : kind === 'server-stop'
          ? onOurServer(coin)
          : `Your ${coin} trade has no ${guard}${side === 'long' ? ' on drops' : ` if ${coin} rises`}.`;
}

/**
 * Build the single honest sentence + capped dollar cost for an unprotected trade.
 * Shared verbatim by Home, Desk, Search line (⌘K / ASK), Raycast, and REPLAY.
 */
export function unprotectedLine(input: UnprotectedLineInput): UnprotectedLineResult {
  const { coin, side, bareSize, mark, kind, maxLoss, worstDay } = input;
  const guard = stopNoun(side);
  const lead = protectionLead(input);

  if (!posDec(bareSize) || !posDec(mark) || !posDec(maxLoss)) {
    const unreadTail =
      kind === 'part-stop' ? 'What the rest would cost can’t be read right now.' : 'What a bad move would cost can’t be read right now.';
    return { words: `${lead} ${unreadTail}`, cost: null, move: null, source: 'unread' };
  }

  const bareValue = mul(bareSize, mark, 'ceil');
  const historyMove = side === 'long' ? worstDay?.down : worstDay?.up;
  const hasHistory = posDec(historyMove);
  const raw = hasHistory ? mul(bareValue, historyMove, 'ceil') : div(bareValue, TEN, 'ceil');
  const move = hasHistory ? historyMove : TEN_SHARE;
  const source: 'worst-day' | 'fallback-10pct' = hasHistory ? 'worst-day' : 'fallback-10pct';

  const cap = side === 'long' ? min(bareValue, maxLoss) : maxLoss;

  const { cost, shown } = cappedUsd(raw, cap);
  if (kind === 'no-stop' && input.wouldClose) {
    const words =
      source === 'worst-day'
        ? `${coin}’s worst day this year would close your trade, costing ${shown}.`
        : `A 10% ${side === 'long' ? 'fall' : 'rise'} would close your ${coin} trade, costing ${shown}.`;
    return { words, cost, move, source };
  }
  if (kind === 'no-stop') {
    const moveDir = side === 'long' ? 'drop' : 'rise';
    const words =
      source === 'worst-day'
        ? `Your ${coin} trade has no ${guard}; this year’s worst ${moveDir} would cost ${shown}. Want one?`
        : `Your ${coin} trade has no ${guard}; a 10% ${moveDir} would cost ${shown}. Want one?`;
    return { words, cost, move, source };
  }
  const restSuffix = kind === 'part-stop' ? ' on the rest' : '';
  const tail =
    source === 'worst-day'
      ? `Its worst day this year would cost you ${shown}${restSuffix}.`
      : `A 10% ${side === 'long' ? 'fall' : 'rise'} would cost you ${shown}${restSuffix}.`;

  return {
    words: `${lead} ${tail}`,
    cost,
    move,
    source,
  };
}

export interface WorstDayStopInput {
  readonly side: 'long' | 'short';
  readonly mark: Dec;
  readonly liquidation: Dec | null;
  readonly room?: Dec | null;
  readonly worstDay?: WorstDayMove | null;
  readonly tick: Dec;
}

/**
 * Proposed protective stop price for an unprotected bare trade:
 *   `min(0.5 × coin's worst day this year, 0.85 × room to forced close)`
 * snapped conservatively toward `mark` on `tick` so ordinary moves don't trigger it
 * while it still sits safely on the losing side of `mark` and strictly before liquidation.
 *
 * Returns `null` when the coin's past-year worst day cannot be read (callers keep today's
 * fallback proposal rather than inventing a worst day) or when no safe tick exists before liquidation.
 */
export function worstDayStopPrice(input: WorstDayStopInput): Dec | null {
  const historyMove = input.side === 'long' ? input.worstDay?.down : input.worstDay?.up;
  if (!posDec(historyMove) || !posDec(input.mark) || !posDec(input.tick)) return null;

  let desired = mul(historyMove, HALF, 'half-up');
  if (input.side === 'long' && cmp(desired, MAX_LONG_STOP_AWAY) > 0) desired = MAX_LONG_STOP_AWAY;
  if (cmp(desired, MIN_STOP_AWAY) < 0) desired = MIN_STOP_AWAY;

  let offset = mul(input.mark, desired, 'floor');

  if (posDec(input.liquidation)) {
    const diff = input.side === 'long' ? sub(input.mark, input.liquidation) : sub(input.liquidation, input.mark);
    if (sign(diff) <= 0) return null;
    const roomOffset = mul(diff, ROOM_SAFETY_CAP, 'floor');
    if (cmp(offset, roomOffset) > 0) offset = roomOffset;
  } else if (input.room !== undefined && input.room !== null && isDec(input.room)) {
    if (sign(input.room) <= 0) return null;
    const roomOffset = mul(input.mark, mul(input.room, ROOM_SAFETY_CAP, 'floor'), 'floor');
    if (cmp(offset, roomOffset) > 0) offset = roomOffset;
  }

  if (sign(offset) <= 0) return null;

  let stop: Dec;
  if (input.side === 'long') {
    const raw = sub(input.mark, offset);
    if (sign(raw) <= 0) return null;
    stop = toStep(raw, input.tick, 'ceil');
    if (!posDec(stop) || cmp(stop, input.mark) >= 0) return null;
    if (posDec(input.liquidation) && behindEnd('long', stop, input.liquidation)) return null;
  } else {
    const raw = add(input.mark, offset);
    stop = toStep(raw, input.tick, 'floor');
    if (!posDec(stop) || cmp(stop, input.mark) <= 0) return null;
    if (posDec(input.liquidation) && behindEnd('short', stop, input.liquidation)) return null;
  }

  return stop;
}

/** An order that fires in a crash can fill this far past its price: the 10% the walk's judge counts on, and 1% for fees and the last dollars. */
const FILLS_PAST: Dec = '0.11';

/**
 * The stop to offer for a bare trade. Whoever sets it asks "Am I safe?" next, so it can't be one the walk's judge then refuses:
 *  - With another trade on the same money every room is worked out as if the others stood still, and two wide stops together can
 *    come after the forced close. Then null, and callers keep the proposal that was worked out for the whole account.
 *  - Alone on its money, a wide stop whose worst fill comes after the forced close gives way to the price the judge has `tested`.
 *    Where the judge has none, no price satisfies it (a smaller trade would), and the wide one is still the better stop.
 */
export function offeredStop(input: WorstDayStopInput & { readonly alone: boolean; readonly tested: Dec | null }): Dec | null {
  if (!input.alone) return null;
  const wide = worstDayStopPrice(input);
  if (wide === null || input.tested === null || !posDec(input.liquidation)) return wide;
  const past = mul(wide, FILLS_PAST, 'ceil');
  const holds = input.side === 'long' ? cmp(sub(wide, past), input.liquidation) > 0 : cmp(add(wide, past), input.liquidation) < 0;
  return holds ? wide : input.tested;
}

/** Whether nothing else hangs on the money behind this trade. */
export const standsAlone = (
  one: { readonly market: string; readonly marginMode: 'cross' | 'isolated' },
  all: readonly { readonly market: string; readonly marginMode: 'cross' | 'isolated' }[] | null,
): boolean => one.marginMode === 'isolated' || (all !== null && !all.some((x) => x.market !== one.market && x.marginMode === 'cross'));
