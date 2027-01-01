/**
 * Buying and selling a coin a person owns. Our service fixes a price and keeps it, the person reads exactly that, and only that same
 * price can be accepted, signed and sent, once. What has no answer stands in the memory both fronts and every tab share: until the
 * exchange answers for it, nothing else goes out in that coin.
 */
import { compare, dec, str, sub, ZERO, add, type Scaled } from '../../../data/decimal';
import { mul } from '@intafaced/money-math';
import { practiceQuoteKey, venueClientOrderId } from '@intafaced/venue-contracts';
import {
  chooseSigner,
  createVenueActions,
  didNothing,
  draftId,
  holdBook,
  inMarket,
  planMemory,
  slippageLimit,
  whenConnected,
  type Acting,
  type ActionResult,
  type Box,
  type Held,
  type OrderIntent,
  type VenueApi,
  type VenueOrder,
  type VenueUp,
} from '../../../features/trade/plain';
import { accountStanding, accountTurn } from '../../../shared/account-stands';
import type { ConvertPair, ConvertPairs, ConvertQuote, VenueConvertApi } from '../../../features/trade/venue-convert-api';
import { holdMarket } from '../../../features/trade/venue/give-back';
import { mul as mulDec } from '../../base/dec';
import { capOf, slipOf, type OwnSlips } from '../../base/slippage';
import type { Dec, Draft, Outcome, Preview, Problem, Refused, Reviewed, Short } from '../../plug';
import type { Swap, SwapAsk } from '../../plug/markets';
import type { Allow, Offered } from '../access';
import { PRICE_LIVES_MS } from '../orders/facts';
import { arrived, heldBack } from '../orders/holds';
import { isVenueOrderWorking } from '../orders/order-status';
import { nearStep } from '../orders/so-far';
import {
  ANOTHER_ACCOUNT,
  bothFirst,
  clock,
  feeFirst,
  frozenFirst,
  notSent,
  refusedAs,
  shown,
  waitsForPrices,
  type Refusal,
} from '../orders/words';
import { PAUSED, sizeOf, swapOf, tooSmallToBuy, waitingFor, wayOf, type AskFacts, type Sized } from './coin-ask';
import {
  apartWords,
  estimate,
  fixed,
  getsCents,
  paysCents,
  refusal,
  unsoldStep,
  wordsOf,
  type Around,
  type CoinDraft,
  type CoinSide,
  type Figures,
  type Have,
} from './coin-figures';
import { leftBehind } from './left-behind';

const REVIEW_MS = 30_000;
const TRIES = 4;
/** After this long a review is a first look again. */
const FORGOTTEN_MS = 10 * 60_000;
const UNREADABLE = refusal(
  'next.no_memory',
  "This browser can't show what it sent before, so an order could go out twice. Nothing was sent.",
);
const FAILED = refusal('next.failed', 'That went wrong before anything was sent.');
const NOT_FILLED = refusal('next.not_filled', 'The price moved before the exchange could fill it. Nothing was bought or sold.');
const AWAY = refusal('next.exchange_away', "The exchange can't be reached right now. Nothing was sent.");
const WALLET_FIRST = refusal('next.no_wallet', 'Connect the wallet you trade with first.');
const TRADING_FIRST = refusal('trade.venue_session_needed', 'Allow trading in this tab first. Nothing was sent.');
const NOT_SAME = refusal('next.not_the_same', 'Our service answered with something else than what you asked for. Nothing was sent.');
const NO_CONNECTION: ReadonlySet<string> = new Set(['trade.wallet_connection_none', 'trade.wallet_connection_expired']);
const CONFIRM_WALLET = refusal(
  'next.confirm_wallet',
  'Your wallet has to confirm once more that it is yours. It can’t move anything with that.',
);
const UNHEARD = refusal(
  'next.no_answer',
  'Our own service gave no answer that could be read, so this press sent nothing. Try again in a moment.',
);
/** Our service says why in words for whoever runs it. These are the ones a person can meet, in words for them. */
const OWN_WORDS: Readonly<Record<string, string>> = {
  'trade.convert_quote_expired': 'This price is too old now. Nothing was sent. Review it again.',
  'trade.convert_window_unset': 'Coins can’t be bought or sold here yet. Nothing was sent.',
  'trade.convert_disabled': PAUSED,
  'trade.convert_no_price': 'Nobody offers a price for this coin right now. Nothing was sent.',
  'trade.convert_quote_key_reused': 'Two prices were asked for in the same moment. Nothing was sent. Try again.',
  'trade.venue_market_busy': 'Another order in this coin still waits for its answer. Nothing was sent.',
  builder_fee_not_published: 'Coins can’t be sold here yet: our fee for it isn’t set. Nothing was sent.',
};
const inOwnWords = (said: Refusal): Refusal => ({ ...said, words: OWN_WORDS[said.refused] ?? said.words });
const refusedHere = (answer: Parameters<typeof refusedAs>[0]): Refusal => inOwnWords(refusedAs(answer));
const NOTHING: Short = { equity: null, free: null, marginUsed: null };

/** What a screen shows before anybody presses: what is known this moment, or why it isn't. */
export interface Glance {
  /** The market list also knows about pairs that no longer allow instant conversions. */
  readonly limited: (from: string, to: string) => { status: 'limit_only' | 'cancel_only'; pair: ConvertPair; pricesAway?: boolean } | null;
  readonly pairs: () => ConvertPairs | { readonly why: string };
  readonly have: (pair: ConvertPair) => Have | { readonly why: string };
  /** `own`: how far from the best price this person lets it go. */
  readonly around: (pair: ConvertPair, side: CoinSide, own: Dec | null) => Around;
  /** Whether this market is one of coins and not of futures. */
  readonly isCoin: (market: string) => boolean;
}
export interface CoinsDeps {
  /** The person's own largest slippage. */
  readonly slips: () => OwnSlips;
  /** Asked for each time: a renewed sign-in has a client of its own. */
  readonly convert: () => VenueConvertApi;
  readonly venue: () => VenueApi;
  readonly status: () => VenueUp | null;
  readonly acting: () => Acting;
  /** What a person can buy with and sell now, asked for a review: never from what a screen remembers. */
  readonly have: (owner: string, pair: ConvertPair) => Promise<Have | Refusal>;
  readonly glance: Glance;
  /** What the orders say about one that waits at a price of its own. */
  readonly waiting: (draft: Draft) => Preview;
  /** Null: nobody has said yet what this wallet allowed here. */
  readonly missing: () => readonly Allow[] | null;
  readonly unread: () => readonly Allow[] | null;
  /** Answers as soon as it is known whether this browser may trade, or that nobody can say. */
  readonly mayTrade: () => Promise<boolean | null>;
  /** Whether their account is known to be frozen, as it is read this moment. */
  readonly isFrozen: () => boolean;
  /** The same, asked and waited for. Our service gives no permission to trade there, so none is offered. */
  readonly frozenNow: () => Promise<boolean>;
  /** Their wallet is one they brought, and asks them about each thing it signs. */
  readonly asksThem: () => boolean;
  readonly makesRoom?: (what: Offered) => string;
  readonly offer: (what: Offered) => NonNullable<Problem['next']>;
  /** Why it didn't come when it was last asked for. */
  readonly turnedDown: (what: Offered) => string | null;
  readonly standing: (market: string) => Short;
  readonly box?: Box;
  readonly locks?: Pick<LockManager, 'request'>;
  /** Something of ours may have changed the account. */
  readonly moved?: () => void;
  /** Something was written into the memory of what was sent, or taken off it. */
  readonly noted?: () => void;
  readonly pause?: () => Promise<void>;
}

interface Made {
  readonly owner: string;
  /** Which of the accounts behind that address it was reviewed on. */
  readonly stands: number;
  readonly venueId: string;
  readonly quote: ConvertQuote;
  readonly figures: Figures;
  readonly pair: ConvertPair;
  readonly pairs: ConvertPairs;
  readonly turn: number;
  readonly words: string;
  /** What was written down when it left this browser. Null while nothing has. */
  left: string | null;
  sending?: Promise<Outcome>;
}

const frozen = <T>(value: T): T => {
  if (typeof value === 'object' && value !== null) {
    Object.values(value).forEach(frozen);
    Object.freeze(value);
  }
  return value;
};
const refused = ({ refused: code, words }: Refusal): Outcome => ({ result: 'refused', code, words });
const isRefusal = (one: object): one is Refusal => 'refused' in one;
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const quietly = (run: () => void): void => {
  try {
    run();
  } catch {}
};
const isDraft = (draft: Draft): draft is CoinDraft => draft.do === 'open' || draft.do === 'close';
/** The name our service gives the one order that can come of a price. Never another: the same price is never sent twice. */
const keyOf = ({ owner, quoteId }: ConvertQuote): string => `convert:${owner}:${quoteId}`;
const intentOf = (quote: ConvertQuote): OrderIntent => ({
  kind: 'place_order',
  symbol: quote.market,
  side: quote.side,
  type: 'limit',
  amount: quote.size,
  price: quote.limitPrice,
  timeInForce: 'IOC',
  reduceOnly: false,
  clientOrderKey: keyOf(quote),
  builderFee: null,
});

export function createCoins(deps: CoinsDeps) {
  const { convert, venue, status, acting, glance, missing, offer, turnedDown, standing, moved, noted } = deps;
  const { box = localStorage, locks = navigator.locks } = deps;
  const { pause = () => new Promise<void>((resolve) => setTimeout(resolve, 700)) } = deps;
  /** Only what `review` puts here can be sent. A copy, an edited one or one made by hand is not in it. */
  const made = new WeakMap<Reviewed, Made>();
  const plans = new Map<string, Held>();
  /** The one way anything is signed. Only the last step has a door of its own, where our service holds the order to the price it fixed. */
  const actions = createVenueActions(
    () => {
      const now = acting();
      return { ...now, venue: { ...now.venue, submit: (key, signature) => convert().submit(key, signature) } };
    },
    planMemory({
      holds: (market) => [...plans.values()].some((one) => one.market === market),
      wroteDown: (key) => [...plans.values()].some(({ sent }) => sent.some((proof) => proof.key === key)),
      words: 'Review this first. Nothing was sent.',
    }),
  );
  /** This wallet was asked to confirm itself again: a screen offers it, and a review never opens a wallet by itself. */
  let unconfirmed: string | null = null;
  const confirm = (owner: string) => ({
    words: 'Confirm your wallet',
    start: async () => {
      const answer = await acting().connect(owner);
      if (answer.ok && unconfirmed === owner) unconfirmed = null;
    },
  });
  /** Two prices asked for in one moment are two prices. */
  let asked = 0;
  let last: { owner: string; draft: string; at: number; figures: Figures } | null = null;

  /** Theirs for a purchase, and for a sale the one for closes. */
  const ownSlip = (side: CoinSide): Dec | null => deps.slips()[side === 'buy' ? 'open' : 'close'];
  const aroundHere = (pair: ConvertPair, side: CoinSide): Around => glance.around(pair, side, ownSlip(side));

  /** One that waits at a price of its own is an order like every other, and belongs to them. */
  const isMine = (draft: Draft): draft is CoinDraft =>
    isDraft(draft) && glance.isCoin(draft.market) && (draft.kind === 'market' || (draft.do === 'open' && draft.when !== undefined));

  // ---------------------------------------------------------------- what a screen shows

  /** `fee`: what goes out has one that nobody agreed to yet, so both are one step. */
  function tradingFirst(fee: boolean) {
    const { refused, words } = fee ? bothFirst(status(), deps.asksThem()) : TRADING_FIRST;
    return { refused, words: words + (deps.makesRoom?.('trading') ?? ''), next: offer(fee ? 'trading and fee' : 'trading') };
  }
  function allowed(side: CoinSide, market: string): Problem[] {
    const { owner } = acting();
    if (owner && unconfirmed === owner) return [{ field: 'account', words: CONFIRM_WALLET.words, weight: 'stops', next: confirm(owner) }];
    const lacks = missing();
    const unread = deps.unread();
    // Wait for both answers on a sale so trading and the fee can still be offered together.
    if (!lacks || !unread || unread.includes('trading') || (side === 'sell' && unread.includes('fee')))
      return [{ field: 'account', words: 'Checking that you can trade.', weight: 'stops', reading: true }];
    const fee = side === 'sell' && lacks.includes('fee');
    if (!lacks.includes('trading') && !fee) return [];
    if (lacks.includes('trading') && deps.isFrozen()) {
      const { words } = frozenFirst({ do: side === 'sell' ? 'close' : 'open', market }, status());
      return [{ field: 'account', words, weight: 'stops' }];
    }
    const first = lacks.includes('trading') ? tradingFirst(fee) : { words: feeFirst(status()).words, next: offer('fee') };
    return [{ field: 'account', words: first.words.replace(' Nothing was sent.', ''), weight: 'stops', next: first.next }];
  }
  function heldNow(market: string): Problem[] {
    const { owner } = acting();
    try {
      const held = owner ? holdBook(owner, box).of(market) : null;
      return held ? [{ field: 'market', words: heldBack(held).words, weight: 'stops' }] : [];
    } catch {
      return [{ field: 'market', words: UNREADABLE.words, weight: 'stops' }];
    }
  }
  const stops = (field: Problem['field'], words: string): Swap => ({
    problems: [{ field, words, weight: 'stops' }],
    gives: null,
    gets: null,
    worst: null,
    price: null,
    cost: null,
    fee: null,
    smallest: null,
    draft: null,
  });

  /** One that waits for a price: the orders judge it, and what they say is put in the words of a swap. */
  function swapAt(ask: SwapAsk, way: { pair: ConvertPair; side: CoinSide }, have: Have): Swap {
    const { pair, side } = way;
    const draft = waitingFor(ask, way, { around: aroundHere(pair, side), have });
    if (!draft) return { ...stops('price', ''), problems: [] };
    const { problems, size, value, price, fee, arrives } = deps.waiting(draft);
    const stopping = problems.some((one) => one.weight === 'stops');
    // The size that stands on the screen is the one that is reviewed.
    const fixed: Draft = draft.do === 'open' && size !== null ? { ...draft, size: { in: 'base', amount: size } } : draft;
    return {
      problems,
      gives:
        size === null || value === null ? null : side === 'buy' ? { asset: pair.quote, amount: value } : { asset: pair.base, amount: size },
      gets: arrives ?? null,
      worst: side === 'buy' ? value : (arrives?.amount ?? null),
      price,
      cost: fee,
      fee,
      smallest: null,
      draft: stopping || size === null ? null : fixed,
    };
  }

  /** What it would do, from what is known this moment. It asks nobody. */
  function swap(ask: SwapAsk): Swap {
    const pairs = glance.pairs();
    if ('why' in pairs) return stops('market', pairs.why);
    if (pairs.paused) return stops('market', PAUSED);
    const limited = glance.limited(ask.from, ask.to);
    if (limited?.status === 'cancel_only')
      return stops(
        'market',
        limited.pricesAway ? waitsForPrices(limited.pair.base) : `${limited.pair.base} takes no new orders right now.`,
      );
    if (limited && ask.at === undefined) return stops('market', `${limited.pair.base} takes only limit orders right now.`);
    // Only the ordinary signed limit order path can take a pair absent from instant conversions.
    const way = wayOf(limited ? { ...pairs, pairs: [limited.pair] } : pairs, ask.from, ask.to);
    if (isRefusal(way)) return stops('market', way.words);
    const have = glance.have(way.pair);
    if ('why' in have) return stops('account', have.why);
    const join = { refused: turnedDown('balance'), next: offer('balance') };
    const now = ask.at === undefined ? swapOf(ask, way, { around: aroundHere(way.pair, way.side), have, join }) : swapAt(ask, way, have);
    const said = new Set(now.problems.map((one) => one.field));
    // The orders say themselves that a sale has a fee to agree to.
    const why = [...heldNow(way.pair.symbol), ...allowed(way.side, way.pair.symbol).filter((one) => !said.has(one.field) || !one.next)];
    return why.length > 0 ? { ...now, problems: [...now.problems, ...why], draft: null } : now;
  }

  const asPreview = (f: Figures, have: Have, pair: ConvertPair, slip: Preview['slip'], problems: readonly Problem[] = []): Preview => {
    const now = standing(pair.symbol);
    const before = have.dollars;
    const after = add(before, f.side === 'buy' ? -f.gives : f.gets);
    return {
      problems: f.side === 'sell' ? [...problems, ...unsoldStep(have.coin, f.size, pair.base, pair.lotSize)] : problems,
      effect: f.side === 'buy' ? (have.coin > ZERO ? 'adds' : 'opens') : have.coin > f.size ? 'shrinks' : 'closes',
      size: str(f.size),
      value: str(f.gross),
      arrives: { asset: f.side === 'buy' ? pair.base : pair.quote, amount: str(f.gets) },
      margin: null,
      price: str(f.average),
      slippage: str(f.slippage),
      worst: str(f.limit),
      ...(slip && { slip }),
      fee: str(add(f.fees.venue, f.fees.own)),
      feeParts: { venue: str(f.fees.venue), platform: str(f.fees.own) },
      liquidation: { before: null, after: null },
      ifStop: null,
      ifTarget: null,
      before: { ...now, free: str(before) },
      after: { equity: null, free: str(after > ZERO ? after : ZERO), marginUsed: now.marginUsed },
    };
  };
  const stopped = (words: string, field: Problem['field'] = 'market'): Preview => ({
    problems: [{ field, words, weight: 'stops' }],
    size: null,
    value: null,
    margin: null,
    price: null,
    slippage: null,
    worst: null,
    fee: null,
    liquidation: { before: null, after: null },
    ifStop: null,
    ifTarget: null,
    before: NOTHING,
    after: NOTHING,
  });

  /** The same figures for a draft that is there already. */
  function preview(draft: Draft): Preview {
    const pairs = glance.pairs();
    if ('why' in pairs) return stopped(pairs.why);
    const pair = isDraft(draft) ? pairs.pairs.find((one) => one.symbol === draft.market) : undefined;
    if (!pair || !isDraft(draft)) return stopped('This coin can’t be bought or sold here right now.');
    if (pairs.paused) return stopped(PAUSED);
    const side = draft.do === 'open' ? 'buy' : 'sell';
    const have = glance.have(pair);
    if ('why' in have) return stopped(have.why, 'account');
    const around = aroundHere(pair, side);
    const sized = sizeOf(draft, pair, { around, have });
    if (isRefusal(sized)) return stopped(sized.words, 'size');
    const now = estimate(side, sized.size, around);
    const why = [...heldNow(pair.symbol), ...allowed(side, pair.symbol)];
    return now ? asPreview(now, have, pair, around.slip, why) : stopped('What it costs isn’t known right now.', 'price');
  }

  // ---------------------------------------------------------------- the review

  /** The best price of now, from our service, and how far an order may run from it. */
  async function aroundNow(pair: ConvertPair, side: CoinSide): Promise<Around | Refusal> {
    const best = await venue().bestPrices(pair.symbol);
    if (!best.ok) return refusedAs(best);
    const { value, slippageCapBps, asOf } = best.data;
    const most = slippageCapBps.known ? slippageCapBps.value : null;
    const cap = capOf(ownSlip(side), most);
    const limit = cap === null ? null : slippageLimit(side, value, cap, pair.tickSize);
    if (limit === null || Date.now() - Date.parse(asOf) > PRICE_LIVES_MS)
      return refusal('next.price_unread', 'There is no fresh price for this coin right now. Nothing was sent.');
    return { bid: value.bid, ask: value.ask, limit, ...slipOf(cap, most), depth: null, venueBps: '0', ownBps: '0' };
  }

  /** Our service answers for what was asked, and for nothing else. */
  const answers = (
    q: ConvertQuote,
    asked: { owner: string; pair: ConvertPair; side: CoinSide; spend: Scaled; quoteKey: string },
    up: VenueUp,
  ) => {
    const { pair, side } = asked;
    const [from, to] = side === 'buy' ? [pair.quote, pair.base] : [pair.base, pair.quote];
    return (
      q.quoteId === asked.quoteKey &&
      q.venueId === up.venue.id &&
      q.test === up.test &&
      same(q.owner, asked.owner) &&
      q.market === pair.symbol &&
      q.side === side &&
      q.from === from &&
      q.to === to &&
      q.cashLeg === null &&
      dec(q.spend) === asked.spend
    );
  };

  /** Our service fixes a price for exactly this size, or for the size that these dollars buy without ever costing more. */
  async function priced(owner: string, up: VenueUp, pair: ConvertPair, { side, size, within }: Sized, around: Around) {
    let limit = around.limit!;
    /** Only a nearer one than our service's is asked for. */
    const own = around.slip?.own ? Number(mulDec(around.slip.at, '10000', 'floor')) : undefined;
    for (let tries = 0; tries < TRIES; tries += 1) {
      // What it may cost at most decides the size of a purchase, so the size is asked for by what it costs at the worst price.
      const spend = within ?? (side === 'buy' ? mul(size, dec(limit)!, 'ceil') : size);
      const id = draftId(Date.now(), (asked += 1));
      const quoteKey = up.venue.practice ? practiceQuoteKey(accountStanding(owner), id) : `cq-${id}`;
      if (!quoteKey) return refusal('next.account_unread', 'Checking which account is open. Review it again in a moment.');
      const [from, to] = side === 'buy' ? [pair.quote, pair.base] : [pair.base, pair.quote];
      const at = Date.now();
      const answer = await convert().quote({
        owner,
        from,
        to,
        amount: str(spend),
        quoteKey,
        ...(own === undefined ? {} : { slippageBps: own }),
      });
      if (!answer.ok) {
        if (!NO_CONNECTION.has(answer.code ?? '')) return refusedHere(answer);
        unconfirmed = owner;
        return { ...CONFIRM_WALLET, next: confirm(owner) };
      }
      if (unconfirmed === owner) unconfirmed = null;
      const quote = answer.data;
      if (!answers(quote, { owner, pair, side, spend, quoteKey }, up)) return NOT_SAME;
      if (own !== undefined && quote.slippageBps > own) return runsTooFar(quote.limitPrice, pair);
      const lives = Date.parse(quote.freshUntil) - Date.parse(quote.createdAt);
      if (!(lives > 0)) return refusal('next.price_unread', 'There is no fresh price for this coin right now. Nothing was sent.');
      // Counted from before it was asked, by how long it lives and not by when: this device's clock may be wrong.
      const most = dec(quote.maxCost);
      const fits = within === undefined ? dec(quote.size) === size : most !== null && most <= within;
      if (fits) return { quote, until: at + Math.min(lives, REVIEW_MS) };
      if (side === 'sell' || within !== undefined) return NOT_SAME;
      limit = quote.limitPrice;
    }
    return refusal('next.price_moving', 'The price moves too fast to fix this amount right now. Nothing was sent. Try again.');
  }

  /** What a person would decide anew since the last review of the same thing. A tick isn't one. */
  function changed(owner: string, draft: Draft, now: Figures, { base, quote, tickSize }: ConvertPair): string[] {
    const name = JSON.stringify(draft);
    const was = last?.owner === owner && last.draft === name && Date.now() - last.at < FORGOTTEN_MS ? last.figures : null;
    if (!was) {
      last = { owner, draft: name, at: Date.now(), figures: now };
      return [];
    }
    const said: string[] = [];
    // What some dollars buy follows the price, and the price is told below.
    const follows = draft.do === 'open' && draft.size.in === 'quote';
    if (was.size !== now.size && !follows) said.push(`The amount went from ${shown(str(was.size))} to ${shown(str(now.size))} ${base}.`);
    const [room, worse] =
      now.side === 'buy'
        ? [sub(was.limit, was.average), sub(now.average, was.average)]
        : [sub(was.average, was.limit), sub(was.average, now.average)];
    if (worse > ZERO && worse * 2n > room)
      said.push(
        `The price went from ${shown(str(nearStep(was.average, { tickSize })))} to ${shown(str(nearStep(now.average, { tickSize })))} ${quote}.`,
      );
    const [before, after] = [add(was.fees.venue, was.fees.own), add(now.fees.venue, now.fees.own)];
    const apart = after > before ? sub(after, before) : sub(before, after);
    if (apart * 20n > before) said.push(`The fee went from ${paysCents(before)} to ${paysCents(after)} ${quote}.`);
    if (said.length > 0) last = { owner, draft: name, at: Date.now(), figures: now };
    return said;
  }

  /** Whether something that has no answer yet, or that did arrive after all, comes before anything new in this market. */
  function before(owner: string, pairs: ConvertPairs, market: string): Refusal | { readonly turn: number } {
    try {
      const mine = holdBook(owner, box);
      leftBehind(owner, mine, pairs, box);
      const held = mine.of(market);
      if (held) return heldBack(held);
      const late = mine.unsaid('next', { market, does: 'open', review: '' });
      if (!late) return { turn: mine.turn(market) };
      const earlier = arrived(late);
      return { ...earlier, words: `Earlier order at ${clock(late.since)}. ${earlier.words}` };
    } catch {
      return UNREADABLE;
    }
  }

  /** A purchase that is too small, by what is known this moment. Null: it isn't, or nobody can say yet. */
  function smallNow(draft: CoinDraft): Refusal | null {
    if (draft.do !== 'open') return null;
    const pairs = glance.pairs();
    const pair = 'why' in pairs || pairs.paused ? undefined : pairs.pairs.find((one) => one.symbol === draft.market);
    const have = pair && glance.have(pair);
    if (!pair || !have || 'why' in have || have.dollars <= ZERO) return null;
    const sized = sizeOf(draft, pair, { around: aroundHere(pair, 'buy'), have });
    return isRefusal(sized) && sized.refused === 'next.too_small' ? sized : null;
  }

  async function reviewNow(asked: Draft): Promise<Reviewed | Refused> {
    // Fixed here: what a screen does to its own draft afterwards changes nothing that was reviewed.
    const draft = frozen(structuredClone(asked));
    if (!isDraft(draft)) return refusal('next.not_for_coins', 'That can’t be done with a coin.');
    // Its key is in no hand before that answer, so whoever may trade was asked to allow it again.
    if (acting().owner) await deps.mayTrade();
    const { owner, session } = acting();
    if (!owner) return WALLET_FIRST;
    const stands = accountTurn(owner);
    const up = status();
    if (!up) return AWAY;
    // Nobody allows trading for an order that is too small to go.
    const small = smallNow(draft);
    if (small) return small;
    // What has to be allowed first is offered with the refusal: a screen shows no other step beside it.
    if ('needs' in chooseSigner('place_order', owner, session()))
      return (await deps.frozenNow()) ? frozenFirst(draft, up) : tradingFirst(draft.do === 'close' && missing()?.includes('fee') === true);
    const listed = await convert().pairs();
    if (!listed.ok) return refusedHere(listed);
    const pairs = listed.data;
    if (pairs.paused) return refusal('next.coins_paused', PAUSED);
    const pair = pairs.pairs.find((one) => one.symbol === draft.market);
    if (!pair || pairs.venueId !== up.venue.id) return refusal('next.no_coin', 'This coin can’t be bought or sold here right now.');
    const turn = before(owner, pairs, pair.symbol);
    if (isRefusal(turn)) return turn;
    const side: CoinSide = draft.do === 'open' ? 'buy' : 'sell';
    const [around, have, agreed] = await Promise.all([
      aroundNow(pair, side),
      deps.have(owner, pair),
      side === 'sell' && up.builder ? venue().builderFeeApproval(owner) : null,
    ]);
    if (isRefusal(have)) return have;
    if (isRefusal(around)) return around;
    if (side === 'buy' && have.dollars <= ZERO) {
      const why = apart(have, ZERO, pair);
      if (why) return why;
    }
    const facts: AskFacts = { around, have };
    const sized = sizeOf(draft, pair, facts);
    if (isRefusal(sized)) return sized;
    const price = await priced(owner, up, pair, sized, around);
    // The price rose between the two answers: the words of our service name no amount that can go.
    if (isRefusal(price))
      return (price.refused === 'trade.convert_amount_too_small' && side === 'buy' && tooSmallToBuy(ZERO, pair, around)) || price;
    const { quote, until } = price;
    const figures = fixed(quote, pair);
    if (isRefusal(figures)) return figures;
    const short = notCovered(figures, have, pair) ?? tooFar(draft, figures.limit, quote, pair);
    if (short) return short;
    if (quote.builderFee.kind === 'quote_asset') {
      if (agreed && !agreed.ok) return refusedAs(agreed);
      const upTo = agreed?.ok ? dec(agreed.data.value) : null;
      const asks = dec(quote.builderFee.bps);
      if (asks === null || upTo === null || compare(upTo, asks) < 0)
        return { ...refusal('next.fee_not_agreed', feeFirst(up).words), next: offer('fee') };
    }
    if (acting().owner !== owner) return refusal('next.other_wallet', 'Another wallet is connected now. Review it again.');
    if (accountTurn(owner) !== stands) return ANOTHER_ACCOUNT;
    const words = wordsOf(figures, pair);
    const differs = changed(owner, draft, figures, pair);
    const reviewed = frozen({
      id: `${pair.symbol}-${quote.quoteId}`,
      draft,
      preview: structuredClone(asPreview(figures, have, pair, around.slip)),
      words,
      until,
      ...(differs.length > 0 ? { changed: differs } : {}),
    }) as Reviewed;
    made.set(reviewed, {
      owner,
      stands,
      venueId: up.venue.id,
      quote: frozen(structuredClone(quote)),
      figures,
      pair,
      pairs,
      words,
      turn: turn.turn,
      left: null,
    });
    return reviewed;
  }

  /** The money is there, on the other side: refused with the step that makes one balance of both. */
  function apart(have: Have, needs: Scaled, { quote }: ConvertPair): Refused | null {
    const words = apartWords(have, needs, quote);
    return words === null ? null : { ...refusal('next.dollars_aside', `${words} Nothing was sent.`), next: offer('balance') };
  }
  function notCovered(f: Figures, have: Have, pair: ConvertPair): Refused | null {
    const { base, quote } = pair;
    if (f.side === 'sell')
      return f.size > have.coin
        ? refusal('next.not_enough', `You have ${shown(str(have.coin))} ${base} free to sell. Nothing was sent.`)
        : null;
    if (f.worst <= have.dollars) return null;
    const why = apart(have, f.worst, pair);
    if (why) return why;
    return refusal(
      'next.not_enough',
      `This needs up to ${paysCents(f.worst)} ${quote}, because the price can move while it goes out, and you have ${getsCents(have.dollars)} ${quote}. Nothing was sent.`,
    );
  }
  const runsTooFar = (limit: string, { quote }: ConvertPair): Refusal =>
    refusal(
      'next.bound_too_near',
      `Here the price may run to ${shown(limit)} ${quote}, further than you allow, and that can’t be set nearer yet. Nothing was sent.`,
    );
  /** A bound of the person's own that is nearer than our service can hold is never quietly widened. */
  function tooFar(draft: CoinDraft, limit: Scaled, q: ConvertQuote, pair: ConvertPair): Refusal | null {
    const [best, own, slip] = [dec(q.bestPrice.price), dec(draft.price), dec(draft.slip)];
    if (best === null || (draft.price !== undefined && own === null) || (draft.slip !== undefined && slip === null)) return NOT_SAME;
    const run = slip === null ? null : mul(best, slip, 'floor');
    const bounds = [own, run === null ? null : q.side === 'buy' ? add(best, run) : sub(best, run)];
    if (!bounds.some((at) => at !== null && (q.side === 'buy' ? limit > at : limit < at))) return null;
    return runsTooFar(str(limit), pair);
  }

  // ---------------------------------------------------------------- sending it, once

  function send(reviewed: Reviewed): Promise<Outcome> {
    const mine = made.get(reviewed);
    if (!mine) return Promise.resolve(refused(refusal('next.not_reviewed', 'Review this first. Nothing was sent.')));
    // Whoever pressed always gets an answer, also when something here breaks: nothing went out, or nobody knows yet.
    mine.sending ??= sendOnce(reviewed, mine).catch((): Outcome =>
      mine.left === null ? refused(FAILED) : { result: 'unanswered', words: mine.left, presses: [keyOf(mine.quote)] },
    );
    return mine.sending;
  }
  const old = (reviewed: Reviewed): Refusal | null =>
    Date.now() >= reviewed.until ? refusal('next.review_old', 'This review is too old. Nothing was sent. Review it again.') : null;

  /** One market, one sender, in every tab and both fronts. Two purchases with the same money wait for each other. */
  async function sendOnce(reviewed: Reviewed, mine: Made): Promise<Outcome> {
    const { owner, quote, pair } = mine;
    const outdated = old(reviewed);
    if (outdated) return refused(outdated);
    return inMarket({ locks, owner, market: quote.market, alone: true }, async (free): Promise<Outcome> => {
      if (!free)
        return refused(refusal('next.busy', `Something else is being sent in ${pair.base} right now. Nothing was sent from here.`));
      const run = () => sendInTurn(reviewed, mine).finally(() => plans.delete(reviewed.id));
      return quote.side === 'buy' ? locks.request(`if.venue.account.${owner.toLowerCase()}`, run) : run();
    });
  }

  async function sendInTurn(reviewed: Reviewed, mine: Made): Promise<Outcome> {
    const { owner, quote, pair, venueId } = mine;
    const key = keyOf(quote);
    const id = venueClientOrderId(venueId, key);
    const book = holdBook(owner, box);
    const now = acting();
    const up = status();
    if (!up) return refused(AWAY);
    if (!now.owner || !same(now.owner, owner) || up.venue.id !== venueId)
      return refused(refusal('next.other_wallet', 'Another wallet is connected now. Nothing was sent. Review it again.'));
    if (accountTurn(owner) !== mine.stands) return refused({ ...ANOTHER_ACCOUNT, words: `${ANOTHER_ACCOUNT.words} Nothing was sent.` });
    // Asked again here: today's page or another tab may have sent something since the review.
    const turn = before(owner, mine.pairs, quote.market);
    if (isRefusal(turn)) return refused(turn);
    if (turn.turn !== mine.turn)
      return refused(
        refusal('next.turn_passed', `Something else was sent in ${pair.base} after this review. Nothing was sent now. Review it again.`),
      );
    const why = old(reviewed);
    if (why) return refused(why);
    const choice = chooseSigner('place_order', owner, now.session());
    if ('needs' in choice) return refused(TRADING_FIRST);
    try {
      book.next(quote.market);
    } catch {
      return refused(UNREADABLE);
    }
    // Our service holds the market for this one from here until it is answered, or given back because it never went out.
    const market = holdMarket(intentOf(quote), key, { venue: venue() });
    const nothingWent = (refusal: Refusal): Outcome => {
      market.over(true);
      return refused(refusal);
    };
    try {
      const ready = await whenConnected({ connect: now.connect, owner }, () =>
        convert().accept({ owner, quoteId: quote.quoteId, signer: choice.signer }),
      );
      if ('kind' in ready)
        return nothingWent(refusal('next.wallet_failed', ready.detail ?? 'The wallet was not connected. Nothing was sent.'));
      // This only makes it ready to sign: whatever became of the question, nothing went out.
      if (!ready.ok) return nothingWent(ready.reason === 'uncertain' ? UNHEARD : refusedHere(ready));
      const { actionKey, prepared, cashLeg, signed } = ready.data;
      if (actionKey !== key || prepared.venueId !== venueId || prepared.venueClientOrderId !== id || cashLeg || signed)
        return nothingWent(NOT_SAME);
      if (prepared.signer.role !== choice.signer.role || !same(prepared.signer.address, choice.signer.address))
        return nothingWent(NOT_SAME);
      const late = old(reviewed);
      if (late) return nothingWent(late);
      let hold: Held = { review: key, market: quote.market, does: 'open', since: Date.now(), words: '', sent: [], asked: [], lost: false };
      plans.set(reviewed.id, hold);
      const onSigned = () => {
        const since = Date.now();
        const words = `${mine.words} Sent at ${clock(since)}, no answer yet. Don't send it again: we are asking the exchange.`;
        hold = { ...hold, since, words, sent: [{ by: 'order', id, key }] };
        // Written down first. If that fails it throws, and the signature never leaves this browser.
        book.put(hold);
        market.leaves();
        mine.left = words;
        plans.set(reviewed.id, hold);
        noted?.();
      };
      const result = await actions.sendPrepared(ready.data, {
        intent: { kind: 'place_order', symbol: quote.market, reduceOnly: false },
        onSigned,
      });
      const answer = await outcomeOf(result, mine, id);
      last = null;
      if (answer.result === 'unanswered') {
        // If that can't be written, it stands on the list as it was, which holds the coin back just as well.
        quietly(() => book.put({ ...hold, words: answer.words, lost: true }));
        market.over(false);
        return { ...answer, presses: [key] };
      }
      // If it stays on the list, it is asked about again: that can hold one back, never send one twice.
      if (hold.sent.length > 0) quietly(() => book.drop(key));
      market.over(answer.result === 'refused' && notSent(result) !== null);
      return answer;
    } catch (error) {
      market.over(mine.left === null);
      if (mine.left !== null) quietly(() => book.put({ ...plans.get(reviewed.id)!, lost: true }));
      throw error;
    } finally {
      noted?.();
      moved?.();
    }
  }

  async function outcomeOf(result: ActionResult, mine: Made, id: string): Promise<Outcome> {
    const unanswered = { result: 'unanswered' as const, words: mine.left ?? mine.words };
    // The same one is on its way in another request: what that one hears isn't known here.
    if (result.kind === 'refused' && result.code === 'idempotency.in_progress') return unanswered;
    const no = notSent(result);
    if (no) return refused(inOwnWords(no));
    if (result.kind !== 'outcome' || !result.outcome.accepted) return unanswered;
    const order = result.outcome.order ?? (await shownAs(mine.owner, id));
    if (!order)
      return {
        result: 'unanswered',
        words: `${mine.words} The exchange took it, and it can't be read yet how much went through. Don't send it again: we are asking the exchange.`,
      };
    if (didNothing(order)) return refused(NOT_FILLED);
    const [filled, size] = [dec(order.filled) ?? ZERO, mine.figures.size];
    const { base } = mine.pair;
    const verb = mine.quote.side === 'buy' ? 'bought' : 'sold';
    const some = `Only ${shown(order.filled)} of ${shown(str(size))} ${base} was ${verb}: the price moved too far for the rest.`;
    return {
      result: 'accepted',
      filled: order.filled,
      price: order.averagePrice,
      orders: [id],
      protected: false,
      ...(filled < size ? { parts: [{ market: mine.quote.market, words: some, state: 'done' as const }] } : {}),
    };
  }
  async function shownAs(owner: string, id: string): Promise<VenueOrder | null> {
    for (let look = 0; look < TRIES; look += 1) {
      if (look > 0) await pause();
      const back = await venue().orderByClientId(owner, id);
      if (back.ok && back.data.value && !isVenueOrderWorking(back.data.value.status)) return back.data.value;
    }
    return null;
  }

  return {
    /** Whether a draft is about a coin a person owns. Everything else belongs to the orders. */
    isMine,
    /** What was reviewed here is sent here, whatever a list says by then. */
    made: (reviewed: Reviewed): boolean => made.has(reviewed),
    swap,
    preview,
    /** Whoever asks always gets an answer. A review sends nothing, so when it breaks nothing went out. */
    review: (draft: Draft): Promise<Reviewed | Refused> =>
      reviewNow(draft).catch(() => refusal('next.failed', 'That went wrong. Nothing was sent.')),
    send,
  };
}
export type Coins = ReturnType<typeof createCoins>;
