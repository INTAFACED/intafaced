/** Which days somebody picked. What they came to (`closed-summary.ts`) comes with its page. */
import type { MarketId, Side } from '../plug.ts';
import type { Period } from './trade-results.ts';
import type { Span } from './closed-summary.ts';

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
export function selectionOf(part: string): Selection | null {
  const [, name, side, ...market] = part.split(':');
  if (!name || !part.startsWith('closed:') || (side !== '' && side !== 'short' && side !== 'long')) return null;
  const { span, rest } = periodOf(name.toLowerCase(), '30d');
  if (name !== 'All' && (rest || span !== name)) return null;
  return { span: name === 'All' ? 'All' : span, side: side || null, market: market.join(':') || null };
}
