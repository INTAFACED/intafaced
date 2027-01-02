/** "Fed meeting", "cpi", "what's today", "reunión de la fed": when the next one is, on their own clock, and whose calendar says so. */
import { CALLED, atTime, doubts, fromNow, fromOf, nextOf, onDay } from '../big-dates.ts';
import { datesAsked, type DatesAsked } from './dates-asked.ts';
import { clockTime, dayDate } from '../shared.ts';
import type { BigDate, BigDateKind, BigDates } from '../../plug/big-dates.ts';
import { marketsOf, type Row, type Seen } from './rows.ts';

const ID = 'date:';
export const isDate = ({ id }: Pick<Row, 'id'>): boolean => id.startsWith(ID);
type Told = Pick<Row, 'title' | 'note' | 'means' | 'acts'>;
const only = (title: string, note = ''): Told => ({ title, note, means: 'date', acts: [] });
function told(all: BigDates, one: BigDate, now: number): Told {
  const from = fromOf(all, one),
    { name, by } = CALLED[one.kind],
    url = by?.[1] ?? from?.url;
  return {
    title: `${name}: ${atTime(one.at)}`,
    note: [fromNow(one.at, now), by?.[0] ?? from?.name, ...doubts(all, one, now)].filter(Boolean).join(' · '),
    means: `date|${one.kind}|${one.at}`,
    acts: url
      ? [{ id: 'open', title: 'Open its calendar', do: { to: 'go', run: () => void window.open(url, '_blank', 'noopener,noreferrer') } }]
      : [],
  };
}
/** Null: it is about something else. Never empty: what isn't known is said. */
export function dateRows(s: Seen, text: string): readonly Row[] | null {
  const { dates } = s.plug,
    asked = dates && datesAsked(text);
  // A coin can be called that.
  if (!asked || marketsOf(s.plug).calls.has(text.trim().toLowerCase())) return null;
  const read = dates.read(),
    all = read.is === 'loading' ? only('Reading the dates…') : read.is === 'unknown' ? only(read.why) : read.value;
  const rows = !all ? [only('No dates of rate decisions or inflation here')] : 'title' in all ? [all] : answers(all, asked, s.now());
  // The first keeps its name from "Reading…" to the answer, so the same row becomes it.
  return rows.map((row, i) => ({ ...row, id: ID + i, word: null, thing: { is: 'step' }, off: null, named: true, from: dates }));
}
function answers(all: BigDates, { kinds, today }: DatesAsked, now: number): readonly Told[] {
  const next = nextOf(all, now, kinds ?? undefined);
  if (kinds)
    return [
      ...next.map((one) => told(all, one, now)),
      ...kinds.filter((kind) => !next.some((one) => one.kind === kind)).map((kind) => unlisted(all, kind)),
    ];
  if (!today) return next.length ? next.map((one) => told(all, one, now)) : [only('No dates are published yet')];
  const some = all.dates.filter(({ at, gone }) => !gone && dayDate(at) === dayDate(now));
  if (some.length) return some.map((one) => told(all, one, now));
  // The sentence speaks of those, and the weekly oil count is none of them.
  const soon = next.find(({ kind }) => kind !== 'oil');
  return [
    only(
      'No rate decision, inflation or jobs report today',
      soon ? `Next: ${CALLED[soon.kind].name}, ${onDay(soon.at, now)} at ${clockTime(soon.at)}` : '',
    ),
  ];
}
/** Its publisher lists none after today. */
function unlisted(all: BigDates, kind: BigDateKind): Told {
  const last = all.dates.findLast((one) => one.kind === kind);
  return only(`${CALLED[kind].name}: no next date published yet`, (last && fromOf(all, last)?.name) ?? '');
}
