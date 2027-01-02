/** Draws how much was traded at each price: of what is on the screen, of each day or of each session. Comes with the arithmetic it needs (`counts.ts`). */
import type { Candle, Time } from '../../../plug.ts';
import { face, plotInk as ink } from '../look/chart.ts';
import { FITS, LONGEST, type None, type Session, sessionsIn } from './city-sessions.ts';
import { drawProfile, type FineCandles, firstFrom, pricesOf, type Profile, profileOf } from './profile.ts';
import type { Word } from './shape-ink.ts';
import { closes, DAY, type Interval, lasts } from './steps.ts';

interface Candles {
  readonly list: readonly Candle[];
  readonly step: Interval;
}
/** What the chart says of itself. */
export interface Sheet {
  readonly how: 'screen' | 'days' | 'sessions' | undefined;
  /** The first and the last candle on the screen. */
  readonly first: Candle;
  readonly last: Candle;
  readonly list: readonly Candle[];
  readonly iv: Interval;
  /** In a trade that plays back: nothing from here on is counted. */
  readonly until: number;
  readonly now: Time;
  readonly bar: number;
  /** Where the candles end, where words may begin, and how wide the one profile of the screen is. */
  readonly X: number;
  readonly pad: number;
  readonly wide: number;
  readonly fine: FineCandles;
  readonly y: (price: number) => number;
  readonly edge: (t: Time) => number;
  profile(id: string, from: Time, to: Time, reach?: Time, source?: Candles): Profile | null;
}
export interface Traded {
  newest: Profile | null;
  /** Why no session is drawn. */
  why: None | null;
  readonly shown: Session[];
  readonly names: Word[];
  /** Every price of them that can be pointed at, and from where to where it runs. */
  readonly stands: { from: number; to: number; at: number }[];
  /** Which profiles it asked for. */
  readonly ids: string[];
}

export function drawTraded(c: CanvasRenderingContext2D, s: Sheet): Traded {
  const { how, iv, list, X } = s,
    start = s.first.t,
    end = closes(s.last.t, iv),
    is: Traded = { newest: null, why: null, shown: [], names: [], stands: [], ids: [] };
  const put = (id: string, p: Profile | null, x: number, line: readonly [number, number], wide: number, color: string): boolean => {
    is.ids.push(id);
    if (!p) return false;
    is.newest = p;
    drawProfile(c, p, { y: s.y, x, wide, line, color });
    for (const at of Object.values(pricesOf(p))) is.stands.push({ from: line[0], to: line[1], at });
    return true;
  };
  if (how === 'screen') put('screen', s.profile('screen', start, end), X, [X - s.wide, X], -s.wide, ink.pale);
  else if (how === 'days') {
    const begins = Math.floor(start / DAY) * DAY;
    for (let day = begins; day < end; day += DAY) {
      const x = s.edge(day),
        wide = s.edge(day + DAY) - x;
      // Too narrow for anybody to read a price off it.
      if (wide < 30) break;
      const id = 'day ' + day;
      put(id, s.profile(id, day, day + DAY, begins), x, [x, x + wide], wide * 0.7, ink.pale);
    }
  } else if (how === 'sessions') {
    const own = { list, step: iv },
      // Too narrow for anybody to read a price off it. Then no finer candles are asked for either, and years of days aren't gone through.
      on = ((LONGEST / lasts(iv)) * s.bar < 30 ? [] : sessionsIn(start, Math.min(end, s.until))).filter(
        (one) => s.edge(one.to) - s.edge(one.from) >= 30,
      ),
      reach = on[0]?.from ?? end,
      source = on.length ? s.fine.within(FITS, reach, s.now, own) : { ...own, more: false },
      reached = source.list[0]?.t ?? Number.POSITIVE_INFINITY;
    is.why = 'narrow';
    for (const one of on) {
      const x = s.edge(one.from),
        wide = s.edge(one.to) - x;
      // One whose first candles are missing would say a busiest price that is none.
      if (one.from < reached) {
        is.why = source.more ? 'coming' : 'short';
        continue;
      }
      const id = 'session ' + one.id,
        its = s.profile(id, one.from, one.to, reach, source),
        color = ink[one.of.ink];
      if (!put(id, its, x, [x, x + wide], wide * 0.7, color) || !its) continue;
      is.shown.push(one);
      c.font = face(560);
      // At its head, or at its foot where the names of the chart stand.
      const head = s.y(its.low + its.size * its.rows.length) - 9;
      is.names.push({
        text: one.of.name,
        x: Math.max(x, s.pad) + 1,
        y: head < 72 ? s.y(its.low) + 9 : head,
        wide: c.measureText(one.of.name).width,
        ink: color,
      });
    }
  }
  return is;
}
/** Its three prices, as far as they don't stand on each other, to the left of `x`. */
export function namesOf(c: CanvasRenderingContext2D, p: Profile, x: number, yAt: Sheet['y'], words: (v: number) => string): Word[] {
  const at = pricesOf(p),
    said: Word[] = [];
  c.font = face(450);
  for (const [name, v] of [
    ['POC', at.poc],
    ['VAH', at.high],
    ['VAL', at.low],
  ] as const) {
    const y = yAt(v);
    if (said.some((o) => Math.abs(o.y - y) < 13)) continue;
    const text = `${name} ${words(v)}`,
      wide = c.measureText(text).width;
    said.push({ text, x: x - wide, y, wide, ink: ink.pale });
  }
  return said;
}
export interface Kept {
  readonly key: string;
  readonly is: Profile | null;
}
/** Worked out again only when the time or its candles changed. */
export function keptOf(was: Kept | undefined, { list, step }: Candles, from: Time, until: Time, size: number): Kept {
  const a = firstFrom(list, from),
    b = firstFrom(list, until);
  // What was traded in it, so that a day that is over isn't added up again with every trade of today.
  let all = 0;
  for (let i = a; i < b; i++) all += list[i]!.v;
  const tip = list[b - 1],
    key = [from, until, step, size, a > 0, b - a, all, tip?.h, tip?.l].join();
  return was?.key === key ? was : { key, is: profileOf(list, from, until, size, step) };
}
