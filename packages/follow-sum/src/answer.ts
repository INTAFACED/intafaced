import { abs, div, max, min, mul, SCALE, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { afterOf, DAY_MS, heldAt, HOUR_MS, ready, run, type Ready, type Way } from './run.js';
import { Counted, HARDLY, type MoneyAs } from './their-money.js';
import { ALL, type Counts, type Fill, type Run, type Tape, type Terms } from './types.js';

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
  /** What they traded was on markets where nobody can follow them, but for a fiftieth of it at most. */
  'not_here',
] as const;
export type Cannot = (typeof CANNOT)[number];
/**
 * What a gain rests on. It is told only when each of them was established for this trader and this time (`establishedBy`), and whatever nobody could
 * establish is told as the reason why nobody can say for sure.
 */
export const UNSURE = [
  /** The exchange closed nothing by force, and can't have. */
  'forced',
  /** The price surely was at each stop that closed something, or never. */
  'stop',
  /** What each hour of holding cost. */
  'funding',
  /** No trade was on a market that the exchange has closed since, */
  'market_gone',
  /** and hardly any where nobody can follow here. */
  'left_out',
  /** All money stands behind every position. */
  'own_margin',
  'missing_trades',
  'no_price',
  'prices_end',
  /** Which money stood behind their futures, and how much it was at each trade. */
  'their_money',
  /** They have no other account there. */
  'other_accounts',
  /** Enough trades that it isn't luck. */
  'few_trades',
] as const;
export type Unsure = (typeof UNSURE)[number];
/**
 * A loss is told with these: the two ends count what they can have changed, or they say something about the trader and not about whoever followed.
 * Everything else that is missing can have been a gain as well, and then a loss isn't sure either.
 */
const LOSS_STANDS: ReadonlySet<Unsure> = new Set([
  'forced',
  'funding',
  'left_out',
  'own_margin',
  'their_money',
  'other_accounts',
  'few_trades',
]);
/** `more`: a gain, also with every price at its worst, and everything it rests on is established. `less`: a loss, also with every price at its best. */
export type Verdict = 'more' | 'less' | 'unclear' | 'cannot';

/** Below this nobody can tell a trader from a coin that was thrown a few times. */
export const FEW_CLOSED = 20;
const LEAST_MS = 14 * DAY_MS;
/**
 * Is more missing than a tenth of the money they had, or of the time, nobody can say. With less the answer still tells what the rest came to, and never that it is a sure gain.
 * All they traded is no measure: whoever turns their money over a hundred times has it all in one hundredth of that.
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
  /** The follower, with everything counted. Where more than one amount of money can have stood behind the trader's futures, it is copied by the smallest. */
  readonly follower: Run;
  /**
   * From the worst to the best that can have come: each order at the worst or the best price it can have got up to that delay, by each amount of money
   * the trader can have had, by both kinds of margin, with the most that an hour of unknown cost can have taken or brought, and where the loss limit
   * ended it with what one more hour can have taken. Where the exchange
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
  /** `least`: at worst for whoever comes at any moment up to that delay. `isGain`: a gain that rests on nothing unknown. */
  readonly delays: readonly { readonly delayMs: number; readonly left: Amount; readonly least: Amount; readonly isGain: boolean }[];
  /** With every order at the trader's own price: what nobody is quick enough for, and the one thing about it that needs no old price of a moment. */
  readonly atTheirs: AtTheirs;
  /** What a little later really cost, by the finest prices there are. Null: too few orders have any. */
  readonly later: Later | null;
  /** The same trader, joined on other days. Each ends at the same time. */
  readonly starts: readonly { readonly fromMs: number; readonly left: Amount; readonly least: Amount; readonly isGain: boolean }[];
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

export interface AtTheirs {
  readonly least: Amount;
  readonly most: Amount;
  /** By so many basis points each order may come in worse until nothing of the gain is left, `BEARS_MOST` at most. Null: there is no gain at the lower end. */
  readonly bearsBps: Amount | null;
}
/** What the prices of `orders` orders did between the trader's trade and the end of its bar, `seconds` later on average. */
export interface Later {
  readonly orders: number;
  /** The first of them. */
  readonly fromMs: number;
  readonly seconds: number;
  /** For each dollar of them, on average. Above zero: whoever comes then pays more or gets less than the trader. */
  readonly worseBps: Amount;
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
  const money = new Counted(worth, moves);
  const isBefore = (worth[0]?.atMs ?? Infinity) <= fromMs;
  const points = isBefore ? [{ atMs: fromMs, worth: max(ZERO, money.at(fromMs).least), made: money.made(fromMs) }, ...inside] : inside;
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

/** What is missing because `before` isn't what the trade before it left. `part`: of the money they had then. */
function holesOf({ coins, theirMoney }: Ready, fromMs: number): { readonly holes: number; readonly part: Amount } {
  let [holes, part] = [0, ZERO];
  for (const { fills } of coins.values())
    for (const [at, fill] of fills.entries()) {
      const before = fills[at - 1];
      if (!before || fill.atMs < fromMs || afterOf(before) === fill.before) continue;
      holes += 1;
      part += partOf(mul(abs(afterOf(before) - fill.before), fill.price, 'ceil'), theirMoney.at(fill.atMs));
    }
  return { holes, part };
}

/** What the last trade left isn't what they hold now: later ones are missing. The part of their money it was worth. Null: nothing is missing. */
function lostAtEnd({ coins, tape, theirMoney }: Ready): Amount | null {
  let lost: Amount | null = null;
  for (const { fills, heldNow } of coins.values()) {
    const last = fills.findLast(({ atMs }) => atMs <= tape.openAtMs);
    // One without any trade is held since before them, and nothing contradicts it.
    if (last && afterOf(last) !== heldNow)
      lost = (lost ?? ZERO) + partOf(mul(abs(afterOf(last) - heldNow), last.price, 'ceil'), theirMoney.at(last.atMs));
  }
  return lost;
}
/** Beside nothing everything is large. */
const partOf = (dollars: Amount, money: Amount): Amount => (money > ZERO ? div(dollars, money, 'ceil') : dollars === ZERO ? ZERO : SCALE);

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
const BPS = 10_000n;
/** Whoever bears more than this much worse prices bears any delay that is meant here. */
export const BEARS_MOST = 500n * SCALE;
/** So finely it is looked for, and with so many tries: what is left is nearly a straight line in it. */
const [BEARS_WITHIN, BEARS_TRIES] = [SCALE / 2n, 8];
/** Where nothing of the gain is left any more. `leftWith` tells the least that is left when every order comes in that much worse. */
async function bearsOf(
  money: Amount,
  now: { readonly least: Amount; readonly traded: Amount },
  leftWith: (bps: Amount) => Promise<Amount>,
) {
  if (now.least <= money || now.traded === ZERO) return null;
  let [still, gone]: [{ bps: Amount; left: Amount }, { bps: Amount; left: Amount } | null] = [{ bps: ZERO, left: now.least }, null];
  let next = div((now.least - money) * BPS, now.traded, 'floor');
  for (let tried = 0; tried < BEARS_TRIES; tried += 1) {
    if (still.bps >= BEARS_MOST) return BEARS_MOST;
    if (gone && gone.bps - still.bps <= BEARS_WITHIN) break;
    // Never at an end that is known already, or a line that bends leads nowhere.
    const step: Amount = gone ? (gone.bps - still.bps) / 16n : ZERO;
    const bps: Amount = min(BEARS_MOST, gone ? max(still.bps + step, min(gone.bps - step, next)) : max(next, still.bps + BEARS_WITHIN));
    const left = await leftWith(bps);
    if (left > money) still = { bps, left };
    else gone = { bps, left };
    next = gone
      ? still.bps + ((gone.bps - still.bps) * (still.left - money)) / (still.left - gone.left)
      : still.bps + div((still.left - money) * BPS, now.traded, 'floor');
  }
  return still.bps;
}

/** The finest prices: a minute for the last days, five for the weeks before. In a longer bar "a little later" could be anything. */
const LATER_MS = [60_000, 300_000] as const;
const LATER_ORDERS = 20;
/** Measured and not guessed: at the end of a bar its price is known. The finest bars are taken alone when they tell of enough orders. */
export function laterOf({ coins }: Pick<Ready, 'coins'>, orders: readonly Told[]): Later | null {
  for (const most of LATER_MS) {
    let [all, cost, seconds, count, fromMs] = [ZERO, ZERO, 0, 0, Number.POSITIVE_INFINITY];
    for (const { coin, side, dollars, price, atMs } of orders) {
      const bar = coins.get(coin)?.prices.barAt(atMs, most);
      if (!bar || price === ZERO) continue;
      const moved = side === 'buy' ? bar.close - price : price - bar.close;
      [all, cost] = [all + dollars, cost + (dollars * moved) / price];
      [seconds, count, fromMs] = [seconds + (bar.endMs - atMs) / 1_000, count + 1, Math.min(fromMs, atMs)];
    }
    if (count >= LATER_ORDERS && all > ZERO)
      return { orders: count, fromMs, seconds: Math.round(seconds / count), worseBps: (cost * BPS * SCALE) / all };
  }
  return null;
}
/** An order that answers a trade of theirs, at the price they had themselves. */
interface Told {
  readonly coin: string;
  readonly side: 'buy' | 'sell';
  readonly dollars: Amount;
  readonly price: Amount;
  readonly atMs: number;
}

const AS_ASKED: Partial<Terms> = {};
const TEN = 10n * SCALE;
const upToTen = (value: Amount): Amount => ((value + TEN - 1n) / TEN) * TEN;
const ENOUGH_TRIES = 5;
/** The days on which somebody could have begun, evenly over the time. */
function startsOf({ fromMs, untilMs }: Pick<Terms, 'fromMs' | 'untilMs'>): readonly number[] {
  const stretch = Math.floor((untilMs - fromMs) / HOUR_MS / (STARTS + 1)) * HOUR_MS;
  return stretch < DAY_MS ? [] : Array.from({ length: STARTS }, (_, n) => fromMs + n * stretch);
}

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
 * Both amounts of money that can have stood behind their trades are followed. Where only one of them more than doubles the follower's, and leaves twice
 * as much as the other, that end is a guess and the one figure anybody would remember. The same goes for a range that begins with a loss and ends at ten
 * times as much: with their size a guess, stops and margin make it wider still. So it is no answer at all.
 */
export function restsOnAGuess(of: Readonly<Record<'money' | 'left' | 'otherLeft' | 'least' | 'most', Amount>>): boolean {
  const [lesser, larger] = [min(of.left, of.otherLeft), max(of.left, of.otherLeft)];
  const isWild = of.least < of.money && of.most > 2n * of.money && of.most > 10n * of.least;
  return isWild || (larger > 2n * of.money && larger > 2n * lesser);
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
    isWhole = false,
  }: {
    readonly delaysMs: readonly number[];
    readonly pause?: () => Promise<void>;
    /** The person has no other account there. Left out: nobody looked. */
    readonly isWhole?: boolean;
  },
): Promise<Answer> {
  const all = ready(tape);
  const terms: Terms = { ...asked, fromMs: countedFrom(tape, asked) };
  const { fromMs, untilMs, money } = terms;
  const go = async (counts: Counts, other: Partial<Terms> = AS_ASKED, way: Omit<Way, 'counts'> = {}): Promise<Run> => {
    await pause?.();
    return run(all, { ...terms, ...other }, { counts, ...way });
  };

  const inTime = tape.fills.filter(({ atMs }) => atMs >= fromMs && atMs < untilMs);
  const other = inTime.filter(({ coin }) => !all.coins.has(coin));
  const isGone = ({ coin }: Fill): boolean => tape.gone.has(coin);
  const partOfTheirs = (fills: Tape['fills']): Amount =>
    fills.reduce((sum, { size, price, atMs }) => sum + partOf(mul(size, price), all.theirMoney.at(atMs)), ZERO);
  const [goneIs, elseIs] = [partOfTheirs(other.filter(isGone)), partOfTheirs(other.filter((fill) => !isGone(fill)))];
  const { holes, part: holesAre } = holesOf(all, fromMs);
  const lost = lostAtEnd(all);
  /** Not known to share is not shared. */
  const isOwn = (coin: string): boolean => all.coins.has(coin) && all.coins.get(coin)?.market.margin !== 'shared';
  const unpricedOf = ({ pricedBy }: Run): number => pricedBy.get(0) ?? 0;
  /** The one place that says what a gain rests on. True: that was established for every one of these ways to follow. */
  const establishedBy = (ways: readonly Run[], sinceMs: number): Readonly<Record<Unsure, boolean>> => ({
    forced: ways.every((way) => way.forcedAtMs === null && way.forcedPerhapsAtMs === null && way.endedAloneAtMs === null),
    stop: ways.every(({ stoppedPerhaps }) => stoppedPerhaps === 0),
    funding: tape.funding !== null && ways.every(({ fundingUnknown }) => fundingUnknown === 0),
    market_gone: goneIs === ZERO,
    left_out: elseIs * HARDLY <= SCALE,
    own_margin: inTime.every(({ coin, atMs }) => atMs < sinceMs || !isOwn(coin)),
    missing_trades: holes === 0 && lost === null,
    no_price: ways.every((way) => unpricedOf(way) === 0 && way.hoursUnpriced === 0),
    prices_end: ways.every(({ closedUnpriced }) => closedUnpriced === 0),
    their_money: ways.every(({ guessed }) => guessed === 0),
    other_accounts: isWhole,
    // How many days of it somebody saw changes nothing about whether the trader was lucky.
    few_trades: follower.closed >= FEW_CLOSED,
  });
  const isEarned = (ways: readonly Run[], least: Amount, sinceMs: number): boolean =>
    least > money && UNSURE.every((what) => establishedBy(ways, sinceMs)[what]);

  const margins = inTime.some(({ coin }) => isOwn(coin)) ? [false, true] : [false];
  const sizesOf = (likely: Run): readonly MoneyAs[] => (likely.guessed > 0 ? ['least', 'most'] : ['least']);
  /** Where the stops left room for hardly the smallest order, it can have been sent or not. */
  const aSmallOne = ({ cutByStops }: Run): Amount => (cutByStops > 0 && terms.stop ? mul(terms.smallestOrder, terms.stop, 'ceil') : ZERO);
  const leastLeft = (way: Run): Amount =>
    way.forcedPerhapsAtMs === null ? max(ZERO, way.left - way.fundingAtMost - way.hourAfterStop.took - aSmallOne(way)) : ZERO;
  const mostLeft = (way: Run): Amount => way.left + way.fundingAtMost + way.hourAfterStop.brought + aSmallOne(way);
  /** Where nobody knows whether the price was at a stop, it counts both ways, and an order that the stops left no room for is a little smaller or larger. */
  const byStops = async (again: (way: Pick<Way, 'isMet' | 'room'>) => Promise<Run>, isMet: boolean): Promise<readonly Run[]> => {
    const all: Run[] = [];
    for (const met of [isMet, !isMet]) {
      const way = await again({ isMet: met });
      all.push(way);
      if (way.cutByStops > 0) for (const room of ['least', 'most'] as const) all.push(await again({ isMet: met, room }));
      if (way.stoppedPerhaps === 0) break;
    }
    return all;
  };
  /** Every price at its worst, by each size and both kinds of margin. */
  const worstOf = async (likely: Run, other: Partial<Terms>): Promise<readonly Run[]> => {
    const ways = [likely];
    for (const theirs of sizesOf(likely))
      for (const isAlone of margins) {
        ways.push(...(await byStops((way) => go({ ...ALL, price: 'bad' }, other, { theirs, isAlone, ...way }), true)));
      }
    return ways;
  };

  /** The other end: every price as it most likely was, and at its best. */
  const bestOf = async (likely: Run, other: Partial<Terms>): Promise<readonly Run[]> => {
    const ways: Run[] = [];
    for (const theirs of sizesOf(likely))
      for (const isAlone of margins)
        for (const price of ['likely', 'good'] as const)
          ways.push(...(await byStops((way) => go({ ...ALL, price }, other, { theirs, isAlone, ...way }), false)));
    return ways;
  };

  const follower = await go(ALL);
  const otherSize = follower.guessed > 0 ? await go(ALL, AS_ASKED, { theirs: 'most' }) : null;
  /**
   * Whoever comes later can still be luckier: a price that got worse makes a losing trade too small to be sent, and a payment of the next full hour
   * may be in their favour. But no delay is kept to the second. So "at worst" means at any moment up to it, and a longer one can only add to that.
   */
  const reached: Run[] = [];
  let ways: readonly Run[] = [];
  const delays: { delayMs: number; left: Amount; least: Amount; isGain: boolean }[] = [];
  for (const delayMs of [...new Set([...delaysMs, terms.delayMs])].sort((a, b) => a - b)) {
    const isAsked = delayMs === terms.delayMs;
    const likely = isAsked ? follower : await go(ALL, { delayMs });
    reached.push(...(await worstOf(likely, { delayMs })));
    if (isAsked) {
      reached.push(...(await bestOf(follower, AS_ASKED)));
      if (otherSize) reached.push(await go(ALL, AS_ASKED, { theirs: 'middle' }));
      ways = [...reached];
    }
    if (!delaysMs.includes(delayMs)) continue;
    const least = reached.map(leastLeft).reduce(min);
    delays.push({ delayMs, left: likely.left, least, isGain: isEarned(reached, least, fromMs) });
  }
  const between = { least: ways.map(leastLeft).reduce(min), most: ways.map(mostLeft).reduce(max) };

  const atOnce = { delayMs: 0 };
  const told: Told[] = [];
  const known = new Map(all.fills.map((fill) => [fill.id, fill]));
  const same = await go(ALL, atOnce, {
    tell: ({ coin, side, size, fillId }) => {
      const like = fillId === null ? undefined : known.get(fillId);
      if (like) told.push({ coin, side, dollars: mul(size, like.price), price: like.price, atMs: like.atMs });
    },
  });
  const waysAt = [...(await worstOf(same, atOnce)), ...(await bestOf(same, atOnce))];
  const leastAt = waysAt.map(leastLeft).reduce(min);
  const atTheirs: AtTheirs = {
    least: leastAt,
    most: waysAt.map(mostLeft).reduce(max),
    bearsBps: await bearsOf(money, { least: leastAt, traded: same.traded }, async (worseBps) => {
      const other = { ...atOnce, worseBps };
      return (await worstOf(await go(ALL, other), other)).map(leastLeft).reduce(min);
    }),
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

  const priced = [...follower.pricedBy.values()].reduce((sum, n) => sum + n, 0);
  const sumUp = (fills: Tape['fills']): LeftOut => ({
    coins: new Set(fills.map(({ coin }) => coin)).size,
    trades: fills.length,
    dollars: dollarsOf(fills),
    ofDollars: dollarsOf(inTime),
  });
  const isMuch = (part: Amount): boolean => part * BigInt(PART) > SCALE;
  const isAnySize = otherSize !== null && restsOnAGuess({ money, left: follower.left, otherLeft: otherSize.left, ...between });
  const cannot: Cannot | null =
    settledBy(tape, asked) ??
    (holes * HOLES > inTime.length - other.length || isMuch(holesAre) || (lost !== null && isMuch(lost))
      ? 'missing_trades'
      : isMuch(goneIs)
        ? 'market_gone'
        : unpricedOf(follower) * PART > priced || follower.hoursUnpriced * PART > follower.hoursHeld
          ? 'no_prices'
          : follower.fundingUnknown * PART > follower.hoursHeld
            ? 'no_funding'
            : follower.orders === 0
              ? dollarsOf(other.filter((fill) => !isGone(fill))) * HARDLY >= dollarsOf(inTime) * (HARDLY - 1n)
                ? 'not_here'
                : 'too_few_followed'
              : isAnySize
                ? 'no_worth'
                : null);
  const established = establishedBy(ways, fromMs);
  const unsure = UNSURE.filter((what) => !established[what]);
  const isLoss = between.most < money && unsure.every((what) => LOSS_STANDS.has(what));
  const verdict: Verdict = cannot ? 'cannot' : isEarned(ways, between.least, fromMs) ? 'more' : isLoss ? 'less' : 'unclear';
  // Said only once the same run has really copied nine of ten with it. What waits until it is large enough, and what a limit stops, isn't copied.
  let enough: Amount | null = null;
  const alone = cannot === null ? enoughAlone(all, terms) : null;
  for (let [tried, next] = [0, alone]; next !== null && tried < ENOUGH_TRIES && enough === null; tried += 1) {
    const money = upToTen(next);
    const { grew } = await go(ALL, { money });
    if (grew.theirs > 0 && grew.copied * 10 >= grew.theirs * 9) enough = money;
    next = (money * 3n) / 2n;
  }
  // The first of them is the answer itself.
  const starts: { fromMs: number; left: Amount; least: Amount; isGain: boolean }[] = [];
  for (const from of startsOf(terms)) {
    const likely = from === fromMs ? follower : await go(ALL, { fromMs: from });
    const tried = from === fromMs ? ways : await worstOf(likely, { fromMs: from });
    const least = tried.map(leastLeft).reduce(min);
    starts.push({ fromMs: from, left: likely.left, least, isGain: isEarned(tried, least, from) });
  }

  return {
    fromMs,
    untilMs,
    cannot,
    unsure,
    verdict,
    follower,
    between,
    guessed: otherSize ? { positions: follower.guessed, otherLeft: otherSize.left } : null,
    theyMade: madeOf(tape, fromMs, untilMs),
    steps,
    theirTrades: first.left,
    delays,
    atTheirs,
    later: laterOf(all, told),
    starts,
    enough,
    leftOut: sumUp(other),
    gone: sumUp(other.filter(isGone)),
    holes: holes + (lost === null ? 0 : 1),
    heldAtStart: [...all.coins.values()].filter((coin) => heldAt(coin, fromMs) !== ZERO).length,
    few: follower.closed < FEW_CLOSED,
  };
}

/**
 * On which days what holding cost can't be told by the trader's own payments: a line is missing, or one line tells of a whole day on which the
 * follower's part of the trader's size wasn't the same all the time. The exchange's rate of each hour tells it, and it is asked for only where a run needs it.
 */
export async function untoldDays(
  tape: Tape,
  asked: Terms,
  { delaysMs, pause }: { readonly delaysMs: readonly number[]; readonly pause?: () => Promise<void> },
): Promise<Run['untold']> {
  const all = ready(tape);
  const terms: Terms = { ...asked, fromMs: countedFrom(tape, asked) };
  const found = new Map<string, Run['untold'][number]>();
  const isAnyOwn = tape.fills.some(({ coin }) => all.coins.has(coin) && all.coins.get(coin)?.market.margin !== 'shared');
  /** By each size and both kinds of margin, as `answer` walks them. */
  const look = async (other: Partial<Terms>, counts: Counts): Promise<void> => {
    for (const isAlone of isAnyOwn ? [false, true] : [false])
      for (const theirs of ['least', 'most'] as const) {
        await pause?.();
        const walk = (way: Way): Run => {
          const got = run(all, { ...terms, ...other }, { counts, theirs, isAlone, ...way });
          for (const day of got.untold) {
            const key = `${day.coin} ${day.dayMs}`;
            if (day.hours > (found.get(key)?.hours ?? 0)) found.set(key, day);
          }
          return got;
        };
        const { guessed, stoppedPerhaps } = walk({});
        if (stoppedPerhaps > 0) walk({ isMet: counts.price !== 'bad' });
        if (guessed === 0) break;
      }
  };
  for (const delayMs of new Set([terms.delayMs, ...delaysMs])) await look({ delayMs }, { ...ALL, price: 'bad' });
  await look(AS_ASKED, { ...ALL, price: 'good' });
  for (const fromMs of startsOf(terms)) await look({ fromMs }, { ...ALL, price: 'bad' });
  await look(AS_ASKED, THEIRS);
  return [...found.values()].sort((a, b) => (a.coin === b.coin ? a.dayMs - b.dayMs : a.coin < b.coin ? -1 : 1));
}
