/**
 * An order for a coin that a person owns or wants to own, at a price of their own. The exchange keeps what it needs aside until it fills
 * or is cancelled: the whole price in dollars for a purchase, the coin itself for a sale. There is no leverage, nothing to close and no
 * liquidation, so none of the rules of a future apply here. At the price of now a coin goes through `moves/coins.ts`.
 */
import { div, mul } from '@intafaced/money-math';
import { add, dec, str, sub, ZERO, type Scaled } from '../../../data/decimal';
import {
  canonical,
  clampToBand,
  keys,
  limitRests,
  newOrdersStopped,
  onStep,
  priceStepOf,
  sizeBelowMinimum,
  sizeFromValue,
  slippageLimit,
  valuedAt,
  type OrderIntent,
} from '../../../features/trade/plain';
import type { VenuePreview } from '../../../features/trade/venue-api';
import type { Draft, Preview, Problem } from '../../plug';
import { apartWords, downTo, getsCents, paysCents, sellsAll, unsoldStep } from '../moves/coin-figures';
import type { Facts } from './facts';
import { CHANGED, first, newDraft, unchanged, type Plan, type Planned } from './plan';
import { blank, CLOSED, feeUnread, onlyCancels, onlyCancelsWhy, OWN_RULE, PASSED, type Found, type Judged } from './rules';
import { ourWayOut } from './so-far';
import { coinOf, feeFirst, passedWords, shown, type Refusal } from './words';

export type CoinDraft = Extract<Draft, { do: 'open' | 'close' }>;
export const isCoin = ({ market }: Pick<Facts, 'market'>): boolean => market.kind === 'spot';
/** A coin is sold at the fee they agreed to, even if that is less than we ask now. The exchange can't take one from who never agreed to any. */
export const sellsAtAgreed = ({ feeAllowed, feeAgreed }: Pick<Facts, 'feeAllowed' | 'feeAgreed'>): boolean =>
  feeAllowed !== false || (dec(feeAgreed ?? null) ?? ZERO) > ZERO;
/** The draft as one about a coin. Null: it is about a future, or about something that was sent before. */
export const ofCoin = (draft: Draft, f: Facts): CoinDraft | null =>
  isCoin(f) && (draft.do === 'open' || draft.do === 'close') ? draft : null;

const ONE = dec('1')!;
const BPS = dec('10000')!;
const shareOf = (value: Scaled, bps: Scaled): Scaled => div(mul(value, bps, 'ceil'), BPS, 'ceil');

/** What the order takes and brings once all of it has gone through at its own price. Every rounding goes against the person. */
export interface CoinFees {
  /** What the exchange takes: of a purchase in the coin, of a sale in dollars. */
  readonly venue: Scaled;
  /** What we take, in dollars. A purchase has none. */
  readonly own: Scaled;
}
export interface CoinOrder {
  readonly side: 'buy' | 'sell';
  readonly size: string;
  readonly price: string;
  /** Nobody trades at this price yet, so it waits. */
  readonly rests: boolean;
  /** All that is free of the coin goes. */
  readonly whole: boolean;
  /** Null: a rate isn't known. */
  readonly fees: CoinFees | null;
  /** The figures with these fees: ours first, and in a review those the exchange names. */
  readonly with: (fees: CoinFees | null) => Preview;
}

const NO_EXITS = 'A coin gets its stop and its target once it is yours. Leave them out, and set them then.';
const ONLY_AT = 'An order for a coin can wait for a price of its own, and for nothing else yet.';

/** What the contract can ask and a coin can't do, in words. */
function cannot(draft: CoinDraft): { field: Problem['field']; words: string } | null {
  if (draft.kind !== 'limit') return { field: 'price', words: 'Set a price for it.' };
  if (draft.do === 'close') {
    if (draft.stopTo !== undefined || draft.targetTo !== undefined) return { field: 'stop', words: NO_EXITS };
    return draft.orders === 'cancel'
      ? { field: 'market', words: 'Selling a coin doesn’t cancel what else waits in its market. Cancel that first.' }
      : null;
  }
  if (draft.stop !== 'none' || draft.target !== 'none') return { field: 'stop', words: NO_EXITS };
  if (draft.when !== undefined || (draft.lasts !== undefined && draft.lasts !== 'rests' && draft.lasts !== 'maker only'))
    return { field: 'price', words: ONLY_AT };
  if (draft.closesOnly || (draft.leverage !== undefined && dec(draft.leverage) !== ONE))
    return { field: 'leverage', words: 'A coin is bought with your own money only: no leverage, and nothing to close.' };
  return null;
}

type Side = CoinOrder['side'];
type Say = (field: Problem['field'], code: string, words: string) => void;

/** On its step, inside what the exchange takes, and not so far past the price of now that it can only be a slip of the hand. */
function priceOf(wanted: string | undefined, side: Side, f: Facts, stops: Say): { price: string; rests: boolean } | null {
  const { market, best } = f;
  const coin = coinOf(market.symbol);
  if ((dec(wanted) ?? ZERO) <= ZERO) {
    stops('price', 'next.price_missing', 'Set a price above zero.');
    return null;
  }
  const step = priceStepOf(market, wanted!);
  if (!onStep(wanted!, step)) {
    stops('price', 'next.price_step', `Prices in ${coin} move in steps of ${shown(step)}.`);
    return null;
  }
  const price = canonical(wanted!);
  const meets = side === 'buy' ? best?.ask : best?.bid;
  if (!meets) {
    stops('price', 'next.no_price', `There is no price for ${coin} right now, so yours can't be checked. Try again in a moment.`);
    return null;
  }
  const rests = limitRests(side, 'GTC', price, meets);
  const worst = rests || f.capBps === null ? null : slippageLimit(side, best, f.capBps, market.tickSize);
  if (worst !== null && (side === 'buy' ? dec(price)! > dec(worst)! : dec(price)! < dec(worst)!))
    stops(
      'price',
      'next.limit_past_worst',
      `At ${shown(price)} it would ${side} far past the price of now, ${shown(meets)}. Check the price, or ${side} at the price of now.`,
    );
  const band = market.priceBand?.known ? market.priceBand.value : null;
  if (band && clampToBand(price, band, market.tickSize).outside)
    stops(
      'price',
      'next.price_outside_band',
      `The exchange takes prices between ${shown(band.bandLow)} and ${shown(band.bandHigh)} right now.`,
    );
  return { price, rests };
}

/** How much of the coin a draft is about, on the market's steps. `exactly`: an order that waits already gets another price or size. */
function sizeOf(draft: CoinDraft, side: Side, at: string, f: Facts, stops: Say): string | null {
  const { market, coins, best } = f;
  const { lotSize: lot, quoteAsset: quote } = market;
  const coin = coinOf(market.symbol);
  const minNotional = market.minOrderNotional ?? null;
  const worthAt = valuedAt(side, at, best?.ask ?? null);
  const least = (one: { minSize: string }): null => {
    stops(
      'size',
      'trade.below_min_notional',
      `The smallest order here is ${shown(one.minSize)} ${coin}${minNotional ? `, worth at least ${shown(minNotional)} ${quote}` : ''}.`,
    );
    return null;
  };
  const checked = (size: Scaled): string | null => {
    if (size <= ZERO) {
      stops('size', 'next.size_missing', `That is less than one step of ${shown(lot)} ${coin}.`);
      return null;
    }
    const small = sizeBelowMinimum({ size: str(size), price: at, lot, minNotional, worthAt });
    if (side === 'sell' && coins && sellsAll(coins, size, lot)) return str(size);
    return small ? least(small) : str(size);
  };
  if (draft.do === 'close') {
    const share = dec(draft.share);
    if (share === null || share <= ZERO || share > ONE) {
      stops('size', 'next.share', 'Say how much to sell, up to all of it.');
      return null;
    }
    if (coins && coins.coin <= ZERO) {
      stops('size', 'next.nothing_to_sell', `You have no ${coin} free to sell in trading.`);
      return null;
    }
    return coins ? checked(downTo(mul(coins.coin, share, 'floor'), lot)) : null;
  }
  const amount = dec(draft.size.amount);
  if (amount === null || amount <= ZERO) {
    stops('size', 'next.size_missing', 'Set a size above zero.');
    return null;
  }
  if (draft.size.in === 'base') {
    if (onStep(draft.size.amount, lot)) return checked(amount);
    stops('size', 'next.size_step', `Sizes in ${coin} move in steps of ${shown(lot)}.`);
    return null;
  }
  if (draft.size.in === 'quote') {
    const bought = sizeFromValue({ value: draft.size.amount, price: at, lot, minNotional, worthAt });
    return bought.ok ? canonical(bought.size) : bought.reason === 'below_minimum' ? least(bought) : null;
  }
  if (draft.size.in === 'free' && side === 'buy' && amount <= ONE)
    return coins ? checked(downTo(div(mul(coins.dollars, amount, 'floor'), dec(at)!, 'floor'), lot)) : null;
  stops('size', 'next.not_for_coins', 'Say how much in dollars or in the coin: a coin has no stop to count a risk from.');
  return null;
}

/** Every rule for it, in the order a person can fix them. Pure: the same facts give the same answer. */
export function judgeCoin(draft: CoinDraft, f: Facts): Judged<CoinOrder> {
  const { market, best, status, coins } = f;
  const coin = coinOf(market.symbol);
  const quote = market.quoteAsset;
  // "Short" is only how the contract names the side: what is sold here is a coin that is there.
  const side: Side = draft.do === 'open' && draft.side === 'long' ? 'buy' : 'sell';
  const problems: Found[] = [];
  const stops: Say = (field, code, words) => void problems.push({ field, code, words, weight: 'stops' });

  const closed = newOrdersStopped(market);
  // What is owned can still be sold where nothing new may be bought.
  if (closed && (side === 'buy' || (closed !== 'close_only' && closed !== 'delisted_here')))
    stops('market', `next.market_${closed}`, `${coin} ${CLOSED[closed]}.`);
  else if (onlyCancels(f)) stops('market', ...onlyCancelsWhy(f, `${coin} takes no new orders right now.`));
  if (side === 'buy') {
    if (f.ownRule)
      problems.push({
        field: 'account',
        code: OWN_RULE[f.ownRule.rule],
        words: f.ownRule.words,
        weight: f.ownRule.holds ? 'stops' : 'warns',
      });
    if (f.rulesUnread)
      problems.push({
        field: 'account',
        code: 'next.rules_unread',
        words: "Your own limits can't be read right now. If one of them is met, this order is turned down.",
        weight: 'warns',
      });
  }
  const odd = cannot(draft);
  if (odd) stops(odd.field, 'next.not_for_coins', odd.words);
  if (!coins) stops('account', 'next.account_unread', "Your balance can't be read right now, so this can't be checked.");

  const priced = priceOf(draft.price, side, f, stops);
  const size = priced && sizeOf(draft, side, priced.price, f, stops);
  if (priced && draft.do === 'open' && draft.lasts === 'maker only') {
    const meets = side === 'buy' ? best?.ask : best?.bid;
    if (!market.timeInForce.includes('ALO')) stops('price', 'next.post_not_offered', `Post only isn't possible in ${coin}.`);
    else if (!priced.rests)
      stops(
        'price',
        'next.post_would_trade',
        `At ${shown(priced.price)} it would trade at once, and post only means that it waits. Set a price ${side === 'buy' ? 'below' : 'above'} ${shown(meets!)}.`,
      );
  } else if (priced && !priced.rests) {
    const passed = passedWords(side === 'buy' ? 'long' : 'short', priced.price, (side === 'buy' ? best?.ask : best?.bid)!);
    if (passed) problems.push({ field: 'price', code: PASSED, words: passed, weight: 'warns' });
  }
  // A purchase has no fee of ours, so nobody has to agree to one. A sale goes at what they agreed to, so only who never did is asked.
  if (side === 'sell' && f.feeAllowed === null) problems.push(feeUnread(f));
  else if (side === 'sell' && !sellsAtAgreed(f))
    problems.push({
      field: 'account',
      code: 'next.fee_not_allowed',
      words: feeFirst(f.status).words,
      weight: 'stops',
      allow: 'fee',
    });

  const none = blank(f);
  const now = { ...none.before, free: coins ? str(coins.dollars) : null };
  const plain: Preview = { ...none, before: now, after: now };
  if (!priced || !size) return { problems, order: null, preview: { ...plain, problems } };

  const { price, rests } = priced;
  const [many, at] = [dec(size)!, dec(price)!];
  const holds = mul(many, at, 'ceil');
  if (coins && side === 'buy' && holds > coins.dollars) {
    const apart = apartWords(coins, holds, quote);
    const words = apart ?? `This needs ${paysCents(holds)} ${quote}, and you have ${getsCents(coins.dollars)} ${quote} to buy with.`;
    problems.push({ field: 'size', code: 'next.margin_short', words, weight: 'stops', ...(apart ? { allow: 'balance' as const } : {}) });
  }
  if (coins && side === 'sell' && many > coins.coin)
    stops('size', 'next.not_enough', `You have ${shown(str(coins.coin))} ${coin} free to sell.`);
  const whole = side === 'sell' && coins !== undefined && coins !== null && sub(coins.coin, many) < (dec(market.lotSize) ?? ZERO);
  if (coins && side === 'sell') problems.push(...unsoldStep(coins.coin, many, coin, market.lotSize));

  /** What it trades at if all of it went now, or once its price is there. */
  const fills = rests ? at : dec((side === 'buy' ? best?.ask : best?.bid) ?? price)!;
  const rate = rests ? market.makerFeeBps : market.takerFeeBps;
  const [venueBps, ownBps] = [
    rate.known ? dec(rate.value) : null,
    side === 'buy' ? ZERO : (dec(sellsAtAgreed(f) ? ourWayOut(f) : status.builder?.feeBps) ?? ZERO),
  ];
  const gross = mul(many, fills, side === 'buy' ? 'ceil' : 'floor');
  const fees = venueBps === null ? null : { venue: shareOf(side === 'buy' ? many : gross, venueBps), own: shareOf(gross, ownBps) };
  const figures = (fee: CoinFees | null): Preview => {
    const inDollars = fee && (side === 'buy' ? { venue: mul(fee.venue, fills, 'ceil'), own: ZERO } : fee);
    const paid = inDollars && add(inDollars.venue, inDollars.own);
    const gets = fee && (side === 'buy' ? sub(many, fee.venue) : sub(sub(gross, fee.venue), fee.own));
    // Until its price is there a sale changes nothing, and a purchase only sets its price aside.
    const free = coins ? (side === 'buy' ? sub(coins.dollars, holds) : rests ? coins.dollars : gets && add(coins.dollars, gets)) : null;
    const used = dec(now.marginUsed);
    return {
      ...plain,
      problems,
      ...(coins ? { effect: side === 'buy' ? (coins.coin > ZERO ? 'adds' : 'opens') : whole ? 'closes' : 'shrinks' } : {}),
      size,
      value: str(rests ? holds : gross),
      price: str(fills),
      worst: rests ? null : price,
      fee: paid === null ? null : str(paid),
      ...(inDollars ? { feeParts: { venue: str(inDollars.venue), platform: str(inDollars.own) } } : {}),
      ...(gets !== null && gets > ZERO ? { arrives: { asset: side === 'buy' ? coin : quote, amount: str(gets) } } : {}),
      after: {
        // What the account is worth with one more coin in it, or one less, isn't worked out.
        equity: rests ? now.equity : null,
        free: free === null ? null : str(free > ZERO ? free : ZERO),
        marginUsed: rests && side === 'buy' ? (used === null ? null : str(add(used, holds))) : now.marginUsed,
      },
    };
  };
  const order = problems.some((one) => one.weight === 'stops') ? null : { side, size, price, rests, whole, fees, with: figures };
  return { problems, order, preview: figures(fees) };
}

const FEE_UNKNOWN: Refusal = {
  refused: 'next.fee_unknown',
  words: 'The fee isn’t known right now, so nothing can go out. Try again in a moment.',
};
const TOO_SMALL: Refusal = { refused: 'next.too_small', words: 'The fees would take all of it. Type more.' };

/** What the exchange itself says it takes from this order. Null: it doesn't say, and then our own sum of its rates stands. */
function namedBy(its: VenuePreview, side: Side, coin: string): CoinFees | null {
  if (!its.venueFee?.known || !its.builderFee?.known) return null;
  const { asset, amount } = its.venueFee.value;
  const [venue, own] = [dec(amount), dec(its.builderFee.value.amount)];
  const right = side === 'buy' ? asset === coin && own === ZERO : asset !== coin;
  return right && venue !== null && own !== null ? { venue, own } : null;
}

/** What a person agrees to: the amount, the direction, the price, what is kept aside for it, the fee, and what reaches them. */
function wordsOf({ side, size, price, rests }: CoinOrder, made: Preview, coin: string, quote: string): string {
  const fee = paysCents(dec(made.fee) ?? ZERO);
  const gets = dec(made.arrives?.amount) ?? ZERO;
  if (side === 'buy') {
    const most = paysCents(mul(dec(size)!, dec(price)!, 'ceil'));
    return [
      `Buy ${shown(size)} ${coin} at ${shown(price)} or less, for at most ${most} ${quote}.`,
      rests
        ? `It waits until the price gets there, and until then ${most} ${quote} is kept aside for it. Then ${shown(str(gets))} ${coin} reaches you, after a fee of about ${fee} ${quote}.`
        : `${shown(str(gets))} ${coin} reaches you, after a fee of about ${fee} ${quote}. What can’t be had for that price now waits for it.`,
    ].join(' ');
  }
  return [
    `Sell ${shown(size)} ${coin} at ${shown(price)} or more, for about ${getsCents(gets)} ${quote} after fees of about ${fee} ${quote}.`,
    rests
      ? `It waits until the price gets there, and until then the ${shown(size)} ${coin} is kept aside for it.`
      : 'What can’t be sold for that price now waits for it.',
  ].join(' ');
}

const rateOf = (rate: NonNullable<VenuePreview['rates']>['makerFeeBps'] | undefined) => (rate?.known ? dec(rate.value) : null);
const chargedIn = (fee: VenuePreview['venueFee']) => (fee?.known ? fee.value.asset : null);

/** The limit and quantity are fixed. Compare the exchange's rates directly: a sale can take several bids,
 * so dividing its fee by the best bid alone gives the wrong rate. */
export function sameCoinTerms(plan: Plan, b: Preview, quote: VenuePreview, side: Side): boolean {
  const { preview: a, coinQuote: before } = plan;
  if (
    !before ||
    before.role !== quote.role ||
    dec(a.worst) !== dec(b.worst) ||
    dec(a.size) !== dec(b.size) ||
    a.arrives?.asset !== b.arrives?.asset ||
    chargedIn(before.venueFee) !== chargedIn(quote.venueFee) ||
    chargedIn(before.builderFee) !== chargedIn(quote.builderFee) ||
    rateOf(before.rates?.makerFeeBps) !== rateOf(quote.rates?.makerFeeBps) ||
    rateOf(before.rates?.takerFeeBps) !== rateOf(quote.rates?.takerFeeBps) ||
    dec(before.builderFeeBps) !== dec(quote.builderFeeBps)
  )
    return false;
  // A buyer pays the fee in the coin. Its dollar equivalent moves with the book.
  if (side === 'buy') return dec(a.arrives?.amount) === dec(b.arrives?.amount);
  const first = dec(a.fee),
    next = dec(b.fee);
  if (first === null || next === null) return false;
  if (a.worst == null) return first === next && dec(a.arrives?.amount) === dec(b.arrives?.amount);
  // Two full fills at the same published rates can cost different dollar amounts. Only the
  // exchange's average includes every level. A changed fill quantity may also change the maker share.
  if (
    before.fill?.known &&
    quote.fill?.known &&
    rateOf(quote.rates?.takerFeeBps) !== null &&
    dec(before.fill.value.amount) === dec(a.size) &&
    dec(quote.fill.value.amount) === dec(b.size)
  ) {
    const was = dec(before.fill.value.averagePrice),
      now = dec(quote.fill.value.averagePrice);
    if (was !== null && now !== null && was > ZERO && now > ZERO && was !== now && first * now === next * was) return true;
  }
  // The limit still bounds the sale. A move in one bid can change a fraction of a cent in fees.
  // Use the very same rounding as the review, including each fee when the exchange names both.
  const sameCost = (was?: string, now?: string) => {
    const left = dec(was),
      right = dec(now);
    return left !== null && right !== null && paysCents(left) === paysCents(right);
  };
  return (
    paysCents(first) === paysCents(next) &&
    sameCost(a.feeParts?.venue, b.feeParts?.venue) &&
    sameCost(a.feeParts?.platform, b.feeParts?.platform)
  );
}

export function planCoin(draft: CoinDraft, f: Facts): Planned {
  const { problems, order, preview } = judgeCoin(draft, f);
  if (!order) return { ok: false, refusal: first(problems) ?? { refused: 'next.failed', words: 'This can’t be worked out right now.' } };
  const { market, owner } = f;
  const coin = coinOf(market.symbol);
  const { side, size, price } = order;
  const post = draft.do === 'open' && draft.lasts === 'maker only';
  const intent: OrderIntent = {
    kind: 'place_order',
    symbol: market.symbol,
    side,
    type: 'limit',
    amount: size,
    price,
    timeInForce: post ? 'ALO' : 'GTC',
    reduceOnly: false,
    clientOrderKey: keys.order(owner, market.symbol, newDraft()),
    builderFee: null,
  };
  const say = (made: Preview, at = order): Pick<Plan, 'preview' | 'words'> => ({
    preview: made,
    words: `${wordsOf(at, made, coin, market.quoteAsset)}${post ? ' It is post only: the exchange turns it down if it would trade at once.' : ''}`,
  });
  /** What was reviewed: the size doesn't follow the balance on the way out. */
  const fixed: CoinDraft = {
    do: 'open',
    market: market.symbol,
    side: side === 'buy' ? 'long' : 'short',
    size: { in: 'base', amount: size },
    kind: 'limit',
    price,
    stop: 'none',
    target: 'none',
    ...(post ? { lasts: 'maker only' } : {}),
  };
  return {
    ok: true,
    plan: {
      market: market.symbol,
      ...say(preview),
      priced: (its, now) => {
        const current = now ? judgeCoin(fixed, now).order : order;
        if (!current) return CHANGED;
        const fees = namedBy(its, side, coin) ?? current.fees;
        if (!fees) return FEE_UNKNOWN;
        const made = current.with(fees);
        return made.arrives ? say(made, current) : TOO_SMALL;
      },
      steps: [
        {
          do: 'order',
          words: `Your order to ${side} ${shown(size)} ${coin} waits at ${shown(price)}.`,
          intent,
          together: null,
        },
      ],
      spends: side === 'buy',
      closes: false,
      again: (now) => (unchanged(f, now) ? first(judgeCoin(fixed, now).problems) : CHANGED),
    },
  };
}
