/**
 * The time somebody names in a question, as the days it covers here, for every answer: "this month" is the calendar's, "last 30 days" and "the past month"
 * are the 30 days that end today. `words` names it, so that nobody takes one for the other.
 */
import type { Time } from '../plug.ts';

export interface Span {
  /** "last week", "in the last 7 days" */
  words: string;
  from: Time;
  /** The first moment after it. */
  to: Time;
  /** About the same stretch in the figures of a coin. */
  back?: 'day' | 'week' | 'month' | 'quarter';
}
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'],
  MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'],
  COUNT: Readonly<Record<string, number>> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7 },
  BACK: Readonly<Record<number, Span['back']>> = { 7: 'week', 30: 'month', 90: 'quarter' };
const SOME_MONTH = MONTHS.map(
  (x) => new RegExp(x === 'may' ? '\\bin may\\b' : `\\b(${x}|${x.slice(0, 3)}${x === 'september' ? 't?' : ''})\\b`),
);
/** A time this can't place. Then nothing may be answered for another time instead. */
const ELSE = /\b(\d+ ?(h|hours?|minutes?)|weeks?|months?|years?|20\d\d|ago|quarter|summer|winter|spring|autumn|weekend)\b/;
const up = (word: string): string => word[0]!.toUpperCase() + word.slice(1);

/** Null: no time is named. */
export function spanOf(text: string, now: Time): Span | 'unknown' | null {
  const said = text.toLowerCase(),
    today = new Date(now),
    [y, m, n] = [today.getFullYear(), today.getMonth(), today.getDate()],
    at = (month: number, date: number): Time => new Date(y, month, date).getTime(),
    monday = n - ((today.getDay() + 6) % 7),
    span = (words: string, from: Time, to: Time, back?: Span['back']): Span => ({ words, from, to, ...(back ? { back } : {}) }),
    /** They end with today. */
    last = (count: number): Span =>
      count === 1
        ? span('today', at(m, n), at(m, n + 1), 'day')
        : span(`in the last ${count} days`, at(m, n - count + 1), at(m, n + 1), BACK[count]);
  if (/\b(since|between|until|(weeks|months?|quarters?|years?) ago)\b/.test(said)) return 'unknown';
  if (/\byesterday\b/.test(said)) return span('yesterday', at(m, n - 1), at(m, n));
  if (/\b(today|tonight|this morning|right now|my day|24 ?h(ours)?)\b/.test(said)) return last(1);
  if (/\b(last|previous) week\b|\bweek ago\b/.test(said)) return span('last week', at(m, monday - 7), at(m, monday));
  if (/\b(this|my|the) week\b/.test(said)) return span('this week', at(m, monday), at(m, monday + 7), 'week');
  if (/\b(past|a|1|one) week\b/.test(said)) return last(7);
  if (/\b(last|previous) month\b/.test(said)) return span('last month', at(m - 1, 1), at(m, 1));
  if (/\b(this|my|the) month\b/.test(said)) return span('this month', at(m, 1), at(m + 1, 1), 'month');
  if (/\b(past|a|1|one) month\b/.test(said)) return last(30);
  const quarter = m - (m % 3);
  if (/\b(last|previous) quarter\b/.test(said)) return span('last quarter', at(quarter - 3, 1), at(quarter, 1));
  if (/\b(this|my|the) quarter\b/.test(said)) return span('this quarter', at(quarter, 1), at(quarter + 3, 1), 'quarter');
  if (/\b(3|three) months\b|\b(past|a) quarter\b/.test(said)) return last(90);
  if (/\b(this|my) year\b/.test(said)) return span('this year', at(0, 1), at(12, 1));
  // "the last 5 days" ends with today, "3 days ago" is that one day
  const many = /\b(\d{1,3}|two|three|four|five|six|seven) ?(d|days?|w|weeks?)( ago)?\b/.exec(said);
  if (many) {
    const count = (COUNT[many[1]!] ?? Number(many[1])) * (many[2]![0] === 'w' ? 7 : 1);
    if (count < 1) return 'unknown';
    return many[3] ? span(`${count} day${count > 1 ? 's' : ''} ago`, at(m, n - count), at(m, n - count + 1)) : last(count);
  }
  const day = DAYS.findIndex((one) => new RegExp(`\\b${one}\\b`).test(said));
  if (day >= 0) {
    const back = (today.getDay() - day + 7) % 7 || (/\blast\b/.test(said) ? 7 : 0);
    return span(`on ${up(DAYS[day]!)}`, at(m, n - back), at(m, n - back + 1));
  }
  const month = SOME_MONTH.findIndex((one) => one.test(said));
  if (month >= 0 && !/\d/.test(said))
    return span(`in ${up(MONTHS[month]!)}`, at(month > m ? month - 12 : month, 1), at(month > m ? month - 11 : month + 1, 1));
  return month >= 0 || ELSE.test(said) ? 'unknown' : null;
}
