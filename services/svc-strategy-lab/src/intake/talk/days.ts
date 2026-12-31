import type { Expr, Interval, Rules } from '@intafaced/strategy-lab-contract';

import { localIn } from '../../format/local-time.js';
import { bellInWords } from '../../format/market-hours.js';

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
/** Any word for a time of the day. Then the moment is the one they named. */
const NAMES_TIME =
  /\d:\d\d|\b\d+ ?[ap]m\b|\b(?:midnight|noon|morning|mornings|evening|evenings|afternoon|afternoons|night|nights|open|opens|opening|start|starts|beginning|end|ends|utc|(?:ny|london)_\w+|days? close|daily close|hour \d+)\b/;

/** "On Sunday if the whole week was red" looks back once, when the day begins: that stays a moment. */
const WEEK_IS_OVER = /\bweek (?:was|is|has been|had been|closed|ended|finished)\b/;

/** One moment made of more than one time of UTC: a stock market's bell, or an hour in another place. */
const isBell = (e: Expr): boolean => bellInWords(e) !== null || localIn(e) !== null;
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
  if ('op' in e && e.op === 'or' && !isBell(e)) return { ...e, a: atItsTime(e.a), b: atItsTime(e.b) };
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

/** How many different times of a day these rules look at. An hour in New York is one, though it is two by UTC. */
export function momentsIn(rules: Rules): number {
  const found = new Set<string>();
  const look = (e: Expr): void => {
    const there = localIn(e);
    if (there !== null) found.add(`${there.zone} ${String(there.minute)}`);
    else if (isBell(e)) found.add(JSON.stringify(e));
    else if (isClock(e, 'minute') && 'op' in e) found.add(JSON.stringify(e.b));
    else if ('op' in e) for (const one of [e.a, e.b]) look(one);
    else if ('not' in e) look(e.not);
    else if ('of' in e) look(e.of);
  };
  for (const rule of [rules.enterLong, rules.enterShort, rules.exitLong, rules.exitShort]) if (rule !== undefined) look(rule);
  return found.size;
}

/** "Only on Fridays, at 7 in the morning in Bali": that is still Thursday by UTC, so the day has to be said together with the time. */
export const namesADayElsewhere = (rules: Rules): boolean =>
  [rules.enterLong, rules.enterShort, rules.exitLong, rules.exitShort].some(
    (e) => e !== undefined && parts(e).some((x) => !isBell(x) && 'op' in x && 'clock' in x.a && x.a.clock === 'weekday'),
  );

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

const WHO = '(?:(?:the|its|price|it|rsi|macd|volume|coin_\\w+) )+';
const DOES =
  '(?:was|were|has|had|is|falls|fell|drops|dropped|dips|dipped|rises|rose|goes|went|gets|got|crosses|crossed|closes|closed|touches|touched|hits|hit|loses|lost|gains|gained|jumps|jumped|pumps|pumped|dumps|dumped|breaks|broke)';
/** One thing comes first and another one later: "the first green candle after it falls 5%", "was below 30 and now", "falls 5% and then closes green". */
const ONE_AFTER_ANOTHER: readonly RegExp[] = [
  new RegExp(
    `\\b(?:buy|long|short|enter|entry|get in|go in)\\b[^.,;|]*? (?:when|on|at|if|once|first|next) [^.,;|]{3,}? (after ${WHO}${DOES}) `,
  ),
  new RegExp(
    `\\b(first|next) (?:green|red|close|candle|hour|day|bar|higher|lower)[^.,;|]{0,30}? (?:after|following|since) (?!\\d+ (?:green|red|straight)|(?:an? )?(?:\\w+ )?(?:sweep|wick|touch|poke|tap|test|retest)\\b)`,
  ),
  new RegExp(`\\b(?:was|were|had been) [^.;|]{2,40}?(?: ,)? (?:and|but) (now|this time)\\b`),
  new RegExp(`\\b(?:when|if|once) [^.;|]*?(?: ,)? (?:and )?(then ${WHO}?${DOES}) `),
  new RegExp(`\\b(then (?:i |we )?wait (?:for|until|till)) `),
];
/** Whether a rule looks at something else than a price as it was some candles before. */
const looksBack = (e: Expr): boolean =>
  ('of' in e && !('price' in e.of) && !('fn' in e.of && !e.of.fn.startsWith('cross'))) ||
  ('op' in e && (looksBack(e.a) || looksBack(e.b))) ||
  ('not' in e && looksBack(e.not));
/** What was said to come first and later, where the rules want both at the same close. */
export function atOnceAndNotAfter(s: string, rules: Rules): string | null {
  const entries = [rules.enterLong, rules.enterShort].flatMap((e) => (e === undefined ? [] : [e]));
  if (entries.some(looksBack) || !entries.some((e) => parts(e).length > 1 || /then/.test(s))) return null;
  for (const one of ONE_AFTER_ANOTHER) {
    const [, said] = one.exec(s) ?? [];
    if (said !== undefined) return said;
  }
  return null;
}
