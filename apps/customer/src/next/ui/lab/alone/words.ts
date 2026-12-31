/** What is said where a tested idea trades by itself: why it may not, what the typed limits come to, and how it does against its test. Pure. */
import { abs, add, cmp, div, inUnits, isDec, isZero, max, mul, plain, round, sign, sub } from '../../../base/dec.ts';
import { holdingOf } from '../../../base/also-said.ts';
import { stopNoun, stopNouns } from '../../../base/stop-words.ts';
import { centsTo } from '../../../base/total.ts';
import type { Dec, Known, Side, Time } from '../../../plug.ts';
import type {
  AloneActs,
  AloneAsk,
  AloneNow,
  AlonePays,
  AloneResult,
  AloneRun,
  AloneStep,
  AloneTrade,
  LeftOpen,
} from '../../../plug/alone.ts';
import type { LabResult, LabRow, LabStep, LabTest, LabTrade } from '../../../plug/lab.ts';
import type { Rules } from '../../../plug/rest.ts';
import type { FromTrading } from '../../../plug/spend.ts';
import { countOf, dayAmong, dollars, exact, figure, pct, shortDay, STEP, toneOf } from '../words.ts';

const DAY_MS = 86_400_000;

export const STEP_MS: Readonly<Record<LabStep, number>> = {
  '1m': 60_000,
  '5m': 300_000,
  '15m': 900_000,
  '1h': 3_600_000,
  '4h': 14_400_000,
  '1d': 86_400_000,
};

/** Why this test starts nothing, in one line. Null: it may, though perhaps only after a yes of its own (`knowOf`). */
export function whyNot(test: LabTest, r: LabResult): string | null {
  if (test.madeUp) return 'These prices are made up, so nothing can trade because of them.';
  if (r.trust?.realCosts !== true) return 'It wasn’t tested with the costs a real trade pays, so it can’t trade by itself.';
  if (r.trades === 0) return 'It never traded in its test, so there is nothing that could go on by itself.';
  if (r.trust.verdict === 'broken') return 'This test can’t be trusted, so nothing can trade because of it.';
  if (!test.asRun)
    return `Its words name another coin. Say them with ${test.coin} and test that, then it can trade ${test.coin} by itself.`;
  return null;
}
/** What the lab holds against it, in the lab's own words, and the yes that somebody has to say to exactly that before it may start. */
export interface Know {
  readonly heavy: boolean;
  readonly says: string;
  readonly yes: string;
  /** The lab's verdict by its name, which that yes is for. */
  readonly verdict: string | null;
}
const YES: Readonly<Record<string, string>> = {
  lost_money: 'I know it lost money',
  failed_held_back: 'I know it failed the final check',
  fragile: 'I know it falls apart easily',
  too_little: 'I know that is too little to go by',
  not_known: 'I know that nobody can say',
};
const yesTo = (verdict: string | null): string => YES[verdict ?? ''] ?? 'I know this may be luck';
/** The same, from the service itself: when it was asked to start, the lab said something else than this page did. */
export const knowNow = ({ verdict, says }: { readonly verdict: string; readonly says: string }): Know => ({
  heavy: verdict === 'lost_money' || verdict === 'failed_held_back',
  says,
  yes: yesTo(verdict),
  verdict,
});
/** Null: nothing speaks against it. */
export function knowOf(r: LabResult, rows: readonly LabRow[]): Know | null {
  const final = rows.find((one) => one.kind === 'final' && one.state === 'done'),
    verdict = r.trust?.verdict ?? null,
    failed = verdict === 'failed_held_back' || (final?.netPercent && sign(final.netPercent) <= 0),
    says = r.trust?.says ?? '';
  if (sign(r.net) <= 0) return { heavy: true, says, yes: yesTo('lost_money'), verdict };
  if (failed) {
    const held = 'It didn’t hold up on the days nobody had looked at.';
    return { heavy: true, says: verdict === 'failed_held_back' && says ? says : held, yes: yesTo('failed_held_back'), verdict };
  }
  return verdict === 'nothing_against_it' ? null : { heavy: false, says, yes: yesTo(verdict), verdict };
}

// ---------------------------------------------------------------- what they type

export type Field = 'money' | 'each' | 'day' | 'total';
export const FIELDS: readonly (readonly [Field, string])[] = [
  ['money', 'It gets'],
  ['each', 'One trade is worth'],
  ['day', 'Stop after losing in a day'],
  ['total', 'Stop after losing in all'],
];
const MISSING: Readonly<Record<Field, string>> = {
  money: 'what it gets',
  each: 'what one trade is worth',
  day: 'its limit for a day',
  total: 'its limit in all',
};
/** "every hour", "every 4 hours". */
export const everyOf = (step: LabStep): string => STEP[step].replace(/^1 /, '');
export interface Form {
  readonly id: string;
  readonly typed: Readonly<Record<Field, string>>;
  /** They agreed to the length of a candle that the test had filled in. */
  readonly candle: boolean;
  /** They said yes to what the lab holds against it. */
  readonly knows: boolean;
  /** The amounts they want although its test traded far less (`sizeOf`). Any other amounts are asked about again. */
  readonly bigger: string | null;
}
/** What the exchange and this person's account allow. Null: not known, and then the service says it. */
export interface Room {
  readonly mostEach: Dec | null;
  readonly least: Dec | null;
  readonly leaves: Dec | null;
  /** Why that is less than a new trade could use (`heldWords`). Not there: it isn't, or nobody can say. */
  readonly held?: string | null;
  /** What lies in each account that it can take over (`AlonePart.free`). Then only the rest has to be free. */
  readonly lies: readonly (Dec | null)[] | null;
  readonly times: number | null;
}
/** An order may fill this much worse than the price of its signal, in percent. The service counts it into what a trade can lose. */
const WORSE = '0.3';
const HUNDRED = '100';
/** What one trade can lose down to its stop, with the fees of both ways: the figure the service holds against the limits. Up to the next cent. */
export function lossOf(each: Dec, test: Pick<LabTest, 'asRun' | 'rates'>): Dec | null {
  if (!test.asRun) return null;
  const fees = div(mul(add(test.rates.fee, test.rates.app ?? '0'), '2', 'ceil'), HUNDRED, 'ceil');
  return round(div(mul(each, add(test.asRun.stop, WORSE, fees), 'ceil'), HUNDRED, 'ceil'), 2, 'ceil');
}
/**
 * How many trades that end at their stop fit into a limit: easier to picture than an amount, so it stands beside that. The service opens none that could go
 * past one. Null: one of the two amounts isn't there yet.
 */
export function roomWords(limit: string, each: string, test: Pick<LabTest, 'asRun' | 'rates'>): string | null {
  const [most, size] = [amountIn(limit), amountIn(each)],
    one = size && lossOf(size, test);
  if (!most || !one) return null;
  const n = Number(round(div(most, one, 'floor'), 0, 'floor'));
  return `Room for ${figure(n)} losing ${n === 1 ? 'trade' : 'trades'}.`;
}
/**
 * When a new day begins for somebody who reached their own limit today, at 00:00 UTC. Before that no idea of theirs opens anything, also one that starts
 * now. Null: they have no such limit or didn't reach it, as far as anybody knows.
 */
export function dayOver(rules: Rules | null, runs: readonly AloneRun[] | null, now: Time): Time | null {
  const until = (Math.floor(now / DAY_MS) + 1) * DAY_MS,
    most = rules?.dayLoss.now?.most,
    lost = rules?.today.lost;
  if (most && lost && (cmp(lost, most) >= 0 || rules?.met?.rule === 'dayLoss')) return until;
  return runs?.some((one) => one.ownLimit && one.ended !== null && one.ended >= until - DAY_MS) ? until : null;
}
const amountIn = (typed: string): Dec | null => (isDec(typed) && cmp(typed, '0') > 0 ? plain(typed) : null);
/** What they have, where that is less than an idea gets. Null: it is enough, or nobody can say. */
export function shortOf(money: Dec, room: Pick<Room, 'leaves' | 'held' | 'lies'>): string | null {
  if (room.leaves === null) return null;
  const there = liesNext(money, room.lies) ?? '0',
    more = sub(money, there);
  if (cmp(more, LEAST_MOVE) < 0 || cmp(more, room.leaves) <= 0) return null;
  // `more` goes up to the next cent, so that it never reads as something they have.
  return cmp(there, '0.01') < 0
    ? haveWords(room)
    : `${exact(round(there, 2, 'floor'), false)} is in its account from an earlier idea, so ${exact(round(more, 2, 'ceil'), false)} more has to go in. ${room.held ?? `You have ${cut(room.leaves)} free.`}`;
}
/** What stands wrong in a field, said beside it. An empty one is no fault: it only isn't filled in yet. */
export function wrongIn(form: Form, test: LabTest, room: Room): Partial<Record<Field, string>> {
  const is = Object.fromEntries((Object.keys(form.typed) as Field[]).map((k) => [k, amountIn(form.typed[k])])) as Record<Field, Dec | null>,
    { money, each, day, total } = is,
    wrong: Partial<Record<Field, string>> = {};
  for (const k of Object.keys(is) as Field[]) if (form.typed[k].trim() && is[k] === null) wrong[k] = 'An amount in dollars, above zero.';
  const short = money && shortOf(money, room);
  if (short) wrong.money = short;
  if (each) {
    if (room.mostEach !== null && cmp(each, room.mostEach) > 0) wrong.each = `One trade can be ${exact(room.mostEach, false)} at most.`;
    // The size is rounded down to what the exchange counts in, so a trade of exactly its smallest order can fall under it.
    else if (room.least !== null && cmp(each, mul(room.least, '1.1', 'ceil')) < 0)
      wrong.each = `The exchange takes no order that small. Say ${exact(mul(room.least, '1.1', 'ceil'), false)} or more.`;
    else if (money && room.times !== null && cmp(each, mul(money, String(room.times), 'floor')) > 0)
      wrong.each = `With ${exact(money, false)} the exchange allows ${exact(mul(money, String(room.times), 'floor'), false)} at most.`;
  }
  const one = each && lossOf(each, test);
  if (day && one && cmp(day, one) < 0) wrong.day = `One trade can lose ${exact(one, false)}. With less than that it would never trade.`;
  if (total && money && cmp(total, money) >= 0) wrong.total = `Less than the ${exact(money, false)} it gets.`;
  else if (total && day && cmp(total, day) < 0) wrong.total = 'At least what it may lose in a day.';
  return wrong;
}
/** What they have. Where an earlier idea left more, also the amount from which the next one goes on with that, because less gets an account of its own. */
export function haveWords({ leaves, lies, held }: Pick<Room, 'leaves' | 'lies' | 'held'>): string {
  if (leaves === null) return '';
  const left = leftIn(lies),
    has = held ?? `You have ${cut(leaves)} free.`;
  if (!left) return has;
  return held && isNothing(leaves)
    ? `${has} What an earlier idea left can still be used: say ${exact(left, false)}.`
    : `${has} From ${exact(left, false)} on, what an earlier idea left counts too.`;
}
/** Down to the cent, as every amount that somebody has. */
const cut = (amount: Dec): string => exact(round(amount, 2, 'floor'), false);
const isNothing = (amount: Dec): boolean => cmp(amount, '0.01') < 0;
/** What stands around the money that can't go to an idea. */
export interface Around {
  /** What a new trade may use: the figure that the order form shows. */
  readonly free: Dec | null;
  /** How many trades are open. */
  readonly open: number;
  /** Those of them that nothing closes at a loss, by the name of their coin. */
  readonly bare: readonly { readonly name: string; readonly side: Side }[];
  /** What the check of the open trades says about money that leaves trading. */
  readonly told: Known<FromTrading | null>;
}
/**
 * The order form shows what a new trade may use, and only what may leave trading can go to an idea. Where that is less, "$0.00 free" would be a second
 * answer to the same question. So this says what holds the money and what to do about it. Null: it isn't less, or nobody can say.
 */
export function heldWords(leaves: Dec | null, { free, open, bare, told }: Around): string | null {
  if (leaves === null || free === null || cmp(round(free, 2, 'floor'), round(max(leaves, '0'), 2, 'floor')) <= 0) return null;
  if (!isNothing(leaves)) return open > 0 ? `${cut(leaves)} can go to it now. Your open trades need the rest of your ${cut(free)}.` : null;
  const none = `None of your ${cut(free)} can go to it`,
    says = told.is === 'known' || told.is === 'old' ? told.value : null;
  if (says?.held === 'missing' && bare.length === 1)
    return `${none} while your ${bare[0]!.name} trade has no ${stopNoun(bare[0]!.side)}. Set one on that trade first.`;
  if (says?.held === 'missing' && bare.length)
    return `${none} while ${bare.length} of your trades have no ${stopNouns(bare.map((one) => one.side))}: ${bare.map((one) => one.name).join(', ')}. Set one on each first.`;
  if (says?.held === 'missing' && says.words) return `${none} yet. ${says.words} That has to be settled first.`;
  // Until that check has answered nobody knows what helps.
  return `${none} right now.${open > 0 && told.is !== 'loading' ? ' Your open trades hold it. Closing one, or a part of it, can free some.' : ''}`;
}
const SHARES: readonly (readonly [part: Dec, name: string])[] = [
  ['0.1', 'A tenth'],
  ['0.25', 'A quarter'],
  ['0.5', 'Half'],
];
const LOSSES: Readonly<Record<'day' | 'total', readonly number[]>> = { day: [1, 2, 3], total: [3, 5, 10] };
export interface Quick {
  readonly name: string;
  readonly value: Dec;
}
/**
 * Amounts for a thumb, each worked out from what they have or already said, so that nobody has to invent four numbers. None is chosen for them, and one
 * that would stand there as wrong isn't offered.
 */
export function picksFor(what: Field, form: Form, test: LabTest, room: Room, tested: Tested): readonly Quick[] {
  const [money, each] = [amountIn(form.typed.money), amountIn(form.typed.each)],
    one = each && lossOf(each, test),
    of = (whole: Dec | null): Quick[] =>
      whole === null ? [] : SHARES.map(([part, name]) => ({ name, value: round(mul(whole, part, 'floor'), 2, 'floor') }));
  let all: readonly Quick[];
  if (what === 'money') {
    const left = leftIn(room.lies);
    all = left
      ? [...of(room.leaves).filter((one) => cmp(one.value, left) !== 0), { name: 'What an earlier idea left', value: left }]
      : of(room.leaves);
  } else if (what === 'each') {
    const same = money && tested.each && round(div(mul(money, tested.each, 'floor'), tested.money, 'floor'), 2, 'floor');
    // The same amount under two names would light up twice.
    all = [
      ...of(money)
        .slice(1)
        .filter((one) => one.value !== same),
      ...(same ? [{ name: 'As in its test', value: same }] : []),
    ];
  } else
    all = one ? LOSSES[what].map((n) => ({ name: `${n} losing ${n === 1 ? 'trade' : 'trades'}`, value: mul(one, String(n), 'ceil') })) : [];
  return all.filter(
    ({ value }) => sign(value) > 0 && wrongIn({ ...form, typed: { ...form.typed, [what]: value } }, test, room)[what] === undefined,
  );
}
/** Whether what stands in a field is this amount, however it was written. */
export const isPicked = (typed: string, value: Dec): boolean => amountIn(typed) === plain(value);
/** Dollars as somebody types them: "54.4" becomes "54.40", and "1000" stays. */
export const typedAs = (value: Dec): string => plain(value).replace(/^(\d+\.\d)$/, '$10');
/** How many times larger than in its test a trade may be before that is asked about, in dollars and against the money. The service counts the same. */
const FAR = '2';
export interface Tested {
  readonly money: Dec;
  readonly each: Dec | null;
}
export const sizeOf = ({ money, each }: Pick<AloneAsk, 'money' | 'each'>): string => `${each}/${money}`;
export function isFar({ money, each }: Pick<AloneAsk, 'money' | 'each'>, tested: Tested): boolean {
  if (tested.each === null) return false;
  const most = mul(tested.each, FAR, 'floor');
  return cmp(each, most) > 0 || cmp(mul(each, tested.money, 'ceil'), mul(most, money, 'floor')) > 0;
}
/** The service asked about one size. Whatever is as large as that, in dollars or against the money, is asked about as well. */
export const isAsBig = (one: Pick<AloneAsk, 'money' | 'each'>, asked: Pick<AloneAsk, 'money' | 'each'>): boolean =>
  cmp(one.each, asked.each) >= 0 || cmp(mul(one.each, asked.money, 'ceil'), mul(asked.each, one.money, 'floor')) >= 0;
/** What they typed next. A yes to a size was for the amounts it stood beside, so it goes with the first other number, also when the old one comes back. */
export function typedIn(form: Form, what: Field, value: string): Form {
  const isSame = (amountIn(form.typed[what]) ?? form.typed[what]) === (amountIn(value) ?? value),
    keeps = isSame || (what !== 'money' && what !== 'each');
  return { ...form, typed: { ...form.typed, [what]: value }, bigger: keeps ? form.bigger : null };
}
/** What that means for them, beside the yes to it. */
export const bigWords = ({ money, each }: Pick<AloneAsk, 'money' | 'each'>, tested: Tested): string =>
  `One trade would be ${exact(each, false)} of ${exact(money, false)}. ${
    tested.each === null ? 'Its test traded far less' : `In its test it was ${dollars(tested.each)} of ${dollars(tested.money)}`
  }, so the test says little about trades that large.`;
/**
 * What is still missing or wrong before it can be signed, in the order it stands on the page. Null: nothing. A wrong amount is said beside its field too,
 * and on a phone that is out of sight from the button.
 */
export function missingIn(form: Form, test: LabTest, know: Know | null, room: Room, asksSize = false): string | null {
  // No amount can go in, so nothing else on the page is worth filling in before that.
  if (room.held && room.leaves !== null && isNothing(room.leaves) && leftIn(room.lies) === null) return room.held;
  if (know && !form.knows) return 'Say yes to what its test found first.';
  const left = FIELDS.filter(([what]) => !form.typed[what].trim()).map(([what]) => MISSING[what]);
  if (left.length === FIELDS.length) return 'These four amounts are yours to say. Nothing is filled in for you.';
  if (left.length) return `Still missing: ${left.join(', ')}.`;
  const wrong = wrongIn(form, test, room),
    first = FIELDS.find(([what]) => wrong[what]);
  if (first) return `Change “${first[1]}” first. ${wrong[first[0]]}`;
  if (test.asRun?.open.includes('candle') && !form.candle) return 'Say how often it looks at the price.';
  if (asksSize) return 'Say that you want trades that large.';
  return null;
}
/** What would be signed. Null: something is missing or wrong, or wasn't agreed to yet. */
export function askOf(form: Form, test: LabTest, room: Room, know: Know | null): AloneAsk | null {
  if ((know && !form.knows) || (test.asRun?.open.includes('candle') && !form.candle)) return null;
  const ask = amountsOf(form, test, room);
  return ask && { ...ask, accepts: know?.verdict ?? null, bigger: form.bigger === sizeOf(ask) };
}
/** The amounts alone, as soon as they are right, so that what they come to stands there before the rest is agreed to. */
export function amountsOf(form: Form, test: LabTest, room: Room): AloneAsk | null {
  const { money, each, day, total } = Object.fromEntries(
      (Object.keys(form.typed) as Field[]).map((k) => [k, amountIn(form.typed[k])]),
    ) as Record<Field, Dec | null>,
    open: readonly LeftOpen[] = test.asRun?.open ?? [];
  if (!test.asRun || !money || !each || !day || !total || Object.keys(wrongIn(form, test, room)).length) return null;
  return {
    id: form.id,
    test: test.id,
    name: test.name.trim().slice(0, 80),
    coin: test.coin,
    candleMs: STEP_MS[test.step],
    stop: test.asRun.stop,
    money,
    each,
    named: open,
    accepts: null,
    bigger: false,
    // After it lost all it may, it still has to be allowed the trade it began with, so the leverage follows from the other amounts.
    limits: { open: each, times: round(div(each, sub(money, total), 'ceil'), 2, 'ceil'), day, total },
  };
}
/** Its own test once more, with the amounts they typed: what it stood at after each closed trade, and where a limit would have ended it. */
export interface Again {
  readonly stood: readonly Dec[];
  readonly stopped: { readonly n: number; readonly at: Time; readonly by: 'day' | 'total' } | null;
  /** How a day of these trades is written. */
  readonly dayOf: (at: Time) => string;
}
export function againWith(list: LabResult['list'], ask: { readonly each: Dec; readonly day: Dec; readonly total: Dec }): Again {
  const stood = ['0'] as Dec[];
  let stopped: Again['stopped'] = null,
    [today, lostToday]: [number, Dec] = [-1, '0'];
  for (const one of list) {
    if (one.percent === null) continue;
    const made = div(mul(ask.each, one.percent, 'half-up'), HUNDRED, 'half-up'),
      day = Math.floor(one.outAt / DAY_MS),
      now = add(stood.at(-1)!, made);
    lostToday = day === today ? add(lostToday, made) : made;
    today = day;
    stood.push(now);
    if (stopped) continue;
    const by = cmp(now, sub('0', ask.total)) <= 0 ? 'total' : cmp(lostToday, sub('0', ask.day)) <= 0 ? 'day' : null;
    if (by) stopped = { n: stood.length - 1, at: one.outAt, by };
  }
  return { stood, stopped, dayOf: list.length ? dayAmong(list[0]!.outAt, list.at(-1)!.outAt) : shortDay };
}
/** What that comes to, in one sentence. It counts closed trades, so it says "about". */
export function againWords({ stood, stopped, dayOf }: Again): string {
  const all = stood.length - 1,
    end = stood[stopped?.n ?? all]!,
    moved = (of: Dec): string => (toneOf(of) === '' ? 'about even' : `about ${dollars(of, true)}`);
  return stopped
    ? `With these limits its own test would have stopped on ${dayOf(stopped.at)}, after ${stopped.n} of ${countOf(all, 'trade')}, at ${moved(end)}.`
    : `With these limits its own test would have run to its end: ${countOf(all, 'trade')}, ${moved(end)}.`;
}
/** The form that belongs to something begun before, as it was typed then. */
export const formOf = (ask: AloneAsk): Form => ({
  id: ask.id,
  typed: { money: ask.money, each: ask.each, day: ask.limits.day, total: ask.limits.total },
  candle: true,
  knows: true,
  bigger: ask.bigger ? sizeOf(ask) : null,
});

export const SIGNS: readonly AloneStep[] = ['open_account', 'app_fee', 'move_money', 'let_it_trade'];
/** What lay in the account of an idea before it, and what went in for it, in the cents that are written. The two come to what it starts with. */
export interface Goes {
  readonly there: Dec;
  readonly more: Dec;
}
/** The exchange moves nothing smaller than this. */
const LEAST_MOVE = '0.000001';
/** `there` is cut toward less, as every amount that somebody has. Null: more would lie there than it starts with, so one of the two is wrong. */
export function goesOf(money: Dec, there: Dec): Goes | null {
  if (sign(there) < 0 || cmp(there, money) > 0) return null;
  const all = round(money, 2, 'half-up'),
    lies = cmp(sub(money, there), LEAST_MOVE) < 0 ? all : round(there, 2, 'floor');
  return { there: lies, more: sub(all, lies) };
}
/** What lies in the account that the service would give it: the fullest free one that holds no more than this. '0': a new one. Null: nobody can say. */
function liesNext(money: Dec, free: readonly (Dec | null)[] | null): Dec | null {
  if (free === null || free.includes(null)) return null;
  const fits = (free as readonly Dec[]).filter((one) => sign(one) >= 0 && cmp(one, money) <= 0);
  return fits.reduce((a, b) => max(a, b), '0');
}
/** The least that takes over the fullest free account, in cents. Null: less than a cent lies there, or nobody can say. */
function leftIn(free: readonly (Dec | null)[] | null): Dec | null {
  if (free === null || free.includes(null)) return null;
  const most = (free as readonly Dec[]).reduce((a, b) => max(a, b), '0');
  return cmp(most, '0.01') < 0 ? null : round(most, 2, 'ceil');
}
/** What goes in, as far as anybody can say before the service was asked. Null: nobody can. */
export function goesNext(money: Dec, free: readonly (Dec | null)[] | null): Goes | null {
  const there = liesNext(money, free);
  return there === null ? null : goesOf(money, there);
}
const MOVED = /^Your wallet moved ([\d.]+) /;
/** What a wallet moved into the account of an idea, as our service noted it. Null: nothing yet, or its note is no longer among the last ones. */
export const movedOf = (log: AloneRun['log']): Dec | null => log.map((one) => MOVED.exec(one.words)?.[1]).find((one) => one) ?? null;
/** The same for one that was begun: its account is known, and what lies there. */
export function goesOn(money: Dec, run: Pick<AloneRun, 'log' | 'worth'>): Goes | null {
  const moved = movedOf(run.log),
    there = moved ? sub(money, moved) : run.worth;
  return there === null ? null : goesOf(money, there);
}
/** `goes`: null while nobody can say how much of it lies there already. Then no amount is said to move. */
const goesWords = (money: string, goes: Goes | null): string =>
  goes === null
    ? `Whatever that account lacks of ${money} goes in`
    : isZero(goes.there)
      ? `${money} goes into that account`
      : isZero(goes.more)
        ? `${money} is in that account already, so nothing more goes in`
        : `${exact(goes.there, false)} is in that account from an earlier idea, and ${exact(goes.more, false)} more goes in`;
export const signWords = (step: AloneStep, money: string | null, goes?: Goes | null): string =>
  step === 'open_account'
    ? 'An account of its own, apart from your money'
    : step === 'app_fee'
      ? 'Our fee on its trades, as on yours'
      : step === 'move_money'
        ? money === null || goes === undefined
          ? `${money ?? 'Its money'} goes into that account`
          : goesWords(money, goes)
        : 'It may trade there for 90 days at most, and can never take money out';

// ---------------------------------------------------------------- how it does

/** The trades of a run that are closed, in the order they were closed. Every figure beside its test counts these and no others. */
const closedIn = (r: Pick<AloneResult, 'trades'>): readonly AloneTrade[] =>
  r.trades.filter((t) => t.outAt !== null && t.percent !== null).sort((a, b) => a.outAt! - b.outAt!);
/** The same of its test. One that was still open as the test ended was closed by no rule, so what it stood at says nothing. */
const testedIn = (r: Pick<LabResult, 'list'>): readonly LabTrade[] => r.list.filter((t) => t.percent !== null && t.ended !== 'end');
/** Each in percent of what it was worth. */
export const closedOf = (r: Pick<AloneResult, 'trades'>): readonly Dec[] => closedIn(r).map((t) => t.percent!);
export const testedOf = (r: Pick<LabResult, 'list'>): readonly Dec[] => testedIn(r).map((t) => t.percent!);
/** How many of just those made money. The `won` of a test counts one that was still open as well. */
const wonOf = (all: readonly { readonly net: Dec | null }[]): string =>
  all.length ? `${all.filter((t) => t.net !== null && sign(t.net) > 0).length} of ${all.length}` : '–';
export const closedWon = (r: Pick<AloneResult, 'trades'>): string => wonOf(closedIn(r));
export const testedWon = (r: Pick<LabResult, 'list'>): string => wonOf(testedIn(r));
/** What the figures beside its test leave out, because it isn't closed. Null: nothing. The last row counts every trade that was opened. */
export function openWords(run: Pick<AloneResult, 'trades'>, test: Pick<LabResult, 'list'>): string | null {
  const [now, then] = [run.trades.some((t) => t.outAt === null), test.list.some((t) => t.ended === 'end')];
  if (now && then) return 'The trade it has open and the one its test left open count only in the last row.';
  if (now) return 'The trade it has open counts only in the last row.';
  return then ? 'Its test ended with a trade still open. That one counts only in the last row.' : null;
}
const sum = (all: readonly Dec[]): Dec => (all.length ? add(...all) : '0');
export const meanOf = (all: readonly Dec[]): Dec | null => (all.length ? div(sum(all), String(all.length), 'half-up') : null);

/** What each closed trade made, in dollars, in the same order. */
export const madeWith = (r: AloneResult): readonly Dec[] =>
  r.trades
    .filter((t) => t.outAt !== null && t.net !== null)
    .sort((a, b) => a.outAt! - b.outAt!)
    .map((t) => t.net!);

/** After as many trades, where nine of ten runs end that its test speaks for, and the pace of that test. */
export interface Lane {
  readonly n: number;
  readonly low: Dec;
  readonly high: Dec;
  readonly usual: Dec;
}
const PLAYS = 1_000;
/** One in twenty ends under the lane and one in twenty over it. */
const EDGE = PLAYS / 20;
/** A test of eight trades ends in few places, and its edges would jump between them. So an edge is the middle of the plays around it. */
const SOFT = 20;
const about = (some: readonly bigint[]): bigint => some.reduce((a, b) => a + b, 0n) / BigInt(some.length);
/** The same draws every time, so that the lane never moves under a trade that didn't change. */
function draws(): () => number {
  let at = 0x1f2e3d4c;
  return () => {
    at = (at + 0x6d2b79f5) | 0;
    let t = Math.imul(at ^ (at >>> 15), 1 | at);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}
/**
 * The trades of the test in any order and any mix, a thousand times. Its real stretches alone would not do: thirteen trades have only a handful of
 * them, and all look alike. Each play first draws the test itself anew, because the test was one try as well: nine trades that came out well may have
 * been luck, and whoever takes their average for certain says that even a bad run wins. Counted in whole ten-thousandths of a percent, so nothing is
 * rounded on the way.
 */
export function laneOf(test: readonly Dec[], most: number): readonly Lane[] {
  const mean = meanOf(test),
    lanes: Lane[] = [{ n: 0, low: '0', high: '0', usual: '0' }];
  if (mean === null) return lanes;
  const each = test.map((one) => inUnits(one, 4, 'half-up')),
    next = draws(),
    tests = Array.from({ length: PLAYS }, () => each.map(() => each[Math.floor(next() * each.length)]!)),
    stands = tests.map(() => 0n),
    back = (units: bigint): Dec => div(String(units), '10000', 'half-up');
  for (let n = 1; n <= most; n++) {
    for (let i = 0; i < PLAYS; i++) stands[i]! += tests[i]![Math.floor(next() * each.length)]!;
    const inOrder = stands.toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    lanes.push({
      n,
      low: back(about(inOrder.slice(EDGE - SOFT, EDGE + SOFT + 1))),
      high: back(about(inOrder.slice(PLAYS - 1 - EDGE - SOFT, PLAYS - EDGE + SOFT))),
      usual: mul(mean, String(n), 'half-up'),
    });
  }
  return lanes;
}
/** With fewer trades than this, a test says nothing about where a run of it ends. */
const CARRIES = 8;
/** Why nothing is drawn beside a run. Null: its test can carry it, or it never traded. */
export function noLane(test: readonly Dec[]): string | null {
  if (!test.length) return null;
  if (test.length < CARRIES)
    return `Its test closed only ${countOf(test.length, 'trade')}. That is too few to say where a run like this usually ends.`;
  return test.some((one) => sign(one) < 0)
    ? null
    : `None of the ${test.length} trades in its test lost, so it can’t show what a bad run looks like. One can still come.`;
}
/** From this many trades on it is said whether it is ahead or behind. Before that one trade decides it. */
export const ENOUGH = 5;
/** So few in a row can be bad in any test. From here on, a run under the lane is said to be worse than its test. */
const SOON = 3;
/** How it stands beside its test, in one sentence. Behind is said as plainly as ahead. `isOver`: no trade of it comes any more. */
export function besideWords(
  run: readonly Dec[],
  test: readonly Dec[],
  isOver = false,
): { readonly tone: '' | 'up' | 'down'; readonly words: string } {
  const n = run.length,
    [mine, its] = [meanOf(run), meanOf(test)];
  if (its === null) return { tone: '', words: 'Its test never closed a trade by its rule, so there is nothing to compare it with.' };
  if (n === 0 || mine === null)
    return {
      tone: '',
      words: `${isOver ? 'It closed no trade.' : 'No trade is closed yet.'} In its test a trade came to ${pct(its, 2)} on average.`,
    };
  const lane = laneOf(test, n).at(-1)!,
    all = sum(run),
    pace = `${pct(mine, 2)} a trade, and its test ${pct(its, 2)}`,
    diff = cmp(round(mine, 2, 'half-up'), round(its, 2, 'half-up'));
  if (n >= SOON && cmp(all, lane.low) < 0)
    return { tone: 'down', words: `Much worse than its test: ${pace}. Its test would have a stretch that bad once in 20 times at most.` };
  // The headline over it begins with that doubt only where it made something (`madeOf`).
  if (n < ENOUGH)
    return { tone: '', words: `After ${countOf(n, 'trade')}: ${pace}.${sign(all) < 0 ? ' That is too few to judge it by.' : ''}` };
  if (diff === 0) return { tone: '', words: `As good as its test: ${pct(mine, 2)} a trade.` };
  return diff > 0 ? { tone: 'up', words: `Ahead of its test: ${pace}.` } : { tone: 'down', words: `Behind its test: ${pace}.` };
}
/** Stopped, and nothing of it is still on its way out: only then its numbers are the last ones. */
export const isDone = (run: Pick<AloneRun, 'state' | 'closing' | 'leaving'>): boolean =>
  run.state === 'over' && !run.closing && !run.leaving;
/** When it looks at the price for the first time: as the next candle closes after it began. Until then nothing can happen, and the page says so. */
export const firstLook = (began: Time, candleMs: number): Time => (Math.floor(began / candleMs) + 1) * candleMs;
/**
 * How the headline of one begins that made or lost something, and its colour. `closed`: how many trades it closed, and null while that isn't read. A gain is
 * green only once there are enough of them, and until then the doubt comes first. A loss is red from its first dollar.
 */
export function madeOf(total: Dec, closed: number | null, isOver: boolean): { readonly tone: '' | 'up' | 'down'; readonly begins: string } {
  const tone = toneOf(madeCents(total)),
    begins = isOver ? 'It' : 'It has';
  if (tone !== 'up') return { tone, begins };
  // Nobody can say yet how many trades stand behind it, so nobody can call it sure either.
  if (closed === null) return { tone: '', begins: isOver ? 'Too early to say: it' : 'Too early to say: it has' };
  return closed < ENOUGH ? { tone: '', begins: isOver ? 'Too few trades to tell: it' : 'Too early to say: it has' } : { tone, begins };
}
/** How many trades its test made in as much time. */
export const paceOf = (test: Pick<LabTest, 'from' | 'until'>, trades: number, ms: number): string => {
  const n = (trades * ms) / Math.max(1, test.until - test.from);
  return n < 0.95 ? (n < 0.05 ? 'none' : 'fewer than 1') : `about ${Math.round(n)}`;
};

/** What it did, one line each, the newest first. Looks that asked for nothing are one line together. */
export interface Did {
  readonly at: Time;
  readonly words: string;
  readonly tone: '' | 'skip';
}
const SIDE = { long: 'a rise', short: 'a fall', flat: 'nothing' } as const;
/** A service's own piece of a sentence, as a sentence. */
export const sentence = (of: string): string => {
  const said = of.replace(/^not opened: /, '').trim();
  return said ? `${said[0]!.toUpperCase()}${said.slice(1)}${/[.!?]$/.test(said) ? '' : '.'}` : '';
};
/** What the service writes for itself, in words for a person. Null: it says nothing to them, or the signals say it better. */
function logWords(of: string, money: Dec | null): string | null {
  if (/^(Candle of|Deployed version|Reconciler read|Restarted )/.test(of)) return null;
  if (of.startsWith('Agent permission signed')) return 'You signed the last step, and it began.';
  if (/^(Nothing of this run is open|The venue shows no position)/.test(of)) return 'It holds nothing any more.';
  if (of.startsWith('The account freeze ended this run before it started')) return 'Your account was frozen, so it ended before it began.';
  if (of.startsWith('The account freeze revoked')) return 'Your account was frozen, so it may not trade any more.';
  if (of.startsWith('Stopped by the account freeze')) return 'Your account was frozen, so it stopped. What it holds stays open.';
  if (of.startsWith('The venue refused the funding move')) return 'The exchange didn’t take its money, so it never began.';
  const away = /^No heartbeat for (\d+) s/.exec(of);
  if (away) return `It gave no sign for ${away[1]} seconds, so the exchange was asked what stands there.`;
  const moved = MOVED.exec(of)?.[1];
  if (!moved) return of;
  const goes = money === null ? null : goesOf(money, sub(money, moved));
  return goes === null || isZero(goes.there)
    ? `${exact(moved, false)} went into its account.`
    : `${exact(goes.there, false)} was in its account from an earlier idea, and ${exact(goes.more, false)} more went in.`;
}
/** Everything it starts with lay there, so nothing was moved and nothing was noted. Said only where the notes go back to its beginning. */
const allThere = ({ log, began }: Pick<AloneRun, 'log' | 'began'>, money: Dec | null): readonly Did[] =>
  money !== null &&
  sign(money) > 0 &&
  began !== null &&
  movedOf(log) === null &&
  log.some((one) => one.words.startsWith('Deployed version'))
    ? [{ at: began, tone: '', words: `${exact(money, false)} was in its account from an earlier idea, so nothing more went in.` }]
    : [];
/** `money`: what it started with. Null: not known, and then only what moved is said. */
export function didOf(run: Pick<AloneRun, 'signals' | 'log' | 'began'>, money: Dec | null = null): readonly Did[] {
  const all: (Did & { quiet?: true })[] = [
    ...run.signals.map((one): Did & { quiet?: true } => {
      const { at, became, wants } = one;
      if (became === null)
        return {
          at,
          tone: '',
          words: wants === 'flat' ? 'Looked, and is still at it.' : `Wants to trade on ${SIDE[wants]}. No answer yet.`,
        };
      if (became === 'opened') return { at, tone: '', words: `Opened a trade on ${SIDE[wants]}.` };
      if (became === 'closed') return { at, tone: '', words: 'Closed its trade by its rule.' };
      if (became === 'held' || became === 'flat') return { at, tone: '', words: '', quiet: true };
      return { at, tone: 'skip', words: `Left out a trade on ${SIDE[wants]}. ${sentence(became)}` };
    }),
    ...run.log.flatMap((one): Did[] => {
      const words = logWords(one.words, money);
      return words ? [{ at: one.at, tone: '', words }] : [];
    }),
    ...allThere(run, money),
  ].sort((a, b) => b.at - a.at);
  const rows: Did[] = [];
  let quiet: { at: Time; n: number } | null = null;
  const end = (): void => {
    if (quiet)
      rows.push({
        at: quiet.at,
        tone: '',
        words: quiet.n === 1 ? 'Looked once. Nothing to do.' : `Looked ${quiet.n} times. Nothing to do.`,
      });
    quiet = null;
  };
  for (const one of all) {
    if (one.quiet) quiet = quiet ? { at: quiet.at, n: quiet.n + 1 } : { at: one.at, n: 1 };
    else {
      end();
      rows.push({ at: one.at, tone: one.tone, words: one.words });
    }
  }
  end();
  return rows;
}

// ---------------------------------------------------------------- everything together

const KIND: Readonly<Record<AloneActs['kind'], readonly [one: string, more: string]>> = {
  strategy: ['idea', 'ideas'],
  recurring_buy: ['repeated buy', 'repeated buys'],
  order_in_parts: ['order in parts', 'orders in parts'],
  agent_plan: ['plan of an agent', 'plans of your agents'],
  assistant: ['assistant', 'assistants'],
  armed_entry: ['coin buy that waits for its price', 'coin buys that wait for their price'],
  wallet: ['repeated buy from your own wallet', 'repeated buys from your own wallet'],
  elsewhere: ['order another app made in your wallet', 'orders another app made in your wallet'],
};
export interface Kind {
  readonly kind: AloneActs['kind'];
  readonly words: string;
  /** We can end it ourselves. */
  readonly ours: boolean;
  readonly state: string;
}
/** Stopped while an order of it was under way. Until that order has an answer it may still open something. */
const LEAVING = 'stopped, and its last order has no answer yet';
/** Taken back before it traded, and what they had signed for it came all the same or still can. Null: nothing like that. `run` is over and holds nothing. */
export function leftOf(run: Pick<AloneRun, 'left' | 'worth' | 'unread'>): string | null {
  const { left, worth, unread } = run;
  if (!left) return null;
  if (left.arrives) return 'taken back, and what you signed for it has no answer yet';
  const lies = worth === null ? null : round(worth, 2, 'floor'),
    has = [
      lies !== null && sign(lies) > 0 ? `${exact(lies, false)} waits in its account` : '',
      lies === null && unread ? 'what waits in its account can’t be read' : '',
      left.permission ? 'the exchange still lists its permission' : left.permission === null ? 'its permission can’t be read' : '',
    ].filter(Boolean);
  return ['never traded', ...has].join(', and ');
}
/** What acts, by its kind: "2 repeated buys". Ideas have names, so each of them has a line of its own (`namedOf`). */
export const kindsOf = (now: AloneNow): readonly Kind[] =>
  (Object.keys(KIND) as AloneActs['kind'][]).flatMap((kind) => {
    if (kind === 'strategy') return [];
    const all = now.acts.filter((one) => one.kind === kind);
    if (!all.length) return [];
    const closing = all.every((one) => one.state === 'closing'),
      leaving = all.every((one) => one.state === 'leaving' || one.state === 'closing'),
      unsure = all.some((one) => one.state === 'unsure'),
      isOne = all.length === 1;
    return [
      {
        kind,
        words: `${all.length} ${KIND[kind][isOne ? 0 : 1]}`,
        ours: all.every((one) => one.wallet === null),
        state: closing
          ? `${isOne ? 'closes what it holds' : 'close what they hold'}`
          : leaving
            ? LEAVING
            : unsure
              ? `nobody can say yet whether ${isOne ? 'it' : 'all of them'} stopped`
              : `${isOne ? 'trades by itself' : 'trade by themselves'}`,
      },
    ];
  });
/** Why one is over, in the service's own sentence. Null: it isn't over, or its last signature never came, so there was nothing to end. */
export const endedBecause = (run: Pick<AloneRun, 'state' | 'why' | 'began'>): string | null =>
  run.state !== 'over' ? null : (run.why ?? (run.began === null ? null : 'Why it ended can’t be read right now.'));
/** An idea without its last signature: it can't trade before that. */
const waits = (runs: readonly AloneRun[], one: AloneActs): boolean =>
  one.kind === 'strategy' && one.state === 'on' && runs.find((r) => r.id === one.id)?.state === 'waiting';
/** Trades that outlived their idea because somebody kept them. They open nothing, so everything is off, and still they can win or lose. */
export const keptOf = (runs: readonly AloneRun[]): readonly { id: string; name: string; state: string }[] =>
  runs.flatMap((run) =>
    run.state === 'over' && run.left && !run.left.arrives
      ? [{ id: run.id, name: run.name, state: leftOf(run)! }]
      : run.state === 'over' && !run.closing && run.holds?.length
        ? [
            {
              id: run.id,
              name: run.name,
              state: `opens nothing any more, and ${run.needsThem ? 'only your wallet can close' : 'you kept'} ${holdingOf(run.holds)}`,
            },
          ]
        : [],
  );
/** Ideas by their names, with what each still does. What is on its way out is said as that. */
export const namedOf = (now: AloneNow, runs: readonly AloneRun[]): readonly { id: string; name: string; state: string }[] =>
  now.acts.flatMap((one) => {
    if (one.kind !== 'strategy') return [];
    const run = runs.find((r) => r.id === one.id),
      has = run ? holdingOf(run.holds) : null;
    return [
      {
        id: one.id,
        name: one.name ?? 'An idea of yours',
        state:
          one.state === 'closing'
            ? `opens nothing any more${has ? `, and is closing ${has}` : ', and closes what it holds'}`
            : one.state === 'leaving'
              ? ((run && leftOf(run)) ?? LEAVING)
              : one.state === 'needs'
                ? `opens nothing any more, and still holds ${has || 'its trade'}`
                : one.state === 'unsure'
                  ? 'nobody can say yet whether it stopped'
                  : one.state === 'unread'
                    ? 'never traded, and what is left of it can’t be read right now'
                    : waits(runs, one)
                      ? 'waits for your wallet, and trades nothing before that'
                      : `${run?.permission?.over ? 'opens nothing until you let it go on' : 'trades by itself'}${has ? `, and holds ${has}` : has === '' ? ', and holds nothing' : ''}`,
      },
    ];
  });
/** The first line of the page. "Off" stands here only when everybody who knows a part of it said so, and nothing is still on its way out. */
export function headOf(now: AloneNow, runs: readonly AloneRun[] = []): string {
  // An order at a price, or a stop in their own wallet, was signed and stays. It trades with nobody there, so the line says so.
  const but = now.stays.length ? ', except what stays below' : '';
  if (now.off) return `Everything is off${but}.`;
  const theirs = now.acts.filter((one) => one.state === 'needs').length;
  if (now.tradesNothing && theirs)
    return `${theirs === 1 ? 'One trade is' : `${theirs} trades are`} still open, and only your wallet can close ${theirs === 1 ? 'it' : 'them'}.`;
  if (now.tradesNothing) return `Nothing trades for you any more${but}.`;
  const left = now.acts.filter(({ state }) => !['closing', 'leaving', 'needs', 'unread'].includes(state)),
    on = left.filter((one) => !waits(runs, one)).length;
  if (on) return on === 1 ? 'One thing still trades by itself.' : `${on} things still trade by themselves.`;
  if (left.length && !now.unread.length)
    return left.length === 1 ? 'One idea waits for your wallet.' : `${left.length} ideas wait for your wallet.`;
  if (now.unread.length || !now.acts.length) return 'Not everything can be checked right now.';
  const leaving = now.acts.filter((one) => one.state === 'leaving');
  if (leaving.length && leaving.every((one) => runs.find((r) => r.id === one.id)?.left))
    return 'Stopped, and something you signed is still under way.';
  return leaving.length ? 'Stopped, and one order is still under way.' : 'Stopped, and still closing.';
}
/** A press of ours can still end something of it. */
const isOurs = (one: AloneActs): boolean => one.wallet === null && !['closing', 'needs', 'unread'].includes(one.state);
/** Nothing else is unclear than what is left of a start that never traded. No press of ours changes that. */
export const onlyLeftUnread = (now: AloneNow): boolean =>
  now.unread.length === 1 && now.acts.length > 0 && now.acts.every((one) => one.state === 'unread');
/**
 * Whether the one press stands there: something of ours may still trade, or something couldn't be read. An order that left before the first press counts
 * too, because whoever said "keep" then can still say "close". What is being closed already needs no press.
 */
export const mayStop = (now: AloneNow): boolean =>
  !!now.hasAssistantAccess || now.acts.some(isOurs) || (!now.tradesNothing && now.unread.length > 0 && !onlyLeftUnread(now));
/**
 * All that is left of ours is stopped, with an order still under way. Null: more than that. `says` is true of every one of them: only an idea closes
 * what it opened, a repeated buy or a plan doesn't. `closes`: one more press can close something.
 */
export function onlyLeaving(now: AloneNow, runs: readonly AloneRun[]): { readonly says: string; readonly closes: boolean } | null {
  const left = now.acts.filter(isOurs);
  if (!left.length || now.unread.length || left.some((one) => one.state !== 'leaving')) return null;
  const ideas = left.map((one) => (one.kind === 'strategy' ? runs.find((r) => r.id === one.id) : undefined)),
    all = (closing: boolean): boolean => ideas.every((one) => one?.closing === closing);
  if (ideas.every((one) => one?.left))
    return {
      says: 'You had signed for it before it was taken back, so it may still arrive. It trades nothing, and this page names it until that is settled.',
      closes: false,
    };
  return {
    says: all(true)
      ? 'That order left before it was stopped. Whatever it still opens is closed at once.'
      : all(false)
        ? 'That order left before it was stopped, so it may still open something, and that would stay open. One press closes it too.'
        : 'That order left before it was stopped, so it may still go through.',
    closes: left.some((one) => one.kind === 'strategy'),
  };
}
/**
 * What an idea made, in the whole cents that are written: cut toward less, as the money it brings back is. So a loss never reads smaller than it is, and
 * what it got, what it made and what comes back always add up.
 */
export const madeCents = (of: Dec): Dec => round(of, 2, 'floor');
export const madeZero = (of: Dec): boolean => isZero(madeCents(of));
/** What each of its trades made, in the cents that come to all of them together as its headline writes that. */
export const tradesInCents = (nets: readonly Dec[]): Dec[] => centsTo(nets, madeCents(add('0', ...nets)));

/** The line of a trade that the exchange closed by force. What it covered or kept is in what the trade made, and no price explains it. */
export const forcedWords = (settled: Dec): string =>
  sign(settled) > 0
    ? `The exchange closed it by force and covered ${exact(settled, false)} of the loss.`
    : `The exchange closed it by force and kept the last ${exact(abs(settled), false)} that stood behind it.`;
/** Where the trades don't come to what its account made. Null: they do, to the cent. */
export function unexplainedWords({ unexplained }: Pick<AloneResult, 'unexplained'>): string | null {
  if (unexplained === undefined || isZero(round(unexplained, 2, 'half-up'))) return null;
  const [way, much] = [sign(unexplained) > 0 ? 'more' : 'less', exact(abs(unexplained), false)];
  return `Its account made ${much} ${way} than its trades and what is open now come to. The sum above is what the account really made.`;
}

/** What pays by itself and is no trade: who gets it, when, and where they end it. */
export const paySays = ({ amount, every, to, stopping, later }: AlonePays): string => {
  const [sum, who] = [exact(amount, false), to ?? 'somebody'];
  if (later) {
    const again = later.more === 0 ? '' : ` and ${later.more} more ${later.more === 1 ? 'time' : 'times'} after that`;
    return `${sum} to ${who}${later.what ? ` for “${later.what}”` : ''}, signed for ${shortDay(later.from)}${again}. You end it where you bought it.`;
  }
  return `${sum} every ${every ?? 'time'} to ${who}. ${stopping ? 'You stopped it, and one last payment may still go out.' : 'It ends where you pay people.'}`;
};
export const stillPays = (pays: readonly AlonePays[]): string => {
  const [repeats, signed] = [pays.filter((one) => !one.later).length, pays.some((one) => one.later)];
  if (signed)
    return repeats
      ? 'Payments that repeat go on, and what you signed for later still goes out.'
      : 'What you signed for later still goes out.';
  return `${repeats === 1 ? 'A payment that repeats goes' : 'Payments that repeat go'} on.`;
};
