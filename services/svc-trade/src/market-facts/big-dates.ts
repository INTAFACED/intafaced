/**
 * When the few things are published that move whole markets: read from whoever publishes them, never from a site that copies calendars. Each gives its time
 * on its own clock, so the moment is worked out here, across daylight saving, and everybody after this gets UTC.
 *
 * What a publisher lists now is laid beside what it listed when this was written (`big-dates-known.ts`). A date that stands elsewhere is told as moved. A
 * page that has changed its shape is no answer: the last list stays, with the time it was read.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  BIG_DATE_KINDS,
  BIG_DATES_SOURCE_UNSET,
  type BigDateKind,
  type BigDates,
  type BigDateSource,
} from '@intafaced/contracts/trade-big-dates-procedures';
import { BEA_MOMENTS, ECB_DAYS, EIA_INSTEAD, FED_DAYS, KNOWN_AT, OMB } from './big-dates-known.js';
import { FactsError, OUTSIDE_FETCH_MS, type OutsideFetch } from './outside-json.js';

export interface BigDatesReader {
  all(): Promise<BigDates>;
}
export const BIG_DATES_SOURCES = ['', 'publishers'] as const;
export type BigDatesSourceName = (typeof BIG_DATES_SOURCES)[number];

export const unsetBigDates: BigDatesReader = {
  all: () =>
    Promise.reject(
      new FactsError('No source for big dates is set (TRADE_BIG_DATES_SOURCE)', BIG_DATES_SOURCE_UNSET, 'PRECONDITION_FAILED'),
    ),
};
export const bigDatesReader = (source: BigDatesSourceName, deps: { fetch?: OutsideFetch; now?: () => number } = {}): BigDatesReader =>
  source === 'publishers' ? publishedDates(deps) : unsetBigDates;

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
/** Four times a day is enough for a calendar, and few enough for whoever gives it away. */
const AGAIN_MS = 6 * HOUR;
const RETRY_MS = 15 * 60_000;
/** One failed read says nothing yet. After this long without an answer the app says since when. */
const LATE_MS = 24 * HOUR;
/** Days of before aren't told: a past year would have some of its dates and lack others. */
const SINCE = Date.parse('2027-01-01T00:00:00Z');

const NEW_YORK = 'America/New_York';
const FRANKFURT = 'Europe/Berlin';

const clocks = new Map<string, Intl.DateTimeFormat>();
/** How far that clock is ahead of UTC at a moment. */
function aheadAt(zone: string, at: number): number {
  const clock =
    clocks.get(zone) ??
    new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
  clocks.set(zone, clock);
  const shown = clock.formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes): number => Number(shown.find((one) => one.type === type)?.value);
  return Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'), part('second')) - at;
}
/** The moment at which a clock there shows this: `momentIn('America/New_York', '2027-03-17', '14:00')` is 18:00 UTC, and a week before it is 19:00. */
export function momentIn(zone: string, day: string, time: string): string {
  const shown = Date.parse(`${day}T${time}:00Z`);
  const near = shown - aheadAt(zone, shown);
  return new Date(shown - aheadAt(zone, near)).toISOString();
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const two = (value: number): string => String(value).padStart(2, '0');
/** Null: no such day. */
function dayOf(year: number, month: string, day: number): string | null {
  const at = MONTHS.findIndex((one) => one.startsWith(month.trim().toLowerCase().slice(0, 3)));
  const made = new Date(Date.UTC(year, at, day));
  return at >= 0 && made.getUTCMonth() === at ? made.toISOString().slice(0, 10) : null;
}
const plain = (html: string): string =>
  html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

class Unreadable extends Error {}

/** The second day of each meeting that decides the rate. One about strategy, by telephone or called off decides none. */
export function fedDays(html: string): string[] {
  const out: string[] = [];
  const years = html.split(/(?=\b20\d\d FOMC Meetings\b)/).filter((part) => /^20\d\d FOMC/.test(part));
  for (const part of years) {
    const year = Number(part.slice(0, 4));
    for (const row of part.split(/(?=fomc-meeting__month)/).slice(1)) {
      const month = /fomc-meeting__month[^>]*>([\s\S]*?)<\/div>/.exec(row)?.[1];
      const days = /fomc-meeting__date[^>]*>([\s\S]*?)<\/div>/.exec(row)?.[1];
      if (month === undefined || days === undefined) throw new Unreadable('a meeting without a date');
      const said = plain(row);
      if (/strategy meeting|notation vote|unscheduled|cancell?ed/i.test(said)) continue;
      const [from, to] = [/^(\d{1,2})(?:\s*-\s*(\d{1,2}))?\*?$/.exec(plain(days)), plain(month).split('/')];
      const last = Number(from?.[2] ?? from?.[1]);
      // "Jan/Feb 31-1" ends in the second of the two months.
      const day = from && dayOf(year, to.at(-1) ?? '', last);
      if (!day) throw new Unreadable(`a meeting on "${plain(days)}"`);
      out.push(day);
    }
  }
  const next = /two-day meeting is scheduled for ([A-Z][a-z]+) \d{1,2}-(\d{1,2}), (20\d\d)/.exec(plain(html));
  const day = next && dayOf(Number(next[3]), next[1] ?? '', Number(next[2]));
  if (day) out.push(day);
  return [...new Set(out)].sort();
}

/** The second day of each monetary policy meeting: the decision and the press conference. */
export function ecbDays(html: string): string[] {
  const rows = [...html.matchAll(/<dt>([\s\S]*?)<\/dt>\s*<dd>([\s\S]*?)<\/dd>/g)];
  return rows.flatMap(([, when = '', what = '']) => {
    if (!/: monetary policy meeting\b.*\bpress conference/i.test(plain(what))) return [];
    const day = /^(\d\d)\/(\d\d)\/(20\d\d)$/.exec(plain(when));
    if (!day) throw new Unreadable(`a meeting on "${plain(when)}"`);
    return [`${day[3]}-${day[2]}-${day[1]}`];
  });
}

/** A moment without its zone is refused: nobody could say which clock it was. */
const beaFile = z.object({ 'Personal Income and Outlays': z.object({ release_dates: z.array(z.iso.datetime({ offset: true })) }) });
export function beaMoments(text: string): string[] {
  const list = beaFile.parse(JSON.parse(text))['Personal Income and Outlays'].release_dates;
  return [...new Set(list.map((one) => new Date(one).toISOString()))].sort();
}

type Instead = readonly (readonly [friday: string, day: string, time: string])[];
export function eiaInstead(html: string): Instead {
  const page = plain(html);
  if (!/10:30 a\.m\. eastern time on Wednesday with the following exceptions/i.test(page)) throw new Unreadable('another usual time');
  const day = String.raw`([A-Z][a-z]+) (\d{1,2}), (20\d\d)`;
  const row = new RegExp(`${day} ${day} \\w+day (\\d{1,2}):(\\d\\d) ([ap])\\.m\\.`, 'g');
  return [...page.matchAll(row)].map((m) => {
    const [friday, to] = [dayOf(Number(m[3]), m[1] ?? '', Number(m[2])), dayOf(Number(m[6]), m[4] ?? '', Number(m[5]))];
    if (!friday || !to) throw new Unreadable('a week without a date');
    return [friday, to, `${two((Number(m[7]) % 12) + (m[9] === 'p' ? 12 : 0))}:${m[8]}`] as const;
  });
}
/** Each week until the last one the page names. */
export function eiaMoments(instead: Instead): string[] {
  const last = instead
    .map(([friday]) => friday)
    .sort()
    .at(-1);
  if (last === undefined) throw new Unreadable('no week is named');
  const out: string[] = [];
  for (let friday = Date.parse('2027-01-01T00:00:00Z'); friday <= Date.parse(`${last}T00:00:00Z`); friday += 7 * DAY) {
    const named = new Date(friday).toISOString().slice(0, 10);
    const other = instead.find(([one]) => one === named);
    out.push(
      other ? momentIn(NEW_YORK, other[1], other[2]) : momentIn(NEW_YORK, new Date(friday + 5 * DAY).toISOString().slice(0, 10), '10:30'),
    );
  }
  return out;
}

/** The Federal Reserve publishes each decision at 2 p.m., the ECB at 14:15 on Frankfurt's clock, the Bureau of Labor Statistics at 8:30 a.m. */
const fedMoments = (days: readonly string[]) => days.map((day) => momentIn(NEW_YORK, day, '14:00'));
const ecbMoments = (days: readonly string[]) => days.map((day) => momentIn(FRANKFURT, day, '14:15'));
const blsMoments = (days: readonly string[]) => days.map((day) => momentIn(NEW_YORK, day, '08:30'));

type Lists = Partial<Record<BigDateKind, readonly string[]>>;
interface Publisher {
  readonly id: BigDateSource;
  readonly name: string;
  readonly url: string;
  /** What is read, where a person is better served by another page. */
  readonly reads?: string;
  readonly yearly: boolean;
  readonly known: Lists;
  /** A moved date stands within this of where it was. */
  readonly reach: number;
  /** Null: it published another list than the one we know, and only a person can read that. */
  lists(answer: Response): Promise<Lists | null>;
}
const PUBLISHERS: readonly Publisher[] = [
  {
    id: 'fed',
    name: 'Federal Reserve',
    url: 'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm',
    yearly: false,
    known: { fed: fedMoments(FED_DAYS) },
    reach: 45 * DAY,
    lists: async (answer) => ({ fed: fedMoments(fedDays(await answer.text())) }),
  },
  {
    id: 'omb',
    name: 'US Office of Management and Budget',
    url: OMB.url,
    yearly: true,
    known: { cpi: blsMoments(OMB.cpi), jobs: blsMoments(OMB.jobs) },
    reach: 0,
    lists: async (answer) => {
      const same =
        createHash('sha256')
          .update(Buffer.from(await answer.arrayBuffer()))
          .digest('hex') === OMB.sha256;
      return same ? { cpi: blsMoments(OMB.cpi), jobs: blsMoments(OMB.jobs) } : null;
    },
  },
  {
    id: 'bea',
    name: 'US Bureau of Economic Analysis',
    url: 'https://www.bea.gov/news/schedule',
    reads: 'https://apps.bea.gov/API/signup/release_dates.json',
    yearly: false,
    known: { pce: BEA_MOMENTS },
    reach: 45 * DAY,
    lists: async (answer) => ({ pce: beaMoments(await answer.text()) }),
  },
  {
    id: 'ecb',
    name: 'European Central Bank',
    url: 'https://www.ecb.europa.eu/press/calendars/mgcgc/html/index.en.html',
    yearly: false,
    known: { ecb: ecbMoments(ECB_DAYS) },
    reach: 45 * DAY,
    lists: async (answer) => ({ ecb: ecbMoments(ecbDays(await answer.text())) }),
  },
  {
    id: 'eia',
    name: 'US Energy Information Administration',
    url: 'https://www.eia.gov/petroleum/supply/weekly/schedule.php',
    yearly: false,
    known: { oil: eiaMoments(EIA_INSTEAD) },
    reach: 3 * DAY,
    lists: async (answer) => ({ oil: eiaMoments(eiaInstead(await answer.text())) }),
  },
];

type Told = BigDates['dates'][number];
/** What is listed now beside what was listed then. Only what lies inside the new list can be missing from it: a page drops its past by itself. */
export function compared(now: readonly string[], then: readonly string[], reach: number): Pick<Told, 'at' | 'was' | 'gone'>[] {
  const listed = new Set(now);
  const fresh = new Set(now.filter((at) => !then.includes(at)));
  const [first, last] = [now[0], now.at(-1)];
  const was = new Map<string, string>();
  const left: Pick<Told, 'at' | 'was' | 'gone'>[] = [];
  for (const at of then) {
    if (listed.has(at)) continue;
    const far = (one: string) => Math.abs(Date.parse(one) - Date.parse(at));
    const to = [...fresh].filter((one) => far(one) <= reach).sort((a, b) => far(a) - far(b))[0];
    if (to !== undefined) {
      fresh.delete(to);
      was.set(to, at);
    } else left.push({ at, was: null, gone: first !== undefined && last !== undefined && at > first && at < last });
  }
  return [...now.map((at) => ({ at, was: was.get(at) ?? null, gone: false })), ...left].sort((a, b) => (a.at < b.at ? -1 : 1));
}

const listed = (lists: Lists): (readonly [kind: BigDateKind, list: readonly string[]])[] =>
  BIG_DATE_KINDS.flatMap((kind) => (lists[kind] ? [[kind, lists[kind]] as const] : []));
/** A page that lost most of what it listed hasn't moved its dates, it has changed its shape. */
const holds = (lists: Lists, known: Lists, now: number): boolean =>
  listed(known).every(([kind, then]) => {
    const list = lists[kind] ?? [];
    const ahead = then.filter((at) => Date.parse(at) > now);
    return list.length > 0 && ahead.filter((at) => list.includes(at)).length * 2 >= ahead.length;
  });

/** Plain, and without our name: whoever publishes this needn't know who reads it. */
const askPlainly: OutsideFetch = (url, init) => fetch(url, { ...init, redirect: 'error' });

export function publishedDates({
  fetch: ask = askPlainly,
  now = Date.now,
}: { fetch?: OutsideFetch; now?: () => number } = {}): BigDatesReader {
  interface Kept {
    readonly one: Publisher;
    lists: Lists;
    readAt: number;
    triedAt: number;
    changed: boolean;
    coming: Promise<void> | null;
  }
  const kept = PUBLISHERS.map((one): Kept => ({
    one,
    lists: one.known,
    readAt: Date.parse(KNOWN_AT),
    triedAt: -Infinity,
    changed: false,
    coming: null,
  }));

  const read = async (it: Kept): Promise<void> => {
    const { one } = it;
    try {
      const answer = await ask(one.reads ?? one.url, { method: 'GET', signal: AbortSignal.timeout(OUTSIDE_FETCH_MS) });
      if (!answer.ok) throw new Unreadable(`it answered ${answer.status}`);
      const lists = await one.lists(answer);
      if (lists && !holds(lists, one.known, now())) throw new Unreadable('its list is not the one we know');
      it.changed = lists === null;
      it.triedAt = now();
      if (lists) {
        it.lists = lists;
        it.readAt = it.triedAt;
      }
    } catch {
      // What was read last stands, and its time says how old it is.
      it.triedAt = now();
    }
  };
  const due = ({ readAt, triedAt, changed }: Kept): boolean => now() - triedAt >= (readAt === triedAt || changed ? AGAIN_MS : RETRY_MS);

  return {
    async all() {
      await Promise.all(
        kept.filter(due).map(
          (it) =>
            (it.coming ??= read(it).finally(() => {
              it.coming = null;
            })),
        ),
      );
      const dates = kept
        .flatMap(({ one: { id, known, reach }, lists }) =>
          listed(lists).flatMap(([kind, list]) =>
            compared(list, known[kind] ?? [], reach).map((one): Told => ({ kind, source: id, ...one })),
          ),
        )
        .filter(({ at }) => Date.parse(at) >= SINCE)
        .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
      return {
        asOf: new Date(now()).toISOString(),
        dates,
        sources: kept.map(({ one: { id, name, url, yearly }, lists, readAt, changed }) => ({
          id,
          name,
          url,
          yearly,
          state: changed ? 'changed' : now() - readAt > LATE_MS ? 'late' : 'read',
          readAt: new Date(readAt).toISOString(),
          until:
            listed(lists)
              .flatMap(([, list]) => list.slice(-1))
              .sort()[0] ?? new Date(readAt).toISOString(),
        })),
      };
    },
  };
}
