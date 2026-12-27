/** How far a market moved in its day, as every room says it: a share listed in the US since New York last closed, all else in 24 hours. */
import type { Dec, Quote, Time } from '../plug.ts';
import type { Figures } from '../plug/markets.ts';
import { newYork, nyTime } from './sessions.ts';

export interface DayMove {
  move: Dec | null;
  /** The close it counts from. Null: it counts 24 hours, and says so. */
  closed: Time | null;
}

/** After a close our service reads every share again within the hour. Until then a share counts from the close before, and names that one. */
const READ_AGAIN_MS = 3_600_000;
function stands(at: Time, now: Time): boolean {
  const { close, before } = newYork(now);
  return close > 0 && (at === close || (at === before && now - close < READ_AGAIN_MS));
}

export function dayOf(q: Pick<Quote, 'change24h' | 'sinceClose'> | null | undefined, now: Time = Date.now()): DayMove {
  const since = q?.sinceClose;
  return since && stands(since.at, now) ? { move: since.move, closed: since.at } : { move: q?.change24h ?? null, closed: null };
}
/** The same from the table of everything. */
export const dayIn = (f: Pick<Figures, 'day' | 'sinceClose'> | null | undefined, now?: Time): DayMove =>
  dayOf(f && { change24h: f.day, ...(f.sinceClose ? { sinceClose: f.sinceClose } : {}) }, now);

/** Beside a figure, where there is little room. */
export const NY_CLOSE = 'since NY close';
/** In a sentence, in a title and for a screen reader: "since New York closed, Wed 16:00". */
export const sinceWords = (closed: Time): string => `since New York closed, ${nyTime(closed)}`;
/** "in 24 hours", or since which close. */
export const spanWords = (closed: Time | null): string => (closed === null ? 'in 24 hours' : sinceWords(closed));
