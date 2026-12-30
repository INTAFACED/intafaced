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
  alike:
    'It was in the market the same way nearly all the time, so the same trades at other moments would be nearly the same strategy. Whether its moments were skill or luck cannot be told.',
  money:
    'The same trades at other moments lost so much that their orders became too small to send, and that too often to compare them with it. Whether its moments were skill or luck cannot be told.',
};

/** What one test found. Stored with it; the judgement is made when it is read, because later tries change it. */
export interface Facts {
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
  /** Of 100 versions that began at random moments, how many did at least as well, or why nobody can say (src/engine/chance.ts). */
  readonly luckIn100: number | null;
  readonly noLuck: NoLuck | null;
}

/** What was given lower than anybody really pays, each in words. With any of it a test may be made, but its result is not one "after costs". */
export function belowReal(costs: Facts['costs']): string[] {
  const [fee, spread, slippage] = [parseAmount(costs.venueFeeBps), parseAmount(costs.spreadBps), parseAmount(costs.slippageBps)];
  return [
    ...(fee < LOWEST_FEE_BPS ? [`a venue fee of ${formatAmount(fee)} bps, and nobody pays less than ${formatAmount(LOWEST_FEE_BPS)}`] : []),
    ...(spread / 2n + slippage < LEAST_CROSSING_BPS
      ? [`a spread of ${formatAmount(spread)} and slippage of ${formatAmount(slippage)} bps, which is as good as nothing`]
      : []),
    ...(costs.delayMs < FASTEST_MS ? [`a delay of ${costs.delayMs} ms, and a real order takes longer`] : []),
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
export const dollars = (x: Amount): string => (x < 0n ? `-$${shown(-x)}` : `$${shown(x)}`);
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

/** How far to trust a test. */
export function judge(f: Facts, { tries, sharpes, finals }: Tried): Trust {
  const [start, net, best] = [parseAmount(f.start), parseAmount(f.net), parseAmount(f.bestTrade)];
  const checks: Check[] = [];
  const add = (name: string, state: Check['state'], says: string): void => void checks.push({ name, state, says });

  add(
    'no_looking_ahead',
    f.caughtAt !== null ? 'bad' : f.cuts === 0 ? 'not_known' : 'good',
    f.caughtAt !== null
      ? `Changing prices after ${f.caughtAt} changed what it did before then. It looked ahead, so the result is worth nothing.`
      : f.cuts === 0
        ? 'There was no point at which to check this.'
        : `At ${f.cuts} points the later prices were swapped for false ones. Nothing before those points changed.`,
  );
  add('repeatable', f.same ? 'good' : 'bad', f.same ? 'Played twice, it did exactly the same.' : 'Played twice, it did different things.');
  add(
    'enough_trades',
    f.trades >= 100 ? 'good' : f.trades >= ENOUGH_TRADES ? 'watch' : 'bad',
    `${f.trades} trade${f.trades === 1 ? '' : 's'}. Under ${ENOUGH_TRADES} say almost nothing; 100 or more is better.`,
  );

  // No try has seen the held-back days, so there only the opened held-back periods count. Those are chances to be lucky too.
  const chances = f.kind === 'final' ? Math.max(1, finals) : tries;
  const sure = sureOf(f, chances, f.kind === 'final' ? [] : sharpes);
  const tried =
    f.kind === 'final'
      ? `You have opened ${chances} held-back period${chances === 1 ? '' : 's'}, on all markets together. None of your ${tries} tries here saw these days.`
      : `You have tried ${tries} time${tries === 1 ? '' : 's'} on this market.`;
  if (sure === null) add('tries', 'not_known', `${tried} There is too little here to compare with luck.`);
  else {
    const who = chances === 1 ? 'A worthless strategy' : `The best of ${chances} worthless strategies`;
    add(
      'tries',
      sure >= SURE ? 'good' : 'bad',
      `${tried} ${who} would look worse than this ${Math.floor(sure * 100)} times in 100. The lab wants ${SURE * 100}.`,
    );
  }

  if (f.luckIn100 !== null) {
    add(
      'random_moments',
      f.luckIn100 > MOST_LUCKY ? 'bad' : 'good',
      `Of 100 versions that traded as often, the same way and for as long, but began at random moments, ${f.luckIn100} did at least as well. The lab wants ${MOST_LUCKY} at most.`,
    );
  } else if (f.noLuck === 'alike' || f.noLuck === 'money') add('random_moments', 'not_known', NO_LUCK[f.noLuck]);

  const [given, standard] = [formatAmount(parseAmount(f.costs.venueFeeBps)), formatAmount(PUBLISHED_FEE_BPS)];
  const tooLow = belowReal(f.costs);
  if (tooLow.length > 0)
    add('costs', 'bad', `You gave ${tooLow.join('; and ')}. Every real order pays more, so this result is better than the truth.`);
  else if (parseAmount(f.costs.venueFeeBps) < PUBLISHED_FEE_BPS)
    add('costs', 'watch', `You gave a venue fee of ${given} bps, and the venue publishes ${standard} for most accounts.`);

  const doubled = parseAmount(f.netAtDoubleCosts);
  add(
    'double_costs',
    doubled <= 0n ? 'bad' : 'good',
    `With all costs doubled, counting from at least ${standard} bps of fee, ${formatAmount(LEAST_SPREAD_BPS)} of spread, ${formatAmount(LEAST_SLIPPAGE_BPS)} of slippage and ${LEAST_DELAY_MS} ms of delay, it ends at ${dollars(doubled)} instead of ${dollars(net)}.`,
  );
  add(
    'one_trade',
    net > 0n && net - best <= 0n ? 'bad' : 'good',
    `Without its best trade (${dollars(best)}) the result is ${dollars(net - best)}.`,
  );
  if (f.netOfNeighbours === null) {
    add(
      'small_changes',
      f.code ? 'not_known' : 'good',
      f.code ? 'The lab cannot tell which numbers in code are lengths, so it did not try others.' : 'There are no lengths to change.',
    );
  } else {
    const ends = f.netOfNeighbours.map(parseAmount);
    add(
      'small_changes',
      ends.some((x) => x <= 0n) ? 'bad' : 'good',
      `With every length 20% shorter and 20% longer: ${ends.map(dollars).join(' and ')}.`,
    );
  }
  const nudged = f.netOfNudged.map(parseAmount);
  if (nudged.length === 0) add('other_prices', 'not_known', 'It was not tried with prices moved a little.');
  else
    add(
      'other_prices',
      nudged.some((x) => x <= 0n) ? 'bad' : 'good',
      `With every candle's price moved a little, by a tenth of an ordinary candle at most: ${nudged.map(dollars).join(' and ')}.`,
    );
  add(
    'length',
    f.days >= 365 ? 'good' : 'watch',
    `${f.days < 10 ? f.days.toFixed(1) : Math.floor(f.days)} days. ${f.days >= 365 ? 'Long enough to have seen more than one kind of market.' : 'A market can do one thing for that long and then another.'}`,
  );
  const own = approx(net) / approx(start);
  add(
    'against_the_coin',
    own > f.coinMoved ? 'good' : 'watch',
    `The coin itself moved ${percent(f.coinMoved)} in that time, the money here ${percent(own)}.`,
  );
  const held = parseAmount(f.held);
  add(
    'against_holding',
    held > 0n && net <= held ? 'bad' : 'good',
    held > 0n
      ? `Its average position, simply held the whole time, would have made ${dollars(held)} before costs. ${net <= held ? 'Its buying and selling added nothing.' : `It made ${dollars(net)}.`}`
      : 'Simply holding its average position the whole time would have made nothing.',
  );
  add(
    'size_against_the_market',
    2 * f.crowdedEntries > f.trades ? 'bad' : f.crowdedEntries > 0 ? 'watch' : 'good',
    f.crowdedEntries > 0
      ? `${f.crowdedEntries} entries were more than 1% of what traded in that candle. A real order that large moves the price more than the slippage given here.`
      : 'No entry was more than 1% of what traded in its candle.',
  );
  if (f.hoursWithoutFunding > 0) {
    add(
      'funding',
      'not_known',
      `For ${f.hoursWithoutFunding} hours with an open position the venue gave no funding rate. What they would have cost is not in the result.`,
    );
  }
  if (f.datesInCode.length > 0) {
    add(
      'dates_in_the_code',
      'watch',
      `The code names dates or times (${f.datesInCode.slice(0, 3).join(', ')}). Knowing what happened on a day is also looking ahead, and the lab cannot see it.`,
    );
  }

  if (f.priceLevels > MOST_LEVELS || f.numbers > MOST_NUMBERS) {
    add(
      'learned_by_heart',
      'bad',
      `It holds ${f.numbers} different numbers${f.priceLevels > 0 ? ` and compares prices with ${f.priceLevels} fixed levels` : ''}. That many can simply be past prices written down, and past prices do not come back.`,
    );
  } else if (f.priceLevels > 0) {
    add(
      'learned_by_heart',
      'watch',
      `It compares prices with ${f.priceLevels} fixed level${f.priceLevels === 1 ? '' : 's'}. A level read off a chart of these days is also looking ahead, and the lab cannot see it.`,
    );
  }

  const bad = (name: string): boolean => checks.some((c) => c.name === name && c.state === 'bad');
  const fragile = (
    [
      ['costs', 'its costs were lower than anybody really pays'],
      ['double_costs', 'it loses when costs double'],
      ['against_holding', 'just holding would have done as well'],
      ['size_against_the_market', 'its orders are too large for this market'],
      ['learned_by_heart', 'it may hold past prices written down'],
      ['small_changes', 'it loses when its lengths change a little'],
      ['other_prices', 'it loses when prices are a little different'],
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
  const paid = realCosts ? 'after costs' : 'without real costs';
  const says: Record<Verdict, string> = {
    broken: 'Do not use this result. The strategy used something it could not have known, or does something different every time.',
    too_little: `Too few trades to say anything. It ended at ${dollars(net)} ${paid}, over ${f.trades} trades; that could be chance either way.`,
    lost_money: `It lost money: ${dollars(net)} ${paid}.${few}`,
    failed_held_back: `It lost money in the held-back period: ${dollars(net)} ${paid}. What looked good before did not hold on days it had not seen.${few}`,
    fragile: `It ended at ${dollars(net)} ${paid}, but that does not stand firm: ${fragile.join(', and ')}.`,
    maybe_luck: `It ended at ${dollars(net)} ${paid}${f.kind === 'final' ? ' on days it had not seen' : ''}, but ${sure !== null && sure >= SURE ? `${f.luckIn100 ?? 0} of 100 versions that traded at random moments did at least as well` : chances === 1 ? 'luck alone could have done that' : `after ${chances} ${f.kind === 'final' ? 'held-back periods' : 'tries'} luck alone could have given a result like this`}.`,
    not_known: `It ended at ${dollars(net)} ${paid}, but something that decides about it could not be checked.${open}`,
    nothing_against_it:
      f.kind === 'final'
        ? `It ended at ${dollars(net)} ${paid} on days it had not seen. Nothing here speaks against it. That is not proof that it works.${open}`
        : `It ended at ${dollars(net)} ${paid} and nothing here speaks against it. That is not proof that it works. The held-back period is the harder test.${open}`,
  };
  return { verdict, says: says[verdict], checks, luckIn100: f.luckIn100, realCosts };
}
