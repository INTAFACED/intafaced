import type { Expr, Interval, Rules } from '@intafaced/strategy-lab-contract';

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
/** Any word for a time of the day. Then the moment is the one they named. */
const NAMES_TIME =
  /\d:\d\d|\b\d+ ?[ap]m\b|\b(?:midnight|noon|morning|mornings|evening|evenings|afternoon|afternoons|night|nights|open|opens|opening|start|starts|beginning|end|ends|utc|(?:ny|london)_\w+|days? close|daily close|hour \d+)\b/;

/** "On Sunday if the whole week was red" looks back once, when the day begins: that stays a moment. */
const WEEK_IS_OVER = /\bweek (?:was|is|has been|had been|closed|ended|finished)\b/;

const parts = (e: Expr): Expr[] => ('op' in e && e.op === 'and' ? [...parts(e.a), ...parts(e.b)] : [e]);
const isClock = (e: Expr, of: 'minute' | 'weekday'): boolean =>
  'op' in e && e.op === '==' && 'clock' in e.a && e.a.clock === of && 'num' in e.b;
const joined = ([first, ...more]: readonly Expr[]): Expr | null =>
  first === undefined ? null : more.reduce<Expr>((a, b) => ({ op: 'and', a, b }), first);

/**
 * "Buy when the RSI is below 30, only on Fridays" holds all Friday long. A day alone is a moment, the one it begins with, but
 * beside another rule it is a day.
 */
export function allDay(
  rules: Rules,
  { s, interval, notes }: { readonly s: string; readonly interval: Interval; readonly notes: readonly string[] },
): { readonly rules: Rules; readonly notes: readonly string[] } {
  if (interval === '1d' || NAMES_TIME.test(s) || WEEK_IS_OVER.test(s)) return { rules, notes };
  const days = new Set<string>();
  const whole = (e: Expr | undefined): Expr | undefined => {
    if (e === undefined) return e;
    const all = parts(e);
    const day = all.find((x) => isClock(x, 'weekday'));
    const isAtMidnight = all.some((x) => isClock(x, 'minute') && 'op' in x && 'num' in x.b && x.b.num === '0');
    const others = all.filter((x) => !isClock(x, 'minute') && !isClock(x, 'weekday'));
    if (day === undefined || !isAtMidnight || others.length === 0 || all.filter((x) => isClock(x, 'weekday')).length !== 1) return e;
    if ('op' in day && 'num' in day.b) days.add(DAYS[Number(day.b.num) - 1] ?? 'that day');
    return joined(all.filter((x) => !isClock(x, 'minute'))) ?? e;
  };
  const made = Object.fromEntries(
    Object.entries(rules).map(([key, e]) => [key, key.startsWith('enter') || key.startsWith('exit') ? whole(e as Expr | undefined) : e]),
  ) as Rules;
  if (days.size === 0) return { rules, notes };
  const isMoment = (note: string): boolean => [...days].some((day) => note.startsWith(`${day} is read as the start of that day`));
  // The same day can also stand alone, as in "buy on Friday if ..., sell on Friday": then both are true and both are said.
  const kept = notes.filter((note) => !isMoment(note) || Object.values(made).some((e) => JSON.stringify(e).includes('"clock":"minute"')));
  return {
    rules: made,
    notes: [...kept, `You named no time on ${[...days].join(' and ')}, so the whole day counts, from 00:00 to 24:00 UTC.`],
  };
}
