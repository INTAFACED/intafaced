/**
 * The three sessions of a trading day: the hours in which the stock exchanges of Tokyo, London and New York are open, by each city's own clock. So they
 * move with its daylight saving, and for some weeks a year London and New York lie an hour closer together. These markets trade on at weekends and on
 * holidays, so each session stands on every day. Whether the New York exchange is open now is asked in `base/sessions.ts`.
 */
import { clockTime, wallClock } from '../../../base/shared.ts';
import type { Time } from '../../../plug.ts';
import type { plotInk } from '../look/chart.ts';
import { DAY } from './steps.ts';

export interface City {
  readonly id: 'asia' | 'london' | 'newyork';
  readonly name: string;
  readonly city: string;
  readonly zone: string;
  /** Minutes after midnight there. */
  readonly opens: number;
  readonly closes: number;
  readonly ink: keyof typeof plotInk;
}
export const CITIES: readonly City[] = [
  { id: 'asia', name: 'Asia', city: 'Tokyo', zone: 'Asia/Tokyo', opens: 9 * 60, closes: 15 * 60 + 30, ink: 'sea' },
  { id: 'london', name: 'London', city: 'London', zone: 'Europe/London', opens: 8 * 60, closes: 16 * 60 + 30, ink: 'sky' },
  { id: 'newyork', name: 'New York', city: 'New York', zone: 'America/New_York', opens: 9 * 60 + 30, closes: 16 * 60, ink: 'lilac' },
];
/** Every session begins and ends on a half hour, so candles that fit into one never lie on both sides of its edge. */
export const FITS = 30 * 60_000;
export const LONGEST = Math.max(...CITIES.map((c) => c.closes - c.opens)) * 60_000;

/** When a clock in that city shows this. `day`: the day there, as midnight in UTC. */
function momentIn(zone: string, day: Time, minutes: number): Time {
  const wanted = day + minutes * 60_000;
  let at = wanted;
  // The second look is for a day on which the clocks change between the first guess and the answer.
  for (let go = 0; go < 2; go++) {
    const c = wallClock(at, zone);
    at += wanted - Date.UTC(c.year, c.month - 1, c.day, c.hour, c.minute);
  }
  return at;
}
export interface Session {
  readonly id: string;
  readonly of: City;
  /** The day there, as midnight in UTC. */
  readonly day: Time;
  readonly from: Time;
  readonly to: Time;
}
const known = new Map<string, Session>();
function sessionOn(of: City, day: Time): Session {
  const id = `${of.id} ${day}`;
  let one = known.get(id);
  if (!one) known.set(id, (one = { id, of, day, from: momentIn(of.zone, day, of.opens), to: momentIn(of.zone, day, of.closes) }));
  return one;
}
/** All that lie at least partly between these two, the earliest first. */
export function sessionsIn(from: Time, to: Time): readonly Session[] {
  const all: Session[] = [];
  for (let day = Math.floor(from / DAY) * DAY - DAY; day <= to + DAY; day += DAY)
    for (const of of CITIES) {
      const one = sessionOn(of, day);
      if (one.to > from && one.from < to) all.push(one);
    }
  return all.sort((a, b) => a.from - b.from);
}
const two = (n: number): string => String(n).padStart(2, '0');
const clock = (minutes: number): string => `${two(Math.floor(minutes / 60))}:${two(minutes % 60)}`;
/** Its hours by the clock of that city, and by the one under the chart if that is another. `now`: on which day, for daylight saving. */
export function hoursOf(of: City, now: Time): { there: string; here: string | null } {
  const c = wallClock(now, of.zone),
    { from, to } = sessionOn(of, Date.UTC(c.year, c.month - 1, c.day)),
    there = `${clock(of.opens)}–${clock(of.closes)}`,
    here = `${clockTime(from, 'device', { bare: true })}–${clockTime(to, 'device', { bare: true })}`;
  return { there, here: here === there ? null : here };
}
/** Why none is drawn: too narrow here, on its way, or longer ago than there are candles fine enough for it. */
export const WHY_NONE = {
  narrow: 'Zoom in to see the sessions',
  coming: 'Loading candles…',
  short: 'No candles from so long ago',
} as const;
export type None = keyof typeof WHY_NONE;
