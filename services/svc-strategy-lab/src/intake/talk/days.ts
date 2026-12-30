import type { Expr, Interval, Rules } from '@intafaced/strategy-lab-contract';

import { bellInWords } from '../../format/market-hours.js';

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
/** Any word for a time of the day. Then the moment is the one they named. */
const NAMES_TIME =
  /\d:\d\d|\b\d+ ?[ap]m\b|\b(?:midnight|noon|morning|mornings|evening|evenings|afternoon|afternoons|night|nights|open|opens|opening|start|starts|beginning|end|ends|utc|(?:ny|london)_\w+|days? close|daily close|hour \d+)\b/;

/** "On Sunday if the whole week was red" looks back once, when the day begins: that stays a moment. */
const WEEK_IS_OVER = /\bweek (?:was|is|has been|had been|closed|ended|finished)\b/;

const isBell = (e: Expr): boolean => bellInWords(e) !== null;
const parts = (e: Expr): Expr[] => ('op' in e && e.op === 'and' && !isBell(e) ? [...parts(e.a), ...parts(e.b)] : [e]);
const isClock = (e: Expr, of: 'minute' | 'weekday'): boolean =>
  'op' in e && e.op === '==' && 'clock' in e.a && e.a.clock === of && 'num' in e.b;
const joined = ([first, ...more]: readonly Expr[]): Expr | null =>
  first === undefined ? null : more.reduce<Expr>((a, b) => ({ op: 'and', a, b }), first);

/** The price against where it was some candles ago, crossing it at this very candle. */
function standsThere(e: Expr): Expr {
  if (!('fn' in e) || (e.fn !== 'crossover' && e.fn !== 'crossunder')) return e;
  const [now, then] = e.args;
  if (now === undefined || then === undefined || !('op' in then) || then.op !== '*' || !('of' in then.a)) return e;
  return { op: e.fn === 'crossover' ? '>' : '<', a: now, b: then };
}
const atItsTime = (e: Expr): Expr => {
  if ('op' in e && e.op === 'or') return { ...e, a: atItsTime(e.a), b: atItsTime(e.b) };
  const all = parts(e);
  return all.some((x) => isClock(x, 'minute') || isBell(x)) ? withParts(e, standsThere) : e;
};
const withParts = (e: Expr, to: (part: Expr) => Expr): Expr =>
  'op' in e && e.op === 'and' && !isBell(e) ? { ...e, a: withParts(e.a, to), b: withParts(e.b, to) } : to(e);
/** "At 8 in the morning, if it is down 3%": looked at then, and it need not have got there at that very moment. */
export function lookedAtThen(rules: Rules): Rules {
  const made: Rules = { ...rules };
  for (const key of ['enterLong', 'exitLong', 'enterShort', 'exitShort'] as const) {
    const rule = rules[key];
    if (rule !== undefined) made[key] = atItsTime(rule);
  }
  return made;
}

/** "Out at the end of the day" on candles of a day is the end of the next one: the one they went in on is over by then. */
export const leavesADayLate = (rules: Rules, interval: Interval): boolean =>
  interval === '1d' &&
  [rules.exitLong, rules.exitShort].some((e) => {
    const all = e === undefined ? [] : parts(e);
    return (
      all.some((x) => isClock(x, 'minute')) && !all.some((x) => 'op' in x && x.op === '==' && 'clock' in x.a && x.a.clock !== 'minute')
    );
  });

/**
 * "Buy when the RSI is below 30, only on Fridays" holds all Friday long. A day alone is a moment, the one it begins with, but
 * beside another rule it is a day.
 */
export function allDay(
  rules: Rules,
  { s, interval, notes }: { readonly s: string; readonly interval: Interval; readonly notes: readonly string[] },
): { readonly rules: Rules; readonly notes: readonly string[] } {
  const isSaid = interval === '1d' || NAMES_TIME.test(s) || WEEK_IS_OVER.test(s);
  const days = new Set<string>();
  const rung = new Set<string>();
  const whole = (e: Expr | undefined): Expr | undefined => {
    if (e === undefined) return e;
    const all = parts(e);
    const day = all.find((x) => isClock(x, 'weekday'));
    const isAtMidnight = all.some((x) => isClock(x, 'minute') && 'op' in x && 'num' in x.b && x.b.num === '0');
    const others = all.filter((x) => !isClock(x, 'minute') && !isClock(x, 'weekday'));
    if (
      day === undefined ||
      !isAtMidnight ||
      others.length === 0 ||
      (isSaid && !others.some(isBell)) ||
      all.filter((x) => isClock(x, 'weekday')).length !== 1
    )
      return e;
    // A market rings its bell once on that day, and never at midnight.
    const name = 'op' in day && 'num' in day.b ? (DAYS[Number(day.b.num) - 1] ?? 'that day') : 'that day';
    (others.some(isBell) ? rung : days).add(name);
    return joined(all.filter((x) => !isClock(x, 'minute'))) ?? e;
  };
  const made: Rules = { ...rules };
  for (const key of ['enterLong', 'exitLong', 'enterShort', 'exitShort'] as const) {
    const rule = whole(rules[key]);
    if (rule !== undefined) made[key] = rule;
  }
  if (days.size + rung.size === 0) return { rules, notes };
  const isMoment = (note: string): boolean => [...days, ...rung].some((day) => note.startsWith(`${day} is read as the start of that day`));
  // The same day can also stand alone, as in "buy on Friday if ..., sell on Friday": then both are true and both are said.
  const kept = notes.filter(
    (note) => !isMoment(note) || Object.values(made).some((e) => JSON.stringify(e).includes('{"clock":"minute"},"b":{"num":"0"}')),
  );
  return {
    rules: made,
    notes:
      days.size === 0
        ? kept
        : [...kept, `You named no time on ${[...days].join(' and ')}, so the whole day counts, from 00:00 to 24:00 UTC.`],
  };
}
