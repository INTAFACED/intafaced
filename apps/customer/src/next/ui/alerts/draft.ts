/** What somebody chooses for an alert that follows more than one price, and what it says about the candles there are. Nothing here is sent. */
import {
  columns,
  conditionWords,
  followedUntil,
  isCondition,
  frameWords,
  readings,
  ringsIn,
  sideName,
  STUDIES,
  studyOf,
  valuesOf,
  valueWords,
  wrongWith,
  wrongWithWatch,
} from '@intafaced/conditions';
import {
  WATCH_FRAME_MS,
  WATCH_FRAMES,
  type MarketFact,
  type Watch,
  type WatchFrame,
  type WatchSide,
} from '@intafaced/contracts/alert-watch';
import { ownOf } from '@intafaced/conditions/own-id';
import { levelOf, onPrice, shownLevel, unitOf } from '../../base/conditions.ts';
import { cmp, toPixel } from '../../base/dec.ts';
import { dayDate } from '../../base/shared.ts';
import type { Candle, Dec, MarketId, Quote } from '../../plug.ts';
import type { Alert, AlertAsk } from '../../plug/markets.ts';

export { levelOf, unitOf };
export { WATCH_FRAMES, type Watch, type WatchFrame, type WatchSide };
export interface Draft {
  readonly what: WatchSide;
  readonly way: Watch['way'];
  readonly than: WatchSide;
  /** The number as it is typed, while `than` is one. */
  readonly value: string;
  readonly frame: WatchFrame;
  readonly on: Watch['on'];
  readonly again: boolean;
  readonly note: string;
}
const NUMBER: WatchSide = { is: 'level', value: '0' };
const FACTS: Readonly<Record<MarketFact, string>> = { funding: 'Funding an hour', interest: 'Open interest', move: 'Move in 24 hours' };
const FIRST: Readonly<Record<string, readonly [Watch['way'], string]>> = {
  rsi: ['below', '30'],
  stoch: ['below', '20'],
  srsi: ['below', '20'],
  mfi: ['below', '20'],
  wr: ['below', '-80'],
  cci: ['below', '-100'],
  adx: ['above', '25'],
  roc: ['below', '0'],
};

export const study = (id: string, set?: readonly number[], line = 0): WatchSide => ({
  is: 'study',
  id,
  set: [...(set ?? studyOf(id)?.inputs.map((x) => x.first) ?? [])],
  line,
});
export const keyOf = (side: WatchSide): string => (side.is === 'study' ? side.id : side.is === 'fact' ? side.fact : side.is);
const CAN = STUDIES.filter((s) => s.traces.some((_, line) => wrongWith(study(s.id, undefined, line)) === null));
/** The lines of a study that can be followed: one that is drawn beside its own candle can't. */
export const linesOf = (side: WatchSide): readonly { line: number; name: string }[] =>
  side.is === 'study'
    ? (studyOf(side.id)?.traces ?? []).flatMap(({ name }, line) => (wrongWith({ ...side, line }) === null ? [{ line, name }] : []))
    : [];

export type Choice = readonly [key: string, name: string];
/** What an alert can follow, in the groups they stand in. */
export const FOLLOWS: readonly { readonly name: string; readonly of: readonly Choice[] }[] = [
  { name: 'Price', of: [['price', 'Price'], ...CAN.filter((s) => s.on === 'price').map((s): Choice => [s.id, s.name])] },
  { name: 'Indicators', of: CAN.filter((s) => s.on === 'lane').map((s): Choice => [s.id, s.name]) },
  { name: 'Market', of: Object.entries(FACTS) },
  { name: 'Your own', of: [['own', 'Formula']] },
];
/** What it can be held against: a number, or whatever is drawn in the same place. */
export function against({ what, than }: Draft): readonly Choice[] {
  const line: readonly Choice[] =
    than.is === 'line'
      ? [['line', 'Your line']]
      : than.is === 'study' && than.id === 'avwap'
        ? [['avwap', sideName({ ...than, line: 0 })]]
        : than.is === 'own'
          ? [['own', sideName(than)]]
          : [];
  if (isCondition(what)) return [];
  if (what.is === 'fact') return [['level', 'A number']];
  if (onPrice(what))
    return [
      ['level', 'A price'],
      ...line,
      ...(what.is === 'price' ? [] : [['price', 'Price'] as const]),
      ...CAN.filter((s) => s.on === 'price').map((s): Choice => [s.id, s.name]),
    ];
  return [['level', 'A number'], ...(linesOf(what).length > 1 && what.is === 'study' ? [[what.id, 'Its other line'] as const] : [])];
}

/** A first condition for this side: the one people set most, and nobody has to keep it. */
export function begin(what: WatchSide, from?: Partial<Draft>): Draft {
  const plainly = { what, way: 'above', than: NUMBER, value: '', frame: '1h', on: 'close', again: false, note: '', ...from } as const;
  if (what.is === 'fact') return { ...plainly, value: what.fact === 'funding' ? '0.01' : what.fact === 'move' ? '10' : '' };
  if (isCondition(what)) return { ...plainly, way: 'above', than: NUMBER, value: '1' };
  if (what.is === 'price' && plainly.than.is === 'level') return plainly;
  if (what.is === 'study' && what.id === 'macd') return { ...plainly, than: { ...what, line: what.line === 0 ? 1 : 0 } };
  if (what.is === 'study' && onPrice(what) && plainly.than.is === 'level')
    return {
      ...plainly,
      than: study(
        what.id,
        what.set.map((x, i) => (i === 0 ? x * 2 : x)),
        what.line,
      ),
    };
  const first = what.is === 'study' ? FIRST[what.id] : undefined;
  return first && plainly.than.is === 'level' ? { ...plainly, way: first[0], value: first[1] } : plainly;
}
/** The timeframe of a chart, when an alert can follow it. */
const frameOf = (step: string): WatchFrame => WATCH_FRAMES.find((x) => x === step) ?? '1h';
export const formula = (text: string, name?: string): WatchSide => ({ is: 'own', text, ...(name ? { name } : {}) });
/** Another formula. One that holds or doesn't has no number beside it, and one that says a number needs one again. What it can't be held against goes. */
export function written(d: Draft, text: string): Draft {
  const what = formula(text),
    next = { ...d, what },
    fits = wrongWith(what) !== null || against(next).some(([key]) => key === keyOf(d.than));
  return isCondition(what) || isCondition(d.what) || !fits ? follow(d, 'own', what) : next;
}
/** Why the formula can't be followed, in words. Null: it can, or nothing stands there yet. */
export const wrongIn = (side: WatchSide): string | null => (side.is !== 'own' || !side.text.trim() ? null : wrongWith(side));
/** An alert on a study of the chart: on its own height, or where the price meets it when it lies over the price. */
export function onStudy(u: { readonly id: string; readonly p: readonly number[] }, step: string): Draft {
  const own = ownOf(u.id),
    side = own ? formula(own.text, own.name) : study(u.id, u.p, linesOf(study(u.id, u.p))[0]?.line),
    frame = frameOf(step);
  if (!onPrice(side)) return begin(side, { frame });
  const on = (frame: WatchFrame): Draft => begin({ is: 'price' }, { frame, way: 'through', than: side }),
    // A VWAP from long ago can't be followed on the finest candles any more: then on the next that reach back to its start.
    reach = WATCH_FRAMES.slice(WATCH_FRAMES.indexOf(frame)).find((x) => watchOf(on(x)) !== null);
  return on(reach ?? frame);
}
/** An alert where the price meets a line that was drawn. It goes on past both ends. An end beside a candle, as past the last one, has a broken time. */
export function onLine(at: readonly { readonly t: number; readonly p: number }[], step: string, log: boolean): Draft {
  const [from, to] = at.map(({ t, p }) => ({ t: Math.round(t), p }));
  const than: WatchSide = from && to ? { is: 'line', from, to, ...(log ? { log: true as const } : {}) } : NUMBER;
  return begin({ is: 'price' }, { frame: frameOf(step), way: 'through', than });
}
const sideOf = (key: string): WatchSide =>
  key === 'price'
    ? { is: 'price' }
    : key === 'level'
      ? NUMBER
      : key === 'funding' || key === 'interest' || key === 'move'
        ? { is: 'fact', fact: key }
        : key === 'own'
          ? formula('')
          : study(key);
/** Another thing to follow. The timeframe, the note and how often it rings stay as they were chosen. */
export function follow(d: Draft, key: string, what = sideOf(key)): Draft {
  const { frame, on, again, note } = d;
  return begin(what, { frame, on, again, note });
}
export function compareWith(d: Draft, key: string): Draft {
  const other = linesOf(d.what).find((x) => d.what.is === 'study' && x.line !== d.what.line);
  if (d.what.is === 'study' && key === d.what.id && !onPrice(d.what) && other) return { ...d, than: { ...d.what, line: other.line } };
  return { ...d, than: sideOf(key) };
}
export const ofAlert = ({ on, way, price, again, note }: Alert): Draft =>
  !on
    ? { ...begin({ is: 'price' }), way: way === 'up' ? 'above' : 'below', value: price, on: 'touch', again, note: note ?? '' }
    : {
        what: on.watch.what,
        way: on.watch.way,
        than: on.watch.than,
        value: on.watch.than.is === 'level' ? shownLevel(on.watch.what, on.watch.than.value) : '',
        frame: on.watch.frame ?? '1h',
        on: on.watch.on,
        again,
        note: note ?? '',
      };

/** The condition, once everything is chosen. */
export function watchOf(d: Draft): Watch | null {
  const { what, way, frame, on } = d;
  if (wrongWith(what) !== null || wrongWith(d.than) !== null || JSON.stringify(what) === JSON.stringify(d.than)) return null;
  const value = d.than.is === 'level' ? levelOf(what, d.value) : null;
  if (d.than.is === 'level' && value === null) return null;
  // A price is above zero, so one that isn't would never ring.
  if (value !== null && onPrice(what) && toPixel(value) <= 0) return null;
  const than: WatchSide = value === null ? d.than : { is: 'level', value };
  const watch: Watch = what.is === 'fact' ? { what, way, than, frame: null, on: 'touch' } : { what, way, than, frame, on };
  return wrongWithWatch(watch) === null ? watch : null;
}
/**
 * What our service is asked for. A price that is reached from the side it is on now is a plain price alert, which stands as a line on the chart and can be
 * pulled there. Everything else follows its condition.
 */
export function askOf(d: Draft, market: MarketId, mark: Dec | null): AlertAsk | null {
  const watch = watchOf(d);
  if (!watch) return null;
  const more = { market, again: d.again, note: d.note.trim() || null },
    level = watch.than.is === 'level' ? watch.than.value : null;
  if (watch.what.is === 'price' && watch.on === 'touch' && level !== null && mark !== null) {
    const from = cmp(level, mark);
    if (from !== 0 && (d.way === 'through' ? !d.again : (d.way === 'above') === from > 0)) return { ...more, price: level };
  }
  return { ...more, price: mark ?? '1', on: { watch, says: saysOf(watch) } };
}
/** Whether no candle is asked: a price that is only reached. */
export const onlyReached = (d: Draft): boolean => d.what.is === 'price' && d.than.is === 'level' && d.on === 'touch';
export const saysOf = (watch: Watch): string => conditionWords(watch);
/** The last day it can be followed: a VWAP from a candle needs every candle since, and the exchange lists only so many. */
export function sinceOf(watch: Watch): string | null {
  const until = followedUntil(watch);
  return until === null ? null : dayDate(until);
}
/** "on the 1h close", under the condition in a list. */
export const whenOf = (watch: Watch): string => frameWords(watch);

/** An hour's share, dollars, and the move of 24 hours, as the exchange says them now. */
export function factOf(fact: MarketFact, q: Quote | null): number | null {
  const said = fact === 'funding' ? q?.funding?.rate : fact === 'interest' ? q?.openInterest : q?.change24h;
  if (said == null) return null;
  return fact === 'funding' ? toPixel(said) / (q?.funding?.everyHours || 1) : toPixel(said);
}
/** What this side is worth now, in words. Null: nobody can say. */
export function worth(side: WatchSide, candles: readonly Candle[], q: Quote | null): string | null {
  const now = side.is === 'fact' ? factOf(side.fact, q) : candles.length ? valuesOf(side, columns(candles)).at(-1) : null;
  return now == null || !Number.isFinite(now) ? null : valueWords(side, now);
}
/** How often it would have rung on the finished candles there are. Null: too few of them. */
export function would(watch: Watch, candles: readonly Candle[], now: number): { times: number; days: number } | null {
  if (watch.frame === null) return null;
  const every = WATCH_FRAME_MS[watch.frame],
    done = candles.filter((c) => c.t + every <= now),
    first = readings(watch, done).find((x) => Number.isFinite(x.what) && Number.isFinite(x.than)),
    last = done.at(-1);
  if (!first || !last || last.t - first.t < 20 * every) return null;
  return { times: ringsIn(watch, done).length, days: (last.t - first.t) / 86_400_000 };
}
