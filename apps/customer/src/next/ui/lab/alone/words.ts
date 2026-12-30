/** What is said where a tested idea trades by itself: why it may not, what the typed limits come to, and how it does against its test. Pure. */
import { add, cmp, div, isDec, isZero, mul, plain, round, sign, sub } from '../../../base/dec.ts';
import type { Dec, Time } from '../../../plug.ts';
import type { AloneActs, AloneAsk, AloneNow, AloneResult, AloneRun, AloneStep, LeftOpen } from '../../../plug/alone.ts';
import type { LabResult, LabRow, LabStep, LabTest } from '../../../plug/lab.ts';
import { countOf, exact, pct } from '../words.ts';

export const STEP_MS: Readonly<Record<LabStep, number>> = {
  '1m': 60_000,
  '5m': 300_000,
  '15m': 900_000,
  '1h': 3_600_000,
  '4h': 14_400_000,
  '1d': 86_400_000,
};

/** Why this test starts nothing, in one line. Null: it may. */
export function whyNot(test: LabTest, r: LabResult, rows: readonly LabRow[]): string | null {
  const final = rows.find((one) => one.kind === 'final' && one.state === 'done');
  if (test.madeUp) return 'These prices are made up, so nothing can trade because of them.';
  if (r.trust?.realCosts !== true) return 'It wasn’t tested with the costs a real trade pays, so it can’t trade by itself.';
  if (r.trades === 0) return 'It never traded in its test, so there is nothing that could go on by itself.';
  if (sign(r.net) <= 0) return 'It lost money in its test, so it can’t trade by itself.';
  if (r.trust.verdict === 'broken') return 'This test can’t be trusted, so nothing can trade because of it.';
  if (r.trust.verdict === 'failed_held_back' || (final?.netPercent && sign(final.netPercent) <= 0))
    return 'It didn’t hold up on the days kept back, so it can’t trade by itself.';
  if (!test.asRun)
    return `Its words name another coin. Say them with ${test.coin} and test that, then it can trade ${test.coin} by itself.`;
  return null;
}

// ---------------------------------------------------------------- what they type

export type Field = 'money' | 'each' | 'day' | 'total';
export interface Form {
  readonly id: string;
  readonly typed: Readonly<Record<Field, string>>;
  /** They agreed to the length of a candle that the test had filled in. */
  readonly candle: boolean;
}
/** What the exchange and this person's account allow. Null: not known, and then the service says it. */
export interface Room {
  readonly largest: Dec | null;
  readonly least: Dec | null;
  readonly leaves: Dec | null;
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
const amountIn = (typed: string): Dec | null => (isDec(typed) && cmp(typed, '0') > 0 ? plain(typed) : null);
/** What stands wrong in a field, said beside it. An empty one is no fault: it only isn't filled in yet. */
export function wrongIn(form: Form, test: LabTest, room: Room): Partial<Record<Field, string>> {
  const is = Object.fromEntries((Object.keys(form.typed) as Field[]).map((k) => [k, amountIn(form.typed[k])])) as Record<Field, Dec | null>,
    { money, each, day, total } = is,
    wrong: Partial<Record<Field, string>> = {};
  for (const k of Object.keys(is) as Field[]) if (form.typed[k].trim() && is[k] === null) wrong[k] = 'An amount in dollars, above zero.';
  if (money && room.leaves !== null && cmp(money, room.leaves) > 0)
    wrong.money = `You have ${exact(round(room.leaves, 2, 'floor'), false)} free.`;
  if (each) {
    if (room.largest !== null && cmp(each, room.largest) > 0) wrong.each = `One trade can be ${exact(room.largest, false)} at most.`;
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
/** What would be signed. Null: something is missing or wrong, or wasn't chosen yet. */
export function askOf(form: Form, test: LabTest, room: Room): AloneAsk | null {
  const { money, each, day, total } = Object.fromEntries(
      (Object.keys(form.typed) as Field[]).map((k) => [k, amountIn(form.typed[k])]),
    ) as Record<Field, Dec | null>,
    open: readonly LeftOpen[] = test.asRun?.open ?? [];
  if (!test.asRun || !money || !each || !day || !total || Object.keys(wrongIn(form, test, room)).length) return null;
  if (open.includes('candle') && !form.candle) return null;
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
    // After it lost all it may, it still has to be allowed the trade it began with, so the leverage follows from the other amounts.
    limits: { open: each, times: round(div(each, sub(money, total), 'ceil'), 2, 'ceil'), day, total },
  };
}
/** The form that belongs to something begun before, as it was typed then. */
export const formOf = (ask: AloneAsk): Form => ({
  id: ask.id,
  typed: { money: ask.money, each: ask.each, day: ask.limits.day, total: ask.limits.total },
  candle: true,
});

export const SIGNS: readonly AloneStep[] = ['open_account', 'app_fee', 'move_money', 'let_it_trade'];
export const signWords = (step: AloneStep, money: string | null): string =>
  step === 'open_account'
    ? 'An account of its own, apart from the rest of your money'
    : step === 'app_fee'
      ? 'Our fee on its trades, the same as on yours'
      : step === 'move_money'
        ? `${money ?? 'Its money'} goes into that account`
        : 'It may trade there, and can never take money out';

// ---------------------------------------------------------------- how it does

/** The trades of a run that are closed, in the order they were closed, each in percent of what it was worth. */
export const closedOf = (r: AloneResult): readonly Dec[] =>
  r.trades
    .filter((t) => t.outAt !== null && t.percent !== null)
    .sort((a, b) => a.outAt! - b.outAt!)
    .map((t) => t.percent!);
export const testedOf = (r: LabResult): readonly Dec[] =>
  r.list.flatMap((t) => (t.percent === null || t.ended === 'end' ? [] : [t.percent]));
const sum = (all: readonly Dec[]): Dec => (all.length ? add(...all) : '0');
export const meanOf = (all: readonly Dec[]): Dec | null => (all.length ? div(sum(all), String(all.length), 'half-up') : null);

/** After as many trades in a row, the worst and the best its test ever stood at, and its usual pace. */
export interface Lane {
  readonly n: number;
  readonly worst: Dec;
  readonly best: Dec;
  readonly usual: Dec;
}
export function laneOf(test: readonly Dec[], most: number): readonly Lane[] {
  const mean = meanOf(test),
    lanes: Lane[] = [{ n: 0, worst: '0', best: '0', usual: '0' }];
  if (mean === null) return lanes;
  const upTo: Dec[] = ['0'];
  for (const one of test) upTo.push(add(upTo.at(-1)!, one));
  for (let n = 1; n <= Math.min(most, test.length); n++) {
    let worst: Dec | null = null,
      best: Dec | null = null;
    for (let i = n; i < upTo.length; i++) {
      const row = sub(upTo[i]!, upTo[i - n]!);
      if (worst === null || cmp(row, worst) < 0) worst = row;
      if (best === null || cmp(row, best) > 0) best = row;
    }
    lanes.push({ n, worst: worst!, best: best!, usual: mul(mean, String(n), 'half-up') });
  }
  return lanes;
}
/** From this many trades on it is said whether it is ahead or behind. Before that one trade decides it. */
export const ENOUGH = 5;
/** How it stands beside its test, in one sentence. Behind is said as plainly as ahead. */
export function besideWords(run: readonly Dec[], test: readonly Dec[]): { readonly tone: '' | 'up' | 'down'; readonly words: string } {
  const n = run.length,
    [mine, its] = [meanOf(run), meanOf(test)];
  if (its === null) return { tone: '', words: 'Its test has no trades to compare with.' };
  if (n === 0 || mine === null) return { tone: '', words: `No trade is closed yet. In its test a trade made ${pct(its, 2)} on average.` };
  const lane = laneOf(test, n).at(-1)!,
    all = sum(run),
    pace = `${pct(mine, 2)} a trade, and its test ${pct(its, 2)}`,
    diff = cmp(round(mine, 2, 'half-up'), round(its, 2, 'half-up'));
  if (lane.n === n && cmp(all, lane.worst) < 0)
    return { tone: 'down', words: `Worse than ${n === 1 ? 'any trade' : `any ${countOf(n, 'trade')} in a row`} of its test: ${pace}.` };
  if (n < ENOUGH) return { tone: '', words: `Too early to say after ${countOf(n, 'trade')}: ${pace}.` };
  if (diff === 0) return { tone: '', words: `As good as its test: ${pct(mine, 2)} a trade.` };
  return diff > 0 ? { tone: 'up', words: `Ahead of its test: ${pace}.` } : { tone: 'down', words: `Behind its test: ${pace}.` };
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
function logWords(of: string): string | null {
  if (/^(Candle of|Deployed version)/.test(of)) return null;
  if (of.startsWith('Agent permission signed')) return 'You signed the last step, and it began.';
  const moved = /^Your wallet moved ([\d.]+) /.exec(of);
  return moved ? `${exact(moved[1]!, false)} went into its account.` : of;
}
export function didOf(run: Pick<AloneRun, 'signals' | 'log'>): readonly Did[] {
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
      const words = logWords(one.words);
      return words ? [{ at: one.at, tone: '', words }] : [];
    }),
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
/** What acts, by its kind: "2 repeated buys". */
export const kindsOf = (now: AloneNow): readonly Kind[] =>
  (Object.keys(KIND) as AloneActs['kind'][]).flatMap((kind) => {
    const all = now.acts.filter((one) => one.kind === kind);
    if (!all.length) return [];
    const closing = all.every((one) => one.state === 'closing'),
      unsure = all.some((one) => one.state === 'unsure'),
      isOne = all.length === 1;
    return [
      {
        kind,
        words: `${all.length} ${KIND[kind][isOne ? 0 : 1]}`,
        ours: all.every((one) => one.wallet === null),
        state: closing
          ? `${isOne ? 'closes what it holds' : 'close what they hold'}`
          : unsure
            ? `nobody can say yet whether ${isOne ? 'it' : 'all of them'} stopped`
            : `${isOne ? 'trades by itself' : 'trade by themselves'}`,
      },
    ];
  });
/** The first line of the page. "Off" stands here only when everybody who knows a part of it said so. */
export function headOf(now: AloneNow): string {
  if (now.off) return 'Everything is off.';
  const on = now.acts.length;
  if (!on) return 'Not everything can be checked right now.';
  if (now.acts.every((one) => one.state === 'closing')) return 'Stopped, and still closing.';
  return on === 1 ? 'One thing still trades by itself.' : `${on} things still trade by themselves.`;
}
/** Whether there is anything left for the one press: something of ours acts, or a part of ours couldn't be read. */
export const mayStop = (now: AloneNow): boolean =>
  now.acts.some((one) => one.wallet === null && one.state !== 'closing') ||
  (!now.off && now.acts.every((one) => one.wallet !== null) && now.unread.length > 0);
export const madeZero = (of: Dec): boolean => isZero(round(of, 2, 'half-up'));
