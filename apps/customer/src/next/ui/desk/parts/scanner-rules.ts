/**
 * How the scanner sorts and marks its rows, and what this desk noted of open interest. What a row is worked out from stands in `@intafaced/conditions/scan`,
 * which our service asks too: a scan it watches with the app closed says no other number than the desk.
 */
import { SCAN_SPANS, type ScanSpan } from '@intafaced/contracts/scan-rules';
import { HOUR, type Row as RowOf, type Since } from '@intafaced/conditions/scan';
import type { Dec, InterestSince, Market, MarketId, Quote, Time } from '../../../plug';
import { toPixel } from '../../../base/dec';

export { BTC, closeBefore, closedHours, coversOf, HOUR, moveOf, rangeOf, rowsOf, sinceOf, turnoverOf } from '@intafaced/conditions/scan';
export type { Rsis, Since } from '@intafaced/conditions/scan';
export const SPANS = SCAN_SPANS;
export type Span = ScanSpan;
export type Row = RowOf<Market>;
type Quotes = Readonly<Record<MarketId, Quote>>;

const num = (v: Dec | null | undefined): number | null => {
  if (v == null || v === '') return null;
  const n = toPixel(v);
  return Number.isFinite(n) ? n : null;
};
const positive = (v: Dec | null | undefined): number | null => {
  const n = num(v);
  return n !== null && n > 0 ? n : null;
};

// ---------------------------------------------------------------- open interest, which the exchange tells of now only

const MINUTE = 60_000;
/** How close together what was noted stays, by its age: closer than this it is dropped. After a day it goes. */
const stepAt = (age: number): number | null =>
  age <= 1.1 * HOUR ? 2 * MINUTE : age <= 4.5 * HOUR ? 5 * MINUTE : age <= 25 * HOUR ? 30 * MINUTE : null;

interface Note {
  at: Time;
  /** By the place of a market in `places`. NaN: not known then. */
  held: Float64Array;
  mark: Float64Array;
}
/** By the hours they cover. */
export type Told = Readonly<Record<number, Readonly<Record<MarketId, InterestSince>>>>;
/** Our service answers every minute. An answer older than this is no change up to now. */
const TOLD_FOR_MS = 5 * MINUTE;
/**
 * Our service notes it for every market, also while no desk is open, and what it tells comes first. Where it keeps none, or can't be reached, the notes
 * of this desk stand in: it is noted every two minutes while a scanner stands on the desk, for a day at most: about 110 notes of
 * two numbers for each market. A change is always said with the time it counts from.
 */
export class Interest {
  private readonly places = new Map<MarketId, number>();
  private readonly now = new Map<MarketId, { told: Dec; held: number; mark: number }>();
  private notes: Note[] = [];
  private told: { at: Time; spans: ReadonlyMap<number, { from: Time; all: Readonly<Record<MarketId, InterestSince>> }> } | null = null;
  private heard: Told | null = null;

  /** What our service tells, and when it was last sure of it. */
  hear(told: Told, at: Time): void {
    if (told === this.heard && this.told) {
      this.told.at = at;
      return;
    }
    this.heard = told;
    const spans = new Map<number, { from: Time; all: Readonly<Record<MarketId, InterestSince>> }>();
    for (const [hours, all] of Object.entries(told)) {
      // Nearly every market was noted in the same moment. One that came later says so in its own row.
      const count = new Map<Time, number>();
      for (const { from } of Object.values(all)) count.set(from, (count.get(from) ?? 0) + 1);
      const from = [...count].sort(([a, x], [b, y]) => y - x || a - b)[0]?.[0];
      if (from !== undefined) spans.set(Number(hours), { from, all });
    }
    this.told = { at, spans };
  }
  /** The service's answer, unless this desk noted clearly closer to the moment that is asked for: right after the service began, for example. */
  private ofService(now: Time, span: Span) {
    const one = this.told && now - this.told.at <= TOLD_FOR_MS ? this.told.spans.get(span) : undefined,
      own = this.start(now, span);
    return one && (!own || one.from <= Math.max(own.at, now - span * HOUR) + 5 * MINUTE) ? one : null;
  }
  take(at: Time, quotes: Quotes): void {
    for (const id in quotes) {
      const q = quotes[id]!,
        told = q.openInterest,
        mark = positive(q.mark);
      if (told == null || mark === null) {
        this.now.delete(id);
        continue;
      }
      const was = this.now.get(id);
      // For a visitor the sum in dollars is read twice a minute while the price moves on: the two belong together only when the sum is new.
      if (was?.told === told) {
        was.mark = mark;
        continue;
      }
      const sum = positive(told);
      if (sum === null) this.now.delete(id);
      else this.now.set(id, { told, held: sum / mark, mark });
      if (!this.places.has(id)) this.places.set(id, this.places.size);
    }
    const last = this.notes.at(-1);
    if (!this.now.size || (last && at - last.at < 2 * MINUTE)) return;
    const held = new Float64Array(this.places.size).fill(NaN),
      mark = new Float64Array(this.places.size).fill(NaN);
    for (const [id, one] of this.now) {
      const place = this.places.get(id)!;
      held[place] = one.held;
      mark[place] = one.mark;
    }
    this.notes.push({ at, held, mark });
    this.notes = this.thinned(at);
  }
  private thinned(now: Time): Note[] {
    const out: Note[] = [];
    for (const one of this.notes) {
      const least = stepAt(now - one.at),
        before = out.at(-1);
      if (least !== null && (!before || one.at - before.at >= least - 5_000)) out.push(one);
    }
    return out;
  }
  /** Whether our service noted it, and not only this desk. */
  isTold(now: Time, span: Span): boolean {
    return this.ofService(now, span) !== null;
  }
  /** What a change over `span` counts from: that long ago, or as long as it has been noted. Null: only just begun. */
  from(now: Time, span: Span): Time | null {
    return this.ofService(now, span)?.from ?? this.start(now, span)?.at ?? null;
  }
  private start(now: Time, span: Span): Note | null {
    const wish = now - span * HOUR;
    let found: Note | null = null;
    for (const one of this.notes) {
      // After a night with the lid closed the last note before that is no "one hour ago".
      if (one.at <= wish) found = now - one.at <= span * HOUR * 1.25 ? one : null;
      else return found ?? (now - one.at >= MINUTE ? one : null);
    }
    return found;
  }
  since(now: Time, span: Span): (id: MarketId) => Since | null {
    const noted = this.ofService(now, span);
    if (noted)
      return (id) => {
        const one = noted.all[id],
          held = num(one?.change),
          then = positive(one?.mark),
          mark = this.now.get(id)?.mark;
        return one && held !== null ? { at: one.from, held, price: mark && then !== null ? mark / then - 1 : null } : null;
      };
    const start = this.start(now, span);
    return (id) => {
      const place = this.places.get(id),
        is = this.now.get(id);
      if (!start || !is || place === undefined) return null;
      const held = start.held[place] ?? NaN,
        mark = start.mark[place] ?? NaN;
      return held > 0 && mark > 0 ? { at: start.at, held: is.held / held - 1, price: is.mark / mark - 1 } : null;
    };
  }
  get size(): number {
    return this.notes.length;
  }
}

// ---------------------------------------------------------------- the rows

/** What can stand out. Its order is the one in which it is said. */
export const OUT = ['strength', 'turnover', 'interest', 'funding'] as const;
export type Out = (typeof OUT)[number];
export const stands = (row: Row, what: Out): boolean => (row.out & (1 << OUT.indexOf(what))) !== 0;
export const outCount = (row: Row): number => OUT.filter((what) => stands(row, what)).length;

/** Fewer markets than this have no extreme worth a name. */
const FEWEST = 20;
const OUT_OF = 20;
/** Marks one in twenty of these rows: the farthest from bitcoin and the largest change of open interest either way, the busiest, the dearest funding. */
export function marked(rows: readonly Row[]): Row[] {
  const bits = new Map<MarketId, number>();
  OUT.forEach((what, i) => {
    const far = (row: Row) => (row[what] === null ? 0 : what === 'turnover' ? Math.max(0, row[what] - 1) : Math.abs(row[what]));
    const known = rows.filter((row) => row[what] !== null);
    if (known.length < FEWEST) return;
    const most = known
      .filter((row) => far(row) > 0)
      .sort((a, b) => far(b) - far(a))
      .slice(0, Math.floor(known.length / OUT_OF));
    for (const { id } of most) bits.set(id, (bits.get(id) ?? 0) | (1 << i));
  });
  return rows.map((row) => ({ ...row, out: bits.get(row.id) ?? 0 }));
}

export const SORTS = [
  'market',
  'mark',
  'day',
  'strength',
  'turnover',
  'volume',
  'interest',
  'open',
  'funding',
  'range',
  'out',
  'btc4h',
  'rsi',
] as const;
export type Sort = (typeof SORTS)[number];
const valueOf = (row: Row, by: Exclude<Sort, 'market'>): number | null => {
  if (by === 'out') return outCount(row);
  const v = row[by];
  return typeof v === 'string' ? num(v) : v;
};
/** What isn't known stands last, whichever way it is sorted. Between equals the busier market comes first. */
export function sorted(rows: readonly Row[], by: Sort, up: boolean): Row[] {
  const way = up ? 1 : -1;
  const keyed = rows.map((row) => ({ row, v: by === 'market' ? null : valueOf(row, by), busy: num(row.volume) ?? 0 }));
  return keyed
    .sort((a, b) => {
      if (by === 'market') return way * (a.row.m.base < b.row.m.base ? -1 : a.row.m.base > b.row.m.base ? 1 : 0);
      if (a.v === null || b.v === null) return a.v === b.v ? b.busy - a.busy : a.v === null ? 1 : -1;
      return way * (a.v - b.v) || b.busy - a.busy;
    })
    .map((one) => one.row);
}
/** The same places as before, for as long as a hand is over them. What is new stands at the end. `all`: also those that no
 * longer match a scan, because a row that goes would move the ones under it. */
export function heldTo(rows: readonly Row[], ids: readonly MarketId[], all: readonly Row[] = rows): Row[] {
  const by = new Map(all.map((row) => [row.id, row])),
    was = new Set(ids);
  return [...ids.flatMap((id) => by.get(id) ?? []), ...rows.filter((row) => !was.has(row.id))];
}

export const middleOf = (all: readonly (number | null)[]): number | null => {
  const known = all.filter((v) => v !== null).sort((a, b) => a - b);
  return known.length ? known[known.length >> 1]! : null;
};
