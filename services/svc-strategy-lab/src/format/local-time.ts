import type { Expr } from '@intafaced/strategy-lab-contract';

/**
 * "8 in the morning, New York time" in the lab's own clock of UTC. Where the clocks change, winter and summer are two times, and which
 * one holds follows from the month, the date, the weekday and, on the Sunday of the change itself, from the minute it happens.
 */
interface Change {
  /** The Sunday lies in the week that begins on this date: 8 is the second Sunday, 25 the last one of a month with 31 days. */
  readonly month: number;
  readonly from: number;
  /** In minutes of UTC. */
  readonly at: number;
}
interface Zone {
  readonly name: string;
  /** What somebody calls it, as a pattern. */
  readonly said: string;
  /** Winter time in minutes behind UTC. East of London it is less than nothing. */
  readonly behind: number;
  readonly spring?: Change;
  readonly autumn?: Change;
  /**
   * The rule names its winter first. 9:00 in Berlin is 8:00 in London all year, so without a difference in how it is written nobody could say
   * afterwards which of the two somebody meant.
   */
  readonly winterFirst?: true;
}
const EUROPE = { spring: { month: 3, from: 25, at: 60 }, autumn: { month: 10, from: 25, at: 60 } } as const;
export const ZONES = {
  ny: {
    name: 'New York',
    said: 'new york(?: city)?|nyc|ny|east coast|eastern|et|est|edt',
    behind: 300,
    spring: { month: 3, from: 8, at: 420 },
    autumn: { month: 11, from: 1, at: 360 },
  },
  la: {
    name: 'Los Angeles',
    said: 'los angeles|california|west coast|pacific|pst|pdt',
    behind: 480,
    spring: { month: 3, from: 8, at: 600 },
    autumn: { month: 11, from: 1, at: 540 },
  },
  london: { name: 'London', said: 'london|uk|british|bst', behind: 0, ...EUROPE },
  berlin: {
    name: 'Berlin',
    said: 'berlin|paris|amsterdam|madrid|rome|vienna|brussels|zurich|german|dutch|central european|cet|cest',
    behind: -60,
    ...EUROPE,
    winterFirst: true,
  },
  dubai: { name: 'Dubai', said: 'dubai', behind: -240 },
  india: { name: 'India', said: 'india|indian|mumbai|delhi', behind: -330 },
  bali: { name: 'Bali', said: 'bali|wita', behind: -480 },
  singapore: { name: 'Singapore', said: 'singapore|sgt', behind: -480 },
  hongkong: { name: 'Hong Kong', said: 'hong kong|hkt', behind: -480 },
  tokyo: { name: 'Tokyo', said: 'tokyo|japan|jst', behind: -540 },
} as const satisfies Record<string, Zone>;
export type ZoneName = keyof typeof ZONES;
export const ZONE_NAMES = Object.keys(ZONES).filter((name): name is ZoneName => name in ZONES);

const DAY = 1440;
const num = (n: number): Expr => ({ num: String(n) });
const both = (a: Expr, b: Expr): Expr => ({ op: 'and', a, b });
const either = (a: Expr, b: Expr): Expr => ({ op: 'or', a, b });
const compare = (op: '==' | '<' | '>' | '<=' | '>=', clock: 'minute' | 'weekday' | 'date' | 'month', n: number): Expr => ({
  op,
  a: { clock },
  b: num(n),
});
/** Whether the clocks have changed, in the month they do. */
const isPast = ({ from, at }: Change): Expr =>
  either(
    both(compare('<=', 'weekday', 6), { op: '>=', a: { op: '-', a: { clock: 'date' }, b: { clock: 'weekday' } }, b: num(from) }),
    both(
      compare('==', 'weekday', 7),
      either(compare('>', 'date', from + 6), both(compare('>=', 'date', from), compare('>=', 'minute', at))),
    ),
  );
const isSummer = (spring: Change, autumn: Change): Expr =>
  either(
    both(compare('>', 'month', spring.month), compare('<', 'month', autumn.month)),
    either(both(compare('==', 'month', spring.month), isPast(spring)), both(compare('==', 'month', autumn.month), { not: isPast(autumn) })),
  );

export interface LocalTime {
  readonly zone: ZoneName;
  /** Of the day there. */
  readonly minute: number;
  /** 1 is Monday there. */
  readonly weekday: number | null;
}
interface InUtc {
  readonly minute: number;
  readonly days: number;
}
const inUtc = (minute: number): InUtc => ({ minute: ((minute % DAY) + DAY) % DAY, days: Math.floor(minute / DAY) });
/** In winter and in summer, each with how many days it is on from the day there. */
export function utcOf({ zone, minute }: LocalTime): { readonly winter: InUtc; readonly summer: InUtc } {
  const its: Zone = ZONES[zone];
  return { winter: inUtc(minute + its.behind), summer: inUtc(minute + its.behind - (its.spring === undefined ? 0 : 60)) };
}
export function localTime(time: LocalTime): Expr {
  const { spring, autumn, winterFirst }: Zone = ZONES[time.zone];
  const { winter, summer } = utcOf(time);
  const at = ({ minute, days }: InUtc): Expr =>
    time.weekday === null
      ? compare('==', 'minute', minute)
      : both(compare('==', 'weekday', ((time.weekday - 1 + days + 7) % 7) + 1), compare('==', 'minute', minute));
  if (spring === undefined || autumn === undefined) return at(winter);
  const now = isSummer(spring, autumn);
  const [inSummer, inWinter] = [both(now, at(summer)), both({ not: now }, at(winter))];
  return winterFirst ? either(inWinter, inSummer) : either(inSummer, inWinter);
}

const clockOf = (minute: number): string => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
/** "08:00 in New York (13:00 UTC in winter and 12:00 UTC in summer)" */
export function timeInWords(time: LocalTime): string {
  const { winter, summer } = utcOf(time);
  const utc =
    winter.minute === summer.minute
      ? `${clockOf(winter.minute)} UTC`
      : `${clockOf(winter.minute)} UTC in winter and ${clockOf(summer.minute)} UTC in summer`;
  return `${clockOf(time.minute)} in ${ZONES[time.zone].name} (${utc})`;
}
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const numberIn = (e: Expr | undefined, clock: 'minute' | 'weekday'): number | null =>
  e !== undefined && 'op' in e && e.op === '==' && 'clock' in e.a && e.a.clock === clock && 'num' in e.b ? Number(e.b.num) : null;
/** The time a rule was made from, where the clocks change: elsewhere it is a time of UTC like any other. */
export function localIn(e: Expr): LocalTime | null {
  if (!('op' in e) || e.op !== 'or') return null;
  const said = JSON.stringify(e);
  for (const zone of ZONE_NAMES) {
    const { behind, winterFirst }: Zone = ZONES[zone];
    const half = winterFirst ? e.a : e.b;
    if (!('op' in half) || half.op !== 'and') continue;
    const winter = half.b;
    const day = 'op' in winter && winter.op === 'and' ? numberIn(winter.a, 'weekday') : null;
    const minute = numberIn('op' in winter && winter.op === 'and' ? winter.b : winter, 'minute');
    if (minute === null) continue;
    const local = inUtc(minute - behind);
    const time = { zone, minute: local.minute, weekday: day === null ? null : ((day - 1 + local.days + 7) % 7) + 1 };
    if (JSON.stringify(localTime(time)) === said) return time;
  }
  return null;
}
/** "it is Monday and it is 08:00 in New York (...)", where this rule says so. */
export function localInWords(e: Expr): string | null {
  const time = localIn(e);
  if (time === null) return null;
  return `${time.weekday === null ? '' : `it is ${DAYS[time.weekday - 1] ?? ''} and `}it is ${timeInWords(time)}`;
}
