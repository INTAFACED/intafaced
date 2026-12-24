/** The time somebody names in a question, as the days it covers here: "last week" is Monday to Sunday of the week before this one. */
import type { Time } from '../../plug';

export interface Span {
  /** "last week" */
  words: string;
  from: Time;
  /** The first moment after it. */
  to: Time;
}
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const COUNT: Readonly<Record<string, number>> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7 };
/** A time this can't place. Then nothing may be answered for another time instead. */
const ELSE =
  /\b(jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december|in may|months?|years?|20\d\d|ago|since|between|until|quarter|summer|winter|spring|autumn|weekend|\d+ (?:days?|weeks?))\b/;

/** Null: no time is named. */
export function spanOf(text: string, now: Time): Span | 'unknown' | null {
  const said = text.toLowerCase();
  const today = new Date(now);
  /** Midnight here, so many days from today. */
  const day = (away: number): Time => new Date(today.getFullYear(), today.getMonth(), today.getDate() + away).getTime();
  const monday = -((today.getDay() + 6) % 7);
  if (/\b(since|between|until)\b/.test(said)) return 'unknown';
  if (/\byesterday\b/.test(said)) return { words: 'yesterday', from: day(-1), to: day(0) };
  if (/\b(today|24 ?h|tonight|this morning|my day)\b/.test(said)) return { words: 'today', from: day(0), to: day(1) };
  if (/\b(last|past|previous) week\b|\b(a )?week ago\b/.test(said)) return { words: 'last week', from: day(monday - 7), to: day(monday) };
  if (/\b(this|my) week\b/.test(said)) return { words: 'this week', from: day(monday), to: day(monday + 7) };
  // "the last 5 days" ends with today, "3 days ago" is that one day
  const many = /\b(\d{1,2}|two|three|four|five|six|seven) days?( ago)?\b/.exec(said);
  if (many && (many[2] || /\b(last|past|previous|in|for|over)\b/.test(said))) {
    const count = COUNT[many[1] ?? ''] ?? Number(many[1]);
    if (count < 1) return 'unknown';
    if (many[2]) return { words: `${count} day${count > 1 ? 's' : ''} ago`, from: day(-count), to: day(1 - count) };
    return { words: `in the last ${count} days`, from: day(1 - count), to: day(1) };
  }
  const named = DAYS.findIndex((one) => new RegExp(`\\b${one}\\b`).test(said));
  if (named >= 0) {
    const back = (today.getDay() - named + 7) % 7 || (/\blast\b/.test(said) ? 7 : 0);
    const name = DAYS[named] ?? '';
    return { words: `on ${name.charAt(0).toUpperCase()}${name.slice(1)}`, from: day(-back), to: day(1 - back) };
  }
  return ELSE.test(said) ? 'unknown' : null;
}
