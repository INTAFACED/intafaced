import type { Asset } from '../../plug/markets.ts';
import type { Plug } from '../../plug.ts';

/** What a question asks about: every price moves by this share, or only that of one thing. */
export interface Ask {
  readonly move: number;
  readonly only?: Asset;
}
/** The one line that runs through the sheet. Left of now it is a time, right of now a move of every price. The whole page reads it. */
export type Moment = { is: 'now' } | { is: 'then'; t: number } | ({ is: 'if'; typed?: true } & Ask);
export type Span = 'day' | 'week' | 'month' | 'quarter' | 'year';
const HOUR = 3_600_000,
  DAY = 24 * HOUR;
interface Reach {
  id: Span;
  word: string;
  /** The same time in a sentence. */ says: string;
  ms: number;
  step: '5m' | '1h' | '4h' | '1d';
  grid: number;
}
export const SPANS: readonly Reach[] = [
  { id: 'day', word: 'Day', says: 'Last 24 hours', ms: DAY, step: '5m', grid: HOUR * 4 },
  { id: 'week', word: 'Week', says: 'Last 7 days', ms: 7 * DAY, step: '1h', grid: DAY },
  { id: 'month', word: 'Month', says: 'Last 30 days', ms: 30 * DAY, step: '4h', grid: 7 * DAY },
  { id: 'quarter', word: '3 months', says: 'Last 3 months', ms: 90 * DAY, step: '1d', grid: 30 * DAY },
];
/** Only where one line of all the money is drawn: a year of every price would be too many to read at once. */
export const YEAR: Reach = { id: 'year', word: 'Year', says: 'Last 12 months', ms: 365 * DAY, step: '1d', grid: 30 * DAY };
export const spanOf = (id: Span): Reach => (id === 'year' ? YEAR : SPANS.find((s) => s.id === id)!);
export const rangeOf = (id: Span): '1D' | '1W' | '1M' | '3M' | '1Y' =>
  (({ day: '1D', week: '1W', month: '1M', quarter: '3M', year: '1Y' }) as const)[id];
/** How far the right side reaches: a fall or a rise of a fifth. */
export const REACH = 0.2;
/** Right of now lies a little room that still means now, then the scale from the largest fall to the largest rise. */
const ROOM = 26,
  END = 10;
export const placeOf = (move: number, then: number, ahead: number): number =>
  then + ROOM + ((Math.max(-REACH, Math.min(REACH, move)) + REACH) / (2 * REACH)) * (ahead - ROOM - END);
/** What the line means at a place across the pictures. */
export function momentAt(x: number, then: number, ahead: number, span: Span): Moment {
  if (x < then - 4) return { is: 'then', t: Date.now() - spanOf(span).ms * (1 - Math.max(0, x) / then) };
  if (x < then + ROOM * 0.7) return { is: 'now' };
  const move = ((x - then - ROOM) / (ahead - ROOM - END)) * 2 * REACH - REACH;
  return { is: 'if', move: Math.max(-REACH, Math.min(REACH, Math.round(move * 200) / 200)) };
}

export class Line {
  moment: Moment = { is: 'now' };
  span: Span = 'week';
  /** Set by hand: it stays when the pointer leaves. */
  held = false;
  /** Whose account the page behind it shows, while that isn't their own: one that was read before there was an account. */
  shows: Plug | null = null;
  private readonly all = new Set<() => void>();
  watch = (f: () => void): (() => void) => {
    this.all.add(f);
    return () => {
      this.all.delete(f);
    };
  };
  private say(): void {
    for (const f of this.all) f();
  }
  put(moment: Moment, held = this.held): void {
    const was = this.moment;
    if (
      was.is === moment.is &&
      held === this.held &&
      (was.is === 'now' ||
        (was.is === 'then' && moment.is === 'then' && was.t === moment.t) ||
        (was.is === 'if' &&
          moment.is === 'if' &&
          was.move === moment.move &&
          was.typed === moment.typed &&
          was.only?.id === moment.only?.id))
    )
      return;
    this.moment = moment;
    this.held = held;
    this.say();
  }
  now(): void {
    this.put({ is: 'now' }, false);
  }
  reach(span: Span): void {
    this.span = span;
    if (this.moment.is === 'then') {
      this.moment = { is: 'now' };
      this.held = false;
    }
    this.say();
  }
  /** One step by key: an hour or so on the left, one percent on the right. */
  step(way: -1 | 1, far: boolean): void {
    const m = this.moment,
      s = spanOf(this.span),
      by = (s.ms / 168) * (far ? 12 : 1),
      pct = far ? 0.05 : 0.01;
    if (m.is === 'now') this.put(way < 0 ? { is: 'then', t: Date.now() - by } : { is: 'if', move: -pct }, true);
    else if (m.is === 'then') {
      const t = m.t + way * by;
      this.put(t >= Date.now() ? { is: 'now' } : { is: 'then', t: Math.max(Date.now() - s.ms, t) }, t < Date.now());
    } else {
      const move = Math.round((m.move + way * pct) * 1000) / 1000;
      this.put({ is: 'if', move: Math.min(REACH, Math.max(-REACH, move)) }, true);
    }
  }
}
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  WEEK = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  two = (n: number): string => (n < 10 ? `0${n}` : String(n));
export const dayWord = (t: number): string => {
  const d = new Date(t);
  return `${d.getDate()} ${MON[d.getMonth()]}`;
};
export const timeWord = (t: number): string => {
  const d = new Date(t);
  return `${two(d.getHours())}:${two(d.getMinutes())}`;
};
export const stamp = (t: number, span: Span): string => {
  const d = new Date(t);
  return span === 'quarter' || span === 'year' ? `${WEEK[d.getDay()]} ${dayWord(t)}` : `${WEEK[d.getDay()]} ${dayWord(t)}, ${timeWord(t)}`;
};
export const moveWord = (m: number, name = 'everything'): string =>
  Math.abs(m) < 0.0005
    ? 'If prices stay'
    : `If ${name} ${m < 0 ? 'falls' : 'rises'} ${(Math.abs(m) * 100).toFixed(Math.abs(m * 100 - Math.round(m * 100)) > 0.05 ? 1 : 0)}%`;
