import { rarerNow } from './rarer-later';
import { venueBound } from '@intafaced/contracts/venue-price';
import { noLess, usd } from '../../base/cents';
import { comesClose } from '../../base/cover';
import { mul } from '../../base/dec';
import { stopNoun } from '../../base/stop-words';
import { add, compare, dec, decOrNull, SCALE, str, sub, sumOf, times, ZERO, type Scaled } from '../../../data/decimal';
import {
  canonical,
  centsUp,
  clampToBand,
  closeMarketPrice,
  closingSide,
  exitResultAt,
  exitWrongSide,
  limitRests,
  marginShortfall,
  nearestStep,
  newOrdersStopped,
  onStep,
  openingFeeBps,
  planSplitOrders,
  priceStepOf,
  signsExitsWithEntry,
  sizeBelowMinimum,
  sizeFromRisk,
  sizeFromValue,
  sizingPrice,
  slippageLimit,
  stopPastLiquidation,
  sumDecimals,
  takenAssets,
  ticketSummary,
  underSmallestOrder,
  valuedAt,
  valueOf,
  type ExitLeg,
  type VenueOrder,
  type VenuePosition,
} from '../../../features/trade/plain';
import { restingExits } from '../../../features/trade/screen/futures/exit-figures';
import { capOf, slipOf } from '../../base/slippage';
import type { Draft, Preview, Problem, Short, Trail } from '../../plug';
import type { Offered } from '../access';
import { oursOn, wayOf, type OurWay } from '../our-fee';
import { asideAt, asideBefore, bareMargin, behindTrade, freed, kept, keptBy, once, opposes, setAside, sharedBy, spareFor } from './aside';
import { endAfterPart } from './end';
import { inAndOut, taken, type Depth } from './cost';
import { atLeverage, changed, freeAfter, freeFor, freesIn, keepMore, positionIn, shifted, type Facts, type Frees } from './facts';
import { guardsOf, metFirst, type Closing, type Met } from './guards';
import { aimsOf, allOf, entriesOf, entryTooSmall, inParts, partsOf, sharesWrong, standingShares, tooSmallFor, type Aimed } from './targets';
import { beginTrail, legWith, sameTrail, trailOf } from './trail';
import { carriedBy, evenAt, leaves, ourWayOut, stillOf, toStep, up, wayOutBps, wholeAt, type First } from './so-far';
import { afterClosing, besideStop, withoutStops } from './still-trades';
import { paidIn } from './names';
import { cents, coinOf, feeFirst, feeWords, passedWords, shown, waitsForPrices } from './words';

/** A problem with the stable code it is reported under. */
export interface Found extends Problem {
  readonly code: string;
  /** What the person has to allow first. */
  readonly allow?: Offered;
}
/** A size by what it may lose needs every fee. The exchange's part may still be on its way with a first look; our own part never is. */
export const feesUnknown = (f: Pick<Facts, 'partial' | 'status'>): Found => ({
  field: 'size',
  weight: 'stops',
  ...(f.partial && f.status.builder
    ? { code: 'trade.risk_size.fee_unread', words: 'Reading the fees.', reading: true }
    : {
        code: 'trade.risk_size.fee_unpublished',
        words: "The fees aren't known right now, so a size by risk can't be worked out.",
      }),
});
/** Whether they agreed to our fee isn't known, so nothing with a fee goes out: either its answer is on its way, or it didn't come. */
export const feeUnread = (f: Pick<Facts, 'partial'>): Found => ({
  field: 'account',
  code: 'next.fee_unread',
  weight: 'stops',
  ...(f.partial
    ? { words: 'Reading whether you agreed to our fee.', reading: true }
    : { words: "We can't see right now whether you agreed to the INTAFACED fee. Try again in a moment." }),
});
type Open = Extract<Draft, { do: 'open' }>;
type Close = Extract<Draft, { do: 'close' }>;
type Protect = Extract<Draft, { do: 'protect' }>;

/**
 * What a stop makes where it may still fill at the farthest. A trade that the exchange closes by force before that price never gets there: then this is where
 * it does so, and what goes with it is counted for the whole account (`atMost` in live/risk). Null: nothing is known about it.
 */
export function reaches(side: 'buy' | 'sell', reach: string | null, makes: string | null, end: string | null): Pick<Preview, 'stopReach'> {
  if (!reach) return {};
  if (end !== null && stopPastLiquidation({ side, stop: reach, liquidation: end, reduceOnly: false }))
    return { stopReach: { price: end, makes: null, forced: true } };
  return makes ? { stopReach: { price: reach, makes } } : {};
}

/** How far past its price the exchange may still fill a stop, as our service sends it. Null: it doesn't say. */
export function reachOf(closes: 'buy' | 'sell', stop: string, { status, market }: Pick<Facts, 'status' | 'market'>): string | null {
  const [from, bps] = [dec(stop), status.closeSlippageBps];
  if (from === null || !bps) return null;
  const [one, by] = [10_000n, BigInt(bps)];
  const moved = closes === 'sell' ? (from * (one - by)) / one : (from * (one + by) + one - 1n) / one;
  return moved > ZERO ? venueBound(closes, { moved: str(moved), reference: stop, tick: market.tickSize }) : null;
}

export interface OpenOrder {
  readonly side: 'buy' | 'sell';
  readonly type: 'market' | 'limit';
  readonly size: string;
  /** A limit's price, or the worst price a market order may reach. */
  readonly price: string;
  readonly exits: readonly ExitLeg[];
  /** It waits in the book, so it can fill in parts. */
  readonly rests: boolean;
  /** What this order alone makes where its stop fires, and whether every fee is counted in it. */
  readonly atStop: ReturnType<typeof exitResultAt>;
  /** The preview when the exchange itself says where it would close the position by force once this order is in. Null: nowhere. */
  readonly ending: (end: string | null) => Preview;
}
export interface Judged<T> {
  readonly problems: readonly Found[];
  /** Null as long as a problem stops it. */
  readonly order: T | null;
  readonly preview: Preview;
}

const above = (value: string | null | undefined): boolean => (dec(value) ?? ZERO) > ZERO;

export const CLOSED: Readonly<Record<NonNullable<ReturnType<typeof newOrdersStopped>>, string>> = {
  routing_stopped: 'takes no orders through INTAFACED right now',
  delisted_here: 'is no longer offered here',
  close_only: 'only lets you close what you have',
  delisted: 'is no longer traded on the exchange',
  halted: 'is halted by the exchange',
};

/** Where the exchange closes it by force. A price can't fall to nothing: one at zero or below never comes. `at` null without `never`: it isn't known. */
export function forcedAt(figures: ReturnType<typeof ticketSummary>): { readonly at: string | null; readonly never: boolean } {
  const reached = figures?.liquidationGap === null ? (figures.liquidation ?? figures.liquidationOnAccount) : null;
  const never = figures?.liquidationGap === 'none' || (reached !== null && (dec(reached) ?? ZERO) <= ZERO);
  return { at: never ? null : reached, never };
}

type Mode = VenuePosition['marginMode'];
/** Whose figures these are, before and after alike: of a part that lies apart, or of the whole account. */
const partly = (f: Facts): Pick<Short, 'apart'> => (f.summary?.part === undefined ? {} : { apart: true });
/** Null where the account couldn't be read: nobody knows, and that is never zero. `mode`: the margin that the order they stand beside would have. */
const short = (f: Facts, mode?: Mode): Short => ({
  equity: f.summary?.equity ?? null,
  free: freeFor(f, mode),
  marginUsed: setAside(f),
  ...partly(f),
});

/** An account that isn't known stays unknown, and so does one that a cost nobody knows comes off. */
const less = (from: string | null, by: string | null) =>
  from === null || by === null ? null : str(sub(dec(from) ?? ZERO, dec(by) ?? ZERO));
const more = (from: string | null, by: string | null) =>
  from === null || by === null ? null : str(add(dec(from) ?? ZERO, dec(by) ?? ZERO));

/** The account as it is, with nothing done to it. */
export function blank(f: Facts, mode?: Mode): Preview {
  const held = positionIn(f);
  const now = short(f, mode);
  const liquidation = held?.liquidationPrice.known ? held.liquidationPrice.value : null;
  return {
    problems: [],
    size: null,
    value: null,
    margin: null,
    price: null,
    slippage: null,
    worst: null,
    fee: null,
    liquidation: { before: liquidation, after: null },
    ifStop: null,
    ifTarget: null,
    before: now,
    after: now,
  };
}

/**
 * The account once a leverage is set, and nothing else done. `difference`: what the open position then keeps more, which only the exchange says: some
 * venues leave isolated margin where it is. The orders that wait there keep another amount too (`atLeverage`).
 */
export function leveragePreview(f: Facts, to: NonNullable<Facts['leverage']>, difference: string | null = null): Preview {
  const now = blank(f);
  const then = blank(atLeverage(f, to), to.marginMode).before;
  const margin = positionIn(f) ? difference : '0';
  // A separate margin account is outside the account summary.
  const change = f.market.marginAccount?.known ? null : margin;
  /** What a higher leverage lets go of. */
  const gives = change !== null && dec(change)! < ZERO ? -dec(change)! : null;
  return {
    ...now,
    margin,
    ...waitsAt(f, to),
    after: {
      ...now.before,
      free: gives === null ? less(then.free, change) : freeAfter([freesIn(atLeverage(f, to), gives, to.marginMode)]),
      marginUsed: more(then.marginUsed, change),
    },
  };
}

/** The stops and targets that guard a position now: what a person loses when it closes or when they take them off. */
export function protectionIn(f: Facts, position: VenuePosition): ('stop' | 'target')[] {
  const armed = guardsOf(position, f.orders).filter((guard) => guard.state === 'armed');
  return (['stop', 'target'] as const).filter((kind) => armed.some((guard) => guard.kind === kind));
}

/** Practice orders fill at the real market's prices. While those are away nothing goes out but a cancel, as on today's desk. */
export const onlyCancels = (f: Facts): boolean => f.market.status === 'cancel_only' || pricesAway(f);
/** The practice exchange hears no prices for a moment. Nothing is wrong with the market, so that is what is said. */
const pricesAway = ({ market, status }: Facts): boolean =>
  status.venue.practice === true && market.feed.known && market.feed.value.state === 'stale';
/** Why only a cancel goes out now. Away prices come back by themselves, so a review that waits for them asks again. */
export const onlyCancelsWhy = (f: Facts, otherwise: string): [code: string, words: string] =>
  pricesAway(f) ? ['next.prices_away', waitsForPrices(coinOf(f.market.symbol))] : ['next.market_cancel_only', otherwise];

/** What the contract can ask and this engine doesn't do yet is refused, never left out in silence. */
function notYet(draft: Open): string | null {
  if (draft.closesOnly) return 'To make a position smaller, close a part of it.';
  if (draft.lasts !== undefined && draft.lasts !== 'rests' && draft.lasts !== 'maker only')
    return 'An order rests here until it fills or you cancel it. Nothing else is possible here.';
  return null;
}

/** Whether a price is worse than another for whoever trades on this side. */
const further = (side: 'buy' | 'sell', price: string, than: string): boolean => {
  const [one, other] = [dec(price) ?? ZERO, dec(than) ?? ZERO];
  return side === 'buy' ? one > other : one < other;
};

/** The leverage and the margin this trade would use: the draft's own where it says them, set before the order goes. */
export function leverageFor(
  draft: Pick<Open, 'leverage' | 'marginMode'>,
  f: Facts,
): { leverage: Facts['leverage']; changes: boolean; problem?: { code: string; words: string } } {
  const now = f.leverage;
  const { market } = f;
  if (draft.leverage === undefined && draft.marginMode === undefined) return { leverage: now, changes: false };
  const coin = coinOf(market.symbol);
  const no = (code: string, words: string) => ({ leverage: now, changes: false, problem: { code, words } });
  if (draft.leverage !== undefined && !/^[1-9]\d{0,3}$/.test(draft.leverage))
    return no('next.leverage_whole', 'Leverage is a whole number, 1 or more.');
  const leverageBps = draft.leverage === undefined ? now?.leverageBps : Number(draft.leverage) * 10_000;
  if (leverageBps === undefined) return no('next.leverage_unread', `${coin} leverage can't be read right now. Set it yourself.`);
  if (market.maxLeverageBps !== null && leverageBps > market.maxLeverageBps)
    return no('next.leverage_too_high', `${coin} allows up to ${market.maxLeverageBps / 10_000}×.`);
  if (draft.marginMode && !market.marginModes.includes(draft.marginMode))
    return no('next.margin_mode', `${coin} doesn't offer ${draft.marginMode} margin.`);
  const open = positionIn(f);
  if (open && draft.marginMode && open.marginMode !== draft.marginMode)
    return no('next.margin_mode_open', `Isolated or cross can only be changed while you have nothing open in ${coin}.`);
  const marginMode = draft.marginMode ?? now?.marginMode ?? market.marginModes[0];
  // An open position says itself which margin it has.
  if (now?.leverageBps === leverageBps && (open || now.marginMode === marginMode)) return { leverage: now, changes: false };
  if (open) return no('next.leverage_differs', `Your ${coin} position has another leverage. Change it before you add to it.`);
  if (!marginMode) return no('next.margin_mode', `${coin} has no margin to set.`);
  return { leverage: { symbol: market.symbol, leverageBps, marginMode }, changes: true };
}

/** What it is judged on: the account once the leverage it brings is set, which goes out before it. */
export function onceItsLeverage(draft: Parameters<typeof leverageFor>[0], f: Facts): Facts {
  const { leverage, changes } = leverageFor(draft, f);
  return changes && leverage ? atLeverage(f, leverage) : f;
}

/** `waits` of a preview: what own orders there keep more once that leverage is set. */
function waitsAt(f: Facts, to: NonNullable<Facts['leverage']>): Pick<Preview, 'waits'> {
  const { more } = keepMore(f, to);
  return more === null || more === ZERO ? {} : { waits: str(more) };
}
/** `shares` of a preview: what of this margin the exchange already keeps for own orders that wait on the other side. */
export function sharesOf(f: Facts, side: 'buy' | 'sell', margin: string | null): Pick<Preview, 'shares'> {
  const shared = margin === null ? null : sharedBy(dec(margin)!, spareFor(side, f.market.symbol, f));
  return shared === null || shared === ZERO ? {} : { shares: str(shared) };
}
/** The same for the leverage that an order brings. */
export function waitsOnce(draft: Parameters<typeof leverageFor>[0], f: Facts): Pick<Preview, 'waits'> {
  const { leverage, changes } = leverageFor(draft, f);
  return changes && leverage ? waitsAt(f, leverage) : {};
}

/**
 * Own orders wait in this market, and at that leverage they alone keep more than there is: the exchange turns it down before any order. Null: they
 * don't, or it isn't known.
 */
export function heldTooMuch(f: Facts, to: NonNullable<Facts['leverage']>): [code: string, words: string] | null {
  const [now, then] = [dec(freeFor(f, to.marginMode)), dec(freeFor(atLeverage(f, to), to.marginMode))];
  if (now === null || then === null || then >= ZERO || then >= now) return null;
  const coin = coinOf(f.market.symbol);
  const lacks = `${shown(centsUp(str(-then)))} ${paidIn(f.market)} more than you have free`;
  return [
    'next.leverage_short',
    `At ${to.leverageBps / 10_000}× your open ${coin} orders need ${lacks}. Cancel some first, or use higher leverage.`,
  ];
}

/** What the exchange and we take for one coin, in and out. */
function feesPerUnit(at: { entry: string; stop: string; inBps: string | null; outBps: string | null; builderBps: string | null }) {
  const share = (bps: string | null) => add(dec(bps) ?? ZERO, dec(at.builderBps) ?? ZERO) / 10_000n;
  return add(times(dec(at.entry)!, share(at.inBps)), times(dec(at.stop)!, share(at.outBps)));
}

/** What stops an order only because it is too big. */
const tooBig = (code: string): boolean =>
  ['next.margin_short', 'next.leverage_short', 'trade.venue.order_above_venue_max', PAST_END].includes(code);

/**
 * The most that fits now, in whole steps of the market. Every size is judged by the rules of the order itself, so this one is never refused
 * for being too big. It leaves room for the fee and for the worst price: filled there, the exchange takes the margin at the price of now
 * and counts what the order has lost already. `none`: not even the smallest order fits, and that one is given, so its own words say why.
 * Null: it can't be worked out.
 */
function mostThatFits(draft: Open, f: Facts): { steps: bigint; step: Scaled; none: boolean } | null {
  const { market, best } = f;
  const side = draft.side === 'long' ? 'buy' : 'sell';
  const tried = (steps: bigint) => judgeSized({ ...draft, size: { in: 'base', amount: str(steps * step) } }, f, null);
  const { leverageBps: leverage, marginMode } = leverageFor(draft, f).leverage ?? {};
  const [free, step] = [
    dec(freeFor(onceItsLeverage(draft, f), positionIn(f)?.marginMode ?? marginMode, side)),
    dec(market.lotSize) ?? ZERO,
  ];
  if (free === null || step <= ZERO || !leverage) return null;
  const worst = draft.kind === 'market' ? tried(1n).preview.worst : draft.price;
  const at = dec(worst) ?? ZERO;
  if (at <= ZERO) return null;
  const now = dec(market.mark.known ? market.mark.value : null) ?? at;
  const rests = draft.kind === 'limit' && limitRests(side, 'GTC', worst!, (side === 'buy' ? best?.ask : best?.bid) ?? str(now));
  const paidAt = rests ? at : now;
  const behind = rests ? ZERO : side === 'buy' ? sub(at, now) : sub(now, at);
  let unread = false;
  const fits = (steps: bigint): boolean => {
    const { problems, preview } = tried(steps);
    if (preview.size === null) return true;
    if (problems.some(({ code }) => tooBig(code))) return false;
    const [margin, fee] = [dec(preview.margin), dec(preview.fee)];
    unread ||= margin === null || fee === null;
    if (margin === null || fee === null) return false;
    const lost = behind > ZERO ? times(behind, steps * step) : ZERO;
    return sumOf([(margin * paidAt) / at + 1n, fee, lost]) <= free;
  };
  // Every rule is harder on a bigger order, so halving finds the last one that fits.
  let low = 0n;
  let high = free > ZERO ? (free * BigInt(leverage)) / 10_000n / (times(at, step) || 1n) + 1n : 0n;
  while (high > low) {
    const middle = (low + high + 1n) / 2n;
    if (fits(middle)) low = middle;
    else high = middle - 1n;
  }
  if (unread) return null;
  const none = tried(low).preview.size === null && tried(low + 1n).problems.some(({ code }) => tooBig(code));
  return { steps: none ? low + 1n : low, step, none };
}

/** The stop that the price meets first on the position an order adds to, and whether the stops there are for all of it. */
function oldStop(
  draft: Pick<Open, 'side'>,
  f: Facts,
): { readonly at: string; readonly was: 'all' | 'part'; readonly trail: Trail | null } | null {
  const held = positionIn(f);
  if (!held || held.side !== draft.side) return null;
  const { parts, bare } = standing(held, f.orders, 'stop_loss');
  return parts[0] ? { at: canonical(parts[0].at), was: bare > ZERO ? 'part' : 'all', trail: trailOf(parts[0].order) } : null;
}

/**
 * Every rule for a new order, in the order a person can fix them. Pure: the same facts give the same answer.
 *
 * A stop keeps the size it was placed with, so what an order adds has none. With `cover` the order is judged both ways, and the old stop
 * goes along as a stop of the order's own: signed together, so the added part is never open without it. Where nobody chose it and it can't
 * stand there, the order stays as it was written, and the reason is said. Where the old stop follows the price, the added part gets one that follows too.
 */
export function judgeOpen(asked: Open, f: Facts, depth: Depth | null = null): Judged<OpenOrder> {
  if (asked.when !== undefined) return judgeWhen(asked, f);
  if (asked.spread) {
    const bare = judgeAmount({ ...asked, cover: 'no' }, f, null);
    const extra = rarerNow();
    const reason = extra ? extra.checkSpread(asked, f, bare.preview.size) : 'Waiting for spread order terms.';
    if (!reason) return bare;
    const problems: Found[] = [{ field: 'size', weight: 'stops', code: 'next.spread', words: reason }, ...bare.problems];
    return { problems, order: null, preview: { ...bare.preview, problems } };
  }
  const { trail } = asked;
  if (!trail) return judgeStill(asked, f, depth);
  // Until it fills, a limit order has seen no other price than its own. The exchange starts there too, or at the price of now where that is less good.
  const mark = f.market.mark.known ? f.market.mark.value : null;
  const [own, now] = [dec(asked.kind === 'limit' ? asked.price : null), dec(mark)];
  const from = own === null || own <= ZERO || now === null ? mark : str((asked.side === 'long') === own < now ? own : now);
  const begins = beginTrail(trail, asked.side, from, f);
  const { cover: _with, ...alone } = asked;
  const judged = judgeAmount({ ...alone, stop: begins.ok ? begins.at : 'none' }, f, depth);
  if (begins.ok) return { ...judged, preview: { ...judged.preview, trail } };
  const problems: Found[] = [{ field: 'stop', code: begins.code, words: begins.words, weight: 'stops' }, ...judged.problems];
  return { problems, order: null, preview: { ...judged.preview, problems } };
}

/** The price has gone through the one it was to wait for. */
export const WHEN_PASSED = 'next.when_passed';
/** Why an entry can't wait at the exchange for this price. External: a trigger entry is judged by the mark, and brings exits only through our service. */
function whenWrong(asked: Open, { market, status }: Facts): Found | null {
  const coin = coinOf(market.symbol);
  const no = (field: Problem['field'], code: string, words: string): Found => ({ field, code, words, weight: 'stops' });
  const [when, mark] = [asked.when!, market.mark.known ? market.mark.value : null];
  if (status.entersOnTrigger !== true || market.kind !== 'perpetual')
    return no('market', 'next.not_here', `Stop entries aren't possible in ${coin}. Use a limit order.`);
  if (!above(when)) return no('price', 'next.when_missing', 'Set the price it waits for, above zero.');
  if (!onStep(when, priceStepOf(market, when)))
    return no('price', 'next.price_step', `Prices in ${coin} move in steps of ${shown(priceStepOf(market, when))}.`);
  if (mark === null) return no('market', 'next.no_price', `The price of ${coin} isn't known right now, so this order can't be checked.`);
  const long = asked.side === 'long';
  if (long ? dec(when)! <= dec(mark)! : dec(when)! >= dec(mark)!)
    return no(
      'price',
      WHEN_PASSED,
      `${coin} is at ${shown(mark)}, already ${long ? 'above' : 'below'} ${shown(when)}. To ${long ? 'buy lower' : 'sell higher'}, use a limit order.`,
    );
  if (asked.spread) return no('market', 'next.not_here', "An order in pieces can't be a stop entry.");
  if (asked.lasts !== undefined && asked.lasts !== 'rests')
    return no('price', 'next.not_here', 'A stop entry stays until it fires or you cancel it.');
  if (asked.trail)
    return no('stop', 'next.when_stop_fixed', 'Set a fixed stop loss first. It can trail the price once the order has filled.');
  if (inParts(aimsOf(asked)))
    return no(
      'target',
      'next.when_one_target',
      'Set one take profit for the whole order first. You can split it once the order has filled.',
    );
  if ((asked.stop !== 'none' || aimsOf(asked).length > 0) && status.exitsOnTriggerEntry !== true)
    return no('stop', 'next.stop_not_together', "Nobody could set this order's stop once it fills, so it isn't sent.");
  return null;
}

/**
 * An entry that waits at the exchange for a price on the far side of the market: buy above, sell below. It is judged as the order it becomes there, so its
 * size, stop, fees and worst price come from that price. What the account will hold by then nobody knows, so the money is what it has now.
 */
function judgeWhen(asked: Open, f: Facts): Judged<OpenOrder> {
  const wrong = whenWrong(asked, f);
  if (wrong && wrong.field !== 'stop' && wrong.field !== 'target' && wrong.code !== WHEN_PASSED)
    return { problems: [wrong], order: null, preview: { ...blank(f), problems: [wrong] } };
  const { trail: _follows, targets: _parts, ...alone } = asked;
  const judged = judgeStill(wrong ? alone : asked, shifted(f, canonical(asked.when!)), null);
  if (!wrong) return judged;
  const problems = [wrong, ...judged.problems];
  return { problems, order: null, preview: { ...judged.preview, problems } };
}

function judgeStill(draft: Open, f: Facts, depth: Depth | null): Judged<OpenOrder> {
  return withOldStop(draft, f, {
    // Our service sets the stop of an order that waits for a breakout as a price, and some exchanges let none follow before the trade is open.
    follows: draft.when === undefined && !(f.status.trailsStopsAlone === true && draft.kind === 'limit'),
    judge: (stop, trail) => {
      const { cover: _with, ...alone } = draft;
      return trail ? judgeOpen({ ...alone, stop, trail }, f, depth) : judgeAmount({ ...draft, stop }, f, depth);
    },
    say: (order, says) => ({ ...order, ending: (end) => says(order.ending(end)) }),
    fills: 'this order fills',
  });
}

/** The same for whatever adds: one order, or several in one press (`ladder.ts`). `judge`: all of it with this stop, `trail` where it follows the price. */
export function withOldStop<T>(
  draft: Pick<Open, 'side' | 'stop' | 'cover'>,
  f: Facts,
  {
    judge,
    say: tells,
    fills,
    follows = true,
  }: {
    readonly judge: (stop: Open['stop'], trail?: Trail) => Judged<T>;
    /** Whether a stop that goes out with it can follow the price. */
    readonly follows?: boolean;
    readonly say: (order: T, says: (preview: Preview) => Preview) => T;
    readonly fills: string;
  },
): Judged<T> {
  const old = draft.cover === undefined ? null : oldStop(draft, f);
  const own = draft.stop !== 'none';
  if (!old || (own && dec(draft.stop) !== dec(old.at))) return judge(draft.stop);
  const bare = judge('none');
  // A price that somebody wrote stays the price they wrote.
  const trail = !own && follows ? old.trail : null;
  const along = trail ? judge(old.at, trail) : judge(old.at);
  const { stops } = bare.preview;
  // An old stop that is for more than is open covers what comes back too.
  if (stops && stops.covers === stops.of) return own ? along : bare;
  const known = new Set(bare.problems.map((one) => one.code));
  const hinder = along.problems.find((one) => one.weight === 'stops' && !known.has(one.code));
  const wanted = own || draft.cover === 'yes';
  const taken = wanted || (draft.cover === 'as meant' && old.was === 'all' && !hinder);
  const judged = taken ? along : bare;
  const adds = judged.preview.size;
  if (adds === null) return judged;
  const why =
    taken || !hinder
      ? {}
      : { why: hinder.code === WRONG_SIDE ? `Your stop at ${shown(old.at)} would fire before ${fills}.` : hinder.words };
  const moves = trail ? { trail } : old.trail ? { still: true as const } : {};
  const stop = (trail && along.preview.ownAt?.stop) || old.at;
  const say = (preview: Preview): Preview => ({ ...preview, cover: { stop, adds, was: old.was, taken, ...why, ...moves } });
  const { order } = judged;
  return {
    ...judged,
    order: order && tells(order, say),
    preview: say(judged.preview),
  };
}

/**
 * What the same order may be worth so that its stop comes before the liquidation, in whole units of the quote currency. A tenth of what just fits stays out: a
 * fee or a worse fill would bring the liquidation back to the stop. Null: no size does it, or the market doesn't take one that small.
 */
function valueInTime(draft: Open, f: Facts, price: string | null | undefined): string | null {
  const most = mostThatFits(draft, f);
  if (!most || most.none || !price) return null;
  const value = times(((most.steps * 9n) / 10n) * most.step, dec(price) ?? ZERO);
  const whole = value - (value % SCALE);
  return whole > ZERO && whole >= (dec(f.market.minOrderNotional ?? null) ?? ZERO) ? str(whole) : null;
}

/** The same, with its stop fixed. */
function judgeAmount(draft: Open, f: Facts, depth: Depth | null): Judged<OpenOrder> {
  if (draft.size.in !== 'free') {
    const judged = judgeSized(draft, f, depth);
    const late = judged.problems.find((one) => one.code === PAST_END);
    const fits = late ? valueInTime(draft, f, judged.preview.price) : null;
    if (!fits) return judged;
    const problems = judged.problems.map((one) => (one === late ? { ...one, fits } : one));
    return { ...judged, problems, preview: { ...judged.preview, problems } };
  }
  const share = dec(draft.size.amount) ?? ZERO;
  const good = share > ZERO && share <= SCALE;
  const most = good ? mostThatFits(draft, f) : null;
  const steps = most ? (most.none ? most.steps : (most.steps * share) / SCALE) : 0n;
  const judged = judgeSized({ ...draft, size: { in: 'base', amount: most ? str(steps * most.step) : '0' } }, f, depth);
  if (steps > 0n) return judged;
  const why = !good
    ? { code: 'next.size_share', words: 'Say how much of what fits you want to use, up to all of it.' }
    : most
      ? { code: 'next.nothing_fits', words: `You have too little free for this in ${coinOf(f.market.symbol)}.` }
      : { code: 'next.most_unread', words: "How much fits can't be worked out right now. Set the size in coins or by its value." };
  const problems = judged.problems.map((one) => (one.code === 'next.size_missing' ? { ...one, ...why } : one));
  return { problems, order: null, preview: { ...judged.preview, problems } };
}

/** Also used just before sending, with the reviewed entry estimate and latest fees. */
export function riskAt(
  { market, status }: Facts,
  side: 'buy' | 'sell',
  entry: string,
  stop: string | null,
  risk: string,
  way: OurWay = 'trade',
) {
  const maker = market.makerFeeBps.known ? market.makerFeeBps.value : null;
  const taker = market.takerFeeBps.known ? market.takerFeeBps.value : null;
  const higher = maker === null || taker === null ? null : (dec(maker) ?? ZERO) > (dec(taker) ?? ZERO) ? maker : taker;
  const sized = stop
    ? sizeFromRisk({
        risk,
        entry,
        stop,
        side,
        mark: market.mark.known ? market.mark.value : null,
        lot: market.lotSize,
        minNotional: market.minOrderNotional ?? null,
        fees: { venueInBps: higher, venueOutBps: taker, builderBps: oursOn(status, way) },
      })
    : null;
  return { sized, higher };
}

/** The same, for a size that says how big it is by itself. */
function judgeSized(draft: Open, f: Facts, depth: Depth | null): Judged<OpenOrder> {
  const { market, best, status, summary } = f;
  const coin = coinOf(market.symbol);
  const quote = paidIn(market);
  /** An amount to type: in dollars, whatever coin the order is reckoned in. */
  const typed = (amount: string): string => (f.rate ? usd(noLess(mul(amount, f.rate, 'ceil'))) : `${shown(centsUp(amount))} ${quote}`);
  const side = draft.side === 'long' ? 'buy' : 'sell';
  const problems: Found[] = [];
  const stops = (field: Problem['field'], code: string, words: string) => void problems.push({ field, code, words, weight: 'stops' });

  const closed = newOrdersStopped(market);
  if (closed) stops('market', `next.market_${closed}`, `${coin} ${CLOSED[closed]}.`);
  else if (onlyCancels(f)) stops('market', ...onlyCancelsWhy(f, `${coin} takes no new orders right now.`));
  else if (market.status === 'limit_only' && draft.kind === 'market')
    stops('market', 'next.market_limit_only', `${coin} takes only limit orders right now.`);
  if (market.kind !== 'perpetual') stops('market', 'next.not_a_future', `${coin} can't be opened as a long or a short.`);
  if (f.ownRule?.holds) stops('account', OWN_RULE[f.ownRule.rule], f.ownRule.words);
  else if (f.ownRule) problems.push({ field: 'account', code: OWN_RULE[f.ownRule.rule], words: f.ownRule.words, weight: 'warns' });
  if (f.rulesUnread)
    problems.push({
      field: 'account',
      code: 'next.rules_unread',
      words: "Your own limits can't be read right now. If one of them is met, this order is turned down.",
      weight: 'warns',
    });
  const margins = takenAssets(market);
  if (margins && !margins.includes(quote)) stops('market', 'next.margin_asset', `${coin} doesn't take ${quote} as margin.`);
  const held = positionIn(f);
  if (held && held.side !== draft.side)
    stops('market', 'next.opposite_position', `You are ${held.side} ${coin}. Close that first, or flip it.`);
  const wanted = leverageFor(draft, f);
  if (wanted.problem) stops('leverage', wanted.problem.code, wanted.problem.words);
  const set = onceItsLeverage(draft, f);
  const waitsMore = wanted.changes && wanted.leverage ? heldTooMuch(f, wanted.leverage) : null;
  if (waitsMore) stops('leverage', ...waitsMore);
  const unsupported = notYet(draft);
  if (unsupported) stops('market', 'next.not_here', unsupported);
  if (!summary) stops('account', 'next.account_unread', "Your account can't be read right now, so a new trade can't be checked.");

  // The price: a limit's own, or the worst one a market order may reach.
  let price: string | null = null;
  /** The worst price by the slippage alone. */
  let atUsual: string | null = null;
  if (draft.kind === 'market') {
    const cap = capOf(draft.slip ?? f.slips?.open, f.capBps);
    const usual = best && cap !== null ? slippageLimit(side, best, cap, market.tickSize) : null;
    const now = side === 'buy' ? best?.ask : best?.bid;
    atUsual = usual;
    if (usual === null || !now) stops('market', 'next.no_price', `There is no price to trade ${coin} at right now.`);
    else if (draft.price === undefined) price = usual;
    else if (!above(draft.price)) stops('price', 'next.price_missing', 'Set a price above zero.');
    else if (!onStep(draft.price, priceStepOf(market, draft.price)))
      stops('price', 'next.price_step', `Prices in ${coin} move in steps of ${shown(priceStepOf(market, draft.price))}.`);
    else {
      const own = canonical(draft.price);
      if (further(side, now, own))
        stops('price', 'next.past_worst', `${coin} is at ${shown(now)} now, past the worst price for this trade, ${shown(own)}.`);
      else price = further(side, own, usual) ? usual : own;
    }
  } else if (!above(draft.price)) stops('price', 'next.price_missing', 'Set a price above zero.');
  else if (!onStep(draft.price!, priceStepOf(market, draft.price!)))
    stops('price', 'next.price_step', `Prices in ${coin} move in steps of ${shown(priceStepOf(market, draft.price!))}.`);
  else price = canonical(draft.price!);

  const mark = market.mark.known ? market.mark.value : null;
  /** An entry carries one fee of ours, and the stop and the target that go out with it carry the same. */
  const way = wayOf(draft);
  const builderBps = oursOn(status, way);
  const taker = market.takerFeeBps.known ? market.takerFeeBps.value : null;
  const stop = draft.stop === 'none' ? null : draft.stop;
  // The very same worst fill we report in Review.
  const reach = stop && above(stop) && onStep(stop, priceStepOf(market, stop)) ? reachOf(side === 'buy' ? 'sell' : 'buy', stop, f) : null;

  const sizedAt = price === null ? null : sizingPrice(draft.kind, side, price, best?.bid ?? null);
  const worthAt = valuedAt(side, sizedAt, best?.ask ?? null);
  const lot = market.lotSize;
  const minNotional = market.minOrderNotional ?? null;
  const tooSmall = (least: { minSize: string; minValue: string }) =>
    stops(
      'size',
      'trade.below_min_notional',
      `The smallest order here is ${shown(least.minSize)} ${coin}${minNotional ? `, worth at least ${shown(minNotional)} ${quote}` : ''}.`,
    );

  let size: string | null = null;
  if (!above(draft.size.amount)) stops('size', 'next.size_missing', 'Set a size above zero.');
  else if (draft.size.in === 'base') {
    if (!onStep(draft.size.amount, lot)) stops('size', 'next.size_step', `Sizes in ${coin} move in steps of ${shown(lot)}.`);
    else {
      const small = sizeBelowMinimum({ size: draft.size.amount, price: sizedAt, lot, minNotional, worthAt });
      if (small) tooSmall(small);
      else size = canonical(draft.size.amount);
    }
  } else if (price !== null && draft.size.in === 'quote') {
    const bought = sizeFromValue({ value: draft.size.amount, price: sizedAt, lot, minNotional, worthAt });
    if (bought.ok) size = bought.size;
    else if (bought.reason === 'below_minimum') tooSmall(bought);
  } else if (price !== null && draft.size.in === 'risk') {
    // From the worst price it may get in at, never from what the book shows now: a worse fill must not lose more than they said.
    const { sized, higher } = riskAt(f, side, price, stop, draft.size.amount, way);
    if (stop && !reach) stops('stop', 'next.stop_range_unread', 'We can’t check how far past your stop the order could fill.');
    else if (sized === null) stops('stop', 'next.risk_needs_stop', 'Set a stop to size this trade by what it may lose.');
    else if (sized.ok) {
      size = sized.size;
      const small = sizeBelowMinimum({ size, price: sizedAt, lot, minNotional, worthAt });
      if (small) tooSmall(small);
      const fill = draft.kind === 'market' ? ((side === 'buy' ? best?.ask : best?.bid) ?? price) : price;
      const least = feesPerUnit({ entry: fill, stop: stop!, inBps: higher, outBps: taker, builderBps });
      const away = dec(fill)! > dec(stop)! ? sub(dec(fill)!, dec(stop)!) : sub(dec(stop)!, dec(fill)!);
      if (least > away) {
        const step = dec(priceStepOf(market, fill)) ?? ZERO;
        const at = nearestStep(str(side === 'buy' ? sub(dec(fill)!, least) : add(add(dec(fill)!, least), step)), str(step), 'down');
        stops(
          'stop',
          'next.fees_eat_risk',
          `That stop is so close that fees would take more than half of what you risk. Put it at ${shown(at)} or further away.`,
        );
      }
    } else if (sized.reason === 'below_minimum')
      stops('size', 'trade.risk_size.below_minimum', `Enter at least ${typed(sized.minLoss)} to cover the smallest order at this stop.`);
    else if (sized.reason === 'fee_unpublished' || sized.reason === 'fee_unread') problems.push(feesUnknown(f));
    else if (sized.reason === 'stop_wrong_side')
      stops(
        'stop',
        'next.loss_stop_side',
        `For a ${draft.side}, the ${stopNoun(draft.side)} has to be ${side === 'buy' ? 'below' : 'above'} ${shown(sized.price)}.`,
      );
    else stops('stop', 'next.loss_stop_side', 'Put the stop on the losing side of the entry and current price.');
  }

  // The stop and the target.
  const meets = best ? (side === 'buy' ? best.ask : best.bid) : mark;
  const rests = draft.kind === 'limit' && price !== null && limitRests(side, 'GTC', price, meets);
  const post = draft.lasts === 'maker only' ? postProblem({ kind: draft.kind, side, price, rests, meets }, market) : null;
  if (post) problems.push(post);
  /** It goes later: at its own price, or once the market gets to the one it waits for. */
  const later = rests || draft.when !== undefined;
  const passed =
    draft.when === undefined && draft.kind === 'limit' && draft.lasts !== 'maker only' && price && meets
      ? passedWords(draft.side, price, meets)
      : null;
  if (passed) problems.push({ field: 'price', code: PASSED, words: passed, weight: 'warns' });
  // One that waits for a breakout gets in anywhere between that price and its limit, so a target lies past both.
  const reaching = draft.when !== undefined && draft.kind === 'limit' && price !== null && mark !== null && further(side, price, mark);
  const exits: ExitLeg[] = [];
  const aims = aimsOf(draft);
  const shares = sharesWrong(aims, status.severalTargets === true);
  if (shares) stops('target', shares.code, shares.words);
  for (const [kind, at, name] of [
    ...(stop === null ? [] : [['stop_loss', stop, 'the stop'] as const]),
    ...aims.map((one) => ['take_profit', one.at, one.name] as const),
  ]) {
    const field = kind === 'stop_loss' ? 'stop' : 'target';
    const against = rests || (reaching && kind === 'take_profit') ? price : mark;
    if (!above(at)) stops(field, `trade.exit.not_number`, `Set ${name} as a price above zero, or say you want none.`);
    else if (!onStep(at, priceStepOf(market, at)))
      stops(field, 'trade.exit.off_step', `Prices in ${coin} move in steps of ${shown(priceStepOf(market, at))}.`);
    else if (against === null)
      stops(field, 'trade.no_reference_price', `The price of ${coin} isn't known right now, so a ${field} can't be checked.`);
    else if (exitWrongSide(side, kind, at, against))
      stops(
        field,
        WRONG_SIDE,
        `For a ${draft.side}, ${kind === 'stop_loss' ? `the ${stopNoun(draft.side)}` : name} has to be ${(kind === 'take_profit') === (side === 'buy') ? 'above' : 'below'} ${shown(against)}.`,
      );
    else {
      exits.push(legWith(kind, at, kind === 'stop_loss' ? draft.trail : undefined));
    }
  }
  if (draft.trail && later && status.trailsStopsAlone === true)
    stops('stop', 'next.trail_once_open', 'A stop can trail the price only once the trade is open. Set a fixed price, or trade at market.');
  if (exits.length > 0 && draft.when === undefined && !signsExitsWithEntry({ status, market }, false, exits))
    stops(
      'stop',
      'next.stop_not_together',
      "The exchange can't take this order together with its stop right now, so it isn't sent without one.",
    );
  const asks = (field: Problem['field'], allow: Offered, code: string, words: string) =>
    void problems.push({ field, code, words, weight: 'stops', allow });
  if (draft.spread && f.stopsAllowed === null) stops('account', 'next.stops_unread', 'Waiting for trading permission for each piece.');
  if (draft.spread && f.stopsAllowed === false)
    asks(
      'account',
      f.feeAllowed === false ? 'stops and fee' : 'stops',
      'next.stops_not_allowed',
      'Allow INTAFACED to place each piece while you are away. The same permission lets it set stops.',
    );
  const asksStops = exits.length > 0 && later && f.stopsAllowed === false;
  if (exits.length > 0 && later && f.stopsAllowed === null)
    stops(
      'stop',
      'next.stops_unread',
      "We can't see right now whether INTAFACED may set your stop on each part that fills. Try again in a moment.",
    );
  else if (asksStops)
    asks(
      'stop',
      f.feeAllowed === false ? 'stops and fee' : 'stops',
      'next.stops_not_allowed',
      `${draft.when === undefined ? 'A limit order can fill in parts. Allow INTAFACED to set your stop on each part first, or trade at market.' : 'This order can fill while you are away. Allow INTAFACED to place the stop loss once it does.'}${f.feeAllowed === false ? ` The same step agrees to our fee. ${feeWords(status)}` : ''}`,
    );
  if (f.feeAllowed === null) problems.push(feeUnread(f));
  else if (!f.feeAllowed && !asksStops) asks('account', 'fee', 'next.fee_not_allowed', feeFirst(status).words);

  if (draft.kind === 'limit' && price !== null && market.priceBand?.known) {
    const band = clampToBand(price, market.priceBand.value, market.tickSize);
    if (band.outside)
      stops(
        'price',
        'next.price_outside_band',
        `The exchange accepts prices between ${shown(market.priceBand.value.bandLow)} and ${shown(market.priceBand.value.bandHigh)} right now.`,
      );
  }

  const marginMode = (held ?? wanted.leverage)?.marginMode;
  const preview = blank(f, marginMode);
  if (price === null || size === null)
    return { problems, order: null, preview: { ...preview, problems, worst: draft.kind === 'market' ? price : null } };

  const split = planSplitOrders(size, price, market);
  if (split && !draft.spread)
    stops(
      'size',
      'trade.venue.order_above_venue_max',
      `One order can be ${shown(split.capLabel.split(' ')[0]!)} ${split.capLabel.split(' ')[1] ?? ''} at most.`,
    );

  const book = best && { bestBid: best.bid, bestAsk: best.ask };
  const fillAt = side === 'buy' ? valuedAt('buy', price, best?.ask ?? null) : sizingPrice('market', 'sell', price, best?.bid ?? null);
  const crossAvailable = summary?.crossAvailable?.known ? summary.crossAvailable.value : null;
  const figures = ticketSummary({
    crossAvailable,
    market,
    side,
    type: draft.kind,
    book,
    size,
    entry: price,
    fillAt,
    position: held ?? wanted.leverage ?? undefined,
    held: held ?? undefined,
    reduceOnly: false,
    builderFeeBps: builderBps,
  });
  const { at: liquidation, never } = forcedAt(figures);
  const fee = figures?.fee ?? null;
  const cost = figures?.margin ? sumDecimals([figures.margin, fee ?? '0']) : null;
  const missing = marginShortfall({
    reduceOnly: false,
    side,
    size,
    position: held ?? undefined,
    cost,
    free: freeFor(set, marginMode, side),
  });
  // With too little money for it there is no trade, so no place where the exchange would close it either: that sum isn't said then.
  if (missing && !waitsMore)
    stops('size', 'next.margin_short', `You need ${shown(centsUp(missing))} ${quote} more in your trading account for this size.`);
  else if (!missing && stop && liquidation !== null && stopPastLiquidation({ side, stop, liquidation, reduceOnly: false }))
    stops('stop', PAST_END, pastEnd(liquidation));
  else if (!missing && stop && above(stop) && comesClose({ side: draft.side, liquidation }, stop)) problems.push(closeToEnd(liquidation!));

  const basis = {
    side,
    entry: price,
    size,
    entryFeeBps: openingFeeBps(market, draft.kind, side, price, book, builderBps),
    exitFeeBps: taker === null ? null : sumDecimals([taker, builderBps ?? '0']),
    stepAt: (near: string) => priceStepOf(market, near),
  } as const;
  const exitAt = (kind: ExitLeg[0]) => exits.find(([one]) => one === kind)?.[1] ?? null;
  const resultAt = (at: string | null) => (at === null ? null : exitResultAt(at, basis));
  const atStop = resultAt(exitAt('stop_loss'));
  // Each target closes its own part. Where they leave some of it open, no one figure says what this order makes at its targets.
  const parts = partsOf(aims, size, lot);
  const small = shares ? null : tooSmallFor(aims, parts, { least: minNotional, coin });
  if (small) stops('target', small.code, small.words);
  const several = inParts(aims);
  if (several && !shares && !small && status.targetsByPart === true) {
    const entered = fillAt !== null && compare(dec(fillAt) ?? ZERO, dec(price)!) < 0 ? fillAt : price;
    const legs = aims.map(({ at }, i): ExitLeg => ['take_profit', at, undefined, parts[i]!]);
    const part = entryTooSmall(entriesOf(legs, canonical(size)), entered, minNotional, coin);
    if (part) stops('target', part.code, part.words);
  }
  const aimed =
    exits.filter(([kind]) => kind === 'take_profit').length === aims.length ? aims.map(({ at }, i) => ({ at, size: parts[i]! })) : [];
  const closesAll = aimed.length > 0 && allOf(parts, size);
  const madeAt = (entry: string) => aimed.map((one) => exitResultAt(one.at, { ...basis, entry, size: one.size }));
  const added = (made: readonly ReturnType<typeof resultAt>[]): ReturnType<typeof resultAt> => {
    const [one] = made;
    if (!one || !closesAll || made.some((each) => each?.money == null)) return null;
    return { ...one, money: sumDecimals(made.map((each) => each!.money!)), afterFees: made.every((each) => each!.afterFees) };
  };
  const eachTarget = madeAt(price);
  const atTarget = added(eachTarget);
  /** What this order alone makes there, both of its fees paid. Without a rate that isn't known. */
  const own = (one: ReturnType<typeof resultAt>) => (one?.afterFees ? one.money : null);
  const bare = (one: ReturnType<typeof resultAt>) => (one && !one.afterFees ? one.money : null);
  const unpaid = held ? null : { stop: bare(atStop), target: bare(atTarget) };
  /** With what is held already, each part closed where it is guarded, up to the end that is forced on it. */
  const grown = (role: ExitLeg[0], end: string | null): Grown | null => {
    if (held?.side !== draft.side) return null;
    const stopped = exitAt('stop_loss');
    const mine = role === 'take_profit' ? aimed : stopped === null ? [] : [{ at: stopped, size: size! }];
    const exits = [...exitsOn(held, f.orders, role), ...mine.map((one) => ({ trigger: { price: one.at }, remaining: one.size }))];
    return onceAdded(held, { parts: [{ size: size!, price: price! }], inBps: basis.entryFeeBps }, exits, role, f, end);
  };
  const targets = grown('take_profit', null);
  const atReach = atStop && own(resultAt(reach));
  if (draft.size.in === 'risk' && !missing) {
    if (liquidation === null && !never) stops('stop', 'next.loss_end_unread', 'We can’t check whether the stop comes before liquidation.');
    // An invalid trigger or an incomplete fee must never make the size look safe.
    const atTrigger = dec(own(atStop));
    if (!stop || !further(side, price, stop) || atTrigger === null || dec(atReach) === null || atTrigger < -dec(draft.size.amount)!)
      stops('stop', 'next.loss_not_covered', 'Check the stop and loss amount before you review.');
  }
  const filled = draft.kind === 'market' ? taken(depth, side, size) : null;
  const likely = filled?.average ?? fillAt ?? price;
  const stopThere = exitAt('stop_loss');
  const eachThere = madeAt(likely);
  const ifThere = {
    ifStop: stopThere === null ? null : own(exitResultAt(stopThere, { ...basis, entry: likely })),
    ifTarget: own(added(eachThere)),
  };
  const feeParts = figures?.venueFee && (builderBps === null || figures.builderFee) ? figures : null;
  const plain: Preview = {
    ...preview,
    effect: held ? 'adds' : 'opens',
    size,
    value: valueOf(size, fillAt ?? price),
    margin: figures?.margin ?? null,
    ...waitsOnce(draft, f),
    ...(rests ? sharesOf(set, side, figures?.margin ?? null) : {}),
    price: likely,
    ...(draft.kind === 'market' ? { filled: ifThere } : {}),
    slippage: filled?.slippage ?? null,
    worst: draft.kind === 'market' && !draft.spread ? price : null,
    ...(draft.kind === 'market' && !draft.spread && price === atUsual
      ? slipOf(capOf(draft.slip ?? f.slips?.open, f.capBps), f.capBps)
      : {}),
    fee,
    ...(feeParts?.venueFee ? { feeParts: { venue: feeParts.venueFee.amount, platform: feeParts.builderFee?.amount ?? '0' } } : {}),
    inAndOut: inAndOut(depth, size, taker === null ? null : sumDecimals([taker, builderBps ?? '0'])),
    ifTarget: held ? decOrNull(targets?.whole ?? null) : own(atTarget),
    ...(unpaid && (unpaid.stop ?? unpaid.target) !== null ? { bare: unpaid } : {}),
    ...(held || later ? { ownAt: { stop: exitAt('stop_loss'), target: exitAt('take_profit') } } : {}),
    ...(held && atStop ? { ownIfStop: own(atStop) } : {}),
    ...(held && atTarget ? { ownIfTarget: own(atTarget) } : {}),
    // Counted from the same price as the sum of them: for a market order the likely one, else the limit.
    ...(several && aimed.length > 0
      ? { targets: aimed.map((one, i) => ({ ...one, makes: own((draft.kind === 'market' ? eachThere : eachTarget)[i] ?? null) })) }
      : {}),
    ...(targets?.rest != null ? { restIfTarget: str(targets.rest), carriedByRest: targets.carriedByRest } : {}),
    after: afterOpen(set, {
      side,
      size,
      price,
      likely,
      rests,
      margin: figures?.margin ?? null,
      fee,
      leverage: held ?? wanted.leverage,
    }),
  };
  /** The same with what stops and a liquidation do to each other, wherever that one lies. */
  const withEnd = (end: string | null, none: boolean): Preview => {
    const stops = grown('stop_loss', end);
    const late = stops && end !== null ? tooLate(held!, f.orders, end) : [];
    const partly = stops !== null && stop === null && stops.closes > ZERO && stops.closes < stops.of;
    const makes = stops?.whole ?? (partly ? stops.part : null);
    const found: Found[] = [...problems];
    if (late.length > 0) found.push(behind.found(late, end!));
    if (partly)
      found.push({
        field: 'stop',
        code: 'next.part_without_stop',
        words: coverWords(stops, coin, later, 'it fills', held!.side),
        weight: 'warns',
      });
    return {
      ...plain,
      problems: found,
      liquidation: { before: preview.liquidation.before, after: end },
      ...(none ? { noLiquidationAfter: true } : {}),
      ...reaches(side, reach, atReach, end),
      // An order that waits for its price changes nothing on the position yet, and without one there is nothing to guard yet.
      exits: later
        ? held && standsOn(held, f)
        : held
          ? { stop: stops?.first ?? null, target: targets?.first ?? null }
          : { stop: exitAt('stop_loss'), target: exitAt('take_profit') },
      ifStop: held ? decOrNull(makes) : own(atStop),
      ...(stops?.rest != null ? { restIfStop: str(stops.rest), carriedByRest: stops.carriedByRest } : {}),
      ...(stops ? { stops: { covers: str(stops.closes), of: str(stops.of) } } : {}),
    };
  };
  const known = missing ? withEnd(null, false) : withEnd(liquidation, never);
  const ending = (end: string | null) => withEnd(end, end === null);
  const legs = exits.map((leg): ExitLeg => {
    const at = leg[0] === 'take_profit' && several ? aimed.findIndex((one) => canonical(one.at) === leg[1]) : -1;
    return at < 0 || aimed[at]!.size === canonical(size!) ? leg : [leg[0], leg[1], undefined, aimed[at]!.size];
  });
  const order: OpenOrder = {
    side,
    type: draft.kind,
    size,
    price,
    exits: legs,
    rests: later,
    atStop,
    ending,
  };
  const found = known.problems as readonly Found[];
  return { problems: found, order: found.some((one) => one.weight === 'stops') ? null : order, preview: known };
}

export interface CloseOrder {
  readonly position: VenuePosition;
  readonly side: 'buy' | 'sell';
  readonly type: 'market' | 'limit';
  readonly size: string;
  /** A limit's own price, or the worst one that closing at the market may reach. */
  readonly price: string;
  readonly lasts: 'GTC' | 'IOC' | 'ALO';
  /** It waits for its price: nothing has closed yet, and every stop stays as it is. */
  readonly rests: boolean;
  readonly whole: boolean;
  /** What closing makes or loses at the price it gets, before fees. */
  readonly result: string;
  /** The same after its fee. `whole`: with everything the trade paid and closed before. Null: the exchange's fee isn't known. */
  readonly earns: Preview['earns'] | null;
  /** What this order alone brings, its fee paid. Null: the exchange's fee isn't known. */
  readonly brings: string | null;
  /** What it sets free, for a sum with others that go at the same time. */
  readonly frees: Frees;
  /** Where the stop and the target of what stays open go, once this part has closed. */
  readonly moves: readonly ExitChange[];
  /** Its targets for a part keep their shares of what stays open. Null: it has none, or they stay as they are. */
  readonly shares: KeptShares | null;
}
/** `parts`: how much each then closes. `old`: the orders whose place they take. */
export interface KeptShares {
  readonly aims: readonly Aimed[];
  readonly parts: readonly string[];
  readonly old: readonly VenueOrder[];
  /** What is open then. */
  readonly of: string;
}
/**
 * Two targets for a half each would still close those sizes after half of the trade has closed: the first then ends all of it, and the second is never
 * reached. So each goes on closing the same share. Where that can't be, they stay: a close never waits for its targets.
 */
function sharesAfter(position: VenuePosition, left: string, f: Facts): KeptShares | null {
  const old = exitsOn(position, f.orders, 'take_profit');
  if (f.status.severalTargets !== true || old.some((one) => one.type === 'limit' || !(one.venueClientOrderId ?? one.venueOrderId)))
    return null;
  const aims = standingShares(position.size, old, position.side);
  if (!aims || sharesWrong(aims, true)) return null;
  const parts = partsOf(aims, left, f.market.lotSize);
  const small = tooSmallFor(aims, parts, { least: f.market.minOrderNotional ?? null, coin: coinOf(f.market.symbol) });
  return small ? null : { aims, parts, old, of: left };
}

/** Why an order can't be post only: it has no price, the exchange doesn't take it there, or it would trade at once. Null: it can. */
function postProblem(
  one: { kind: 'market' | 'limit'; side: 'buy' | 'sell'; price: string | null; rests: boolean; meets: string | null },
  market: Facts['market'],
): Found | null {
  const no = (code: string, words: string): Found => ({ field: 'price', code, words, weight: 'stops' });
  if (one.kind !== 'limit')
    return no('next.post_needs_price', "A market order trades at once, so it can't be post only. Set a price for it.");
  if (!market.timeInForce.includes('ALO')) return no('next.post_not_offered', `Post only isn't possible in ${coinOf(market.symbol)}.`);
  if (one.price === null || one.rests) return null;
  return no(
    'next.post_would_trade',
    `At ${shown(one.price)} it would trade at once, and post only means that it waits. Set a price ${one.side === 'buy' ? 'below' : 'above'} ${shown(one.meets!)}.`,
  );
}

/** The price of a limit order that closes: on its step, not far past the price of now, and inside what the exchange takes. */
function judgeLimit(price: string | undefined, side: 'buy' | 'sell', worst: string, f: Facts): Found | { price: string; rests: boolean } {
  const { market, best } = f;
  const coin = coinOf(market.symbol);
  const no = (code: string, words: string): Found => ({ field: 'price', code, words, weight: 'stops' });
  if (!above(price)) return no('next.price_missing', 'Set a price above zero.');
  if (!onStep(price!, priceStepOf(market, price!)))
    return no('next.price_step', `Prices in ${coin} move in steps of ${shown(priceStepOf(market, price!))}.`);
  const at = canonical(price!);
  const meets = side === 'sell' ? best?.bid : best?.ask;
  if (!meets) return no('next.no_price', `There is no price for ${coin} right now, so this limit can't be checked. Close at the market.`);
  const rests = limitRests(side, 'GTC', at, meets);
  if (!rests && compare(dec(at)!, dec(worst)!) === (side === 'sell' ? -1 : 1))
    return no(
      'next.limit_past_worst',
      `At ${shown(at)} it would ${side} far past the price of now, ${shown(meets)}. Close at the market instead, or check the price.`,
    );
  const band = market.priceBand?.known ? market.priceBand.value : null;
  if (band && clampToBand(at, band, market.tickSize).outside)
    return no(
      'next.price_outside_band',
      `The exchange accepts prices between ${shown(band.bandLow)} and ${shown(band.bandHigh)} right now.`,
    );
  return { price: at, rests };
}

/** `size`: this much of it instead of a share. Only for an order that rests already and gets another price or size. */
export function judgeClose(draft: Close, f: Facts, exactly?: string): Judged<CloseOrder> {
  const { market, status, best } = f;
  const coin = coinOf(market.symbol);
  const problems: Found[] = [];
  const stops = (field: Problem['field'], code: string, words: string) => void problems.push({ field, code, words, weight: 'stops' });
  const preview = blank(f);
  const none = (): Judged<CloseOrder> => ({ problems, order: null, preview: { ...preview, problems } });
  const position = positionIn(f);
  if (!position || !above(position.size)) {
    stops('market', 'next.nothing_open', `You have nothing open in ${coin}.`);
    return none();
  }
  const limit = draft.kind === 'limit';
  if (limit && (draft.stopTo !== undefined || draft.targetTo !== undefined)) {
    stops(
      'stop',
      'next.stop_after_close',
      'The stop can only move once that part has closed. Close at the market, or move the stop on its own.',
    );
    return none();
  }
  const share = dec(draft.share);
  const all = dec('1')!;
  if (share === null || share <= ZERO || share > all) {
    stops('size', 'next.share', 'Say how much to close, up to all of it.');
    return none();
  }
  if (market.status === 'halted' || market.listing?.routing === 'stop')
    stops('market', 'next.market_halted', `${coin} takes no orders right now, not even to close.`);
  else if (onlyCancels(f))
    stops('market', ...onlyCancelsWhy(f, `${coin} only lets you cancel orders right now. You can close again when its prices are back.`));
  const whole = exactly === undefined ? share === all : compare(dec(exactly)!, dec(position.size)!) >= 0;
  // Floor the product when closing a part so a share just under 1 never rounds up to the whole position.
  const part = exactly ?? (whole ? position.size : str((dec(position.size)! * share) / all));
  if (!whole && (dec(part) ?? ZERO) < dec(market.lotSize)!)
    stops('size', 'next.size_step', `That part is smaller than one step of ${shown(market.lotSize)} ${coin}.`);
  const size = whole ? position.size : nearestStep(part, market.lotSize, 'down');
  const side = closingSide(position.side);

  // The price: a limit's own, or the worst one that closing at the market may reach.
  const mostBps = status.closeSlippageBps == null ? null : String(status.closeSlippageBps);
  const cap = capOf(draft.slip ?? f.slips?.close, mostBps);
  if (draft.slip !== undefined && !above(draft.slip)) stops('price', 'next.slip', 'Say how far the price may move, above zero.');
  const slipBps = cap === null ? (status.closeSlippageBps ?? null) : Math.floor(Number(cap));
  const worst = closeMarketPrice(position, market.tickSize, best && { value: best }, slipBps);
  const judged = limit ? judgeLimit(draft.price, side, worst, f) : { price: worst, rests: false };
  if ('code' in judged) problems.push(judged);
  const price = 'code' in judged ? worst : judged.price;
  const rests = 'code' in judged ? false : judged.rests;
  const waits = draft.lasts === 'maker only';
  const meets = (side === 'sell' ? best?.bid : best?.ask) ?? position.markPrice;
  const post = waits ? postProblem({ kind: draft.kind, side, price: 'code' in judged ? null : price, rests, meets }, market) : null;
  if (post) problems.push(post);
  // Our service takes one stop, one target and nothing more for all of a position, on every exchange.
  const forAll = (role: ExitLeg[0]) => exitsOn(position, f.orders, role).some((o) => (dec(o.remaining) ?? ZERO) >= dec(position.size)!);
  if (limit && whole && !('code' in judged) && forAll('stop_loss') && forAll('take_profit'))
    stops(
      'size',
      'next.whole_close_taken',
      `Your stop loss and take profit already close all of your ${coin}, so a limit close for all of it can’t be added. ${rests ? 'Move take profit instead, or close a part.' : 'Close at the market instead, or close a part.'}`,
    );
  const small = underSmallestOrder(market, { size, markPrice: limit ? price : position.markPrice });
  if (small && !(whole && !limit))
    stops(
      'size',
      'trade.below_min_notional',
      `That is worth less than the smallest order, ${shown(small.least)} ${paidIn(market)}. Close all of it${limit ? ' at the market' : ''}.`,
    );
  const also = limit ? f.orders.filter((o) => o.symbol === market.symbol && o.reduceOnly && !o.trigger && o.side === side) : [];
  if (also.length > 0)
    problems.push({
      field: 'market',
      code: 'next.also_closes',
      words: `${also.length === 1 ? 'An order waits' : `${also.length} orders wait`} already to close ${shown(str(sumOf(also.map((o) => dec(o.remaining) ?? ZERO))))} ${coin}. This adds one more.`,
      weight: 'warns',
    });

  const open = rests ? position.size : whole ? null : str(sub(dec(position.size)!, dec(size)!));
  problems.push(...afterClosing(f.overTime, market.symbol, open === null ? null : { side: position.side, size: open }, f.spreads, limit));

  const at = rests ? price : ((side === 'sell' ? best?.bid : best?.ask) ?? position.markPrice);
  const moved = position.side === 'long' ? sub(dec(at)!, dec(position.entryPrice)!) : sub(dec(position.entryPrice)!, dec(at)!);
  const result = str(times(moved, dec(size)!));
  const bps = wayOutBps(f);
  const book = best && { bestBid: best.bid, bestAsk: best.ask };
  /** What this order itself pays: less when it waits in the book, and less again to us when it can only wait. */
  const own = rests ? dec(openingFeeBps(market, 'limit', side, price, book, ourWayOut(f, wayOf(draft)))) : bps;
  const sum = stillOf(f.soFar, position);
  const brings = own === null ? null : leaves(position, size, at, own);
  const earns = brings === null ? null : { amount: str(whole && sum ? add(dec(sum.net)!, brings) : brings), whole: whole && sum !== null };
  /** What stays open, closed at what guards it. */
  const rest = whole ? null : changed(position, { size: str(sub(dec(position.size)!, dec(size)!)) });

  // The stop and the target of what stays open, moved once this part has closed.
  const moves: ExitChange[] = [];
  const first: First = { size, price: at };
  const to: Partial<Record<ExitLeg[0], string>> = {};
  for (const [role, field, wanted] of [
    ['stop_loss', 'stop', draft.stopTo],
    ['take_profit', 'target', draft.targetTo],
  ] as const) {
    if (wanted === undefined || whole) continue;
    const placed = wanted === 'entry' ? evenOf(position, f, first) : { ok: true as const, at: wanted };
    const change = placed.ok ? exitFor(position, f, role, { at: placed.at }) : placed;
    if (!change.ok) stops(field, change.code, change.words);
    else {
      to[role] = canonical((placed as { at: string }).at);
      moves.push(...change.changes);
    }
  }

  const shares = rest && !rests && draft.targetTo === undefined ? sharesAfter(position, rest.size, f) : null;

  // Nothing has closed while it rests, so every figure below stays that of the whole position.
  const stays = rests ? position : rest;
  const makes = (role: ExitLeg[0]): Scaled | null => {
    const moved = to[role];
    if (!stays) return null;
    if (shares && role === 'take_profit')
      return bps === null || !allOf(shares.parts, stays.size)
        ? null
        : sumOf(shares.aims.map((one, i) => leaves(stays, shares.parts[i]!, one.at, bps)));
    return moved === undefined ? guardedAt(stays, f, role) : bps === null ? null : leaves(stays, stays.size, moved, bps);
  };
  const [atStop, atTarget] = [makes('stop_loss'), makes('take_profit')];
  const wholeTrade = (left: Scaled | null) =>
    left === null || !sum || brings === null ? null : str(sumOf([dec(sum.net)!, rests ? ZERO : brings, left]));
  const stands = stays && standsOn(stays, f);
  const ahead = (makes: Scaled | null) => fromNow(stays, makes);
  const fee = brings === null ? null : str(sub(dec(result)!, brings));
  const then = whole || rests ? null : endAfterPart(position, f, size, at, fee);
  const { after, frees } = afterClose(f, { position, size, whole, rests, fee, brings, sweeps: draft.orders === 'cancel' });
  return {
    problems,
    order: problems.some((one) => one.weight === 'stops')
      ? null
      : {
          position,
          side,
          type: limit || !market.orderTypes.includes('market') ? 'limit' : 'market',
          size,
          price,
          lasts: limit ? (waits ? 'ALO' : 'GTC') : 'IOC',
          rests,
          whole,
          result,
          earns,
          brings: decOrNull(brings),
          frees,
          moves,
          shares,
        },
    preview: {
      ...preview,
      problems,
      effect: whole ? 'closes' : 'shrinks',
      removes: whole && !rests ? protectionIn(f, position) : [],
      size,
      value: valueOf(size, at),
      price: at,
      worst: limit ? null : price,
      ...(limit ? {} : slipOf(cap === null ? null : String(slipBps), mostBps)),
      fee,
      after,
      liquidation: {
        ...preview.liquidation,
        after: rests ? preview.liquidation.before : then !== null && typeof then === 'object' ? then.at : null,
      },
      ...(then === 'none' ? { noLiquidationAfter: true } : {}),
      exits: stands && { stop: to.stop_loss ?? stands.stop, target: to.take_profit ?? stands.target },
      ...(stays && shares
        ? { targets: shares.aims.map(({ at }, i) => ({ at, size: shares.parts[i]!, ...partMakes(stays, bps, at, shares.parts[i]!) })) }
        : {}),
      ifStop: wholeTrade(atStop),
      ifTarget: wholeTrade(atTarget),
      ...(earns ? { earns } : {}),
      ...(rest && sum && brings !== null ? { fromEntry: str(sub(brings, carriedBy(sum, size))) } : {}),
      ...(rest && !rests
        ? { restIfStop: decOrNull(atStop), restIfTarget: decOrNull(atTarget), carriedByRest: sum ? str(carriedBy(sum, rest.size)) : null }
        : {}),
      ...(stays ? { aheadIfStop: ahead(atStop), aheadIfTarget: ahead(atTarget) } : {}),
    },
  };
}

/**
 * The account once an order for a future is in. One that waits keeps its margin and pays nothing until it fills. One that trades at once is
 * counted as the exchange does it: its margin from the mark price, and what it pays above that price is lost at once. With margin of its own
 * that loss is laid in beside it, and the fee comes out of it (Hyperliquid's test network, 25 Dec 2026). What was laid in for the loss is lost
 * already, so it is no longer set aside: what is free and what is set aside come to what the account is worth.
 */
export function afterOpen(
  f: Facts,
  {
    side,
    size,
    price,
    likely,
    rests,
    margin,
    fee,
    leverage,
  }: {
    readonly side: 'buy' | 'sell';
    readonly size: string;
    /** The worst price it may reach, which its margin and its fee are reckoned at. */
    readonly price: string;
    /** The one it gets by the book of now. */
    readonly likely: string;
    readonly rests: boolean;
    readonly margin: string | null;
    readonly fee: string | null;
    readonly leverage: Pick<VenuePosition, 'leverageBps' | 'marginMode'> | null;
  },
): Short {
  const now = short(f, leverage?.marginMode);
  if (rests) {
    const shared = margin === null ? null : sharedBy(dec(margin)!, spareFor(side, f.market.symbol, f));
    const takes = shared === null ? null : less(margin, str(shared));
    return { equity: now.equity, free: less(now.free, takes), marginUsed: more(now.marginUsed, takes), ...partly(f) };
  }
  const [many, at, most] = [dec(size)!, dec(likely)!, dec(price)!];
  const mark = f.market.mark.known ? dec(f.market.mark.value) : null;
  const dearest = dec(fee);
  const paid = dearest === null ? null : (dearest * at) / most;
  const above = mark === null ? null : times(many, side === 'buy' ? sub(at, mark) : sub(mark, at));
  const lost = paid === null || above === null ? null : add(paid, above);
  const { leverageBps, marginMode } = leverage ?? {};
  const behind = mark === null || !leverageBps ? null : up(times(many, mark) * 10_000n, BigInt(leverageBps));
  const [alone, equity] = [marginMode === 'isolated', less(now.equity, lost === null ? null : str(lost))];
  // Orders on the other side would now close a part of this trade and need less for themselves: only the exchange knows how much.
  const shifts = f.orders.some(
    (o) => o.symbol === f.market.symbol && opposes(o, side === 'buy' ? 'long' : 'short') && keptBy(o, f) !== ZERO,
  );
  if (shifts || behind === null || above === null || paid === null || lost === null)
    return { equity, free: null, marginUsed: null, ...partly(f) };
  return {
    equity,
    free: less(now.free, str(add(behind, alone ? above : lost))),
    marginUsed: more(now.marginUsed, str(alone ? sub(behind, paid) : behind)),
    ...partly(f),
  };
}

/**
 * The account once a position is closed, or a part of it. What it stands at now is in the account's worth already, so closing only adds the
 * spread and the fee. `sweeps`: the orders that wait in this market are cancelled with it.
 */
function afterClose(
  f: Facts,
  {
    position,
    size,
    whole,
    rests,
    fee,
    brings,
    sweeps,
  }: {
    readonly position: VenuePosition;
    readonly size: string;
    readonly whole: boolean;
    /** It waits for its price: until it closes, it changes nothing itself. */
    readonly rests: boolean;
    readonly fee: string | null;
    readonly brings: Scaled | null;
    readonly sweeps: boolean;
  },
): { readonly after: Short; readonly frees: Frees } {
  const now = short(f, position.marginMode);
  const waits = f.orders.filter((o) => o.symbol === position.symbol && !o.reduceOnly);
  const back = sweeps ? freed(waits, f) : ZERO;
  if (rests) {
    const frees = freesIn(f, back, position.marginMode);
    const [used, free] = [asideBefore(f), freeAfter([frees])];
    const marginUsed = used === null || back === null ? null : asideAt(sub(used, back), { ...now, free }, dec(f.summary?.usedMargin), f);
    return { after: { equity: now.equity, free, marginUsed, ...partly(f) }, frees };
  }
  const [all, part] = [dec(position.size)!, dec(size)!];
  const [margin, paid, open] = [behindTrade(position, f), dec(fee), dec(position.unrealisedPnl)];
  const change = brings === null || open === null ? null : sub(brings, (open * part) / all);
  const alone = position.marginMode === 'isolated';
  // With margin of its own the fee comes out of that first, and what stays open keeps its share of what is left.
  const stays = whole
    ? ZERO
    : margin === null || (alone && paid === null)
      ? null
      : ((margin - (alone ? paid! : ZERO)) * (all - part)) / all;
  const gone = margin === null || stays === null ? null : sub(margin, stays);
  const bare = alone ? bareMargin(position, f) : null;
  // What comes back of its own margin, with what this part made since it opened, and never less than nothing.
  const own =
    bare === null || paid === null || brings === null ? null : add(bare - (whole ? ZERO : ((bare - paid) * (all - part)) / all), brings);
  const comesBack = alone ? (own === null || own > ZERO ? own : ZERO) : gone === null || change === null ? null : add(gone, change);
  // An order that went against this trade needs margin for what it no longer closes: only the exchange knows how much.
  const shifts = !sweeps && waits.some((o) => opposes(o, position.side));
  const last = whole && f.positions.every((one) => one === position || (dec(one.size) ?? ZERO) === ZERO);
  const [used, waiting, behind] = [asideBefore(f), kept(f), dec(f.summary?.usedMargin)];
  const left = used === null || gone === null || waiting === null ? null : once(used, gone, waiting, last);
  const frees = freesIn(f, shifts || comesBack === null || back === null ? null : add(comesBack, back), position.marginMode);
  const sums = { equity: change === null ? null : more(now.equity, str(change)), free: freeAfter([frees]) };
  const behindThen = behind === null || gone === null ? null : sub(behind, gone);
  return {
    after: {
      ...sums,
      marginUsed: shifts || left === null || back === null ? null : asideAt(sub(left, back), sums, behindThen, f),
      ...partly(f),
    },
    frees,
  };
}

export type ExitChange =
  /** `replaces`: the old one, which goes once this one stands. `trail`: it follows the price from there. */
  | {
      readonly kind: 'place';
      readonly role: ExitLeg[0];
      readonly at: string;
      readonly trail?: Trail;
      readonly replaces?: string;
      /** Absent: all that is open. */
      readonly size?: string;
    }
  | { readonly kind: 'move'; readonly order: VenueOrder; readonly role: ExitLeg[0]; readonly at: string }
  | { readonly kind: 'drop'; readonly order: VenueOrder; readonly role: ExitLeg[0] };
export interface ProtectOrder {
  readonly position: VenuePosition;
  readonly changes: readonly ExitChange[];
}

/** The stops or the targets that guard a position now. One that waits for its entry guards nothing yet. */
export function exitsOn(position: VenuePosition, orders: readonly VenueOrder[], role: ExitLeg[0]): VenueOrder[] {
  return restingExits(position, orders, role);
}

/** What our service calls it when a rule of the person's own turns an order down. */
export const OWN_RULE = {
  done: 'trade.trading_done',
  dayLoss: 'trade.daily_loss_limit_reached',
  pause: 'trade.cool_down_active',
  count: 'trade.trade_limit_reached',
} as const;
export const PAST_END = 'next.stop_past_liquidation';
export const WRONG_SIDE = 'trade.protection_wrong_side';
/** An order with a price of its own that goes through at once. */
export const PASSED = 'next.price_passed';
export const pastEnd = (liquidation: string): string =>
  `This trade would be liquidated near ${shown(liquidation)}, before your stop loss can fill.`;
/** The stop comes first now, by less than a day of fees can move the liquidation. */
const closeToEnd = (liquidation: string): Found => ({
  field: 'stop',
  code: 'next.stop_close_to_liquidation',
  words: `Stop close to liq. price ${shown(liquidation)}. A day of fees can bring the liquidation in front of it.`,
  weight: 'warns',
});
/** The stops on a position that would come too late once it is closed by force at this price: they never fire. */
export const tooLate = (position: VenuePosition, orders: readonly VenueOrder[], liquidation: string): VenueOrder[] =>
  exitsOn(position, orders, 'stop_loss').filter((one) =>
    stopPastLiquidation({ side: position.side === 'long' ? 'buy' : 'sell', stop: one.trigger!.price, liquidation, reduceOnly: false }),
  );
/** Said when an order that adds brings that price in front of a stop that is there already. */
export const behind = {
  code: 'next.older_stop_too_late',
  found: (late: readonly VenueOrder[], liquidation: string): Found => ({
    field: 'size',
    code: behind.code,
    words: `With this order the whole position would be liquidated near ${shown(liquidation)}, before your stop loss at ${shown(late[0]!.trigger!.price)} can fill. Move the stop loss closer first or use a smaller size.`,
    weight: 'warns',
  }),
};

/** The stops or targets that stand on a position in the order the price meets them, each with the size it closes, and the size that has none. */
export const standing = (position: VenuePosition, orders: readonly VenueOrder[], role: ExitLeg[0], end: string | null = null) =>
  metFirst(position, exitsOn(position, orders, role), role === 'stop_loss' ? 'stop' : 'target', end);
const endOf = ({ liquidationPrice: end }: VenuePosition): string | null => (end.known ? end.value : null);

/** What closing it all makes, each part where it is guarded, from its entry and its way out paid. Null: a part isn't guarded, or no fee is known. */
function guardedAt(position: VenuePosition, f: Facts, role: ExitLeg[0]): Scaled | null {
  const bps = wayOutBps(f);
  const { parts, bare } = standing(position, f.orders, role, endOf(position));
  return bps === null || bare > ZERO ? null : sumOf(parts.map((one) => leaves(position, one.size, one.at, bps)));
}

/** The whole trade closed at the stops that stand now, everything it paid included. Null: a part has none, or a figure is missing. */
export function wholeAtStops(f: Facts): Scaled | null {
  const position = positionIn(f);
  const sum = position && stillOf(f.soFar, position);
  const left = position && guardedAt(position, f, 'stop_loss');
  return !sum || left === null ? null : add(dec(sum.net)!, left);
}

export const standsOn = (position: VenuePosition, f: Facts) => {
  const at = (role: ExitLeg[0]) => standing(position, f.orders, role).parts[0]?.at ?? null;
  return { stop: at('stop_loss'), target: at('take_profit') };
};

/** How much of a position the stops that rest would close, out of how much. One that comes after a close by force closes nothing. */
export function stopsOn(position: VenuePosition, orders: readonly VenueOrder[]): Pick<Grown, 'closes' | 'of'> {
  const of = dec(position.size) ?? ZERO;
  return { closes: sub(of, standing(position, orders, 'stop_loss', endOf(position)).bare), of };
}
/** Whether the stops that rest cover the whole position. */
export const covered = (position: VenuePosition, orders: readonly VenueOrder[]): boolean =>
  standing(position, orders, 'stop_loss', endOf(position)).bare <= ZERO;
/** Where the exchange would close this position by force, when it does so before a stop at this price. Null: the stop is met first, or that price isn't known. */
export function endBefore(position: VenuePosition, stop: string): string | null {
  const liquidation = endOf(position);
  const side = position.side === 'long' ? 'buy' : 'sell';
  return liquidation !== null && stopPastLiquidation({ side, stop, liquidation, reduceOnly: false }) ? liquidation : null;
}

/** A position once an order has added to it, and what it makes where its exits close it. */
interface Grown {
  /** How much of it they close, out of how much. */
  readonly closes: Scaled;
  readonly of: Scaled;
  /** The price of the one that is met first. Null: none works. */
  readonly first: string | null;
  /** The whole trade, everything it paid included. Null: a part has no exit, or a figure is missing. */
  readonly whole: Scaled | null;
  /** What is open then by itself, once a part was closed before. */
  readonly rest: Scaled | null;
  readonly carriedByRest?: string;
  /** Only what the stops close, with its share of what the trade paid. */
  readonly part: Scaled | null;
}
interface Adds {
  readonly size: Scaled;
  readonly price: Scaled;
}
/** Whether an order that adds at this price is in before the price gets to a stop. */
const inBefore = (side: 'long' | 'short', price: Scaled, stop: Scaled): boolean => (side === 'long' ? price > stop : price < stop);
/**
 * What each stop can still close when the price gets to it. One that is met before a lower buy (a higher sell of a short) fires while that
 * order still waits, so what it has left over never guards it: after "Half" a stop keeps its old size, and is larger than the position.
 */
function byThen(held: VenuePosition, more: readonly Adds[], stops: readonly Closing[]): Closing[] {
  const long = held.side === 'long';
  const met = stops
    .flatMap((one) => {
      const at = dec(one.trigger?.price ?? null);
      return at === null ? [] : [{ one, at }];
    })
    .sort((a, b) => (a.at === b.at ? 0 : a.at > b.at === long ? -1 : 1));
  let closed = ZERO;
  return met.flatMap(({ one, at }) => {
    const inside = add(dec(held.size) ?? ZERO, sumOf(more.filter(({ price }) => inBefore(held.side, price, at)).map(({ size }) => size)));
    // One that finds nothing open is left out: a size of 0 is the exchange's stop on the whole position.
    const [now] = metFirst({ side: held.side, size: str(sub(inside, closed)) }, [one], 'stop', null).parts;
    if (!now) return [];
    closed = add(closed, dec(now.size)!);
    return [{ trigger: one.trigger, remaining: now.size }];
  });
}
/**
 * What went in for what the stops close, and its share of the fees, never rounded in the person's favour. Each closes at the average entry of
 * when it is met: an order that still waits then has no share in it.
 */
function wentIn(
  held: VenuePosition,
  more: readonly (Adds & { readonly fee: Scaled })[],
  carried: Scaled,
  stops: readonly Met<Closing>[],
): { readonly paid: Scaled; readonly fees: Scaled } {
  const long = held.side === 'long';
  const had = dec(held.size) ?? ZERO;
  // Both with twice the digits until the end, so that only the sum is rounded.
  let [open, worth, owed, waiting] = [had, had * (dec(held.entryPrice) ?? ZERO), carried * SCALE, more];
  let [paid, fees] = [ZERO, ZERO];
  for (const one of stops) {
    const [at, closes] = [dec(one.at)!, dec(one.size)!];
    const filled = waiting.filter(({ price }) => inBefore(held.side, price, at));
    waiting = waiting.filter((each) => !filled.includes(each));
    open = add(open, sumOf(filled.map(({ size }) => size)));
    worth += sumOf(filled.map(({ size, price }) => size * price));
    owed += sumOf(filled.map(({ fee }) => fee * SCALE));
    const cost = long ? up(worth * closes, open) : (worth * closes) / open;
    const share = up(owed * closes, open);
    open = sub(open, closes);
    worth -= cost;
    owed -= share;
    paid += cost;
    fees += share;
  }
  return { paid: long ? up(paid, SCALE) : paid / SCALE, fees: up(fees, SCALE) };
}
/** `added`: each order that adds, at its own price. Their sum is exact, so an average is never rounded on the way. */
export function onceAdded(
  held: VenuePosition,
  added: { readonly parts: readonly { readonly size: string; readonly price: string }[]; readonly inBps: string | null },
  exits: readonly Closing[],
  role: ExitLeg[0],
  f: Facts,
  end: string | null,
): Grown {
  const [had, from] = [dec(held.size) ?? ZERO, dec(held.entryPrice) ?? ZERO];
  const more = added.parts.map((one) => ({ size: dec(one.size) ?? ZERO, price: dec(one.price) ?? ZERO }));
  const of = add(had, sumOf(more.map((one) => one.size)));
  const { parts, bare } = metFirst(
    { side: held.side, size: str(of) },
    role === 'stop_loss' ? byThen(held, more, exits) : exits,
    role === 'stop_loss' ? 'stop' : 'target',
    end,
  );
  const closes = sub(of, bare);
  const first = parts[0]?.at ?? null;
  // Whoever adds to a trade has agreed to our fee of now by then, so all of it leaves at that.
  const [sum, bps, inBps] = [stillOf(f.soFar, held), wayOutBps({ market: f.market, status: f.status }), dec(added.inBps)];
  if (!sum || bps === null || inBps === null || closes <= ZERO) return { closes, of, first, whole: null, rest: null, part: null };
  const long = held.side === 'long';
  const worth = had * from + sumOf(more.map((one) => one.size * one.price));
  // What went in for what they close, never rounded in the person's favour: a long's cost up, what a short brought in down.
  const paid = long ? up(worth * closes, of * SCALE) : (worth * closes) / (of * SCALE);
  const got = sumOf(parts.map((one) => leaves({ side: held.side, entryPrice: '0' }, one.size, one.at, bps)));
  const alone = long ? sub(got, paid) : add(got, paid);
  const costs = more.map((one) => ({ ...one, fee: up(up(one.size * one.price, SCALE) * inBps, dec('10000')!) }));
  if (bare > ZERO) {
    if (role !== 'stop_loss') return { closes, of, first, whole: null, rest: null, part: null };
    const { paid: cost, fees } = wentIn(held, costs, dec(sum.carried)!, parts);
    return { closes, of, first, whole: null, rest: null, part: sub(long ? sub(got, cost) : add(got, cost), fees) };
  }
  const fee = sumOf(costs.map((one) => one.fee));
  return {
    closes,
    of,
    first,
    whole: sub(add(alone, dec(sum.net)!), fee),
    rest: sum.parted ? alone : null,
    ...(sum.parted ? { carriedByRest: str(add(dec(sum.carried)!, fee)) } : {}),
    part: null,
  };
}

/** What the stops of a position cover once this order is in. */
export const coverWords = (
  { closes, of }: Pick<Grown, 'closes' | 'of'>,
  coin: string,
  rests: boolean,
  fills = 'it fills',
  side?: 'long' | 'short',
): string => {
  const noun = side ? stopNoun(side) : 'stop';
  const stops = `${rests ? `Once ${fills}, the` : 'The'} ${noun}${side ? 'es' : 's'} cover`;
  return closes < of
    ? `${stops} ${shown(str(closes))} of ${shown(str(of))} ${coin}. The rest has no ${noun}.`
    : `${stops} all ${shown(str(of))} ${coin}.`;
};

type Placed<T> = ({ readonly ok: true } & T) | { readonly ok: false; readonly code: string; readonly words: string };

/**
 * Where "stop to entry" goes: the entry, or the first price beyond it at which the whole trade loses nothing. Refused in words when
 * that isn't known, or when the price is past it already.
 */
export function evenOf(position: VenuePosition, f: Facts, first?: First): Placed<{ readonly at: string }> {
  const no = (code: string, words: string) => ({ ok: false, code, words }) as const;
  const { market } = f;
  const coin = coinOf(position.symbol);
  const sum = stillOf(f.soFar, position);
  const bps = wayOutBps(f);
  const mark = market.mark.known ? market.mark.value : null;
  if (!sum)
    return no(
      'next.cost_unknown',
      `What your ${coin} trade has cost so far can't be read, so the price at which it loses nothing isn't known. Set the stop as a price.`,
    );
  if (bps === null)
    return no('next.fee_unknown', "The exchange's fee isn't known right now, so this price can't be worked out. Set the stop as a price.");
  if (mark === null) return no('trade.no_reference_price', `The price of ${coin} isn't known right now, so a stop can't be checked.`);
  const long = position.side === 'long';
  const entry = toStep(dec(position.entryPrice)!, market, long);
  const even = dec(evenAt(position, sum, market, bps, first));
  const at = str(even !== null && even > entry === long ? even : entry);
  const side = long ? 'buy' : 'sell';
  // Ahead at every price a long can fall to is no reason to refuse; a short that loses at every price is.
  const loses = even === null && wholeAt(position, sum, at, bps, first) < ZERO;
  if (!loses && !exitWrongSide(side, 'stop_loss', at, mark)) return { ok: true, at };
  if (exitWrongSide(side, 'stop_loss', position.entryPrice, mark))
    return no(
      'next.past_entry',
      `The price is ${shown(mark)}, on the losing side of your entry at ${shown(position.entryPrice)}. A stop there would fire at once.`,
    );
  const costs = cents(str(wholeAt(position, sum, position.entryPrice, bps, first))).replace('-', '');
  return no(
    'next.not_even_yet',
    `With its fees and funding this trade comes out even at ${loses ? 'no price' : shown(at)}, and the price is ${shown(mark)}. A stop at your entry of ${shown(position.entryPrice)} would still cost about ${costs} ${paidIn(market)}.`,
  );
}

/** One stop or target for the whole position at this price: what has to change for it, or why it can't stand there. */
interface WantedExit {
  readonly at: string;
  readonly trail?: Trail | undefined;
  /** Only this one of several. */
  readonly of?: string | undefined;
}
type Changes = Placed<{ readonly changes: ExitChange[] }>;
/** Why a stop or a target of this position can't stand at this price. Null: it can. */
function exitWrong(position: VenuePosition, f: Facts, role: ExitLeg[0], wanted: string): Extract<Changes, { ok: false }> | null {
  const { market } = f;
  const coin = coinOf(market.symbol);
  const name = role === 'stop_loss' ? 'stop loss' : 'take profit';
  const mark = market.mark.known ? market.mark.value : null;
  const entry = position.side === 'long' ? 'buy' : 'sell';
  const liquidation = position.liquidationPrice.known ? position.liquidationPrice.value : null;
  const no = (code: string, words: string) => ({ ok: false, code, words }) as const;
  if (!above(wanted)) return no('trade.exit.not_number', `Set the ${name} as a price above zero, or say you want none.`);
  if (!onStep(wanted, priceStepOf(market, wanted)))
    return no('trade.exit.off_step', `Prices in ${coin} move in steps of ${shown(priceStepOf(market, wanted))}.`);
  if (mark === null) return no('trade.no_reference_price', `The price of ${coin} isn't known right now, so a ${name} can't be checked.`);
  if (exitWrongSide(entry, role, wanted, mark)) return no(WRONG_SIDE, `The ${name} would fire at once: the price is ${shown(mark)} now.`);
  if (role === 'stop_loss' && stopPastLiquidation({ side: entry, stop: wanted, liquidation, reduceOnly: false }))
    return no(PAST_END, pastEnd(liquidation ?? ''));
  return null;
}
const nameIs = (order: VenueOrder, id: string): boolean => order.venueClientOrderId === id || order.venueOrderId === id;

function exitFor(position: VenuePosition, f: Facts, role: ExitLeg[0], { at: wanted, trail, of }: WantedExit): Changes {
  const wrong = exitWrong(position, f, role, wanted);
  if (wrong) return wrong;
  const at = canonical(wanted);
  const now = exitsOn(position, f.orders, role);
  // One that is for all of it is moved, also when a part has closed since: only one for the whole position may rest at a time.
  const all =
    of === undefined
      ? now.filter((one) => compare(dec(one.remaining) ?? ZERO, dec(position.size) ?? ZERO) >= 0)
      : now.filter((one) => nameIs(one, of));
  if (of !== undefined && all.length === 0)
    return {
      ok: false,
      code: 'next.no_such_order',
      words: `That ${role === 'stop_loss' ? 'stop loss' : 'take profit'} is no longer open.`,
    };
  const there = (one: VenueOrder) => sameTrail(trailOf(one), trail) && (trail !== undefined || canonical(one.trigger!.price) === at);
  const whole = all.find(there) ?? all[0];
  const others = of === undefined ? now.filter((one) => one !== whole).map((order) => ({ kind: 'drop', order, role }) as const) : [];
  const part =
    whole && of !== undefined && compare(dec(whole.remaining) ?? ZERO, dec(position.size) ?? ZERO) < 0 ? { size: whole.remaining } : {};
  if (whole && there(whole)) return { ok: true, changes: others };
  // One that follows the price isn't moved by us, and none is made to follow where it stands: the new one takes its place, and then the old one goes.
  if (whole && (trail || trailOf(whole))) {
    // By its number where the exchange gave it no name of ours.
    const replaces = whole.venueClientOrderId ?? whole.venueOrderId;
    const place = { kind: 'place', role, at, ...part, ...(trail ? { trail } : {}), ...(replaces ? { replaces } : {}) } as const;
    return { ok: true, changes: [place, { kind: 'drop', order: whole, role }, ...others] };
  }
  if (whole) return { ok: true, changes: [{ kind: 'move', order: whole, role, at }, ...others] };
  // The new one stands before an old one goes, so the position is never without.
  return { ok: true, changes: [{ kind: 'place', role, at, ...(trail ? { trail } : {}) }, ...others] };
}

/**
 * Several targets on what is open now, or one for a part. One that stands there already for as much stays, one for as much elsewhere is moved, and only what
 * then still lacks is new. An old one goes after the new ones stand.
 */
function targetsFor(position: VenuePosition, f: Facts, aims: readonly Aimed[]): Changes {
  const { market, status } = f;
  const parts = partsOf(aims, position.size, market.lotSize);
  const wrong =
    sharesWrong(aims, status.severalTargets === true) ??
    aims.map((one) => exitWrong(position, f, 'take_profit', one.at)).find((one) => one !== null) ??
    tooSmallFor(aims, parts, { least: market.minOrderNotional ?? null, coin: coinOf(market.symbol) });
  if (wrong) return { ok: false, code: wrong.code, words: wrong.words };
  const role = 'take_profit';
  const old = [...exitsOn(position, f.orders, role)];
  const take = (fits: (one: VenueOrder) => boolean): VenueOrder | null => {
    const at = old.findIndex(fits);
    return at < 0 ? null : old.splice(at, 1)[0]!;
  };
  const wanted = aims.map((one, i) => ({ at: canonical(one.at), size: parts[i]! }));
  const asMuch = (one: VenueOrder, size: string) => compare(dec(one.remaining) ?? ZERO, dec(size)!) === 0;
  const lacks = wanted.filter((one) => !take((there) => asMuch(there, one.size) && canonical(there.trigger!.price) === one.at));
  const changes = lacks.map((one): ExitChange => {
    const order = take((there) => asMuch(there, one.size) && there.venueClientOrderId !== null);
    return order ? { kind: 'move', order, role, at: one.at } : { kind: 'place', role, ...one };
  });
  return { ok: true, changes: [...changes, ...old.map((order) => ({ kind: 'drop', order, role }) as const)] };
}

/** What stands once these changes are in, in the order the price meets it. */
function afterwards(position: VenuePosition, f: Facts, role: ExitLeg[0], changes: readonly ExitChange[]) {
  const mine = changes.filter((one) => one.role === role);
  const gone = mine.flatMap((one) => (one.kind === 'place' ? [] : [one.order]));
  const come = mine.flatMap((one): Closing[] =>
    one.kind === 'drop'
      ? []
      : [{ trigger: { price: one.at }, remaining: one.kind === 'move' ? one.order.remaining : (one.size ?? position.size) }],
  );
  const stay = exitsOn(position, f.orders, role).filter((one) => !gone.includes(one));
  return metFirst(position, [...stay, ...come], role === 'stop_loss' ? 'stop' : 'target', role === 'stop_loss' ? endOf(position) : null);
}

/** What one part makes, from the same price as the figure for all of them: from now, or from the entry where the price of now isn't known. */
function partMakes(position: VenuePosition, bps: Scaled | null, at: string, size: string): { makes: string | null; ahead?: true } {
  const made = bps === null ? null : leaves(position, size, at, bps);
  const now = fromNow({ ...position, size }, made);
  return now === null ? { makes: made === null ? null : str(made) } : { makes: now, ahead: true };
}

/** From the price of now to there, of what makes this much from its entry. It needs nothing of how the trade began, so a copied one has it too. */
function fromNow(position: Pick<VenuePosition, 'side' | 'size' | 'entryPrice' | 'markPrice'> | null, makes: Scaled | null): string | null {
  const [here, entry] = [dec(position?.markPrice), dec(position?.entryPrice)];
  if (!position || makes === null || here === null || entry === null) return null;
  return str(sub(makes, times(position.side === 'long' ? sub(here, entry) : sub(entry, here), dec(position.size)!)));
}

/** A stop of this trade that ends it, or a part of it, earlier than this price would. Null: there is none. */
function nearestOf(position: VenuePosition, orders: readonly VenueOrder[], wanted: string): string | null {
  const at = dec(wanted)!;
  const long = position.side === 'long';
  const nearer = exitsOn(position, orders, 'stop_loss')
    .map((one) => one.trigger!.price)
    .filter((price) => (long ? dec(price)! > at : dec(price)! < at));
  return nearer.reduce<string | null>(
    (best, one) => (best === null || (long ? dec(one)! > dec(best)! : dec(one)! < dec(best)!) ? one : best),
    null,
  );
}

/** The stop that is there before it is changed. Where there are several, or one for a part, no one price says it. */
function stoodAt(position: VenuePosition, f: Facts, whole: (makes: Scaled | null) => string | null): Pick<Preview, 'stood'> {
  const { parts, bare } = standing(position, f.orders, 'stop_loss');
  if (exitsOn(position, f.orders, 'stop_loss').length === 0) return { stood: null };
  const [one] = parts;
  if (!one || bare > ZERO || parts.some(({ at }) => dec(at) !== dec(one.at))) return {};
  return { stood: { stop: one.at, makes: whole(guardedAt(position, f, 'stop_loss')) } };
}

/** The stop or the target whose every new price is an order that moves there. */
function shiftsIn(changes: readonly ExitChange[]): Pick<Preview, 'shifts'> {
  const shifts = (['stop_loss', 'take_profit'] as const).flatMap((role) => {
    const puts = changes.filter((one) => one.role === role && one.kind !== 'drop');
    return puts.length > 0 && puts.every((one) => one.kind === 'move')
      ? [role === 'stop_loss' ? ('stop' as const) : ('target' as const)]
      : [];
  });
  return shifts.length > 0 ? { shifts } : {};
}

export function judgeProtect(asked: Protect, f: Facts): Judged<ProtectOrder> {
  // Whatever is written beside a trail, the stop changes, and where it begins is worked out below.
  const draft: Protect = asked.trail ? { ...asked, stop: '0' } : asked;
  const { market } = f;
  const coin = coinOf(market.symbol);
  const problems: Found[] = [];
  const preview = blank(f);
  const position = positionIn(f);
  if (!position) {
    problems.push({ field: 'market', code: 'next.nothing_open', words: `You have nothing open in ${coin}.`, weight: 'stops' });
    return { problems, order: null, preview: { ...preview, problems } };
  }
  const mark = market.mark.known ? market.mark.value : null;
  const changes: ExitChange[] = [];
  /** The stop in a price, also when it was asked for as "entry". */
  let stopAt = draft.stop;
  const aims = draft.targets?.length ? aimsOf({ target: 'none', targets: draft.targets, side: position.side }) : [];
  const several = inParts(aims);
  const wantedTarget = aims[0]?.at ?? draft.target;
  for (const [role, field, wanted] of [
    ['stop_loss', 'stop', draft.stop],
    ['take_profit', 'target', wantedTarget],
  ] as const) {
    if (wanted === 'keep') continue;
    if (wanted === 'none') {
      changes.push(...exitsOn(position, f.orders, role).map((order) => ({ kind: 'drop', order, role }) as const));
      continue;
    }
    const trail = role === 'stop_loss' ? draft.trail : undefined;
    const placed = trail
      ? beginTrail(trail, position.side, mark, f)
      : wanted === 'entry'
        ? evenOf(position, f)
        : { ok: true as const, at: wanted };
    if (placed.ok && (trail || wanted === 'entry')) stopAt = placed.at;
    const change = !placed.ok
      ? placed
      : role === 'take_profit' && several
        ? targetsFor(position, f, aims)
        : exitFor(position, f, role, { at: placed.at, trail, of: draft.of });
    if (change.ok) changes.push(...change.changes);
    else problems.push({ field, code: change.code, words: change.words, weight: 'stops' });
    // One that follows by as much already stays as it is, so every figure counts from where it stands and not from where a new one would begin.
    if (trail && change.ok && change.changes.every((one) => one.kind === 'drop')) {
      const stays = exitsOn(position, f.orders, role).find(
        (one) => !change.changes.some((gone) => gone.kind === 'drop' && gone.order === one),
      );
      if (stays) stopAt = canonical(stays.trigger!.price);
    }
    // One press for several trades never ends a trail that somebody chose for one of them.
    if (change.ok && draft.nearer && wanted === 'entry' && exitsOn(position, f.orders, role).some((one) => trailOf(one)))
      problems.push({ field, code: 'next.stop_trails', words: 'Its stop trails the price already.', weight: 'stops' });
    else if (change.ok && draft.nearer && role === 'stop_loss') {
      const near = nearestOf(position, f.orders, stopAt);
      if (near !== null)
        problems.push({ field, code: 'next.stop_nearer', words: `Its stop at ${shown(near)} is nearer already.`, weight: 'stops' });
    }
  }
  if (problems.length === 0 && changes.length === 0)
    problems.push({ field: 'stop', code: 'next.no_change', words: 'That is where it already is.', weight: 'stops' });
  const refused = problems.length > 0;
  if (!refused && draft.stop !== 'keep') {
    const gone = changes.flatMap((one) => (one.kind !== 'place' && one.role === 'stop_loss' ? [one.order] : []));
    const changed = { gone, stay: f.orders.filter((one) => !gone.includes(one)) };
    if (draft.stop === 'none') problems.push(...withoutStops(f.spreads, market.symbol, changed));
    else {
      const liquidation = endOf(position);
      if (comesClose({ side: position.side, liquidation }, stopAt)) problems.push(closeToEnd(liquidation!));
      problems.push(...besideStop(f.overTime, market.symbol, position, f.spreads, changed));
    }
  }
  const bps = wayOutBps(f);
  const sum = stillOf(f.soFar, position);
  const now = standsOn(position, f);
  /** Where it stands afterwards, and what the open part makes there by itself. */
  const there = (role: ExitLeg[0], wanted: string, kept: string | null): { at: string | null; makes: Scaled | null } => {
    if (wanted === 'none') return { at: null, makes: null };
    if (wanted === 'keep') return { at: kept, makes: guardedAt(position, f, role) };
    // A price that is refused stands nowhere, and one that is there already isn't a change.
    if (
      problems.some(
        (one) => one.weight === 'stops' && one.field === (role === 'stop_loss' ? 'stop' : 'target') && one.code !== 'next.no_change',
      )
    )
      return { at: kept, makes: null };
    if (draft.of !== undefined || (several && role === 'take_profit')) {
      const { parts, bare } = afterwards(position, f, role, changes);
      return {
        at: parts[0]?.at ?? null,
        makes: bps === null || bare > ZERO ? null : sumOf(parts.map((one) => leaves(position, one.size, one.at, bps))),
      };
    }
    return { at: canonical(wanted), makes: bps === null ? null : leaves(position, position.size, wanted, bps) };
  };
  const stop = there('stop_loss', stopAt, now.stop);
  const target = there('take_profit', wantedTarget, now.target);
  const each =
    problems.some((one) => one.weight === 'stops' && one.code !== 'next.no_change') ||
    !(several || (draft.of !== undefined && wantedTarget !== 'keep'))
      ? []
      : afterwards(position, f, 'take_profit', changes).parts;
  const whole = (makes: Scaled | null) => (makes === null || !sum ? null : str(add(dec(sum.net)!, makes)));
  const reach = draft.stop === 'keep' || !stop.at || stop.makes === null ? null : reachOf(closingSide(position.side), stop.at, f);
  const atReach = reach === null || bps === null ? null : leaves(position, position.size, reach, bps);
  const ahead = (makes: Scaled | null) => fromNow(position, makes);
  /** Counted from now like the stop itself. */
  const makesThere = ahead(atReach);
  /** The one exit that is asked for, by itself. */
  const only = wantedTarget === 'keep' ? stop.makes : draft.stop === 'keep' ? target.makes : null;
  return {
    problems,
    order: refused ? null : { position, changes },
    preview: {
      ...preview,
      problems,
      removes: [...(draft.stop === 'none' ? ['stop' as const] : []), ...(draft.target === 'none' ? ['target' as const] : [])].filter(
        (kind) => protectionIn(f, position).includes(kind),
      ),
      size: position.size,
      value: valueOf(position.size, mark),
      exits: { stop: stop.at, target: target.at },
      ...(each.length > 0 ? { targets: each.map(({ at, size }) => ({ at, size, ...partMakes(position, bps, at, size) })) } : {}),
      ...(draft.trail && stop.at !== null && draft.stop !== 'keep' ? { trail: draft.trail } : {}),
      ...(refused ? {} : shiftsIn(changes)),
      ...stoodAt(position, f, whole),
      ifStop: whole(stop.makes),
      ifTarget: whole(target.makes),
      aheadIfStop: ahead(stop.makes),
      aheadIfTarget: ahead(target.makes),
      ...reaches(position.side === 'long' ? 'buy' : 'sell', reach, makesThere, endOf(position)),
      ...(only !== null && sum ? { fromEntry: str(sub(only, dec(sum.carried)!)) } : {}),
      ...(sum?.parted ? { restIfStop: decOrNull(stop.makes), restIfTarget: decOrNull(target.makes), carriedByRest: sum.carried } : {}),
    },
  };
}
