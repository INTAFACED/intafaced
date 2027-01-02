/**
 * A rate decision, inflation, jobs: what they are called, which market each belongs to, when they come on the reader's own clock, and how sure that is. The
 * chart, Search and "Can I walk away?" all ask here.
 */
import { clockTime, dayDate, weekdayShort } from './shared.ts';
import type { Market, Time } from '../plug.ts';
import type { BigDate, BigDateFrom, BigDateKind, BigDates } from '../plug/big-dates.ts';

interface Called {
  readonly name: string;
  /** Where there is room for a word. */
  readonly short: string;
  /** Who publishes the figure, and where a person sees whether it was moved. */
  readonly by?: readonly [name: string, url: string];
}
const BLS = 'US Bureau of Labor Statistics';
export const CALLED: Readonly<Record<BigDateKind, Called>> = {
  fed: { name: 'Fed rate decision', short: 'Fed' },
  cpi: { name: 'US inflation (CPI)', short: 'CPI', by: [BLS, 'https://www.bls.gov/schedule/news_release/cpi.htm'] },
  jobs: { name: 'US jobs report', short: 'Jobs', by: [BLS, 'https://www.bls.gov/schedule/news_release/empsit.htm'] },
  pce: { name: 'US inflation (PCE)', short: 'PCE' },
  ecb: { name: 'ECB rate decision', short: 'ECB' },
  oil: { name: 'US oil inventories', short: 'Oil' },
};

const OIL = /^(?:CL|BRENTOIL|WTI|BRENT|USOIL|UKOIL|OIL|HO)$/i;
/** Priced in euros, or a share index of the euro's own countries. */
const EURO = /^(?:EUR\w*|DAX|DE40|GER40|CAC|FR40|FRA40|EU50|EUSTX50|STOXX50\w*)$/i;
/** Whether it belongs on this market's chart. What the dollar costs moves every one of them; oil and the euro's rate move their own. */
export const touches = (kind: BigDateKind, { base, group }: Pick<Market, 'base' | 'group'>): boolean =>
  kind === 'oil' ? group === 'commodity' && OIL.test(base) : kind === 'ecb' ? EURO.test(base) : true;

const DAY = 86_400_000;
const sameDay = (a: Time, b: Time): boolean => dayDate(a) === dayDate(b);
/** "today", "tomorrow", "Wed 13 Jan" */
export const onDay = (at: Time, now: Time): string =>
  sameDay(at, now) ? 'today' : sameDay(at, now + DAY) ? 'tomorrow' : `${weekdayShort(at)} ${dayDate(at)}`;
/** "Wed 13 Jan, 21:30" */
export const atTime = (at: Time): string => `${weekdayShort(at)} ${dayDate(at)}, ${clockTime(at)}`;
/** "2 h 5 min", "12 min", "11 days". Down to the whole minute that is left, never up. */
export function leftTill(at: Time, now: Time): string {
  const minutes = Math.max(0, Math.floor((at - now) / 60_000));
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 48 * 60) return minutes % 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes / 60} h`;
  return `${Math.floor(minutes / 1440)} days`;
}
/** "in 2 h 5 min", "now", "3 h ago" */
export const fromNow = (at: Time, now: Time): string =>
  at - now >= 60_000
    ? `in ${leftTill(at, now)}`
    : Math.abs(at - now) < 60_000
      ? 'now'
      : now - at < 3_600_000
        ? `${Math.floor((now - at) / 60_000)} min ago`
        : now - at < 48 * 3_600_000
          ? `${Math.floor((now - at) / 3_600_000)} h ago`
          : `${Math.floor((now - at) / DAY)} days ago`;

export const fromOf = (all: BigDates, { source }: Pick<BigDate, 'source'>): BigDateFrom | undefined =>
  all.sources.find(({ id }) => id === source);
/** What stands between the date and being sure of it, the worst first. Empty: nothing. */
export function doubts(all: BigDates, one: BigDate, now: Time): readonly string[] {
  const from = fromOf(all, one);
  return [
    ...(one.gone ? ['No longer on its publisher’s calendar'] : []),
    ...(one.was === null ? [] : [`Moved from ${atTime(one.was)}`]),
    ...(from && from.state !== 'changed' && (from.state === 'late' || now - from.readAt > DAY)
      ? [`Not confirmed since ${dayDate(from.readAt)}`]
      : []),
    ...(from?.state === 'changed' ? ['Its schedule has changed since we read it'] : []),
  ];
}
/** The next one of each kind, the nearest first. One that was called off is none. */
export function nextOf(all: BigDates, now: Time, kinds?: readonly BigDateKind[]): readonly BigDate[] {
  const seen = new Set<BigDateKind>();
  return all.dates.filter(({ kind, at, gone }) => {
    if (gone || at <= now || seen.has(kind) || (kinds && !kinds.includes(kind))) return false;
    seen.add(kind);
    return true;
  });
}
export const between = (all: BigDates, from: Time, to: Time): readonly BigDate[] =>
  all.dates.filter(({ at, gone }) => !gone && at > from && at <= to);

/**
 * For whoever leaves: what comes while they are away and moves what they hold. By the clock and not by what is left, so that it stays true while it stands
 * there. Null: nothing does.
 */
export function aheadWords(all: BigDates, now: Time, until: Time, held: readonly Pick<Market, 'base' | 'group'>[]): string | null {
  const coming = between(all, now, until).filter(({ kind }) => held.some((market) => touches(kind, market)));
  return (
    coming
      .flatMap((one) => [
        `${CALLED[one.kind].name} is due ${onDay(one.at, now)} at ${clockTime(one.at)}`,
        ...doubts(all, one, now).slice(0, 1),
      ])
      .map((words) => `${words}.`)
      .join(' ') || null
  );
}
