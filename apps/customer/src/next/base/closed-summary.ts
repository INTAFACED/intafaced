/** The selection passed from Search to Activity. No account data travels with it. */
import type { Known, MarketId, Side, Time, Trade } from '../plug.ts';
import { add, cmp } from './dec.ts';
import { closedIn, groupsOf, periodStart, tradeResults, type Period } from './trade-results.ts';
import { counted } from './results-said.ts';

const calendar = ['Yesterday', 'This week', 'Last week', 'Last month', 'Last year'] as const;
type Span = Period | (typeof calendar)[number] | `${number}d`;
export interface Selection {
  span: Span;
  market: MarketId | null;
  side: Side | null;
}

const dates: readonly [RegExp, Span][] = [
  [/\byesterday\b/, 'Yesterday'],
  [/\btoday\b/, 'Today'],
  [/\bthis week\b/, 'This week'],
  [/\b(?:last|previous) week\b/, 'Last week'],
  [/\bthis month\b|\bmtd\b/, 'This month'],
  [/\b(?:last|previous) month\b/, 'Last month'],
  [/\bthis year\b|\bytd\b/, 'This year'],
  [/\b(?:last|previous) year\b/, 'Last year'],
  [/\b(?:the|past|a) week\b/, '7d'],
  [/\b(?:the|past|a) month\b/, '30d'],
  [/\b(?:all[ -]time|ever|overall|in total|so far)\b/, 'All'],
];
export function periodOf(text: string, fallback: Period) {
  const days = /\b(?:(?:last|past) )?([1-9]\d{0,3}) ?d(?:ays?)?\b/.exec(text),
    when = dates.find(([re]) => re.test(text)),
    match = days?.[0] ?? when?.[0].exec(text)?.[0],
    span: Span = days ? `${Number(days[1])}d` : (when?.[1] ?? fallback);
  const rest = match
    ? text
        .replace(match, ' ')
        .trim()
        .replace(/(?:^| )(?:in|over|for|during)(?: the)?$/, '')
        .trim()
    : text;
  return { span, rest };
}
export const spanName = (span: Span): string =>
  span === 'All' ? 'all time' : /^\d+d$/.test(span) ? `last ${counted(Number(span.slice(0, -1)), 'day')}` : span.toLowerCase();
export const closedPart = ({ span, market, side }: Selection) => `closed:${span}:${side ?? ''}:${market ?? ''}`;
export function selectionOf(part: string): Selection | null {
  const [, name, side, ...market] = part.split(':');
  if (!name || !part.startsWith('closed:') || (side !== '' && side !== 'short' && side !== 'long')) return null;
  const { span, rest } = periodOf(name.toLowerCase(), '30d');
  if (name !== 'All' && (rest || span !== name)) return null;
  return { span: name === 'All' ? 'All' : span, side: side || null, market: market.join(':') || null };
}
function limits(span: Span, now: Time) {
  const today = new Date(periodStart('Today', now)),
    year = today.getFullYear(),
    month = today.getMonth(),
    date = today.getDate(),
    monday = date - ((today.getDay() + 6) % 7),
    start = (day: number) => new Date(year, month, day).getTime();
  switch (span) {
    case 'Yesterday':
      return { from: start(date - 1), to: today.getTime() };
    case 'This week':
      return { from: start(monday) };
    case 'Last week':
      return { from: start(monday - 7), to: start(monday) };
    case 'Last month':
      return { from: new Date(year, month - 1, 1).getTime(), to: periodStart('This month', now) };
    case 'Last year':
      return { from: new Date(year - 1, 0, 1).getTime(), to: periodStart('This year', now) };
    case '7d':
    case '30d':
    case 'Today':
    case 'This month':
    case 'This year':
    case 'All':
      return { from: periodStart(span, now) };
    default:
      return { from: now - Number(span.slice(0, -1)) * 86_400_000 };
  }
}
export const selectionAt = ({ span, side, market }: Selection, now: Time) => ({ ...limits(span, now), side, market });
export function closedSummary(
  selection: Selection,
  now: Time,
  trades: Known<readonly Trade[]>,
  untold: Known<readonly { market: MarketId; at: Time }[]> | undefined,
  cut: Known<boolean> | undefined,
  whole: boolean,
) {
  if (trades.is !== 'known')
    return {
      why:
        trades.is === 'loading'
          ? 'Loading closed trades…'
          : trades.is === 'old'
            ? 'Closed trades out of date'
            : 'Closed trades unavailable',
    } as const;
  const which = selectionAt(selection, now),
    shown = closedIn(trades.value, which),
    r = tradeResults(shown),
    missing =
      untold?.is === 'known'
        ? untold.value.filter((t) => t.at >= which.from && t.at < (which.to ?? Infinity) && (!which.market || t.market === which.market))
            .length
        : 0,
    limit = cut?.is === 'known' && cut.value && !trades.value.some((t) => t.closedAt <= which.from),
    gap = [
      !whole && 'Only trades opened in the last 7 days',
      missing && `${counted(missing, 'trade')} excluded`,
      limit && 'Older trades unavailable',
      ((untold && untold.is !== 'known') || (cut && cut.is !== 'known')) && 'History may be incomplete',
    ]
      .filter(Boolean)
      .join(' · '),
    markets = groupsOf(shown, 'Market').sort((a, b) => cmp(b.results.total, a.results.total)),
    sides = groupsOf(shown, 'Side'),
    costs = shown.flatMap((t) => (t.costs ? [t.costs] : []));
  return {
    shown,
    r,
    gap,
    markets,
    sides,
    costs:
      costs.length && costs.length === shown.length
        ? {
            fees: add(...costs.map((t) => t.fees)),
            funding: add(...costs.map((t) => t.funding)),
          }
        : null,
  } as const;
}
