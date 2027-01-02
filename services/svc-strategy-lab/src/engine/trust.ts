import { formatAmount, mul, parseAmount, type Amount } from '@intafaced/money-math';
import type { Check, Trust, Verdict } from '@intafaced/strategy-lab-contract';
import { approx, need, short, iso, type Candle } from '../fx.js';
import { notLuck, shapeOf, type Shape } from './luck.js';
import type { Luck, NoLuck } from './chance.js';
import type { PeekResult } from './peek.js';
import type { Costs, EngineResult } from './run.js';

const DAY = 86_400_000;
export const ENOUGH_TRADES = 30;
export const SURE = 0.95;
/** The same bar for the versions that began at random moments. */
const MOST_LUCKY = 5;
/**
 * External, not prices of ours: what the venue's published schedule takes from an order that takes. The standard, and the least anybody
 * pays: 2.4 at its highest volume, less 40% for the most staking.
 */
export const PUBLISHED_FEE_BPS = parseAmount('4.5');
export const LOWEST_FEE_BPS = parseAmount('1.44');
/** Our own judgement. Less than this for half the spread and the slippage together is as good as nothing. */
const LEAST_CROSSING_BPS = parseAmount('0.5');
/** The same for the time an order takes to arrive. */
const FASTEST_MS = 200;
/** What the doubled costs count with at least, before they are doubled. The venue's price step alone is up to 1 bps. */
export const LEAST_SPREAD_BPS = parseAmount('1');
export const LEAST_SLIPPAGE_BPS = parseAmount('1');
export const LEAST_DELAY_MS = 1_000;
/** More price levels or more numbers than this look like prices learned by heart. */
const MOST_LEVELS = 5;
const MOST_NUMBERS = 40;

const NO_LUCK: Record<Exclude<NoLuck, 'trades'>, string> = {
  alike: 'It was in the market nearly all the time, so nobody can tell whether it chose its moments well or was only lucky.',
  money: 'At random moments the same trades lost too much to go on, so there is nothing to compare its moments with.',
};

/** What one test found. Stored with it; the judgement is made when it is read, because later tries change it. */
export interface Facts {
  readonly weekend?: string | null;
  readonly kind: 'try' | 'final';
  readonly start: string;
  readonly net: string;
  readonly trades: number;
  readonly same: boolean;
  readonly cuts: number;
  readonly caughtAt: string | null;
  readonly shape: Shape | null;
  readonly netAtDoubleCosts: string;
  readonly bestTrade: string;
  /** With every length 20% shorter and longer. null: there are no lengths to move, or it is code. */
  readonly netOfNeighbours: readonly string[] | null;
  /** With every candle moved a little, each by its own chance amount. */
  readonly netOfNudged: readonly string[];
  readonly code: boolean;
  readonly datesInCode: readonly string[];
  /** Places in rules where a price is compared with a fixed number, and different numbers in all. */
  readonly priceLevels: number;
  readonly numbers: number;
  readonly costs: { readonly venueFeeBps: string; readonly spreadBps: string; readonly slippageBps: string; readonly delayMs: number };
  /** What the average position would have made if it had simply been held the whole time, before costs. */
  readonly held: string;
  readonly days: number;
  /** Shares, for a sentence. */
  readonly coinMoved: number;
  readonly crowdedEntries: number;
  readonly hoursWithoutFunding: number;
  /** When a position was closed because holding it had eaten the money behind it. Not there: from before this was kept. */
  readonly ranOutAt?: string | null;
  /** Of 100 versions that began at random moments, how many did at least as well, or why nobody can say (src/engine/chance.ts). */
  readonly luckIn100: number | null;
  readonly noLuck: NoLuck | null;
}

/** A share of an order's worth, for a person: 4.5 basis points are "0.045%". */
const inPercent = (bps: Amount): string => `${formatAmount(bps / 100n)}%`;

/** What was given lower than anybody really pays, each in words. With any of it a test may be made, but its result is not one "after costs". */
export function belowReal(costs: Facts['costs']): string[] {
  const [fee, spread, slippage] = [parseAmount(costs.venueFeeBps), parseAmount(costs.spreadBps), parseAmount(costs.slippageBps)];
  return [
    ...(fee < LOWEST_FEE_BPS ? [`a trading fee of ${inPercent(fee)}, and nobody pays less than ${inPercent(LOWEST_FEE_BPS)}`] : []),
    ...(spread / 2n + slippage < LEAST_CROSSING_BPS
      ? [
          `${inPercent(spread)} between the buying and the selling price and ${inPercent(slippage)} for a worse price, which is next to nothing`,
        ]
      : []),
    ...(costs.delayMs < FASTEST_MS ? [`orders that arrive after ${costs.delayMs / 1_000} seconds, and real ones take longer`] : []),
  ];
}

/** Return per candle, from the money at each close. For statistics only. From nothing or less there is no return. */
export function returnsOf(start: Amount, closes: readonly Amount[]): number[] {
  let before = approx(start);
  return closes.map((money) => {
    const now = approx(money);
    const r = before > 0 ? now / before - 1 : 0;
    before = now;
    return r;
  });
}

export function factsOf(e: {
  readonly weekend?: string | null;
  readonly kind: 'try' | 'final';
  readonly start: Amount;
  readonly bars: readonly Candle[];
  readonly spanMs: number;
  readonly tradeFrom: number;
  readonly result: EngineResult;
  readonly same: boolean;
  readonly peek: PeekResult;
  readonly doubleCosts: EngineResult;
  readonly neighbours: readonly EngineResult[] | null;
  readonly nudged: readonly EngineResult[];
  readonly code: boolean;
  readonly datesInCode: readonly string[];
  readonly priceLevels: number;
  readonly numbers: number;
  readonly costs: Costs;
  readonly luck: Luck;
}): Facts {
  const { result, start } = e;
  const [first, last] = [need(e.bars[e.tradeFrom]), need(e.bars[e.bars.length - 1])];
  const volumes = new Map(e.bars.map((b) => [b.t, b.v]));
  const onePercent = parseAmount('0.01');
  const [begin, finish] = [first.t, last.t + e.spanMs];
  // Statistics, not money: ordinary numbers are fine.
  const coinTime = result.trades.reduce((s, t) => {
    const until = t.exit === null || t.exitKind === 'end' ? finish : t.exit.at;
    return s + (t.long ? 1 : -1) * approx(t.entry.size) * (until - t.entry.at);
  }, 0);
  return {
    ...(e.weekend ? { weekend: e.weekend } : {}),
    kind: e.kind,
    start: formatAmount(start),
    net: formatAmount(result.end - start),
    trades: result.trades.length,
    same: e.same,
    cuts: e.peek.cuts,
    caughtAt: e.peek.caughtAt === null ? null : iso(e.peek.caughtAt),
    shape: shapeOf(
      returnsOf(
        start,
        result.equity.map((p) => p.money),
      ),
    ),
    netAtDoubleCosts: formatAmount(e.doubleCosts.end - start),
    bestTrade: formatAmount(result.trades.reduce((m, t) => (t.net > m ? t.net : m), 0n)),
    netOfNeighbours: e.neighbours === null ? null : e.neighbours.map((r) => formatAmount(r.end - start)),
    netOfNudged: e.nudged.map((r) => formatAmount(r.end - start)),
    code: e.code,
    datesInCode: e.datesInCode.slice(0, 5),
    priceLevels: e.priceLevels,
    numbers: e.numbers,
    costs: {
      venueFeeBps: formatAmount(e.costs.venueFeeBps),
      spreadBps: formatAmount(e.costs.spreadBps),
      slippageBps: formatAmount(e.costs.slippageBps),
      delayMs: e.costs.delayMs,
    },
    held: ((coinTime / (finish - begin)) * (approx(last.c) - approx(first.o))).toFixed(8),
    days: ((e.bars.length - e.tradeFrom) * e.spanMs) / DAY,
    coinMoved: approx(last.c) / approx(first.o) - 1,
    crowdedEntries: result.trades.filter((t) => t.entry.size > mul(volumes.get(t.entry.at) ?? 0n, onePercent)).length,
    hoursWithoutFunding: result.hoursWithoutFunding,
    ranOutAt: result.ranOutAt === null ? null : iso(result.ranOutAt),
    luckIn100: e.luck.asGood,
    noLuck: e.luck.why,
  };
}

/** For sentences: two digits after the point, and more where two would say 0 of something that is not 0. */
export function shown(value: Amount): string {
  let places = 2;
  while (value !== 0n && places < 18 && short(value, places) === '0') places += 1;
  return short(value, places);
}
/** "$28.80", never "$28.8", and "$1,537.91". What is far under a cent keeps its first digits. */
export const dollars = (x: Amount): string => {
  const said = shown(x < 0n ? -x : x);
  return `${x < 0n ? '-' : ''}$${said.replace(/\B(?<!\.\d*)(?=(\d{3})+(\.|$))/g, ',')}`;
};
const made = (x: Amount): string => (x < 0n ? `lost ${dollars(-x)}` : x === 0n ? 'made nothing' : `made ${dollars(x)}`);
/** Beside a result that is no gain: there is nothing that luck could explain. */
export const noGain = (x: Amount): string => `It ${made(x)}, so there is no gain here that luck could have made.`;
const percent = (share: number): string => `${shown(parseAmount((100 * share).toFixed(6)))}%`;

/** Everything an account has done that a result has to be judged against. */
export interface Tried {
  /** On this market up to now, with what it says it tried elsewhere. */
  readonly tries: number;
  /** What each of those tries showed, in the order they ended: its Sharpe ratio for one day, because tries can have candles of any length. */
  readonly sharpes: readonly number[];
  /** Held-back periods opened, on all markets together. */
  readonly finals: number;
}

/** The chance that a result is more than the luck of the best of `tries`. null: there is too little to tell. */
export const sureOf = ({ shape, days }: Pick<Facts, 'shape' | 'days'>, tries: number, sharpes: readonly number[]): number | null =>
  shape === null
    ? null
    : notLuck(
        shape,
        tries,
        sharpes.map((s) => s * Math.sqrt(days / shape.count)),
      );

/**
 * Why no days are left on which the idea of a try could be checked once more. `lost`: another idea was tested on the days it kept back. `none`: it
 * never kept any. However good such a result looks, it never reads like one that can still be checked, or was.
 */
export type NoUnseen = 'lost' | 'none';
const NO_UNSEEN: Record<NoUnseen, string> = {
  lost: 'You tested another idea on the days that were set aside for this one. So nobody can check any more whether it works on days you had not seen.',
  none: 'No days were set aside for this one. So nobody can check whether it works on days you had not seen.',
};

/** How far to trust a test. */
export function judge(f: Facts, { tries, sharpes, finals }: Tried, noUnseen: NoUnseen | null = null): Trust {
  const [start, net, best] = [parseAmount(f.start), parseAmount(f.net), parseAmount(f.bestTrade)];
  const checks: Check[] = [];
  const add = (name: string, state: Check['state'], says: string): void => void checks.push({ name, state, says });

  add(
    'no_looking_ahead',
    f.caughtAt !== null ? 'bad' : f.cuts === 0 ? 'not_known' : 'good',
    f.caughtAt !== null
      ? `Changing the prices after ${f.caughtAt} changed what it did before. It knew the future, so this result is worth nothing.`
      : f.cuts === 0
        ? 'There was no moment at which to check whether it looks ahead.'
        : `At ${f.cuts} moments we swapped all later prices for false ones. It did the same up to then, so it did not look ahead.`,
  );
  add(
    'repeatable',
    f.same ? 'good' : 'bad',
    f.same ? 'Played twice, it did exactly the same.' : 'Played twice, it did different things, so no result of it means anything.',
  );
  const trades = `${f.trades} trade${f.trades === 1 ? '' : 's'}.`;
  add(
    'enough_trades',
    f.trades >= 100 ? 'good' : f.trades >= ENOUGH_TRADES ? 'watch' : 'bad',
    f.trades >= 100
      ? `${trades} That is enough to tell something from.`
      : f.trades >= ENOUGH_TRADES
        ? `${trades} That is enough to say a little. 100 or more say a lot more.`
        : `${trades} That is too few to tell skill from luck. It takes ${ENOUGH_TRADES} at least, and 100 are better.`,
  );

  // No try has seen the held-back days, so there only the opened held-back periods count. Those are chances to be lucky too.
  const chances = f.kind === 'final' ? Math.max(1, finals) : tries;
  const sure = sureOf(f, chances, f.kind === 'final' ? [] : sharpes);
  const tried =
    f.kind === 'final'
      ? `You have opened ${chances} final check${chances === 1 ? '' : 's'} on all coins together.`
      : `You have tried ${tries === 1 ? 'once' : `${tries} times`} on this coin.`;
  if (sure === null) add('tries', 'not_known', `${tried} There is too little here to compare with luck.`);
  // "That could easily be luck" beside a loss is nonsense.
  else if (net <= 0n) add('tries', 'bad', `${tried} ${noGain(net)}`);
  // A few lucky trades look better than nearly every worthless idea, and that would be read as praise.
  else if (f.trades < ENOUGH_TRADES) add('tries', 'not_known', `${tried} There are too few trades to compare with luck.`);
  else {
    const worse = Math.floor(sure * 100);
    add(
      'tries',
      sure >= SURE ? 'good' : 'bad',
      `${tried} ${chances === 1 ? `${worse} of 100 worthless ideas would have looked worse.` : `Of 100 people who try ${chances} worthless ideas each, ${worse} would have a best one that looks worse.`} ${sure >= SURE ? 'Luck alone hardly does that.' : `That could easily be luck; we ask for ${SURE * 100}.`}`,
    );
  }

  if (f.luckIn100 !== null) {
    const lucky = f.luckIn100 > MOST_LUCKY;
    add(
      'random_moments',
      lucky ? 'bad' : 'good',
      `We made the same trades 100 times at random moments, and ${f.luckIn100} of them did at least as well. ${
        net <= 0n
          ? lucky
            ? 'So its moments were no better than chance.'
            : 'So its moments were better than chance, but not good enough to make money.'
          : lucky
            ? `So its moments could easily be luck; we ask for ${MOST_LUCKY} at most.`
            : 'So it did choose its moments well.'
      }`,
    );
  } else if (f.noLuck === 'alike' || f.noLuck === 'money') add('random_moments', 'not_known', NO_LUCK[f.noLuck]);

  const fee = parseAmount(f.costs.venueFeeBps);
  const tooLow = belowReal(f.costs);
  if (tooLow.length > 0)
    add(
      'costs',
      'bad',
      `You counted with ${tooLow.join('; and with ')}. Every real order costs more, so this result is better than the truth.`,
    );
  else if (fee < PUBLISHED_FEE_BPS)
    add(
      'costs',
      'watch',
      `You counted with a trading fee of ${inPercent(fee)}. Most people pay ${inPercent(PUBLISHED_FEE_BPS)}, and then less is left.`,
    );

  // Said only of what made money: a loss has nothing left to lose by it.
  const so = (isBad: boolean, why: string): string => (net > 0n && isBad ? ` ${why}` : '');
  const doubled = parseAmount(f.netAtDoubleCosts);
  add(
    'double_costs',
    doubled <= 0n ? 'bad' : 'good',
    `If all of it cost twice as much, it would have ${made(doubled)}. As it is, it ${made(net)}.${so(doubled <= 0n, 'So a little more cost takes all of it.')}`,
  );
  add(
    'one_trade',
    net > 0n && net - best <= 0n ? 'bad' : 'good',
    best > 0n
      ? `Without its best trade, which made ${dollars(best)}, it would have ${made(net - best)}.${so(net - best <= 0n, 'So one trade made the whole result.')}`
      : 'None of its trades made money.',
  );
  if (f.netOfNeighbours === null) {
    add(
      'small_changes',
      f.code ? 'not_known' : 'good',
      f.code
        ? 'We cannot tell which numbers in your code are lengths, so we did not try it with slightly different ones.'
        : 'It holds no lengths that could be a little different.',
    );
  } else {
    const ends = f.netOfNeighbours.map(parseAmount);
    const isBad = ends.some((x) => x <= 0n);
    add(
      'small_changes',
      isBad ? 'bad' : 'good',
      `With all its lengths a fifth shorter it would have ${ends.map(made).join(', and a fifth longer ')}.${so(isBad, 'So it works only with these very numbers, and that is mostly luck.')}`,
    );
  }
  const nudged = f.netOfNudged.map(parseAmount);
  if (nudged.length === 0) add('other_prices', 'not_known', 'We did not try it with prices that are a little different.');
  else {
    const isBad = nudged.some((x) => x <= 0n);
    add(
      'other_prices',
      isBad ? 'bad' : 'good',
      `We moved every price a tiny bit, twice. It would have ${nudged.map(made).join(', and ')}.${so(isBad, 'So a small difference in prices takes all of it.')}`,
    );
  }
  add(
    'length',
    f.days >= 365 ? 'good' : 'watch',
    `${f.days < 10 ? f.days.toFixed(1) : Math.floor(f.days)} days. ${f.days >= 365 ? 'That is long enough to have seen good and bad times.' : 'A market can do one thing for that long and then another.'}`,
  );
  const own = approx(net) / approx(start);
  const went = (share: number): string => (share < 0 ? `lost ${percent(-share)}` : `gained ${percent(share)}`);
  add(
    'against_the_coin',
    own > f.coinMoved ? 'good' : 'watch',
    `The coin itself ${went(f.coinMoved)} in that time, and the money here ${went(own)}.`,
  );
  const held = parseAmount(f.held);
  add(
    'against_holding',
    held > 0n && net <= held ? 'bad' : 'good',
    held > 0n
      ? `Just holding as much all the time would have made ${dollars(held)} before costs. ${net <= held ? 'So all its buying and selling added nothing.' : `It made ${dollars(net)}.`}`
      : `Just holding as much all the time would have ${made(held)}.`,
  );
  add(
    'size_against_the_market',
    2 * f.crowdedEntries > f.trades ? 'bad' : f.crowdedEntries > 0 ? 'watch' : 'good',
    f.crowdedEntries > 0
      ? `${f.crowdedEntries} of its orders were more than a hundredth of all that was traded in that time. A real order that large gets a worse price than we counted with.`
      : 'Its orders were small beside all that was traded, so they would hardly have moved the price.',
  );
  if (typeof f.ranOutAt === 'string') {
    add(
      'money_ran_out',
      'bad',
      `On ${f.ranOutAt.slice(0, 10)} holding had cost so much that hardly any money was left behind what it held. An exchange closes it then, so we did too.`,
    );
  }
  if (f.hoursWithoutFunding > 0) {
    add(
      'funding',
      'not_known',
      `For ${f.hoursWithoutFunding} hours the exchange does not say what holding cost. That is missing in the result.`,
    );
  }
  if (f.datesInCode.length > 0) {
    add(
      'dates_in_the_code',
      'watch',
      `Your code names dates or times (${f.datesInCode.slice(0, 3).join(', ')}). Whoever knows what happened on a day looks ahead too, and we cannot see that.`,
    );
  }

  if (f.priceLevels > MOST_LEVELS || f.numbers > MOST_NUMBERS) {
    add(
      'learned_by_heart',
      'bad',
      `It holds ${f.numbers} different numbers${f.priceLevels > 0 ? ` and compares the price with ${f.priceLevels} fixed ones` : ''}. That many can simply be old prices written down, and those do not come back.`,
    );
  } else if (f.priceLevels > 0) {
    add(
      'learned_by_heart',
      'watch',
      `It compares the price with ${f.priceLevels} fixed number${f.priceLevels === 1 ? '' : 's'}. A number read off the chart of these days looks ahead too, and we cannot see that.`,
    );
  }

  if (noUnseen !== null && f.kind === 'try') add('unseen_days', 'not_known', NO_UNSEEN[noUnseen]);

  const bad = (name: string): boolean => checks.some((c) => c.name === name && c.state === 'bad');
  const fragile = (
    [
      ['costs', 'its costs were lower than anybody really pays'],
      ['double_costs', 'it loses money when costs double'],
      ['against_holding', 'just holding would have done as well'],
      ['size_against_the_market', 'its orders are too large for this market'],
      ['money_ran_out', 'the money behind a trade ran out'],
      ['learned_by_heart', 'it may hold past prices written down'],
      ['small_changes', 'it loses money when its numbers change a little'],
      ['other_prices', 'it loses money when prices are a little different'],
      ['one_trade', 'one trade made the whole result'],
    ] as const
  ).flatMap(([name, why]) => (bad(name) ? [why] : []));

  // What could not be checked is never taken for good. Lengths in code are said, and moved prices stand in for them.
  const unknown = checks.filter((c) => c.state === 'not_known');
  const open = unknown.map((c) => ` Not known: ${c.says}`).join('');

  const verdict = ((): Verdict => {
    if (bad('no_looking_ahead') || bad('repeatable')) return 'broken';
    // A loss is said before that there are few trades: high costs can end the trading early, and must not make the answer milder.
    if (net < 0n || (net === 0n && f.trades >= ENOUGH_TRADES)) return f.kind === 'final' ? 'failed_held_back' : 'lost_money';
    if (f.trades < ENOUGH_TRADES) return 'too_little';
    if (sure === null || sure < SURE || bad('random_moments')) return 'maybe_luck';
    if (fragile.length > 0) return 'fragile';
    return unknown.some((c) => c.name !== 'small_changes') ? 'not_known' : 'nothing_against_it';
  })();

  const few =
    f.trades < ENOUGH_TRADES ? ` With only ${f.trades} trade${f.trades === 1 ? '' : 's'} chance can have a large part in that.` : '';
  const realCosts = tooLow.length === 0;
  // Never surer than what is known: what holding cost in those hours is not in it.
  const paid = !realCosts ? 'without real costs' : f.hoursWithoutFunding > 0 ? 'after the costs we know' : 'after costs';
  const says: Record<Verdict, string> = {
    broken: 'Do not use this result. The idea knew something it could not have known, or did something different every time.',
    too_little: `Too few trades to say anything. It ${made(net)} ${paid}, over ${f.trades} trade${f.trades === 1 ? '' : 's'}; that could be chance either way.`,
    lost_money: `It ${made(net)} ${paid}.${few}`,
    failed_held_back: `On the days it had not seen, it ${made(net)} ${paid}.${few}`,
    fragile: `It ${made(net)} ${paid}, but that does not stand firm: ${fragile.join(', and ')}.`,
    maybe_luck: `It ${made(net)} ${paid}${f.kind === 'final' ? ' on days it had not seen' : ''}, but ${sure !== null && sure >= SURE ? `${f.luckIn100 ?? 0} of 100 times the same trades at random moments did at least as well` : chances === 1 ? 'luck alone could have done that' : `after ${chances} ${f.kind === 'final' ? 'final checks' : 'tries'} luck alone could have given a result like this`}.`,
    not_known: `It ${made(net)} ${paid}, but something that decides about it could not be checked.${open}`,
    nothing_against_it:
      f.kind === 'final'
        ? `It ${made(net)} ${paid} on days it had not seen. Nothing here speaks against it. That is not proof that it works.${open}`
        : `It ${made(net)} ${paid}, and nothing here speaks against it. That is not proof that it works. The final check on days it has not seen is harder.${open}`,
  };
  // Informational only. A benchmark cannot improve or weaken the verdict on the actual test.
  if (f.weekend) add('weekend_paper', 'watch', f.weekend);
  return { verdict, says: says[verdict], checks, luckIn100: f.luckIn100, realCosts };
}
