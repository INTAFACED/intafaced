/**
 * What a list of closed trades came to: the one answer to "what is my win rate", for the desk, Activity, the phone and Search alike.
 *
 * One trade is everything between flat and flat, and `Trade.result` has its fees and its funding in it already, once. So nothing is taken off here.
 * - Closed in parts: one trade, counted when the last part closed, with all of its parts in its one result.
 * - Turned round in one order: that order ends one trade and begins the next, and its fee is shared by size.
 * - Break-even: a result of exactly nothing. It is a trade, and neither won nor lost, so it lowers the win rate and moves both averages by nothing.
 * - It belongs to the time in which it closed.
 * Buying and selling a coin itself is no trade: what that made stands in Activity.
 */
import type { Dec, Side, Time, Trade } from '../plug.ts';
import type { Measured } from '../plug/measured.ts';
import { begins } from './begins.ts';
import { cmp, div, fromAtoms, toAtoms } from './dec.ts';

/** What the sums need of a trade. A public account tells less than one's own. */
export type Closed = Pick<Trade, 'id' | 'market' | 'side' | 'result' | 'closedAt'> &
  Partial<Pick<Trade, 'openedAt' | 'ended' | 'said'>> & {
    /** What the person calls this kind of trade (`withSetups` in `trade-notes.ts`). Null: they gave it no name. */ readonly setup?:
      string | null;
    /** Whether their checklist was ticked at the order that opened it (`withChecks` in `trade-checks.ts`). Null or absent: there was none. */ readonly checked?:
      boolean | null;
    /** What it would have lost at its first stop (`plug/measured.ts`). Null or absent: it had none, or nobody knows. */ readonly risk?: Dec | null;
  };
/** What it made for each dollar it risked. Null: that isn't known, or it risked nothing. */
export const riskedFor = ({ result, risk }: Pick<Closed, 'result' | 'risk'>): Dec | null =>
  risk && cmp(risk, '0') > 0 ? div(result, risk, 'half-up') : null;
export const withRisk = <T extends Closed & { readonly closingFillId?: string }>(
  trades: readonly T[],
  measured: Measured,
): (T & { risk: Dec | null })[] =>
  trades.map((one) => ({ ...one, risk: (one.closingFillId && measured.get(one.closingFillId)?.risk) || null }));

export interface TradeResults {
  readonly count: number;
  readonly won: number;
  readonly lost: number;
  readonly even: number;
  /** All results together. */
  readonly total: Dec;
  /** `won` of `count`, as a share. Null: nothing closed. */
  readonly winRate: Dec | null;
  /** Of the winners alone, and of the losers alone, below zero. Null: there is none. */
  readonly averageWin: Dec | null;
  readonly averageLoss: Dec | null;
  /** What one trade brought on average: `total` over `count`. */
  readonly average: Dec | null;
  /** What the winners made for each dollar the losers lost. Null: nothing was lost, so there is nothing to compare with. */
  readonly profitFactor: Dec | null;
  /** The average win for each dollar of the average loss. Null: one of the two is missing. */
  readonly payoff: Dec | null;
  readonly best: Dec | null;
  readonly worst: Dec | null;
  /** The furthest the sum of these trades ever fell from its highest point, in the order they closed. Zero or below. */
  readonly drawdown: Dec;
  /** How long the winners and the losers were open on average, in milliseconds. Null: not known. */
  readonly heldWon: number | null;
  readonly heldLost: number | null;
  /** What a trade made on average for each dollar its first stop risked. Only of the `risked` trades that had one. Null: none had. */
  readonly averageR: Dec | null;
  readonly risked: number;
}

/** Fewer say little about the next one: chance alone moves the win rate of twenty trades by some ten points either way. */
export const FEW = 20;

const over = (sum: bigint, count: number): Dec | null => (count ? div(fromAtoms(sum), String(count), 'half-up') : null);
const mean = (sum: number, count: number): number | null => (count ? sum / count : null);

export function tradeResults(trades: readonly Closed[]): TradeResults {
  let [won, lost] = [0, 0],
    [gained, given] = [0n, 0n],
    [best, worst]: [bigint | null, bigint | null] = [null, null];
  const held = { won: { sum: 0, count: 0 }, lost: { sum: 0, count: 0 } },
    results = trades.map((one) => toAtoms(one.result));
  trades.forEach((one, i) => {
    const made = results[i]!;
    if (best === null || made > best) best = made;
    if (worst === null || made < worst) worst = made;
    if (made === 0n) return;
    if (made > 0n) [won, gained] = [won + 1, gained + made];
    else [lost, given] = [lost + 1, given - made];
    if (one.openedAt === undefined) return;
    const of = made > 0n ? held.won : held.lost;
    of.sum += one.closedAt - one.openedAt;
    of.count += 1;
  });
  let [sum, top, fell] = [0n, 0n, 0n];
  for (const i of trades.map((_, i) => i).sort((a, b) => trades[a]!.closedAt - trades[b]!.closedAt)) {
    sum += results[i]!;
    if (sum > top) top = sum;
    if (sum - top < fell) fell = sum - top;
  }
  const made = trades.flatMap((one) => riskedFor(one) ?? []);
  const averageWin = over(gained, won),
    averageLoss = over(-given, lost);
  return {
    count: trades.length,
    won,
    lost,
    even: trades.length - won - lost,
    total: fromAtoms(gained - given),
    winRate: trades.length ? div(String(won), String(trades.length), 'half-up') : null,
    averageWin,
    averageLoss,
    average: over(gained - given, trades.length),
    profitFactor: given ? div(fromAtoms(gained), fromAtoms(given), 'half-up') : null,
    // From the sums, so that neither average is rounded before it is compared.
    payoff: won && lost ? div(fromAtoms(gained * BigInt(lost)), fromAtoms(given * BigInt(won)), 'half-up') : null,
    best: best === null ? null : fromAtoms(best),
    worst: worst === null ? null : fromAtoms(worst),
    drawdown: fromAtoms(fell),
    heldWon: mean(held.won.sum, held.won.count),
    heldLost: mean(held.lost.sum, held.lost.count),
    averageR: over(
      made.reduce((sum, one) => sum + toAtoms(one), 0n),
      made.length,
    ),
    risked: made.length,
  };
}

// ---------------------------------------------------------------- which of them

export const PERIODS = ['Today', '7d', '30d', 'This month', 'This year', 'All'] as const;
export type Period = (typeof PERIODS)[number];
/**
 * The first moment of it, on the person's own clock. "7d" and "30d" run back from this very moment, like the fees beside them.
 * `utcDays`: these trades only say which UTC day they closed on, so every period begins with one.
 */
export function periodStart(period: Period, now: Time, utcDays = false): Time {
  if (period === 'All') return -Infinity;
  const back = period === '7d' ? 7 : period === '30d' ? 30 : 0;
  if (back && !utcDays) return now - back * 86_400_000;
  if (!utcDays) return begins(now, period === 'This year' ? 'year' : period === 'This month' ? 'month' : 'day');
  const day = new Date(now);
  return Date.UTC(
    day.getUTCFullYear(),
    period === 'This year' ? 0 : day.getUTCMonth(),
    period === 'This year' || period === 'This month' ? 1 : day.getUTCDate() - back,
  );
}
export interface Which {
  readonly from?: Time;
  readonly to?: Time;
  readonly market?: string | null;
  readonly side?: Side | null;
  /** `NO_SETUP`: those without one. */
  readonly setup?: string | null;
  /** One line of `groupsOf`. */
  readonly only?: { readonly by: GroupBy; readonly name: string } | null;
}
export const NO_SETUP = 'No setup';
const setupOf = (one: Closed): string => one.setup ?? NO_SETUP;
export const closedIn = <T extends Closed>(
  trades: readonly T[],
  { from = -Infinity, to = Infinity, market, side, setup, only }: Which,
): T[] =>
  trades.filter(
    (one) =>
      one.closedAt >= from &&
      one.closedAt < to &&
      (!market || one.market === market) &&
      (!side || one.side === side) &&
      (!setup || setupOf(one) === setup) &&
      (!only || nameOf(one, only.by) === only.name),
  );

// ---------------------------------------------------------------- side by side

export const GROUPS = ['Market', 'Setup', 'Checklist', 'Side', 'Closed by', 'Time held', 'Weekday', 'Hour opened'] as const;
export type GroupBy = (typeof GROUPS)[number];
export interface TradeGroup {
  readonly name: string;
  /** Set where the group is one market. */
  readonly market?: string;
  readonly results: TradeResults;
}
const HELD: readonly (readonly [number, string])[] = [
  [5 * 60_000, 'Under 5 min'],
  [3_600_000, '5 min to 1 h'],
  [4 * 3_600_000, '1 to 4 h'],
  [86_400_000, '4 to 24 h'],
  [7 * 86_400_000, '1 to 7 days'],
  [Infinity, 'Over 7 days'],
];
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const SPAN = 4;
const two = (n: number): string => String(n).padStart(2, '0');
const ENDS = ['by hand', 'stop', 'target', 'liquidation', 'unknown'] as const;
const ENDED: Record<(typeof ENDS)[number], string> = {
  'by hand': 'By hand',
  stop: 'Stop',
  target: 'Take profit',
  liquidation: 'Liquidation',
  unknown: 'Not known',
};
const TICKS = { all: 'All ticked', some: 'Not all ticked', none: 'No checklist' } as const;
/** Where it stands in its list, and what it is called. Null: this trade doesn't say. */
function groupOf(one: Closed, by: GroupBy): readonly [number, string] | null {
  if (by === 'Side') return one.side === 'long' ? [0, 'Long'] : [1, 'Short'];
  if (by === 'Closed by') return one.ended ? [ENDS.indexOf(one.ended), ENDED[one.ended]] : null;
  if (by === 'Market') return [0, one.market];
  if (by === 'Setup') return [one.setup ? 0 : 1, setupOf(one)];
  if (by === 'Checklist') return one.checked ? [0, TICKS.all] : one.checked === false ? [1, TICKS.some] : [2, TICKS.none];
  if (one.openedAt === undefined) return null;
  if (by === 'Time held') {
    const i = HELD.findIndex(([most]) => one.closedAt - one.openedAt! < most);
    return [i, HELD[i]!.at(1) as string];
  }
  const opened = new Date(one.openedAt);
  if (by === 'Weekday') {
    const i = (opened.getDay() + 6) % 7;
    return [i, DAYS[i]!];
  }
  const from = Math.floor(opened.getHours() / SPAN) * SPAN;
  return [from, `${two(from)}:00 to ${two(from + SPAN)}:00`];
}
export const tickedOf = ({ checked }: Pick<Closed, 'checked'>): string =>
  checked ? TICKS.all : checked === false ? TICKS.some : TICKS.none;
const UNTOLD = [Infinity, 'Not known'] as const;
const nameOf = (one: Closed, by: GroupBy): string => (groupOf(one, by) ?? UNTOLD)[1];
/**
 * Every trade stands in one group, and all groups together are all of them. Markets go by how much they moved, setups by what they
 * brought, and the rest in their own order.
 */
export function groupsOf(trades: readonly Closed[], by: GroupBy): TradeGroup[] {
  const all = new Map<string, { at: number; of: Closed[] }>();
  for (const one of trades) {
    const [at, name] = groupOf(one, by) ?? UNTOLD,
      known = all.get(name);
    if (known) known.of.push(one);
    else all.set(name, { at, of: [one] });
  }
  const size = (one: TradeGroup): bigint => {
    const sum = toAtoms(one.results.total);
    return sum < 0n ? -sum : sum;
  };
  const groups = [...all]
    .sort(([, a], [, b]) => (a.at === b.at ? 0 : a.at - b.at))
    .map(([name, { of }]): TradeGroup => ({ name, ...(by === 'Market' ? { market: name } : {}), results: tradeResults(of) }));
  if (by === 'Setup')
    return groups.sort((a, b) => (a.name === NO_SETUP ? 1 : b.name === NO_SETUP ? -1 : cmp(b.results.total, a.results.total)));
  return by === 'Market' ? groups.sort((a, b) => (size(b) > size(a) ? 1 : size(b) < size(a) ? -1 : 0)) : groups;
}
