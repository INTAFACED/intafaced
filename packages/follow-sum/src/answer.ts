import { abs, div, max, min, mul, SCALE, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { afterOf, DAY_MS, heldAt, HOUR_MS, ready, run, type Ready } from './run.js';
import { HARDLY, TheirMoney, type MoneyAs } from './their-money.js';
import { ALL, type Counts, type Run, type Tape, type Terms } from './types.js';

/** What stands between the trader's trades and what the follower has, in the order in which it is taken off. */
export const STEPS = ['start', 'small', 'limits', 'later', 'gap', 'exchangeFee', 'appFee'] as const;
export type Step = (typeof STEPS)[number];

/** The same trades on the follower's money, at the trader's price and fee, everything joined, nothing too small and nothing limited. */
const THEIRS: Counts = { price: 'theirs', start: false, small: false, limits: false, gap: false, exchangeFee: false, appFee: false };
const WITH: Readonly<Record<Step, Partial<Counts>>> = {
  start: { start: true },
  small: { small: true },
  limits: { limits: true },
  later: { price: 'likely' },
  gap: { gap: true },
  exchangeFee: { exchangeFee: true },
  appFee: { appFee: true },
};

/** Why there is no answer. */
export const CANNOT = [
  'no_trades',
  'no_worth',
  'too_little_known',
  'missing_trades',
  'market_gone',
  'no_prices',
  'no_funding',
  'too_few_followed',
] as const;
export type Cannot = (typeof CANNOT)[number];
/**
 * Why nobody is told for sure that it would have been a gain, although the sum says so. `forced`: the exchange may have closed everything on the way.
 * The others are something that is missing, and what is missing is never taken for nothing.
 */
export const UNSURE = ['forced', 'funding', 'market_gone', 'missing_trades', 'no_price', 'prices_end', 'other_accounts'] as const;
export type Unsure = (typeof UNSURE)[number];
/** What is missing could have been a gain as well, so with one of these a loss isn't sure either. The others only take something, or next to nothing. */
const BOTH_WAYS: ReadonlySet<Unsure> = new Set(['market_gone', 'missing_trades', 'no_price', 'prices_end']);
/** `more` and `less`: also with every price at its worst or its best. `unclear`: the delay decides it, or one of `unsure`. */
export type Verdict = 'more' | 'less' | 'unclear' | 'cannot';

/** Below this nobody can tell a trader from a coin that was thrown a few times. */
export const FEW_CLOSED = 20;
const LEAST_MS = 14 * DAY_MS;
/**
 * Is more than a tenth of something missing, nobody can say. With less the answer still tells what the rest came to, and never that it is a sure gain.
 * A tenth: in most accounts a tenth of the trades makes more than half of the result, so with more than that missing the rest tells of somebody else.
 */
const PART = 10;
/** Of a list with more holes than this one trade in fifty is made up. */
const HOLES = 50;
const STARTS = 12;

export interface LeftOut {
  readonly coins: number;
  readonly trades: number;
  readonly dollars: Amount;
  /** All they traded in this time. */
  readonly ofDollars: Amount;
}
export interface Answer {
  readonly fromMs: number;
  readonly untilMs: number;
  readonly verdict: Verdict;
  readonly cannot: Cannot | null;
  /** In the order of `UNSURE`. */
  readonly unsure: readonly Unsure[];
  /** The follower, with everything counted. */
  readonly follower: Run;
  /**
   * From the worst to the best price each order can have got, and of the two sizes where nobody knows how much money the trader had. Where the exchange
   * may have closed everything, the least is nothing.
   */
  readonly between: { readonly least: Amount; readonly most: Amount };
  /** Positions whose size rests on a guess, and what would be left with the other one. Null: none does. */
  readonly guessed: { readonly positions: number; readonly otherLeft: Amount } | null;
  /** What the trader made in this time by the exchange's own record, as a part of what they had. Null: the record doesn't say. */
  readonly theyMade: Amount | null;
  /** Their record on the follower's money, down to what is left. `amount` adds up from `money + theirs` to `follower.left`. */
  readonly steps: readonly { readonly step: Step; readonly amount: Amount }[];
  /** What the trades that can be followed would have left without any of the steps. */
  readonly theirTrades: Amount;
  readonly delays: readonly { readonly delayMs: number; readonly left: Amount; readonly least: Amount }[];
  /** The same trader, joined on other days. Each ends at the same time. */
  readonly starts: readonly { readonly fromMs: number; readonly left: Amount; readonly least: Amount }[];
  /** Begun with this much, nine of ten of the trades that make a position larger lead to an order: tried with the same run. Null: no amount was found. */
  readonly enough: Amount | null;
  /** What nobody can follow here. */
  readonly leftOut: LeftOut;
  /** Of it, what the exchange has closed since. */
  readonly gone: LeftOut;
  /** Trades whose beginning doesn't fit the end of the one before: something between them is missing. */
  readonly holes: number;
  readonly heldAtStart: number;
  /** Fewer closed positions than `FEW_CLOSED`: a result, but no reason to believe in it. */
  readonly few: boolean;
}

/**
 * What they made as a part of what they had, one stretch of the exchange's record after the other. Money that came in counts as there from the
 * beginning of its stretch and money that left as there until the end, so neither makes a gain look larger. Nothing after `untilMs` counts, and of
 * the stretch in which the time begins only what belongs to it.
 *
 * Some take all their money out between two trades. What came and left again inside one stretch shows only in the list of moves, and where that
 * doesn't explain it either, a gain or a loss beside so little says nothing: then nobody knows, instead of a million percent.
 */
export function madeOf({ worth, moves }: Pick<Tape, 'worth' | 'moves'>, fromMs: number, untilMs: number): Amount | null {
  const inside = worth.filter(({ atMs }) => atMs > fromMs && atMs <= untilMs);
  const money = new TheirMoney(worth, moves);
  const isBefore = (worth[0]?.atMs ?? Infinity) <= fromMs;
  const points = isBefore ? [{ atMs: fromMs, worth: money.at(fromMs, 'least'), made: money.made(fromMs) }, ...inside] : inside;
  // The record may begin a little later than the time asked for, and end a little before. Far off it says nothing about it.
  const far = (untilMs - fromMs) / 10;
  const [first, last] = [points[0], points.at(-1)];
  if (points.length < 2 || !first || !last || first.atMs > fromMs + far || last.atMs < untilMs - far) return null;
  let grown = SCALE;
  for (const [at, now] of points.entries()) {
    const before = points[at - 1];
    if (!before) continue;
    const made = now.made - before.made;
    const moved = now.worth - before.worth - made;
    let told = ZERO;
    let had = before.worth + max(moved, ZERO);
    for (const move of moves)
      if (move.atMs > before.atMs && move.atMs <= now.atMs) {
        told += move.worth;
        had = max(had, before.worth + told);
      }
    const isTold = abs(moved - told) * HARDLY <= max(before.worth, now.worth);
    if (!isTold && abs(made) * 2n > had) return null;
    if (had <= ZERO) {
      if (made === ZERO) continue;
      return null;
    }
    grown = max(ZERO, mul(grown, SCALE + div(made, had, 'floor'), 'floor'));
  }
  return grown - SCALE;
}

/** Trades whose `before` isn't what the trade before them left. */
function holesOf({ coins }: Ready, fromMs: number): number {
  let holes = 0;
  for (const { fills } of coins.values())
    for (const [at, fill] of fills.entries()) {
      const before = fills[at - 1];
      if (before && fill.atMs >= fromMs && afterOf(before) !== fill.before) holes += 1;
    }
  return holes;
}

/** What the last trade left isn't what they hold now: later ones are missing. In dollars, as large as the difference was. Null: nothing is missing. */
function lostAtEnd({ coins, tape }: Ready): Amount | null {
  let lost: Amount | null = null;
  for (const { fills, heldNow } of coins.values()) {
    const last = fills.findLast(({ atMs }) => atMs <= tape.openAtMs);
    // One without any trade is held since before them, and nothing contradicts it.
    if (last && afterOf(last) !== heldNow) lost = (lost ?? ZERO) + mul(abs(afterOf(last) - heldNow), last.price, 'ceil');
  }
  return lost;
}

/** The money at which nine of ten trades reach the smallest order and a whole lot, by each of them alone. */
function enoughAlone({ fills, coins, theirMoney }: Ready, terms: Terms): Amount | null {
  const needs: Amount[] = [];
  for (const fill of fills) {
    if (fill.atMs < terms.fromMs || fill.atMs >= terms.untilMs || abs(afterOf(fill)) <= abs(fill.before)) continue;
    const had = theirMoney.at(fill.atMs);
    const lot = SCALE / 10n ** BigInt(coins.get(fill.coin)?.market.lotDecimals ?? 0);
    const least = div(terms.smallestOrder, fill.price, 'ceil');
    const lots = max(1n, (least + lot - 1n) / lot) * lot;
    const part = mul(fill.size, terms.share);
    if (had > ZERO && part > ZERO) needs.push(div(mul(lots, had, 'ceil'), part, 'ceil'));
  }
  needs.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return needs[Math.ceil((needs.length * 9) / 10) - 1] ?? null;
}
const AS_ASKED: Partial<Terms> = {};
const TEN = 10n * SCALE;
const upToTen = (value: Amount): Amount => ((value + TEN - 1n) / TEN) * TEN;
const ENOUGH_TRIES = 5;

const dollarsOf = (fills: Tape['fills']): Amount => fills.reduce((all, { size, price }) => all + mul(size, price), ZERO);

/** From when on it counts: a time that reaches further back than the trades known is cut to what is known. */
export const countedFrom = ({ knownFromMs }: Pick<Tape, 'knownFromMs'>, { fromMs, untilMs }: Pick<Terms, 'fromMs' | 'untilMs'>): number =>
  Math.min(Math.max(fromMs, Math.ceil((knownFromMs ?? 0) / HOUR_MS) * HOUR_MS), untilMs);

/**
 * Why there can be no answer, as far as their trades and their money alone settle it: no price and no payment changes it any more, so nobody has to
 * wait for those. Null: it isn't settled.
 */
export function settledBy({ fills, worth, knownFromMs }: Pick<Tape, 'fills' | 'worth' | 'knownFromMs'>, asked: Terms): Cannot | null {
  const { untilMs } = asked;
  const fromMs = countedFrom({ knownFromMs }, asked);
  // First of all: whoever trades so often that nothing whole is left has made trades, and "no trade" would be wrong.
  if (untilMs - fromMs < Math.min(LEAST_MS, untilMs - asked.fromMs)) return 'too_little_known';
  if (!fills.some(({ atMs }) => atMs >= fromMs && atMs < untilMs)) return 'no_trades';
  return worth.every((one) => one.worth <= ZERO) ? 'no_worth' : null;
}

/**
 * The whole answer for one trader and one set of terms. Terms that reach further back than the trades known are cut to what is known. It walks
 * through the time some sixty times, and `pause` is waited for between two of them, so a server can answer others meanwhile.
 */
export async function answer(
  tape: Tape,
  asked: Terms,
  {
    delaysMs,
    pause,
    isPartOnly = false,
  }: {
    readonly delaysMs: readonly number[];
    readonly pause?: () => Promise<void>;
    /** The same person trades with other accounts beside this one. */
    readonly isPartOnly?: boolean;
  },
): Promise<Answer> {
  const all = ready(tape);
  const terms: Terms = { ...asked, fromMs: countedFrom(tape, asked) };
  const { fromMs, untilMs, money } = terms;
  const go = async (counts: Counts, other: Partial<Terms> = AS_ASKED, theirs: MoneyAs = 'most'): Promise<Run> => {
    await pause?.();
    return run(all, { ...terms, ...other }, { counts, theirs });
  };
  const follower = await go(ALL);
  const ways = [follower];
  for (const price of ['bad', 'good'] as const) ways.push(await go({ ...ALL, price }));
  const isGuess = ways.some(({ guessed }) => guessed > 0);
  const otherSize = isGuess ? await go(ALL, AS_ASKED, 'least') : null;
  if (otherSize) {
    ways.push(otherSize);
    for (const price of ['bad', 'good'] as const) ways.push(await go({ ...ALL, price }, AS_ASKED, 'least'));
  }
  /** The least that can be left: every price at its worst, by both sizes, and nothing where the exchange can have closed everything. */
  const leastOf = async (likely: Run, other: Partial<Terms>): Promise<Amount> => {
    const tried = [likely];
    for (const theirs of isGuess ? (['most', 'least'] as const) : (['most'] as const))
      tried.push(await go({ ...ALL, price: 'bad' }, other, theirs));
    return tried.some(({ forcedPerhapsAtMs }) => forcedPerhapsAtMs !== null) ? ZERO : tried.map(({ left }) => left).reduce(min);
  };
  const forced = ways.some(({ forcedAtMs, forcedPerhapsAtMs }) => forcedAtMs !== null || forcedPerhapsAtMs !== null);
  const isForcedPerhaps = ways.some(({ forcedPerhapsAtMs }) => forcedPerhapsAtMs !== null);
  const between = {
    least: isForcedPerhaps ? ZERO : ways.map(({ left }) => left).reduce(min),
    most: ways.map(({ left }) => left).reduce(max),
  };

  let counts = THEIRS;
  const first = await go(counts);
  let left = first.left;
  const steps: { step: Step; amount: Amount }[] = [];
  for (const step of STEPS) {
    counts = { ...counts, ...WITH[step] };
    const now = (await go(counts)).left;
    const amount = now - left;
    left = now;
    steps.push({ step, amount });
  }

  const inTime = tape.fills.filter(({ atMs }) => atMs >= fromMs && atMs < untilMs);
  const other = inTime.filter(({ coin }) => !all.coins.has(coin));
  const followed = inTime.length - other.length;
  const holes = holesOf(all, fromMs);
  const priced = [...follower.pricedBy.values()].reduce((sum, n) => sum + n, 0);
  const unpriced = follower.pricedBy.get(0) ?? 0;
  const sumUp = (fills: Tape['fills']): LeftOut => ({
    coins: new Set(fills.map(({ coin }) => coin)).size,
    trades: fills.length,
    dollars: dollarsOf(fills),
    ofDollars: dollarsOf(inTime),
  });
  const gone = sumUp(other.filter(({ coin }) => tape.gone.has(coin)));
  const followable = dollarsOf(inTime.filter(({ coin }) => all.coins.has(coin)));
  const lost = lostAtEnd(all);
  const cannot: Cannot | null =
    settledBy(tape, asked) ??
    (holes * HOLES > followed || (lost !== null && lost * BigInt(PART) > all.theirMoney.at(untilMs))
      ? 'missing_trades'
      : gone.dollars * BigInt(PART) > gone.dollars + followable
        ? 'market_gone'
        : unpriced * PART > priced || follower.hoursUnpriced * PART > follower.hoursHeld
          ? 'no_prices'
          : follower.fundingUnknown * PART > follower.hoursHeld
            ? 'no_funding'
            : follower.orders === 0
              ? 'too_few_followed'
              : null);
  const reasons: Readonly<Record<Unsure, boolean>> = {
    forced,
    funding: tape.funding === null || follower.fundingUnknown > 0,
    market_gone: gone.trades > 0,
    missing_trades: holes > 0 || lost !== null,
    no_price: unpriced > 0,
    prices_end: follower.closedUnpriced > 0,
    other_accounts: isPartOnly,
  };
  const unsure = UNSURE.filter((why) => reasons[why]);
  const verdict = (): Verdict => {
    if (cannot) return 'cannot';
    if (between.least > money) return unsure.length > 0 ? 'unclear' : 'more';
    return between.most < money && !unsure.some((why) => BOTH_WAYS.has(why)) ? 'less' : 'unclear';
  };
  // Said only once the same run has really copied nine of ten with it. What waits until it is large enough, and what a limit stops, isn't copied.
  let enough: Amount | null = null;
  const alone = cannot === null ? enoughAlone(all, terms) : null;
  for (let [tried, next] = [0, alone]; next !== null && tried < ENOUGH_TRIES && enough === null; tried += 1) {
    const money = upToTen(next);
    const { grew } = await go(ALL, { money });
    if (grew.theirs > 0 && grew.copied * 10 >= grew.theirs * 9) enough = money;
    next = (money * 3n) / 2n;
  }
  const stretch = Math.floor((untilMs - fromMs) / HOUR_MS / (STARTS + 1)) * HOUR_MS;
  const delays: { delayMs: number; left: Amount; least: Amount }[] = [];
  for (const delayMs of delaysMs) {
    const likely = await go(ALL, { delayMs });
    delays.push({ delayMs, left: likely.left, least: await leastOf(likely, { delayMs }) });
  }
  const starts: { fromMs: number; left: Amount; least: Amount }[] = [];
  if (stretch >= DAY_MS)
    for (let n = 0; n < STARTS; n += 1) {
      const from = fromMs + n * stretch;
      const likely = await go(ALL, { fromMs: from });
      starts.push({ fromMs: from, left: likely.left, least: await leastOf(likely, { fromMs: from }) });
    }

  return {
    fromMs,
    untilMs,
    cannot,
    unsure,
    verdict: verdict(),
    follower,
    between,
    guessed: otherSize ? { positions: follower.guessed, otherLeft: otherSize.left } : null,
    theyMade: madeOf(tape, fromMs, untilMs),
    steps,
    theirTrades: first.left,
    delays,
    starts,
    enough,
    leftOut: sumUp(other),
    gone,
    holes: holes + (lost === null ? 0 : 1),
    heldAtStart: [...all.coins.values()].filter((coin) => heldAt(coin, fromMs) !== ZERO).length,
    few: follower.closed < FEW_CLOSED,
  };
}
