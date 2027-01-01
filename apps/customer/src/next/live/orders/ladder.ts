/**
 * Several limit orders across a price band, reviewed once. Every one of them is an order of its own: judged by the rules of a single one
 * (`judgeOpen`), sent under a key of its own, answered on its own. What is worked out here is what one order can't say: where each of them goes, how
 * big it is, and what all of them together come to. They are in the order in which the price meets them, and they are sent in that order.
 */
import {
  canonical,
  centsUp,
  entryKeyOf,
  exitResultAt,
  keys,
  limitRests,
  marginShortfall,
  openingFeeBps,
  planSplitOrders,
  priceStepOf,
  sentTogether,
  sizeBelowMinimum,
  stopPastLiquidation,
  sumDecimals,
  ticketSummary,
  type ExitLeg,
  type OrderIntent,
} from '../../../features/trade/plain';
import { add, compare, dec, decOrNull, SCALE, str, sub, sumOf, ZERO, type Scaled } from '../../../data/decimal';
import type { Draft, Preview, Problem } from '../../plug';
import { noBetter } from '../../base/cents';
import { stopNoun } from '../../base/stop-words';
import { isCoin } from './coin';
import { oursOn, wayOf, type OurWay } from '../our-fee';
import { freeFor, positionIn, type Facts } from './facts';
import {
  CHANGED,
  first,
  goesFirst,
  MOVED,
  newDraft,
  no,
  rungName,
  sameBehind,
  settingMoved,
  unchanged,
  leverageWords,
  sharesSaid,
  type Planned,
  type RungOf,
} from './plan';
import {
  afterOpen,
  behind,
  blank,
  coverWords,
  exitsOn,
  feesUnknown,
  forcedAt,
  judgeOpen,
  leverageFor,
  onceAdded,
  onceItsLeverage,
  PAST_END,
  pastEnd,
  reaches,
  reachOf,
  sharesOf,
  standsOn,
  tooLate,
  waitsOnce,
  withOldStop,
  WRONG_SIDE,
  type Found,
  type Judged,
} from './rules';
import { toStep, up } from './so-far';
import { stillWords } from './trail';
import { paidIn } from './names';
import { coinOf, shown, type Refusal } from './words';

export type Ladder = Extract<Draft, { do: 'ladder' }>;
type Open = Extract<Draft, { do: 'open' }>;
type Side = 'buy' | 'sell';
type Sizes = readonly Scaled[];

/** One order of it. Both are exact, on the steps of the market. */
export interface Rung {
  readonly price: string;
  readonly size: string;
}
export interface LadderOrder {
  readonly side: Side;
  /** As they are sent: the one the price meets first in front. */
  readonly rungs: readonly Rung[];
  /** What is signed together with each of them. */
  readonly exits: readonly ExitLeg[];
}

export const FEWEST = 2;
export const MOST = 10;

const sideOf = ({ side }: Pick<Ladder, 'side'>): Side => (side === 'long' ? 'buy' : 'sell');
/** The best price on the other side: an order that reaches it trades at once instead of waiting. */
const meetsAt = (side: Side, { best }: Pick<Facts, 'best'>): string | null => (side === 'buy' ? best?.ask : best?.bid) ?? null;
const stopping = (field: Problem['field'], code: string, words: string): Found => ({ field, code, words, weight: 'stops' });
const noPrice = (f: Facts): Found =>
  stopping('market', 'next.no_price', `There is no price to trade ${coinOf(f.market.symbol)} at right now.`);

/* ---- where each one goes ---- */

/**
 * The prices, evenly apart from one end of the band to the other. What falls between two steps goes away from the price of now: a purchase down,
 * never above the top of the band, and a sale up, never below its bottom.
 */
function pricesOf(draft: Ladder, f: Facts): readonly string[] | Found {
  const { market } = f;
  const coin = coinOf(market.symbol);
  const { count } = draft;
  if (!Number.isInteger(count) || count < FEWEST || count > MOST)
    return stopping('size', 'next.ladder_count', `Choose from ${FEWEST} to ${MOST} orders.`);
  const [one, other] = [dec(draft.from) ?? ZERO, dec(draft.to) ?? ZERO];
  if (one <= ZERO || other <= ZERO) return stopping('price', 'next.price_missing', 'Set both ends of the price range above zero.');
  const [low, high] = one < other ? [one, other] : [other, one];
  const buys = draft.side === 'long';
  const gaps = BigInt(count - 1);
  const prices = Array.from({ length: count }, (_, i): Scaled => {
    const along = (high - low) * BigInt(i);
    return buys ? toStep((high * gaps - along) / gaps, market, false) : toStep(up(low * gaps + along, gaps), market, true);
  });
  if (prices.some((price) => price <= ZERO))
    return stopping('price', 'next.price_missing', `The smallest price in ${coin} is ${shown(priceStepOf(market, str(low)))}.`);
  if (new Set(prices).size < count)
    return stopping('price', 'next.ladder_too_close', `Those prices are too close for ${count} separate orders.`);
  const [side, meets] = [sideOf(draft), meetsAt(sideOf(draft), f)];
  if (meets === null) return noPrice(f);
  const crosses = prices.find((price) => !limitRests(side, 'GTC', str(price), meets));
  if (crosses !== undefined)
    return stopping(
      'price',
      'next.fills_at_once',
      `At ${shown(str(crosses))} it would ${side} at once, and every one of these orders is there to wait. Keep both ends ${buys ? 'below' : 'above'} ${shown(meets)}.`,
    );
  return prices.map(str);
}

/* ---- how big each one is ---- */

const lotOf = ({ market }: Pick<Facts, 'market'>): Scaled => dec(market.lotSize) ?? ZERO;
/** So many steps over all of them. What can't be shared goes to the nearest ones, one step each. */
const evenly = (steps: bigint, count: number): bigint[] =>
  Array.from({ length: count }, (_, i) => steps / BigInt(count) + (BigInt(i) < steps % BigInt(count) ? 1n : 0n));

/**
 * The same value at every price, in whole steps, and what that leaves over from the nearest one outwards, one step each while it still fits. A price
 * times a size is exact here, so together they are never worth more than what was asked for.
 */
function byValue(value: Scaled, prices: readonly string[], lot: Scaled): Sizes {
  const each = prices.map((price) => dec(price)! * lot);
  const whole = value * SCALE;
  const steps = each.map((one) => whole / (one * BigInt(each.length)));
  let left = whole - sumOf(each.map((one, i) => one * steps[i]!));
  return each.map((one, i) => {
    const more = one <= left;
    if (more) left -= one;
    return (steps[i]! + (more ? 1n : 0n)) * lot;
  });
}

/** The smallest order that the exchange takes at each of these prices: what is worth enough at one of them can be too little at a lower one. */
function leastOf(prices: readonly string[], { market }: Pick<Facts, 'market'>): Sizes {
  const [lot, minNotional] = [market.lotSize, market.minOrderNotional ?? null];
  return prices.map((price) => dec(sizeBelowMinimum({ size: lot, price, lot, minNotional })?.minSize ?? lot) ?? ZERO);
}
const tooSmall = (sizes: Sizes, least: Sizes): boolean => sizes.some((size, i) => size < least[i]!);
const largest = (all: Sizes): Scaled => all.reduce((most, one) => (one > most ? one : most), ZERO);

/** What our fee is on top of the exchange's: `in` for one that waited, `most` for the dearer way in, `out` for a stop or a target. Null: not known. */
function ratesOf({ market, status, best }: Facts, side: Side, price: string, way: OurWay) {
  const ours = oursOn(status, way);
  const [maker, taker] = [market.makerFeeBps, market.takerFeeBps].map((rate) => (rate.known ? rate.value : null)) as [
    string | null,
    string | null,
  ];
  const dearer = maker === null || taker === null ? null : (dec(maker) ?? ZERO) > (dec(taker) ?? ZERO) ? maker : taker;
  const withOurs = (rate: string | null) => (rate === null ? null : sumDecimals([rate, ours ?? '0']));
  return {
    in: openingFeeBps(market, 'limit', side, price, best && { bestBid: best.bid, bestAsk: best.ask }, ours),
    most: ours === null ? null : withOurs(dearer),
    out: withOurs(taker),
  };
}

/** What all of them make when they close at one price, each from its own entry. `paid`: with every fee. Null there: a rate isn't known. */
function makesAt(
  at: string,
  rungs: readonly Rung[],
  f: Facts,
  side: Side,
  way: OurWay,
  dearest = false,
): { readonly bare: Scaled; readonly paid: Scaled | null } {
  let [bare, paid]: [Scaled, Scaled | null] = [ZERO, ZERO];
  for (const { price, size } of rungs) {
    // While a size is looked for, there can be too few steps for every price.
    if (dec(size) === ZERO) continue;
    const rates = ratesOf(f, side, price, way);
    const basis = { side, entry: price, size, stepAt: (near: string) => priceStepOf(f.market, near) };
    const [free, full] = [
      exitResultAt(at, { ...basis, entryFeeBps: null, exitFeeBps: null }),
      exitResultAt(at, { ...basis, entryFeeBps: dearest ? rates.most : rates.in, exitFeeBps: rates.out }),
    ];
    bare = add(bare, dec(free?.money) ?? ZERO);
    paid = paid === null || !full?.afterFees ? null : add(paid, dec(full.money)!);
  }
  return { bare, paid };
}

const rungsOf = (prices: readonly string[], sizes: Sizes): readonly Rung[] => prices.map((price, i) => ({ price, size: str(sizes[i]!) }));

/** As much as may be lost where the stop is, if every one of them fills: counted with the dearer way in, and every rounding against the person. */
function byRisk(draft: Ladder, prices: readonly string[], f: Facts): Sizes | Found {
  const [risk, lot, side] = [dec(draft.size.amount)!, lotOf(f), sideOf(draft)];
  const stop = draft.stop === 'none' ? null : draft.stop;
  if (stop === null) return stopping('stop', 'next.risk_needs_stop', 'Set a stop to size this trade by what it may lose.');
  const sized = (steps: bigint) => evenly(steps, prices.length).map((one) => one * lot);
  const loses = (steps: bigint) => {
    const { bare, paid } = makesAt(stop, rungsOf(prices, sized(steps)), f, side, wayOf(draft), true);
    return { bare: -bare, paid: paid === null ? null : -paid };
  };
  if (loses(1n).paid === null) return feesUnknown(f);
  // The one closest to the stop loses the least: with all of it there, no more steps than these could fit.
  const closest = prices.map((price) => sub(dec(price)!, dec(stop)!)).map((away) => (away < ZERO ? -away : away));
  const nearest = closest.reduce((least, one) => (one < least ? one : least));
  let low = 0n;
  let high = (risk * SCALE) / (nearest * lot) + 1n;
  while (high > low) {
    const middle = (low + high + 1n) / 2n;
    if (loses(middle).paid! <= risk) low = middle;
    else high = middle - 1n;
  }
  const { bare, paid } = loses(low);
  if (low > 0n && sub(paid!, bare) > bare)
    return stopping(
      'stop',
      'next.fees_eat_risk',
      'That stop is so close to these prices that fees would take more than half of what you risk. Put it further away.',
    );
  return sized(low);
}

/** Finer than this, no size changes that a person would notice, and it is always found on the side that fits. */
const PARTS = 1n << 20n;

/**
 * The share of the most that fits now, by its value: its margin and its fee together never pass what is free, no order is bigger than the exchange takes, and
 * the stop still comes before the liquidation. It is never made bigger than that share: where it is too little for the smallest orders, nothing goes.
 */
function byShare(draft: Ladder, prices: readonly string[], f: Facts): Sizes | Found {
  const share = dec(draft.size.amount)!;
  if (share > SCALE) return stopping('size', 'next.size_share', 'Say how much of what fits you want to use, up to all of it.');
  const [lot, side, least] = [lotOf(f), sideOf(draft), leastOf(prices, f)];
  const { leverageBps: leverage, marginMode } = leverageOf(draft, f) ?? {};
  const [free, fee] = [dec(freeFor(onceItsLeverage(draft, f), marginMode, side)), dec(ratesOf(f, side, prices[0]!, wayOf(draft)).in)];
  if (free === null || fee === null || !leverage)
    return stopping('size', 'next.most_unread', "How much fits can't be worked out right now. Set the size in coins or by its value.");
  // value × (1 ÷ leverage + fee) = free, both of them out of ten thousand. A little stays back for the last digits, which are rounded up.
  const [bps, room] = [10_000n, free - free / 1_000_000_000n - 100n];
  const top = room > ZERO ? (room * BigInt(leverage) * bps * SCALE) / (bps * bps * SCALE + fee * BigInt(leverage)) : ZERO;
  const fits = (value: Scaled) => {
    const sizes = byValue(value, prices, lot);
    const each = rungsOf(prices, sizes);
    return (
      tooSmall(sizes, least) || (each.every((one) => planSplitOrders(one.size, one.price, f.market) === null) && !pastStop(draft, each, f))
    );
  };
  let most = top;
  if (!fits(top)) {
    let [low, high] = [0n, PARTS - 1n];
    while (high > low) {
      const middle = (low + high + 1n) / 2n;
      if (fits((top * middle) / PARTS)) low = middle;
      else high = middle - 1n;
    }
    most = (top * low) / PARTS;
  }
  const sizes = byValue((most * share) / SCALE, prices, lot);
  if (!tooSmall(sizes, least)) return sizes;
  // The smallest are only judged here, never sent: where all that is free is too little for them, or their stop comes too late as well, that is why.
  const smallest = judgeRungs(draft, rungsOf(prices, least), f).problems;
  const why = smallest.find(({ code }) => code === PAST_END || (code === 'next.margin_short' && share === SCALE));
  return why ?? sizes;
}

/** How big each one is. Never more together than what was asked for, and nothing that one of them can't be is quietly left out. */
function sizesOf(draft: Ladder, prices: readonly string[], f: Facts): Sizes | Found {
  const { market } = f;
  const [coin, quote, lot, amount] = [coinOf(market.symbol), paidIn(market), lotOf(f), dec(draft.size.amount) ?? ZERO];
  if (amount <= ZERO) return stopping('size', 'next.size_missing', 'Set a size above zero.');
  if (lot <= ZERO) return stopping('size', 'next.size_unread', `How small an order in ${coin} may be isn't known right now.`);
  const sizes =
    draft.size.in === 'quote'
      ? byValue(amount, prices, lot)
      : draft.size.in === 'base'
        ? evenly(amount / lot, prices.length).map((steps) => steps * lot)
        : draft.size.in === 'risk'
          ? byRisk(draft, prices, f)
          : byShare(draft, prices, f);
  if ('code' in sizes) return sizes;
  const each = leastOf(prices, f);
  if (!tooSmall(sizes, each)) return sizes;
  // What it names is always enough: coins are shared evenly, so for the one that takes the most of them, and a value is too, so for the dearest.
  const [count, least] = [BigInt(prices.length), largest(each)];
  const all = rungsOf(
    prices,
    prices.map(() => least),
  );
  const value = up(largest(prices.map((price, i) => dec(price)! * each[i]!)) * count, SCALE);
  const lost =
    draft.size.in === 'risk' && draft.stop !== 'none' ? makesAt(draft.stop, all, f, sideOf(draft), wayOf(draft), true).paid : null;
  const [coins, money] = [`${shown(str(least * count))} ${coin}`, `about ${shown(centsUp(str(value)))} ${quote}`];
  const worth = market.minOrderNotional ? `worth at least ${shown(market.minOrderNotional)} ${quote}` : '';
  const same = each.every((one) => one === least);
  const has = same ? `at least ${[`${shown(str(least))} ${coin}`, ...(worth ? [worth] : [])].join(', ')}` : worth;
  return stopping(
    'size',
    'trade.below_min_notional',
    `Each of these ${prices.length} orders has to be ${has}. Together that takes ${same ? `${coins}, ${money}` : `${money}, or ${coins} in equal parts`}${lost === null ? '' : `, and would lose ${shown(centsUp(str(-lost)))} ${quote} at that stop`}.`,
  );
}

/** The leverage and the kind of margin they are judged with: those of the position they add to, or those that a new one gets. */
const leverageOf = (draft: Ladder, f: Facts): Pick<NonNullable<Facts['leverage']>, 'leverageBps' | 'marginMode'> | null =>
  positionIn(f) ?? leverageFor(draft, f).leverage;

/**
 * Whether what the review said of the leverage still holds. Its margin, its liquidation and its stop were all judged with one, and nothing that is sent sets
 * that one unless the review said so.
 */
function otherLeverage(draft: Ladder, then: Facts, now: Facts): Refusal | null {
  const [was, is] = [leverageOf(draft, then), leverageOf(draft, now)];
  const coin = coinOf(now.market.symbol);
  if (was && !is)
    return {
      refused: 'next.leverage_unread',
      words: `Your leverage in ${coin} can't be read right now. Nothing was sent. Review it again.`,
    };
  const same = was?.leverageBps === is?.leverageBps && was?.marginMode === is?.marginMode;
  if (same && (leverageFor(draft, then).changes || !leverageFor(draft, now).changes)) return null;
  return {
    refused: 'next.leverage_changed',
    words: `Your leverage or margin in ${coin} has changed since your review. Nothing was sent. Review it again.`,
  };
}

/** Whether these very orders still lose no more than the person said, with the fees of now: a size by risk is a promise about the money, not about the coins. */
function pastRisk({ size, stop, lasts }: Ladder, rungs: readonly Rung[], f: Facts, side: Side): Refusal | null {
  if (size.in !== 'risk' || stop === 'none') return null;
  const { paid } = makesAt(stop, rungs, f, side, wayOf({ lasts }), true);
  const quote = paidIn(f.market);
  if (paid === null)
    return {
      refused: 'trade.risk_size.fee_unpublished',
      words: "The fees aren't known right now, so what these orders may lose can't be worked out. Nothing was sent. Review it again.",
    };
  if (-paid <= dec(size.amount)!) return null;
  return {
    refused: 'next.risk_passed',
    words: `With the fees of now these orders would lose ${shown(centsUp(str(-paid)))} ${quote} at their stop, more than the ${shown(quote === f.market.quoteAsset ? size.amount : noBetter(size.amount))} ${quote} you risk. Nothing was sent. Review it again.`,
  };
}

/* ---- what they come to ---- */

/** Said of a single order, but true or false only of all of them together. */
const TOGETHER = new Set(['next.margin_short', PAST_END, behind.code, 'next.part_without_stop']);
const oneOf = ({ market, side, stop, target, leverage, marginMode, lasts }: Ladder, { price, size }: Rung): Open => ({
  do: 'open',
  market,
  side,
  kind: 'limit',
  size: { in: 'base', amount: size },
  price,
  stop,
  target,
  ...(leverage === undefined ? {} : { leverage }),
  ...(marginMode === undefined ? {} : { marginMode }),
  ...(lasts === undefined ? {} : { lasts }),
});

/** What the rules of a single order find in any of them, each said once: of a stop on the wrong side by the order that it is furthest from fitting. */
function rulesOf(each: readonly Judged<unknown>[]): Found[] {
  const found = new Map<string, Found>();
  for (const { problems } of each)
    for (const one of problems) {
      const name = `${one.field}:${one.code}`;
      if (!TOGETHER.has(one.code) && (!found.has(name) || (one.field === 'stop' && one.code === WRONG_SIDE))) found.set(name, one);
    }
  return [...found.values()];
}

/** A stop or a target that can't stand there for one of them: nothing is worked out with it. */
const cantStand = (problems: readonly Found[], field: 'stop' | 'target'): boolean =>
  problems.some(
    (one) => one.field === field && (one.code.startsWith('trade.exit.') || [WRONG_SIDE, 'trade.no_reference_price'].includes(one.code)),
  );

/** The average of their entries, its last digit against the person: a purchase never looks cheaper than it is, and a sale never dearer. */
function averageOf(rungs: readonly Rung[], side: Side): { readonly size: Scaled; readonly average: Scaled } {
  const size = sumOf(rungs.map((one) => dec(one.size)!));
  const worth = sumOf(rungs.map((one) => dec(one.price)! * dec(one.size)!));
  return { size, average: side === 'buy' ? up(worth, size) : worth / size };
}

/** Where the exchange closes it by force once these have filled. */
function endOf(draft: Ladder, filled: readonly Rung[], f: Facts) {
  const { market, best, status, summary } = f;
  const [side, held] = [sideOf(draft), positionIn(f)];
  const { size, average } = averageOf(filled, side);
  return forcedAt(
    ticketSummary({
      crossAvailable: summary?.crossAvailable?.known ? summary.crossAvailable.value : null,
      market,
      side,
      type: 'limit',
      book: best && { bestBid: best.bid, bestAsk: best.ask },
      size: str(size),
      entry: str(average),
      position: held ?? leverageFor(draft, f).leverage ?? undefined,
      held: held ?? undefined,
      reduceOnly: false,
      builderFeeBps: oursOn(status, wayOf(draft)),
    }),
  );
}

/**
 * Whether the exchange would close it by force before its stop. They fill one after another, and the price can turn after any of them: the stop has to be met
 * first at each of these moments, and not only once all of them have filled.
 */
function pastStop(draft: Ladder, rungs: readonly Rung[], f: Facts): Found | null {
  const { stop } = draft;
  if (stop === 'none') return null;
  for (let many = 1; many <= rungs.length; many += 1) {
    const { at } = endOf(draft, rungs.slice(0, many), f);
    if (at === null || !stopPastLiquidation({ side: sideOf(draft), stop, liquidation: at, reduceOnly: false })) continue;
    const some = many === 1 ? 'the first of these orders has' : `the first ${many} of these orders have`;
    const early = `Once only ${some} filled, the exchange would close the trade near ${shown(at)}, before your stop is reached.`;
    return stopping('stop', PAST_END, many === rungs.length ? pastEnd(at) : early);
  }
  return null;
}

/** Every rule for exactly these orders, and what they come to together. Pure: `again` asks the same of what was reviewed. */
function judgeRungs(draft: Ladder, rungs: readonly Rung[], f: Facts): Judged<LadderOrder> {
  const { market } = f;
  const [coin, quote, side, held] = [coinOf(market.symbol), paidIn(market), sideOf(draft), positionIn(f)];
  const each = rungs.map((rung) => judgeOpen(oneOf(draft, rung), f));
  const problems = rulesOf(each);
  const leverage = leverageOf(draft, f);
  const set = onceItsLeverage(draft, f);
  const preview = blank(f, leverage?.marginMode);
  if (each.some((one) => one.preview.size === null)) return { problems, order: null, preview: { ...preview, problems } };

  /** The sum of one figure over all of them. Null: one of them doesn't know it. */
  const all = (of: (one: Preview) => string | null | undefined): string | null => {
    const got = each.map((one) => dec(of(one.preview)));
    return got.some((one) => one === null) ? null : str(sumOf(got as Scaled[]));
  };
  const { size, average } = averageOf(rungs, side);
  const [margin, fee, value] = [all((one) => one.margin), all((one) => one.fee), all((one) => one.value)];
  const [venue, platform] = [all((one) => one.feeParts?.venue), all((one) => one.feeParts?.platform)];

  const cost = margin === null ? null : sumDecimals([margin, fee ?? '0']);
  const missing = marginShortfall({
    reduceOnly: false,
    side,
    size: str(size),
    position: held ?? undefined,
    cost,
    free: freeFor(set, leverage?.marginMode, side),
  });

  const stop = draft.stop === 'none' || cantStand(problems, 'stop') ? null : canonical(draft.stop);
  const target = draft.target === 'none' || cantStand(problems, 'target') ? null : canonical(draft.target);
  const exits: ExitLeg[] = [...(stop ? [['stop_loss', stop] as const] : []), ...(target ? [['take_profit', target] as const] : [])];

  // With too little money for it there is no trade, so no place where the exchange would close it either: that isn't said then.
  const past = missing ? null : stop && pastStop(draft, rungs, f);
  // Where what waits there already keeps too much at that leverage, no size of theirs is at fault.
  if (missing && !problems.some(({ code }) => code === 'next.leverage_short'))
    problems.push(
      stopping('size', 'next.margin_short', `You need ${shown(centsUp(missing))} ${quote} more in your trading account for this size.`),
    );
  else if (past) problems.push(past);
  const { at: end, never } = missing ? { at: null, never: false } : endOf(draft, rungs, f);

  const atStop = stop ? makesAt(stop, rungs, f, side, wayOf(draft)) : null;
  const atTarget = target ? makesAt(target, rungs, f, side, wayOf(draft)) : null;
  const reach = stop ? reachOf(side === 'buy' ? 'sell' : 'buy', stop, f) : null;
  const atReach = reach ? makesAt(reach, rungs, f, side, wayOf(draft)).paid : null;
  const own = (one: ReturnType<typeof makesAt> | null) => decOrNull(one?.paid ?? null);
  const bare = (one: ReturnType<typeof makesAt> | null) => (one && one.paid === null ? str(one.bare) : null);
  const unpaid = held ? null : { stop: bare(atStop), target: bare(atTarget) };

  /** With what is held already, each part closed where it is guarded, up to the end that is forced on it. */
  const grown = (role: ExitLeg[0], until: string | null) => {
    if (held?.side !== draft.side) return null;
    const mine = role === 'stop_loss' ? stop : target;
    const closing = [...exitsOn(held, f.orders, role), ...(mine ? [{ trigger: { price: mine }, remaining: str(size) }] : [])];
    return onceAdded(held, { parts: rungs, inBps: ratesOf(f, side, rungs[0]!.price, wayOf(draft)).in }, closing, role, f, until);
  };
  const [stops, targets] = [grown('stop_loss', end), grown('take_profit', null)];
  const late = stops && end !== null ? tooLate(held!, f.orders, end) : [];
  const partly = stops !== null && stop === null && stops.closes > ZERO && stops.closes < stops.of;
  if (late.length > 0) problems.push(behind.found(late, end!));
  if (partly)
    problems.push({
      field: 'stop',
      code: 'next.part_without_stop',
      words: coverWords(stops, coin, true, 'they fill', draft.side),
      weight: 'warns',
    });

  const figures: Preview = {
    ...preview,
    problems,
    effect: held ? 'adds' : 'opens',
    rungs: rungs.map(({ price, size: many }, i) => ({
      price,
      size: many,
      value: each[i]!.preview.value!,
      margin: each[i]!.preview.margin,
    })),
    average: str(average),
    size: str(size),
    value,
    margin,
    ...waitsOnce(draft, f),
    ...sharesOf(set, side, margin),
    price: str(average),
    fee,
    ...(venue !== null && platform !== null ? { feeParts: { venue, platform } } : {}),
    liquidation: { before: preview.liquidation.before, after: end },
    ...(never ? { noLiquidationAfter: true } : {}),
    ifStop: held ? decOrNull(stops?.whole ?? (partly ? stops.part : null)) : own(atStop),
    ifTarget: held ? decOrNull(targets?.whole ?? null) : own(atTarget),
    ...(unpaid && (unpaid.stop ?? unpaid.target) !== null ? { bare: unpaid } : {}),
    ownAt: { stop, target },
    ...(held && atStop ? { ownIfStop: own(atStop) } : {}),
    ...(held && atTarget ? { ownIfTarget: own(atTarget) } : {}),
    ...(stops?.rest != null ? { restIfStop: str(stops.rest), carriedByRest: stops.carriedByRest } : {}),
    ...(targets?.rest != null ? { restIfTarget: str(targets.rest), carriedByRest: targets.carriedByRest } : {}),
    ...(stops ? { stops: { covers: str(stops.closes), of: str(stops.of) } } : {}),
    ...reaches(side, reach, decOrNull(atReach), end),
    // All of them wait: nothing on the position changes yet, and without one there is nothing to guard yet.
    exits: held && standsOn(held, f),
    after: afterOpen(set, { side, size: str(size), price: str(average), likely: str(average), rests: true, margin, fee, leverage }),
  };
  return { problems, order: problems.some((one) => one.weight === 'stops') ? null : { side, rungs, exits }, preview: figures };
}

/** The same, with its stop fixed. */
function judgeBand(draft: Ladder, f: Facts): Judged<LadderOrder> {
  const none = (problems: readonly Found[]): Judged<LadderOrder> => ({ problems, order: null, preview: { ...blank(f), problems } });
  if (draft.size.in === 'risk' && draft.size.atReach !== undefined)
    return none([stopping('size', 'next.loss_single_order', 'Choose a size for a ladder. This loss amount is for one order.')]);
  const smallest = (price: string): Rung => ({ price, size: f.market.lotSize });
  const prices = pricesOf(draft, f);
  if ('code' in prices) {
    // What is wrong with the market or the account comes first, whatever the prices are.
    const about = judgeOpen(oneOf(draft, smallest('0')), f).problems.filter(
      ({ field }) => !['price', 'size', 'stop', 'target'].includes(field),
    );
    return none([...about.filter(({ code }) => code !== prices.code), prices]);
  }
  // A stop on the wrong side of one of them can't say how big they may be.
  const alone = rulesOf(prices.map((price) => judgeOpen(oneOf(draft, smallest(price)), f))).filter(({ field }) => field !== 'size');
  if (draft.size.in === 'risk' && cantStand(alone, 'stop')) return none(alone);
  const sizes = sizesOf(draft, prices, f);
  return 'code' in sizes ? none([...alone, sizes]) : judgeRungs(draft, rungsOf(prices, sizes), f);
}

/** Every rule for a ladder, in the order a person can fix them. Pure: the same facts give the same answer. */
export function judgeLadder(draft: Ladder, f: Facts): Judged<LadderOrder> {
  if (isCoin(f)) {
    const problems = [
      stopping(
        'market',
        'next.not_a_future',
        `Several orders across a price range are possible in futures only, and ${coinOf(f.market.symbol)} is a coin.`,
      ),
    ];
    return { problems, order: null, preview: { ...blank(f), problems } };
  }
  return withOldStop(draft, f, {
    judge: (stop) => judgeBand({ ...draft, stop }, f),
    say: (order) => order,
    fills: 'all of these orders fill',
    follows: false,
  });
}

/* ---- what is sent ---- */

/** The review table gives the figures. Say what goes with each order and when sending stops. */
function wordsOf(draft: Ladder, { side, rungs, exits }: LadderOrder, made: Preview, coin: string): string {
  const [near, far] = [rungs[0]!.price, rungs.at(-1)!.price];
  const [low, high] = compare(dec(near)!, dec(far)!) < 0 ? [near, far] : [far, near];
  const at = (role: ExitLeg[0]) => exits.find(([kind]) => kind === role)?.[1] ?? null;
  const [stop, target] = [at('stop_loss'), at('take_profit')];
  const guard = stopNoun(draft.side);
  const { stops, cover } = made;
  const covers =
    stops && dec(stops.covers)! > ZERO
      ? coverWords({ closes: dec(stops.covers)!, of: dec(stops.of)! }, coin, true, 'they fill', draft.side)
      : null;
  let protection: string;
  if (stop && target) protection = `Each has its own ${guard} at ${shown(stop)} and target at ${shown(target)}.`;
  else if (stop) protection = `Each has its own ${guard} at ${shown(stop)}.`;
  else if (target && covers) protection = `They bring no ${guard} of their own. ${covers} Each has its own target at ${shown(target)}.`;
  else if (target) protection = `Each has its own target at ${shown(target)}, with no ${guard}.`;
  else if (covers) protection = `They bring no ${guard} of their own. ${covers}`;
  else protection = `They have no ${guard}.`;
  return [
    `${side === 'buy' ? 'Buy' : 'Sell'} ${shown(made.size!)} ${coin} with ${rungs.length} orders between ${shown(low)} and ${shown(high)}.`,
    ...(draft.lasts === 'maker only' ? ['Each is post only.'] : []),
    protection,
    ...(cover?.taken && cover.still ? [stillWords(guard)] : []),
    ...(cover?.why ? [cover.why] : []),
    'They are sent one after another; if one is refused or has no answer, the rest are not sent.',
  ].join(' ');
}

export function planLadder(draft: Ladder, f: Facts): Planned {
  const { problems, order, preview } = judgeLadder(draft, f);
  if (!order) return { ok: false, refusal: first(problems)! };
  const { market, status, owner } = f;
  const coin = coinOf(market.symbol);
  const { side, rungs, exits } = order;
  const sooner = goesFirst(draft, f);
  if ('refused' in sooner) return { ok: false, refusal: sooner };
  const { steps, wanted, keeps } = sooner;
  if (!wanted.leverage) return no('next.leverage_unread', `Your leverage in ${coin} can't be read right now. Try again in a moment.`);
  const before = steps.map((step) => step.words);
  // One name for the ladder and one for each order in it, both fixed here: whatever is sent, asked about or tried again later goes by these.
  const name = newDraft();
  for (const [i, { price, size }] of rungs.entries()) {
    const base = keys.order(owner, market.symbol, `${name}:r${i + 1}`);
    const intent: OrderIntent = {
      kind: 'place_order',
      symbol: market.symbol,
      side,
      type: 'limit',
      amount: size,
      price,
      timeInForce: draft.lasts === 'maker only' ? 'ALO' : 'GTC',
      reduceOnly: false,
      clientOrderKey: exits.length > 0 ? entryKeyOf(base) : base,
      builderFee: null,
    };
    const together = exits.length > 0 ? sentTogether(intent, exits, { status, market }) : null;
    if (exits.length > 0 && !together)
      return no(
        'next.stop_not_together',
        "The exchange can't take these orders together with their stop right now, so none is sent without one.",
      );
    const rung: RungOf = { index: i + 1, of: rungs.length, name: `${side} ${shown(size)} ${coin} at ${shown(price)}` };
    steps.push({
      do: 'order',
      words: `${side === 'buy' ? 'Buy' : 'Sell'} ${shown(size)} ${coin} at ${shown(price)} or better.`,
      intent,
      together,
      rung,
      // Set it at most once. Another device can change it between any two orders.
      onceSet: wanted.leverage,
      without: `${rungName(rung)} wasn't sent.`,
    });
  }
  const { cover: _asked, ...asked } = draft;
  /** What was reviewed: neither the prices, nor the sizes, nor the stop follow the account on the way out. */
  const fixed: Ladder = { ...asked, stop: exits.find(([kind]) => kind === 'stop_loss')?.[1] ?? 'none' };
  const words = [
    ...before,
    ...keeps,
    wordsOf(draft, order, preview, coin),
    ...sharesSaid(preview, side, paidIn(market)),
    // Where it is set first, its step has said it.
    ...(wanted.changes ? [] : [leverageWords(f, wanted)]),
  ].join(' ');
  const summary: Preview['orderSummary'] =
    !before.length && !keeps.length && !preview.shares && !preview.cover && !preview.stops && !positionIn(f) && preview.size
      ? {
          terms: words,
          title: `${side === 'buy' ? 'Buy' : 'Sell'} ${shown(preview.size)} ${coin} · ${rungs.length} ${draft.lasts === 'maker only' ? 'post-only ' : ''}limit orders`,
          rows: [['Leverage', `${wanted.leverage.leverageBps / 10000}× ${wanted.leverage.marginMode === 'cross' ? 'Cross' : 'Isolated'}`]],
          notes: [
            exits.some(([kind]) => kind === 'stop_loss') ? 'Each order has its own stop loss.' : 'No stop loss on these orders.',
            ...(exits.some(([kind]) => kind === 'take_profit') ? ['Each order has its own take profit.'] : []),
            'Orders are sent in sequence. If one is rejected or unconfirmed, the rest aren’t sent.',
          ],
        }
      : undefined;
  return {
    ok: true,
    plan: {
      market: market.symbol,
      preview: summary ? { ...preview, orderSummary: summary } : preview,
      words,
      steps,
      spends: true,
      closes: false,
      again: (now) => {
        if (!unchanged(f, now) || !sameBehind(positionIn(f), positionIn(now))) return CHANGED;
        const { problems: found } = judgeRungs(fixed, rungs, now);
        const closed = first(found.filter(({ field }) => field === 'market'));
        if (closed) return closed;
        const meets = meetsAt(side, now);
        if (meets === null) return first([noPrice(now)]);
        if (!rungs.every(({ price }) => limitRests(side, 'GTC', price, meets))) return MOVED;
        return otherLeverage(fixed, f, now) ?? settingMoved(f, now, wanted.changes) ?? pastRisk(fixed, rungs, now, side) ?? first(found);
      },
    },
  };
}
