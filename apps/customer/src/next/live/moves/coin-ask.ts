/** What a person types to buy or sell a coin, turned into the one draft that our service can carry out, or into why it can't. */
import { buysWithin } from '@intafaced/contracts/venue-price';
import { div, mul } from '@intafaced/money-math';
import { add, compare, dec, str, sub, ZERO, type Scaled } from '../../../data/decimal';
import type { ConvertPair, ConvertPairs } from '../../../features/trade/venue-convert-api';
import type { Problem } from '../../plug';
import type { Swap, SwapAsk } from '../../plug/markets';
import { shown, type Refusal } from '../orders/words';
import {
  apartWords,
  downTo,
  estimate,
  getsCents,
  paysCents,
  refusal,
  sellsAll,
  unsoldStep,
  upTo,
  type Around,
  type CoinDraft,
  type CoinSide,
  type Have,
} from './coin-figures';

const ONE = dec('1')!;
const NOTHING: Swap = {
  problems: [],
  gives: null,
  gets: null,
  worst: null,
  price: null,
  cost: null,
  fee: null,
  smallest: null,
  draft: null,
};
const stop = (field: Problem['field'], words: string, more: Partial<Problem> = {}): Problem => ({ field, words, weight: 'stops', ...more });
const stopped = (field: Problem['field'], words: string): Swap => ({ ...NOTHING, problems: [stop(field, words)] });

const ONLY_AT = 'An order for a coin can wait for a price of its own, and for nothing else yet.';
const heldWords = (quote: string): string =>
  `Your ${quote} in trading is held behind your open trades and orders, so it can’t buy a coin right now.`;
export const PAUSED = 'Buying and selling coins is paused right now.';
const nothingWords = (base: string): string =>
  `You have no ${base} free to sell in trading. A coin that lies in your own wallet can’t be sold here.`;

/** The market a coin is bought or sold in, and which of the two it is. */
export function wayOf({ pairs, restricted }: ConvertPairs, from: string, to: string): { pair: ConvertPair; side: CoinSide } | Refusal {
  const buys = pairs.find((one) => one.base === to && one.quote === from);
  if (buys) return { pair: buys, side: 'buy' };
  const sells = pairs.find((one) => one.base === from && one.quote === to);
  if (sells) return { pair: sells, side: 'sell' };
  if (from === to) return refusal('next.same_coin', 'Choose two different coins.');
  const dollars = new Set(pairs.map((one) => one.quote));
  if (!dollars.has(from) && !dollars.has(to)) {
    const [quote] = dollars;
    if (!quote) return refusal('next.no_coin', 'This pair can’t be traded right now.');
    return refusal('next.two_steps', `This goes through ${quote}: sell your ${from} first, then buy ${to}.`);
  }
  const coin = dollars.has(from) ? to : from;
  return restricted.includes(coin)
    ? refusal('next.coin_closed', `${coin} can’t be bought or sold right now.`)
    : refusal('next.no_coin', `You can’t buy or sell ${coin} here to own it.`);
}

/** The smallest order the exchange takes, on the coin's own steps and at the price that makes it largest. */
const leastOf = (pair: ConvertPair, price: Scaled): Scaled => {
  const least = upTo(div(dec(pair.minOrderNotional) ?? ZERO, price, 'ceil'), pair.lotSize);
  return least > ZERO ? least : (dec(pair.lotSize) ?? ZERO);
};

export interface AskFacts {
  readonly around: Around;
  readonly have: Have;
  /** The step that makes one balance of both sides, and why it didn't come when it was last asked for. */
  readonly join?: { readonly refused: string | null; readonly next: NonNullable<Problem['next']> };
}

export function swapOf(ask: SwapAsk, { pair, side }: { pair: ConvertPair; side: CoinSide }, facts: AskFacts): Swap {
  const typed = 'give' in ask ? ask.give : ask.get;
  const amount = typed === 'all' ? null : dec(typed);
  if (typed !== 'all' && (amount === null || amount <= ZERO)) return NOTHING;
  const { around } = facts;
  const [best, limit] = [dec(side === 'buy' ? around.ask : around.bid), dec(around.limit)];
  if (best === null || limit === null || best <= ZERO || limit <= ZERO) return stopped('price', 'Wait for a fresh price.');
  return (side === 'buy' ? buy : sell)({ give: 'give' in ask, amount, pair, best, limit }, facts);
}

/**
 * The same for a price of the person's own: the draft that waits for it. The orders judge that one, so a form and a sentence follow the
 * same rules. A sale by what it should bring counts both fees, as if it waited.
 */
export function waitingFor(ask: SwapAsk, { pair, side }: { pair: ConvertPair; side: CoinSide }, facts: AskFacts): CoinDraft | null {
  const typed = 'give' in ask ? ask.give : ask.get;
  const [amount, at] = [typed === 'all' ? null : dec(typed), dec(ask.at)];
  if (at === null || at <= ZERO || (typed !== 'all' && (amount === null || amount <= ZERO))) return null;
  const market = pair.symbol;
  const order = { market, kind: 'limit', price: str(at), stop: 'none', target: 'none' } as const;
  if (side === 'buy') {
    const size =
      amount === null
        ? { in: 'free' as const, amount: '1' }
        : { in: 'give' in ask ? ('quote' as const) : ('base' as const), amount: str(amount) };
    return { do: 'open', side: 'long', size, ...order };
  }
  const { coin } = facts.have;
  if (amount === null) return { do: 'close', market, share: '1', kind: 'limit', price: str(at) };
  const bps = add(dec(facts.around.venueBps) ?? ZERO, dec(facts.around.ownBps) ?? ZERO);
  const wants = 'give' in ask ? amount : div(amount, mul(at, sub(ONE, div(bps, dec('10000')!, 'ceil')), 'floor'), 'ceil');
  const size = 'give' in ask ? downTo(wants, pair.lotSize) : upTo(wants, pair.lotSize);
  if (size >= downTo(coin, pair.lotSize) && wants <= coin) return { do: 'close', market, share: '1', kind: 'limit', price: str(at) };
  // The size itself, so that nothing is lost when it is turned into a share and back.
  return { do: 'open', side: 'short', size: { in: 'base', amount: str(size) }, ...order };
}

interface Typed {
  /** It counts what leaves, not what arrives. */
  readonly give: boolean;
  /** Null: all of it. */
  readonly amount: Scaled | null;
  readonly pair: ConvertPair;
  readonly best: Scaled;
  readonly limit: Scaled;
}

function told(
  side: CoinSide,
  size: Scaled,
  pair: ConvertPair,
  { around }: AskFacts,
  draft: CoinDraft,
  smallest: Scaled,
  problems: Problem[],
): Swap {
  const now = estimate(side, size, around);
  const most = dec(pair.maxPerConvert?.amount);
  const worth = mul(size, dec(around.limit)!, 'ceil');
  if (most !== null && pair.maxPerConvert!.asset === pair.quote && worth > most)
    problems = [stop('size', `At most ${getsCents(most)} ${pair.quote} can go in one step.`, { fits: str(most) }), ...problems];
  const [bid, ask] = [dec(around.bid), dec(around.ask)];
  const middle = bid !== null && ask !== null ? add(bid, ask) / 2n : null;
  const fee = now && add(now.fees.venue, now.fees.own);
  const off = now && middle !== null ? mul(now.average > middle ? sub(now.average, middle) : sub(middle, now.average), size, 'ceil') : null;
  const [from, to] = side === 'buy' ? [pair.quote, pair.base] : [pair.base, pair.quote];
  return {
    problems,
    gives: now && { asset: from, amount: str(now.gives) },
    gets: now && { asset: to, amount: str(now.gets > ZERO ? now.gets : ZERO) },
    worst: now && str(now.worst > ZERO ? now.worst : ZERO),
    price: now && str(now.average),
    cost: off === null || fee === null ? null : str(add(off, fee)),
    fee: fee === null ? null : str(fee),
    smallest: str(smallest),
    draft: problems.some((one) => one.weight === 'stops') ? null : draft,
  };
}

/**
 * What somebody types to spend is the most they spend: the size whose cost stays within it even at the worst price the order may go to.
 * The exchange takes its fee of a purchase in the coin, so nothing comes on top.
 */
const sizeWithin = (spend: Scaled, limit: Scaled, lotSize: string): Scaled => downTo(div(spend, limit, 'floor'), lotSize);
/** The same for dollars that somebody named, and the worst price of that order: our service counts it with the very same sum. */
function buysFor(spend: Scaled, { best, limit }: { best: Scaled; limit: Scaled }, { lotSize, tickSize }: ConvertPair) {
  const made = buysWithin({ spend: str(spend), best: str(best), worst: str(limit), lot: lotSize, tick: tickSize });
  return { size: dec(made.size)!, limit: made.worst };
}

function buy(typed: Typed, facts: AskFacts): Swap {
  const { give, amount, pair, best, limit } = typed;
  const { dollars, held = ZERO } = facts.have;
  const { base, quote, lotSize } = pair,
    named = give && amount !== null ? buysFor(amount, { best, limit }, pair) : null;
  /** Null: more than both sides hold. */
  const apart = (field: Problem['field'], needs: Scaled, more: Partial<Problem> = {}): Problem | null => {
    const [words, { join }] = [apartWords(facts.have, needs, quote), facts];
    return words === null ? null : stop(field, join?.refused ?? words, { ...more, ...(join ? { next: join.next } : {}) });
  };
  const problems: Problem[] = [];
  if (dollars <= ZERO) {
    const none = held > ZERO ? heldWords(quote) : `You have no ${quote} to buy with in trading.`;
    problems.push(apart('account', ZERO) ?? stop('account', none));
    // What an amount would buy and cost is known without the dollars for it.
    if (amount === null) return { ...NOTHING, problems };
  }
  const most = sizeWithin(dollars, limit, lotSize);
  const least = leastOf(pair, best);
  const smallest = mul(least, give ? limit : best, 'ceil');
  const draft = (size: Scaled): CoinDraft => ({
    do: 'open',
    market: pair.symbol,
    side: 'long',
    // Dollars stay dollars: the price can rise before the review, and then they buy less instead of costing more.
    size: give && amount !== null ? { in: 'quote', amount: str(amount) } : { in: 'base', amount: str(size) },
    kind: 'market',
    stop: 'none',
    target: 'none',
  });
  const free = `You have ${getsCents(dollars)} ${quote} to buy with.`;
  let size = amount === null ? most : (named?.size ?? upTo(downTo(amount, lotSize), lotSize));
  if (dollars <= ZERO) {
    // Said above.
  } else if (amount !== null && give && amount > dollars) {
    const fits = { fits: str(downTo(dollars, '0.01')) };
    problems.push(apart('size', amount, fits) ?? stop('size', free, fits));
  } else if (!named && size > most) {
    const costs = mul(size, limit, 'ceil');
    const needs = `This needs up to ${paysCents(costs)} ${quote}, because the price can move while it goes out.`;
    problems.push(apart('size', costs) ?? stop('size', `${needs} ${free}`));
  }
  if (size < least) {
    size = least;
    problems.push(stop('size', `The smallest buy is about ${paysCents(smallest)} ${quote} now.`));
  }
  if (!give && amount !== null && compare(size, amount) !== 0 && size > least)
    problems.push({ field: 'size', words: `${base} goes in steps of ${shown(lotSize)}: this is ${shown(str(size))}.`, weight: 'warns' });
  const at = named ? { ...facts, around: { ...facts.around, limit: named.limit } } : facts;
  return told('buy', size, pair, at, draft(size), smallest, problems);
}

function sell({ give, amount, pair, best, limit }: Typed, facts: AskFacts): Swap {
  const { coin } = facts.have;
  const { base, quote, lotSize } = pair;
  if (coin <= ZERO) return stopped('size', nothingWords(base));
  const problems: Problem[] = [];
  const all = downTo(coin, lotSize);
  // Less than one step can't be sold at all, so there is nothing to say about what it would bring.
  if (all === ZERO) return stopped('size', `Your ${shown(str(coin))} ${base} stays: ${base} sells in steps of ${shown(lotSize)}.`);
  const least = leastOf(pair, limit);
  const bps = [facts.around.venueBps, facts.around.ownBps].map((one) => dec(one) ?? ZERO).reduce(add);
  const kept = sub(ONE, div(bps, dec('10000')!, 'ceil'));
  const wants = amount === null ? all : give ? amount : div(amount, mul(best, kept, 'floor'), 'ceil');
  let size = give || amount === null ? downTo(wants, lotSize) : upTo(wants, lotSize);
  if (wants > coin) problems.push(stop('size', `You have ${shown(str(coin))} ${base} free to sell.`));
  else {
    if (size > all) size = all;
    if (size < least && !sellsAll(facts.have, size, lotSize))
      problems.push(
        stop('size', `The smallest sale is ${shown(str(least))} ${base} now, about ${paysCents(mul(least, best, 'ceil'))} ${quote}.`),
      );
    else problems.push(...unsoldStep(coin, size, base, lotSize));
  }
  // A share is rounded up, so that the last step isn't lost when it is turned into an amount again.
  const share = size >= all ? ONE : div(size, coin, 'ceil');
  const draft: CoinDraft = { do: 'close', market: pair.symbol, share: str(share), kind: 'market', orders: 'keep' };
  return told('sell', size > ZERO ? size : least, pair, facts, draft, least, problems);
}

/**
 * Why our service would turn this purchase down as too small, judged as it judges it: at the worst price. The amount it names buys one step
 * more than the smallest order, in whole dollars, so that it still goes when the price has moved a little by the time somebody typed it.
 */
export function tooSmallToBuy(size: Scaled, pair: ConvertPair, { ask, limit }: Pick<Around, 'ask' | 'limit'>): Refusal | null {
  const [min, best, worst] = [dec(pair.minOrderNotional), dec(ask), dec(limit)];
  if (min === null || best === null || worst === null || best <= ZERO || worst <= ZERO) return null;
  if (mul(size, worst, 'ceil') >= min) return null;
  const goes = upTo(mul(add(leastOf(pair, best), dec(pair.lotSize) ?? ZERO), worst, 'ceil'), '1');
  return refusal(
    'next.too_small',
    `Too small: the exchange takes orders from ${shown(str(min))} ${pair.quote}, and ${pair.base} goes in steps of ${shown(pair.lotSize)}. Type ${shown(str(goes))} ${pair.quote} or more.`,
  );
}

const NO_EXITS = 'A coin gets its stop and its target once it is yours. Leave them out, and set them then.';
export interface Sized {
  readonly side: CoinSide;
  readonly size: Scaled;
  /** The dollars somebody typed: the size follows the price, and what it costs never goes past them. */
  readonly within?: Scaled;
}
/** How much of the coin a draft is about. It refuses whatever our service can't do exactly as it is asked. */
export function sizeOf(draft: CoinDraft, pair: ConvertPair, { around, have }: AskFacts): Sized | Refusal {
  const cant = (words: string) => refusal('next.not_for_coins', words);
  if (draft.kind !== 'market' || draft.wait !== undefined) return cant(ONLY_AT);
  const [best, limit] = [dec(draft.do === 'open' ? around.ask : around.bid), dec(around.limit)];
  if (best === null || limit === null || best <= ZERO || limit <= ZERO)
    return refusal('next.price_unread', 'The price can’t be read right now. Nothing was sent.');
  if (draft.do === 'close') {
    if (draft.stopTo !== undefined || draft.targetTo !== undefined) return cant(NO_EXITS);
    if (draft.orders === 'cancel') return cant('Selling a coin doesn’t cancel what else rests in its market. Cancel that first.');
    const share = dec(draft.share);
    if (share === null || share <= ZERO || share > ONE) return refusal('next.no_size', 'Type how much you want to sell.');
    const size = downTo(mul(have.coin, share, 'floor'), pair.lotSize);
    if (have.coin <= ZERO) return refusal('next.nothing_to_sell', nothingWords(pair.base));
    return size > ZERO
      ? { side: 'sell', size }
      : refusal('next.too_small', `That is less than one step of ${shown(pair.lotSize)} ${pair.base}.`);
  }
  if (draft.side !== 'long')
    return cant(
      have.coin > ZERO
        ? `Set a limit price to sell ${pair.base} here. To sell it at the price of now, open ${pair.base} on Home and press Sell.`
        : 'You can only sell a coin you own. A bet on a falling price goes through its futures market.',
    );
  if (draft.stop !== 'none' || draft.target !== 'none') return cant(NO_EXITS);
  if (draft.when !== undefined || (draft.lasts !== undefined && draft.lasts !== 'now or never')) return cant(ONLY_AT);
  if (draft.closesOnly || (draft.leverage !== undefined && dec(draft.leverage) !== ONE))
    return cant('A coin is bought with your own money only: no leverage, and nothing to close.');
  const amount = dec(draft.size.amount);
  if (amount === null || amount <= ZERO) return refusal('next.no_size', 'Type how much you want to buy.');
  const size =
    draft.size.in === 'base'
      ? downTo(amount, pair.lotSize)
      : draft.size.in === 'quote'
        ? buysFor(amount, { best, limit }, pair).size
        : draft.size.in === 'free' && amount <= ONE
          ? downTo(div(mul(have.dollars, amount, 'floor'), limit, 'floor'), pair.lotSize)
          : null;
  if (size === null) return cant('Say how much in dollars or in the coin: a coin has no stop to count a risk from.');
  if (draft.size.in === 'base' && size !== amount)
    return refusal('next.off_step', `${pair.base} goes in steps of ${shown(pair.lotSize)}. Type ${shown(str(size))} instead.`);
  const small = tooSmallToBuy(size, pair, around);
  if (small) return small;
  return size > ZERO
    ? { side: 'buy', size, ...(draft.size.in === 'quote' ? { within: amount } : {}) }
    : refusal('next.too_small', `That is less than one step of ${shown(pair.lotSize)} ${pair.base}.`);
}
