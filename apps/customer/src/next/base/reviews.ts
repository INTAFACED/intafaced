/**
 * What a person reads before they say yes to a day limit, to being done, and to moving all their waiting orders, and what their own rules
 * say when one of them is met. Every engine takes these sentences from here, so that the same line in ⌘K can't promise one thing in one
 * place and another in the next. It is arithmetic and words only: what is true is read by the engine that asks.
 */
import { waitingSize } from './distance.ts';
import { coverOf } from './cover.ts';
import type { Dec, Draft, Order, Position, Preview, Time } from '../plug';
import type { AloneRun } from '../plug/alone';
import type { RestOrder, Rules } from '../plug/rest';
import { abs, add, cmp, div, isDec, mul, places, plain, round, sign, sub } from './dec';
import { clock, money, price } from './format';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** The longest somebody can be done for, and how long a looser rule waits before it counts. */
export const A_DAY = 24 * HOUR;
/** The hour a new day begins for a person who said "done". Midnight would let somebody who stops at half past eleven go on after half an hour. */
const MORNING = 6;

const usdc = (a: Dec): string => `${money(a).replace(/\.00$/, '')} USDC`;
const coins = (a: Dec): string => money(a, { places: places(plain(a)) });
const some = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;
const list = (all: readonly string[], most: number): string => {
  const shown = all.length > most ? [...all.slice(0, most - 1), `${all.length - most + 1} more`] : all;
  return shown.length > 1 ? `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}` : shown.join('');
};
const said = (parts: readonly (string | false | 0)[]): string => parts.filter(Boolean).join(' ');

/**
 * The draft as a title or a button may name it. Of "a stop on every trade" only the stops that the review let through count: a trade whose stop is
 * nearer already, or whose new one would fire at once, stays as it is, and no button promises it. For words only, never to be sent.
 */
export function whatGoes(draft: Draft, seen: Pick<Preview, 'guards'> | null | undefined): Draft {
  const set = seen?.guards ?? [],
    [one] = set;
  if (draft.do !== 'protect all' || !one) return draft;
  return set.length === 1
    ? { do: 'protect', market: one.market, stop: one.stop, target: 'keep' }
    : { do: 'protect all', stops: set.map(({ market, stop }) => ({ market, stop })) };
}

/** "18:30" today and "tomorrow 06:00" after it, on the person's own clock. */
export function moment(at: Time, now: Time): string {
  const midnight = new Date(now);
  midnight.setHours(24, 0, 0, 0);
  const next = new Date(midnight);
  next.setHours(24, 0, 0, 0);
  const time = clock(at).slice(0, 5);
  if (at < midnight.getTime()) return time;
  return at < next.getTime() ? `tomorrow ${time}` : `in ${lasting(at - now)}`;
}
/**
 * When the day of a person's own limit begins anew, on their own clock. It begins at 00:00 UTC, for most people at another hour than midnight and often
 * on the very same day, so it always says which. Home and the lab both take it from here.
 */
export const opensAt = (until: Time, now: Time): string => {
  const at = new Date(until);
  return at.getHours() === 0 && at.getMinutes() === 0 ? 'midnight' : moment(until, now);
};
/** "19 h 6 min", never shorter than it is. */
export function lasting(ms: number): string {
  const all = Math.max(1, Math.ceil(ms / MINUTE));
  const [h, m] = [Math.floor(all / 60), all % 60];
  return said([h && `${h} h`, m && `${m} min`]);
}
/** The next morning on the person's own clock. */
export function morning(now: Time): Time {
  const at = new Date(now);
  at.setHours(MORNING, 0, 0, 0);
  if (at.getTime() <= now) at.setDate(at.getDate() + 1);
  return Math.min(at.getTime(), now + A_DAY);
}

export interface Named {
  /** "BTC", as the desk calls it. */
  base: string;
  priceStep(at: Dec): Dec;
  /** Coins, which are bought and sold without a position. */
  spot?: boolean;
}
export type Names = (market: string) => Named;
const at = (m: Named, p: Dec): string => price(p, m.priceStep(p));

// ---------------------------------------------------------------- what waits, and what stays open

/**
 * The orders that wait to open or add something: the only ones that a limit and "done" take away. A sale of coins that somebody owns and
 * an order that fits into the position it goes against are ways out, and those are never shut.
 */
export function entries(orders: readonly Order[], positions: readonly Position[], names: Names): readonly Order[] {
  return orders.filter((o) => {
    if (o.closesOnly || o.waitsFor || o.role === 'stop' || o.role === 'target') return false;
    if (names(o.market).spot) return o.side === 'buy';
    const held = positions.find((p) => p.market === o.market);
    const against = held && (held.side === 'long' ? 'sell' : 'buy') === o.side;
    return !against || cmp(waitingSize(o), held.size) > 0;
  });
}
/** "buy 0.1 BTC at 44,310" */
export function orderWords(o: Pick<Order, 'market' | 'side' | 'size' | 'filled' | 'price' | 'trigger'>, names: Names): string {
  const m = names(o.market);
  const p = o.price ?? o.trigger;
  return `${o.side} ${coins(waitingSize(o))} ${m.base}${p ? ` at ${at(m, p)}` : ''}`;
}
/** What stays open. A position without a whole stop is always named: that is what somebody has to know before they leave. */
function staysOpen(all: readonly Position[], names: Names): string {
  const called = (p: Position): string => `${names(p.market).base} ${p.side}`;
  const one = all.length === 1;
  const dark = (p: Position): boolean => p.guardsRead === 'unknown' || (p.guardsRead === 'old' && !p.stop && !p.fired);
  const unread = all.filter(dark);
  const known = all.filter((p) => !dark(p));
  const fired = known.filter((p) => !p.stop && p.fired);
  const bare = known.filter((p) => !p.stop && !p.fired);
  const part = known.filter((p) => /part|late/.test(coverOf(p).is));
  const who = all.length <= 3 ? list(all.map(called), 3) : `${all.length} positions`;
  const stays = `${who} ${one ? 'stays' : 'stay'} open`;
  if (!unread.length && !part.length && !bare.length && !fired.length) return `${stays}, ${one ? 'with its stop' : 'each with its stop'}.`;
  if (bare.length === all.length) return `${stays}, ${one ? 'without a stop' : 'none of them with a stop'}.`;
  return said([
    `${stays}.`,
    bare.length && `Without a stop: ${list(bare.map(called), 6)}.`,
    fired.length && `Its stop fired and isn’t done: ${list(fired.map(called), 6)}.`,
    part.length && `With a stop for only a part: ${list(part.map(called), 6)}.`,
    unread.length && `Stop can’t be read: ${list(unread.map(called), 6)}.`,
  ]);
}
/** Up to three orders one by one, more of them by their market. */
function goes(all: readonly Order[], names: Names): string {
  if (all.length <= 3)
    return list(
      all.map((o) => orderWords(o, names)),
      3,
    );
  const each = new Map<string, number>();
  for (const o of all) each.set(names(o.market).base, (each.get(names(o.market).base) ?? 0) + 1);
  return list(
    [...each].sort((x, y) => y[1] - x[1]).map(([base, n]) => `${n} in ${base}`),
    5,
  );
}
interface Seen {
  now: Time;
  /** Null: they can't be read. */
  orders: readonly Order[] | null;
  positions: readonly Position[] | null;
  names: Names;
}
/** Null: nobody can say now which of them open something. */
const going = ({ orders, positions, names }: Seen): readonly Order[] | null =>
  orders && (orders.length === 0 ? [] : positions && entries(orders, positions, names));

// ---------------------------------------------------------------- done for now

export interface DoneNow extends Seen {
  until: Time;
  /** Until when somebody is done already. */
  was: Time | null;
  /** Nobody may cancel for this person once they have left. */
  alone?: boolean;
  ideas?: Trading | undefined;
}
/** Why it can't be done, or what it does: the first line is the sentence, the others are what goes with it. */
export function doneSays(x: DoneNow): { refused: string } | { lines: string[] } {
  const { now, until, was, positions, names } = x;
  if (!Number.isFinite(until) || until <= now) return { refused: 'Say for how long, such as 1h.' };
  if (until > now + A_DAY + MINUTE) return { refused: 'At most 24 hours.' };
  if (was !== null && was > now && until <= was)
    return { refused: `You are done until ${moment(was, now)} already. It can’t be made shorter.` };
  const cancels = going(x);
  return {
    lines: [
      `No new trades until ${moment(until, now)}, ${lasting(until - now)} from now.`,
      cancels === null
        ? `Your waiting orders can’t be read right now. ${
            x.alone
              ? 'Cancel those that open something yourself: INTAFACED may not do it for you yet.'
              : 'Those placed here that open something are cancelled as soon as they can be.'
          }`
        : cancels.length > 0 && `Cancels ${some(cancels.length, 'waiting order')}: ${goes(cancels, names)}.`,
      positions === null
        ? 'Your positions can’t be read right now. They stay as they are.'
        : positions.length > 0 && staysOpen(positions, names),
      waitsSay(runsOf(x.ideas), moment(until, now)),
      'Stops and targets stay, and you can always close.',
      'It can’t be made shorter. It covers this desk only, not the exchange’s own page.',
    ].filter((one): one is string => Boolean(one)),
  };
}
/** What came of it. `left`: what still waits and why, or what filled first, from the exchange's own record. */
export const doneSaid = (until: Time, now: Time, gone: number, left: readonly string[]): string =>
  said([`No new trades until ${moment(until, now)}.`, gone && `${some(gone, 'waiting order')} cancelled.`, ...left]);

// ---------------------------------------------------------------- what trades by itself, and ends with the day

/**
 * What trades by itself for them. Their own limit for a day ends each of these for good and closes what it holds, also a limit that only warns, because
 * nobody is there to read a warning. `what`: an idea, unless it copies a trader. Null: it can't be read, `loading`: it hasn't been read yet.
 */
export type Trades = Pick<AloneRun, 'state' | 'holds' | 'inAll' | 'began'> & { readonly what?: 'copy' };
export type Trading = readonly Trades[] | 'loading' | null;
const runsOf = (ideas: Trading | undefined): readonly Trades[] =>
  Array.isArray(ideas) ? ideas.filter((one) => one.state === 'running') : [];
/** "Your idea", "Your 2 ideas and your copied trader". */
function namesOf(runs: readonly Trades[]): string {
  const copies = runs.filter((one) => one.what === 'copy').length,
    ideas = runs.length - copies,
    many = (n: number, one: string): string => (n === 1 ? `your ${one}` : `your ${some(n, one)}`),
    all = [ideas > 0 && many(ideas, 'idea'), copies > 0 && many(copies, 'copied trader')].filter(Boolean).join(' and ');
  return all.charAt(0).toUpperCase() + all.slice(1);
}
const waitsSay = (runs: readonly Trades[], end: string): string | false =>
  runs.length > 0 &&
  `${namesOf(runs)} ${runs.length === 1 ? 'opens' : 'open'} nothing before ${end} either, and ${runs.length === 1 ? 'goes on by itself' : 'go on by themselves'} after that.`;
/** What they hold and what they made, by the same figures as their own page: a loss is never rounded down to less. */
function nowSays(runs: readonly Trades[]): string {
  const alone = runs.length === 1,
    [it, has] = alone ? ['It', 'has'] : ['Together they', 'have'],
    held = runs.flatMap((one) => one.holds ?? []),
    holds = held.map((one) => `${coins(one.size)} ${one.coin}${one.side === 'short' ? ' sold short' : ''}`),
    made = runs.reduce<Dec | null>((all, one) => (all === null || one.inAll === null ? null : add(all, one.inAll)), '0'),
    cents = made === null ? null : round(made, 2, 'floor'),
    result =
      cents === null
        ? `What ${alone ? 'it' : 'they'} made can’t be read right now.`
        : `${it} ${has} ${sign(cents) === 0 ? 'made nothing' : `${sign(cents) < 0 ? 'lost' : 'made'} ${usdc(abs(cents))}`} so far.`;
  if (runs.every((one) => one.holds === null)) return `What ${alone ? 'it holds' : 'they hold'} can’t be read right now. ${result}`;
  return said([
    holds.length > 0
      ? `Right now ${alone ? 'it holds' : 'they hold'} ${list(holds, 4)}.`
      : `Right now ${alone ? 'it holds' : 'they hold'} nothing.`,
    runs.some((one) => one.holds === null) && 'What one of them holds can’t be read, so there may be more.',
    result,
  ]);
}
/**
 * What a limit for a day does to what trades by itself. `when`: it is passed already, or it comes later. `reachedAt`: when it was reached today. What
 * began after that isn't ended by it, and opens nothing before the day is over.
 */
function endsSay(ideas: Trading | undefined, when: 'now' | 'then' | 'a limit', end: string, reachedAt: Time | null = null): string[] {
  if (ideas === undefined) return [];
  if (!Array.isArray(ideas))
    return [
      `What your ideas trade ${ideas === null ? 'can’t be read right now' : 'hasn’t been read yet'}. ${
        when === 'now'
          ? 'Any that trades closes what it holds now'
          : `When ${when === 'then' ? 'it' : 'a limit'} is reached, any that trades closes what it holds`
      } and stops for good.`,
    ];
  const runs = runsOf(ideas),
    later = when === 'now' && reachedAt !== null ? runs.filter((one) => one.began !== null && one.began >= reachedAt) : [],
    ending = runs.filter((one) => !later.includes(one)),
    is = ending.length === 1,
    does = is ? 'closes what it holds and stops for good' : 'close what they hold and stop for good';
  return [
    ...(ending.length > 0
      ? [
          when === 'now'
            ? `${namesOf(ending)} ${does.replace(' and ', ' now and ')}.`
            : `When ${when === 'then' ? 'it' : 'a limit'} is reached, ${namesOf(ending).replace('Your', 'your')} ${does}.`,
          nowSays(ending),
          `To let ${is ? 'it' : 'them'} trade again you start ${is ? 'it' : 'each'} anew, and what you start opens nothing before ${end === '' ? 'that day is over' : end}.`,
        ]
      : []),
    ...(later.length > 0 ? [waitsSay(later, end) as string] : []),
  ];
}

// ---------------------------------------------------------------- the most to lose in a day

type RuleOrder = Extract<RestOrder, { do: 'rule' }>;
/** Why the figures of a rule can't be used. */
export function oddRule(o: RuleOrder): string | null {
  if ('dayLoss' in o) return o.dayLoss && !(isDec(o.dayLoss.most) && sign(o.dayLoss.most) > 0) ? 'Give an amount above zero.' : null;
  const whole = (n: number, most: number): boolean => Number.isInteger(n) && n >= 1 && n <= most;
  if ('pause' in o) return o.pause && !whole(o.pause.minutes, 1_440) ? 'A pause is 1 to 1,440 minutes.' : null;
  const c = o.count;
  if (!c) return null;
  if (c.hour === null && c.day === null) return 'Give a number for the hour or the day.';
  return [c.hour, c.day].every((n) => n === null || whole(n, 1_000)) ? null : 'A whole number from 1 to 1,000.';
}
/** Whether any part of a rule gets looser. All of it then counts a day later, and the old one holds until then. */
export function looser(rules: Pick<Rules, 'dayLoss' | 'pause' | 'count'>, o: RuleOrder): boolean {
  const by = <T>(was: (T & { hard: boolean }) | null, to: (T & { hard: boolean }) | null, wider: (was: T, to: T) => boolean): boolean =>
    was !== null && (to === null || (was.hard && !to.hard) || wider(was, to));
  if ('dayLoss' in o) return by(rules.dayLoss.now, o.dayLoss, (was, to) => cmp(to.most, was.most) > 0);
  if ('pause' in o) return by(rules.pause.now, o.pause, (was, to) => to.minutes < was.minutes);
  const cap = (was: number | null, to: number | null): boolean => was !== null && (to === null || to > was);
  return by(rules.count.now, o.count, (was, to) => cap(was.hour, to.hour) || cap(was.day, to.day));
}

export interface LimitNow extends Seen {
  /** Null takes the limit away. */
  most: Dec | null;
  /** The hard limit that holds now. */
  was: Dec | null;
  /** A looser one counts from then. Null: it counts at once. */
  later: Time | null;
  /** Lost today. Null: it can't be read. */
  lost: Dec | null;
  /** The limit was reached today, whatever is lost now. */
  reached?: boolean;
  /** When the day is over. */
  until: Time;
  /** It counts from the next day only. */
  tomorrow?: boolean;
  /** When it was reached today. Null: it wasn't, or nobody can say when. */
  reachedAt?: Time | null;
  /** Nobody may cancel for this person once they have left. */
  alone?: boolean;
  ideas?: Trading | undefined;
}
export function limitSays(x: LimitNow): string[] {
  const { now, most, was, later, lost, until } = x;
  if (later !== null)
    return [
      `${most === null ? 'Without a limit' : `${usdc(most)} is looser than now, so it`} counts from ${moment(later, now)}.`,
      ...(was === null ? [] : [`Until then your limit of ${usdc(was)} holds.`]),
      ...endsSay(x.ideas, 'a limit', ''),
    ];
  if (most === null) return ['There is no limit on a day any more.'];
  const stays = `Open positions, fees and funding count. ${
    x.ideas === undefined
      ? 'Stops and targets'
      : !Array.isArray(x.ideas) || runsOf(x.ideas).length > 0
        ? 'The stops and targets of your own trades'
        : 'Stops and targets'
  } stay, and you can always close.`;
  if (x.tomorrow)
    return [
      `Counts from ${moment(until, now)}: when a day’s loss reaches ${usdc(most)}, new trades wait until that day is over.`,
      was === null
        ? 'Nothing changes today. You can still trade, and no order is cancelled.'
        : `Until then your limit of ${usdc(was)} holds.`,
      ...endsSay(x.ideas, was === null ? 'then' : 'a limit', ''),
      stays,
      'Once it counts, larger or off takes a day.',
    ];
  const waits = going(x)?.length ?? 0;
  const end = moment(until, now);
  const always = [stays, 'Smaller counts at once. Larger or off counts a day later.'];
  const over = lost !== null && cmp(lost, most) >= 0;
  if (over || x.reached)
    return [
      over
        ? `You lost ${usdc(lost)} today, so new trades stop now, until ${end}.`
        : `You reached your limit today already, so new trades wait until ${end}.`,
      ...(waits > 0 ? [`Cancels ${some(waits, 'waiting order')}.`] : []),
      ...endsSay(x.ideas, 'now', end, x.reachedAt),
      ...always,
    ];
  const left = (): string => {
    if (lost === null) return 'Today’s loss can’t be read right now. New trades wait until it can.';
    return sign(lost) > 0 ? `Lost today: ${usdc(lost)}. Left: ${usdc(sub(most, lost))}.` : 'Nothing lost today.';
  };
  return [
    `When today’s loss reaches ${usdc(most)}, new trades wait until ${end}. The same every day.`,
    left(),
    x.alone
      ? 'Orders that wait to open something stay until you cancel them: INTAFACED may not do it for you yet.'
      : 'Orders placed here that wait to open something are cancelled then.',
    ...endsSay(x.ideas, 'then', end),
    ...always,
  ];
}
/** What came of it. */
export function limitSaid(
  x: Pick<LimitNow, 'now' | 'lost' | 'until' | 'reached' | 'reachedAt' | 'ideas'> & { most: Dec },
  gone: number,
  left: readonly string[],
): string {
  const { most, lost, until, now } = x;
  const over = x.reached || (lost !== null && cmp(lost, most) >= 0);
  return said([
    over
      ? `New trades wait until ${moment(until, now)}.`
      : `Day limit ${usdc(most)}.${lost === null ? '' : ` ${usdc(sub(most, lost))} left today.`}`,
    gone && `${some(gone, 'waiting order')} cancelled.`,
    over && (endsSay(x.ideas, 'now', moment(until, now), x.reachedAt)[0] ?? false),
    ...left,
  ]);
}
/** A limit that only warns about their own trades. What trades by itself it ends all the same. */
export function warnSays(x: Pick<LimitNow, 'now' | 'lost' | 'until' | 'ideas'> & { most: Dec; later: boolean }): string[] {
  const { now, lost, until, most, ideas, later } = x,
    ends = later
      ? endsSay(ideas, 'a limit', '')
      : endsSay(ideas, lost !== null && cmp(lost, most) >= 0 ? 'now' : 'then', moment(until, now));
  return ends.length > 0 ? ['It only warns about your own trades. What trades by itself ends with it.', ...ends] : [];
}

// ---------------------------------------------------------------- the rule that is met now

export interface RulesNow {
  now: Time;
  /** Done until then. Null: not done. */
  done: Time | null;
  dayLoss: {
    most: Dec;
    hard: boolean;
    lost: Dec | null;
    /** It was reached today, whatever is lost now. */ reached: boolean;
    until: Time;
  } | null;
  /** `until`: when the pause that runs now is over. Null: none runs. */
  pause: { hard: boolean; until: Time | null } | null;
  count: { hard: boolean; hour: Counted; day: Counted } | null;
}
interface Counted {
  most: number | null;
  placed: number;
  until: Time;
}
/** The rule that is met now: one that holds before one that only warns. */
export function metBy({ now, done, dayLoss, pause, count }: RulesNow): Rules['met'] {
  const all: NonNullable<Rules['met']>[] = [];
  if (done !== null && done > now) all.push({ rule: 'done', holds: true, words: `You are done until ${moment(done, now)}.`, until: done });
  if (dayLoss) {
    const { most, hard, lost, reached, until } = dayLoss;
    const again = hard ? ` New trades open again ${moment(until, now)}.` : '';
    const say = (words: string) => all.push({ rule: 'dayLoss', holds: hard, words, until });
    if (lost !== null && cmp(lost, most) >= 0) say(`You lost ${usdc(lost)} today. Your own limit is ${usdc(most)}.${again}`);
    else if (hard && reached) say(`You reached your own limit of ${usdc(most)} today.${again}`);
    else if (lost === null)
      say(`Today’s loss can’t be read right now${hard ? `, so your own limit of ${usdc(most)} holds until it can` : ''}.`);
  }
  if (pause?.until)
    all.push({
      rule: 'pause',
      holds: pause.hard,
      words: `Your own pause after a loss runs until ${moment(pause.until, now)}.`,
      until: pause.until,
    });
  if (count) {
    const { hard, hour, day } = count;
    if (day.most !== null && day.placed >= day.most)
      all.push({
        rule: 'count',
        holds: hard,
        words: `${some(day.placed, 'trade')} today. Your own limit is ${day.most}.`,
        until: day.until,
      });
    if (hour.most !== null && hour.placed >= hour.most)
      all.push({
        rule: 'count',
        holds: hard,
        words: `${some(hour.placed, 'trade')} in an hour. Your own limit is ${hour.most}.`,
        until: hour.until,
      });
  }
  return all.find((one) => one.holds) ?? all[0] ?? null;
}

// ---------------------------------------------------------------- moving all that waits

/** One order that moves. */
export interface MovedOrder {
  side: 'buy' | 'sell';
  size: Dec;
  from: Dec;
  to: Dec;
}
const average = (all: readonly MovedOrder[], of: 'from' | 'to'): Dec => {
  const whole = all.reduce((a, o) => add(a, o.size), '0');
  return sign(whole) > 0
    ? div(
        all.reduce((a, o) => add(a, mul(o.size, o[of], 'half-up')), '0'),
        whole,
        'half-up',
      )
    : (all[0]?.[of] ?? '0');
};
export interface MoveNow {
  moves: readonly MovedOrder[];
  market: Named;
  /** Once all of them fill: what is made at the stops, below zero is lost. Null: that can't be told. */
  ifStop: Dec | null;
  ifStopNow: Dec | null;
  /** How many of them have no stop. */
  bare: number;
}
/** "4 bids, average 44,310 → 44,355. If all fill, your stop costs 240 USDC instead of 198 USDC." */
export function moveSays({ moves, market, ifStop, ifStopNow, bare }: MoveNow): string {
  const side = (which: 'buy' | 'sell'): string | null => {
    const all = moves.filter((o) => o.side === which);
    if (all.length === 0) return null;
    const count = some(all.length, which === 'buy' ? 'bid' : 'ask');
    return `${count}${all.length > 1 ? ', average' : ''} ${at(market, average(all, 'from'))} → ${at(market, average(all, 'to'))}`;
  };
  const each = (a: Dec): string => `${sign(a) < 0 ? 'costs' : 'makes'} ${usdc(abs(a))}`;
  const stop = (): string => {
    if (bare === moves.length) return ` ${bare === 1 ? 'It has' : 'They have'} no stop.`;
    if (bare > 0) return ` ${bare} of them ${bare === 1 ? 'has' : 'have'} no stop.`;
    if (ifStop === null) return '';
    const then = ` If ${moves.length === 1 ? 'it fills' : 'all fill'}, your stop ${each(ifStop)}`;
    if (ifStopNow === null || cmp(ifStopNow, ifStop) === 0) return `${then}.`;
    return sign(ifStopNow) === sign(ifStop) ? `${then} instead of ${usdc(abs(ifStopNow))}.` : `${then}, where now it ${each(ifStopNow)}.`;
  };
  return `${[side('buy'), side('sell')].filter(Boolean).join(' and ')}.${stop()}`;
}
