import { add, compare, dec, decOrNull, str, sub, sumOf, times, ZERO, type Scaled } from '../../../data/decimal';
import {
  canonical,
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
import type { Draft, Preview, Problem, Short } from '../../plug';
import type { Allow } from '../access';
import { inAndOut, taken, type Depth } from './cost';
import { positionIn, type Facts } from './facts';
import { guardsOf } from './guards';
import { carriedBy, leaves, stillOf, wayOutBps } from './so-far';
import { clock, coinOf, shown } from './words';

/** A problem with the stable code it is reported under. */
export interface Found extends Problem {
  readonly code: string;
  /** What the person has to allow first. */
  readonly allow?: Allow;
}
type Open = Extract<Draft, { do: 'open' }>;
type Close = Extract<Draft, { do: 'close' }>;
type Protect = Extract<Draft, { do: 'protect' }>;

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
}
export interface Judged<T> {
  readonly problems: readonly Found[];
  /** Null as long as a problem stops it. */
  readonly order: T | null;
  readonly preview: Preview;
}

const above = (value: string | null | undefined): boolean => (dec(value) ?? ZERO) > ZERO;

const CLOSED: Readonly<Record<NonNullable<ReturnType<typeof newOrdersStopped>>, string>> = {
  routing_stopped: 'takes no orders through INTAFACED right now',
  delisted_here: 'is no longer offered here',
  close_only: 'only lets you close what you have',
  delisted: 'is no longer traded on the exchange',
  halted: 'is halted by the exchange',
};

/** Null where the account couldn't be read: nobody knows, and that is never zero. */
const short = ({ summary }: Facts): Short => ({
  equity: summary?.equity ?? null,
  free: summary?.free ?? null,
  marginUsed: summary?.usedMargin ?? null,
});

/** The account as it is, with nothing done to it. */
export function blank(f: Facts): Preview {
  const held = positionIn(f);
  const now = short(f);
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

/** The stops and targets that guard a position now: what a person loses when it closes or when they take them off. */
export function protectionIn(f: Facts, position: VenuePosition): ('stop' | 'target')[] {
  const armed = guardsOf(position, f.orders).filter((guard) => guard.state === 'armed');
  return (['stop', 'target'] as const).filter((kind) => armed.some((guard) => guard.kind === kind));
}

/** Practice orders fill at the real market's prices. While those are away nothing goes out but a cancel, as on today's desk. */
const onlyCancels = ({ market, status }: Facts): boolean =>
  market.status === 'cancel_only' || (status.venue.practice === true && market.feed.known && market.feed.value.state === 'stale');

/** What the contract can ask and this engine doesn't do yet is refused, never left out in silence. */
function notYet(draft: Open): string | null {
  if (draft.when !== undefined) return "An order that waits for a price isn't possible here yet.";
  if (draft.closesOnly) return 'To make a position smaller, close a part of it.';
  if (draft.size.in === 'free')
    return "A share of what is free isn't possible here yet. Set the size in coins, by its value or by what it may lose.";
  if (draft.lasts !== undefined && draft.lasts !== 'rests')
    return 'An order rests here until it fills or you cancel it. Nothing else is possible here yet.';
  return null;
}

/** The tighter of the person's own limit and the one our service publishes, in hundredths of a percent. */
function capOf(slip: string | undefined, capBps: string | null): string | null {
  if (capBps === null || slip === undefined) return capBps;
  const own = dec(slip);
  if (own === null || own <= ZERO) return null;
  const bps = times(own, dec('10000')!);
  return compare(bps, dec(capBps) ?? ZERO) < 0 ? str(bps) : capBps;
}

/** The leverage this trade would use: the draft's own when it says one, set before the order goes. */
export function leverageFor(
  draft: Pick<Open, 'leverage'>,
  f: Facts,
): { leverage: Facts['leverage']; changes: boolean; problem?: { code: string; words: string } } {
  const now = f.leverage;
  const { market } = f;
  if (draft.leverage === undefined) return { leverage: now, changes: false };
  const coin = coinOf(market.symbol);
  const no = (code: string, words: string) => ({ leverage: now, changes: false, problem: { code, words } });
  if (!/^[1-9]\d{0,3}$/.test(draft.leverage)) return no('next.leverage_whole', 'Leverage is a whole number, 1 or more.');
  const leverageBps = Number(draft.leverage) * 10_000;
  if (market.maxLeverageBps !== null && leverageBps > market.maxLeverageBps)
    return no('next.leverage_too_high', `${coin} allows up to ${market.maxLeverageBps / 10_000}x.`);
  if (now?.leverageBps === leverageBps) return { leverage: now, changes: false };
  if (positionIn(f)) return no('next.leverage_differs', `Your ${coin} position has another leverage. Change it before you add to it.`);
  const marginMode = now?.marginMode ?? market.marginModes[0];
  if (!marginMode) return no('next.margin_mode', `${coin} has no margin to set.`);
  return { leverage: { symbol: market.symbol, leverageBps, marginMode }, changes: true };
}

/** What the exchange and we take for one coin, in and out. */
function feesPerUnit(at: { entry: string; stop: string; inBps: string | null; outBps: string | null; builderBps: string | null }) {
  const share = (bps: string | null) => add(dec(bps) ?? ZERO, dec(at.builderBps) ?? ZERO) / 10_000n;
  return add(times(dec(at.entry)!, share(at.inBps)), times(dec(at.stop)!, share(at.outBps)));
}

/** Every rule for a new order, in the order a person can fix them. Pure: the same facts give the same answer. */
export function judgeOpen(draft: Open, f: Facts, depth: Depth | null = null): Judged<OpenOrder> {
  const { market, best, status, summary } = f;
  const coin = coinOf(market.symbol);
  const quote = market.quoteAsset;
  const side = draft.side === 'long' ? 'buy' : 'sell';
  const problems: Found[] = [];
  const stops = (field: Problem['field'], code: string, words: string) => void problems.push({ field, code, words, weight: 'stops' });

  const closed = newOrdersStopped(market);
  if (closed) stops('market', `next.market_${closed}`, `${coin} ${CLOSED[closed]}.`);
  else if (onlyCancels(f)) stops('market', 'next.market_cancel_only', `${coin} takes no new orders right now.`);
  else if (market.status === 'limit_only' && draft.kind === 'market')
    stops('market', 'next.market_limit_only', `${coin} takes only limit orders right now.`);
  if (market.kind !== 'perpetual') stops('market', 'next.not_a_future', `${coin} can't be opened as a long or a short.`);
  if (f.pausedUntil)
    stops(
      'account',
      f.pausedUntil.why === 'pause' ? 'trade.cool_down_active' : 'trade.daily_loss_limit_reached',
      f.pausedUntil.why === 'pause'
        ? `You asked for a pause after a loss. It ends ${clock(f.pausedUntil.until)}.`
        : `You reached your own loss limit for today. New trades open again ${clock(f.pausedUntil.until)}.`,
    );
  const margins = takenAssets(market);
  if (margins && !margins.includes(quote)) stops('market', 'next.margin_asset', `${coin} doesn't take ${quote} as margin.`);
  const held = positionIn(f);
  if (held && held.side !== draft.side)
    stops('market', 'next.opposite_position', `You are ${held.side} ${coin}. Close that first, or flip it.`);
  const wanted = leverageFor(draft, f);
  if (wanted.problem) stops('leverage', wanted.problem.code, wanted.problem.words);
  const unsupported = notYet(draft);
  if (unsupported) stops('market', 'next.not_here', unsupported);
  if (!summary) stops('account', 'next.account_unread', "Your account can't be read right now, so a new trade can't be checked.");

  // The price: a limit's own, or the worst one a market order may reach.
  let price: string | null = null;
  if (draft.kind === 'market') {
    const cap = capOf(draft.slip, f.capBps);
    price = best && cap !== null ? slippageLimit(side, best, cap, market.tickSize) : null;
    if (price === null) stops('market', 'next.no_price', `There is no price to trade ${coin} at right now.`);
  } else if (!above(draft.price)) stops('price', 'next.price_missing', 'Set a price above zero.');
  else if (!onStep(draft.price!, priceStepOf(market, draft.price!)))
    stops('price', 'next.price_step', `Prices in ${coin} move in steps of ${shown(priceStepOf(market, draft.price!))}.`);
  else price = canonical(draft.price!);

  const mark = market.mark.known ? market.mark.value : null;
  const builderBps = status.builder?.feeBps ?? null;
  const taker = market.takerFeeBps.known ? market.takerFeeBps.value : null;
  const maker = market.makerFeeBps.known ? market.makerFeeBps.value : null;
  const stop = draft.stop === 'none' ? null : draft.stop;
  const target = draft.target === 'none' ? null : draft.target;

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
    const higher = maker === null || taker === null ? null : (dec(maker) ?? ZERO) > (dec(taker) ?? ZERO) ? maker : taker;
    const sized = stop
      ? sizeFromRisk({
          risk: draft.size.amount,
          entry: price,
          stop,
          mark,
          lot,
          side,
          fees: { venueInBps: higher, venueOutBps: taker, builderBps },
          minNotional,
        })
      : null;
    if (sized === null) stops('stop', 'next.risk_needs_stop', 'Set a stop to size this trade by what it may lose.');
    else if (sized.ok) {
      size = sized.size;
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
      stops('size', 'trade.risk_size.below_minimum', `The smallest order here would lose ${shown(sized.minLoss)} ${quote} at that stop.`);
    else if (sized.reason === 'fee_unpublished' || sized.reason === 'fee_unread')
      stops('size', `trade.risk_size.${sized.reason}`, "The fees aren't known right now, so a size by risk can't be worked out.");
  }

  // The stop and the target.
  const meets = best ? (side === 'buy' ? best.ask : best.bid) : mark;
  const rests = draft.kind === 'limit' && price !== null && limitRests(side, 'GTC', price, meets);
  const against = rests ? price : mark;
  const exits: ExitLeg[] = [];
  for (const [kind, at] of [
    ['stop_loss', stop],
    ['take_profit', target],
  ] as const) {
    if (at === null) continue;
    const field = kind === 'stop_loss' ? 'stop' : 'target';
    const name = kind === 'stop_loss' ? 'stop' : 'target';
    if (!above(at)) stops(field, `trade.exit.not_number`, `Set the ${name} as a price above zero, or say you want none.`);
    else if (!onStep(at, priceStepOf(market, at)))
      stops(field, 'trade.exit.off_step', `Prices in ${coin} move in steps of ${shown(priceStepOf(market, at))}.`);
    else if (against === null)
      stops(field, 'trade.no_reference_price', `The price of ${coin} isn't known right now, so a ${name} can't be checked.`);
    else if (exitWrongSide(side, kind, at, against))
      stops(
        field,
        'trade.protection_wrong_side',
        `For a ${draft.side}, the ${name} has to be ${(kind === 'take_profit') === (side === 'buy') ? 'above' : 'below'} ${shown(against)}.`,
      );
    else exits.push([kind, canonical(at)]);
  }
  if (exits.length > 0 && !signsExitsWithEntry({ status, market }, false, exits))
    stops(
      'stop',
      'next.stop_not_together',
      "The exchange can't take this order together with its stop right now, so it isn't sent without one.",
    );
  const asks = (field: Problem['field'], allow: Allow, code: string, words: string) =>
    void problems.push({ field, code, words, weight: 'stops', allow });
  if (exits.length > 0 && rests && f.stopsAllowed === null)
    stops(
      'stop',
      'next.stops_unread',
      "We can't see right now whether INTAFACED may set your stop on each part that fills. Try again in a moment.",
    );
  else if (exits.length > 0 && rests && !f.stopsAllowed)
    asks(
      'stop',
      'stops',
      'next.stops_not_allowed',
      'A limit order can fill in parts. Allow INTAFACED to set your stop on each part first, or trade at market.',
    );
  if (f.feeAllowed === null)
    stops('account', 'next.fee_unread', "We can't see right now whether you agreed to the INTAFACED fee. Try again in a moment.");
  else if (!f.feeAllowed) asks('account', 'fee', 'next.fee_not_allowed', 'Agree to the INTAFACED fee first.');

  if (draft.kind === 'limit' && price !== null && market.priceBand?.known) {
    const band = clampToBand(price, market.priceBand.value, market.tickSize);
    if (band.outside)
      stops(
        'price',
        'next.price_outside_band',
        `The exchange takes prices between ${shown(market.priceBand.value.bandLow)} and ${shown(market.priceBand.value.bandHigh)} right now.`,
      );
  }

  const preview = blank(f);
  if (price === null || size === null)
    return { problems, order: null, preview: { ...preview, problems, worst: draft.kind === 'market' ? price : null } };

  const split = planSplitOrders(size, price, market);
  if (split)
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
  const reached = figures?.liquidationGap === null ? (figures.liquidation ?? figures.liquidationOnAccount) : null;
  // A price can't fall to nothing: a liquidation at zero or below is one that never comes.
  const never = figures?.liquidationGap === 'none' || (reached !== null && (dec(reached) ?? ZERO) <= ZERO);
  const liquidation = never ? null : reached;
  if (stop && stopPastLiquidation({ side, stop, liquidation, reduceOnly: false }))
    stops(
      'stop',
      'next.stop_past_liquidation',
      `The exchange would close this trade near ${shown(liquidation!)}, before your stop is reached.`,
    );
  const fee = figures?.fee ?? null;
  const cost = figures?.margin ? sumDecimals([figures.margin, fee ?? '0']) : null;
  const missing = marginShortfall({ reduceOnly: false, side, size, position: held ?? undefined, cost, free: summary?.free ?? null });
  if (missing) stops('size', 'next.margin_short', `You need ${shown(missing)} ${quote} more in your trading account for this size.`);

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
  /** The contract's figure is the whole position with its fees. Without a rate, or beside what is held already, that isn't known here. */
  const whole = (one: ReturnType<typeof resultAt>) => (one?.afterFees && !held ? one.money : null);
  const now = short(f);
  /** An account that isn't known stays unknown, and so does one that a cost nobody knows comes off. */
  const less = (from: string | null, by: string | null) =>
    from === null || by === null ? null : str(sub(dec(from) ?? ZERO, dec(by) ?? ZERO));
  const more = (from: string | null, by: string | null) =>
    from === null || by === null ? null : str(add(dec(from) ?? ZERO, dec(by) ?? ZERO));
  const filled = draft.kind === 'market' ? taken(depth, side, size) : null;
  const parts = figures?.venueFee && (builderBps === null || figures.builderFee) ? figures : null;
  const known: Preview = {
    ...preview,
    problems,
    effect: held ? 'adds' : 'opens',
    size,
    value: valueOf(size, fillAt ?? price),
    margin: figures?.margin ?? null,
    price: filled?.average ?? fillAt ?? price,
    slippage: filled?.slippage ?? null,
    worst: draft.kind === 'market' ? price : null,
    fee,
    ...(parts?.venueFee ? { feeParts: { venue: parts.venueFee.amount, platform: parts.builderFee?.amount ?? '0' } } : {}),
    inAndOut: inAndOut(depth, size, taker === null ? null : sumDecimals([taker, builderBps ?? '0'])),
    liquidation: { before: preview.liquidation.before, after: liquidation },
    ...(never ? { noLiquidationAfter: true } : {}),
    ifStop: whole(atStop),
    ifTarget: whole(resultAt(exitAt('take_profit'))),
    after: {
      equity: less(now.equity, fee),
      free: less(now.free, cost),
      marginUsed: more(now.marginUsed, figures?.margin ?? null),
    },
  };
  const order: OpenOrder = { side, type: draft.kind, size, price, exits, rests, atStop };
  return { problems, order: problems.some((one) => one.weight === 'stops') ? null : order, preview: known };
}

export interface CloseOrder {
  readonly position: VenuePosition;
  readonly side: 'buy' | 'sell';
  readonly type: 'market' | 'limit';
  readonly size: string;
  readonly price: string;
  readonly whole: boolean;
  /** What closing makes or loses at the price now, before fees. */
  readonly result: string;
  /** The same after its fee. `whole`: with everything the trade paid and closed before. Null: the exchange's fee isn't known. */
  readonly earns: Preview['earns'] | null;
}

export function judgeClose(draft: Close, f: Facts): Judged<CloseOrder> {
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
  if (draft.kind === 'limit' || draft.stopTo !== undefined || draft.targetTo !== undefined || draft.slip !== undefined) {
    stops('market', 'next.not_here', 'This page closes at market only, and leaves the stop and the target where they are.');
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
    stops(
      'market',
      'next.market_cancel_only',
      `${coin} only lets you cancel orders right now. You can close again when its prices are back.`,
    );
  const whole = share === all;
  const part = str(times(dec(position.size)!, share));
  if (!whole && (dec(part) ?? ZERO) < dec(market.lotSize)!)
    stops('size', 'next.size_step', `That part is smaller than one step of ${shown(market.lotSize)} ${coin}.`);
  const size = whole ? position.size : nearestStep(part, market.lotSize, 'down');
  const small = underSmallestOrder(market, { size, markPrice: position.markPrice });
  if (small && !whole)
    stops(
      'size',
      'trade.below_min_notional',
      `That part is worth less than the smallest order, ${shown(small.least)} ${market.quoteAsset}. Close all of it.`,
    );
  const price = closeMarketPrice(position, market.tickSize, best && { value: best }, status.closeSlippageBps ?? null);
  const side = closingSide(position.side);
  const at = (side === 'sell' ? best?.bid : best?.ask) ?? position.markPrice;
  const moved = position.side === 'long' ? sub(dec(at)!, dec(position.entryPrice)!) : sub(dec(position.entryPrice)!, dec(at)!);
  const result = str(times(moved, dec(size)!));
  const bps = wayOutBps(f);
  const sum = stillOf(f.soFar, position);
  const brings = bps === null ? null : leaves(position, size, at, bps);
  const earns = brings === null ? null : { amount: str(whole && sum ? add(dec(sum.net)!, brings) : brings), whole: whole && sum !== null };
  /** What stays open, closed at what guards it. */
  const rest = whole ? null : { ...position, size: str(sub(dec(position.size)!, dec(size)!)) };
  const [atStop, atTarget] = (['stop_loss', 'take_profit'] as const).map((role) => rest && guardedAt(rest, f, role));
  const wholeTrade = (left: Scaled | null | undefined) =>
    left == null || !sum || brings === null ? null : str(sumOf([dec(sum.net)!, brings, left]));
  return {
    problems,
    order:
      problems.length > 0
        ? null
        : {
            position,
            side,
            type: market.orderTypes.includes('market') ? 'market' : 'limit',
            size,
            price,
            whole,
            result,
            earns,
          },
    preview: {
      ...preview,
      problems,
      effect: whole ? 'closes' : 'shrinks',
      removes: whole ? protectionIn(f, position) : [],
      size,
      value: valueOf(size, at),
      price: at,
      worst: price,
      fee: brings === null ? null : str(sub(dec(result)!, brings)),
      liquidation: { ...preview.liquidation, after: whole ? null : preview.liquidation.before },
      exits: rest && standsOn(rest, f),
      ifStop: wholeTrade(atStop),
      ifTarget: wholeTrade(atTarget),
      ...(earns ? { earns } : {}),
      ...(rest && sum && brings !== null ? { fromEntry: str(sub(brings, carriedBy(sum, size))) } : {}),
      ...(rest ? { restIfStop: decOrNull(atStop ?? null), restIfTarget: decOrNull(atTarget ?? null) } : {}),
    },
  };
}

export type ExitChange =
  | { readonly kind: 'place'; readonly role: ExitLeg[0]; readonly at: string }
  | { readonly kind: 'move'; readonly order: VenueOrder; readonly role: ExitLeg[0]; readonly at: string }
  | { readonly kind: 'drop'; readonly order: VenueOrder; readonly role: ExitLeg[0] };
export interface ProtectOrder {
  readonly position: VenuePosition;
  readonly changes: readonly ExitChange[];
}

/** The stops or the targets that guard a position now. One that waits for its entry guards nothing yet. */
export function exitsOn(position: VenuePosition, orders: readonly VenueOrder[], role: ExitLeg[0]): VenueOrder[] {
  const side = closingSide(position.side);
  const is = role === 'stop_loss' ? /stop/ : /take_profit|target/;
  return orders.filter(
    (o) =>
      o.symbol === position.symbol &&
      o.side === side &&
      o.reduceOnly &&
      !o.waitsForEntry &&
      o.trigger?.state === 'waiting' &&
      is.test(o.trigger.role),
  );
}

/** The stops or targets that stand on a position, each with the size it closes, and the size that has none. */
function standing(position: VenuePosition, orders: readonly VenueOrder[], role: ExitLeg[0]) {
  let bare = dec(position.size) ?? ZERO;
  const parts: { at: string; size: string }[] = [];
  for (const one of exitsOn(position, orders, role)) {
    const covers = dec(one.remaining) ?? ZERO;
    const size = covers < bare ? covers : bare;
    if (!one.trigger || size <= ZERO) continue;
    parts.push({ at: one.trigger.price, size: str(size) });
    bare = sub(bare, size);
  }
  return { parts, bare };
}

/** What closing it all makes, each part where it is guarded, from its entry and its way out paid. Null: a part isn't guarded, or no fee is known. */
function guardedAt(position: VenuePosition, f: Facts, role: ExitLeg[0]): Scaled | null {
  const bps = wayOutBps(f);
  const { parts, bare } = standing(position, f.orders, role);
  return bps === null || bare > ZERO ? null : sumOf(parts.map((one) => leaves(position, one.size, one.at, bps)));
}

const standsOn = (position: VenuePosition, f: Facts) => {
  const at = (role: ExitLeg[0]) => standing(position, f.orders, role).parts[0]?.at ?? null;
  return { stop: at('stop_loss'), target: at('take_profit') };
};

/** Whether the stops that rest cover the whole position. */
export function covered(position: VenuePosition, orders: readonly VenueOrder[]): boolean {
  const total = exitsOn(position, orders, 'stop_loss').reduce((sum, o) => add(sum, dec(o.remaining) ?? ZERO), ZERO);
  return compare(total, dec(position.size) ?? ZERO) >= 0;
}

export function judgeProtect(draft: Protect, f: Facts): Judged<ProtectOrder> {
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
  const entry = position.side === 'long' ? 'buy' : 'sell';
  const changes: ExitChange[] = [];
  for (const [role, field, wanted] of [
    ['stop_loss', 'stop', draft.stop],
    ['take_profit', 'target', draft.target],
  ] as const) {
    const stops = (code: string, words: string) => void problems.push({ field, code, words, weight: 'stops' });
    if (wanted === 'keep') continue;
    const now = exitsOn(position, f.orders, role);
    if (wanted === 'none') {
      changes.push(...now.map((order) => ({ kind: 'drop', order, role }) as const));
      continue;
    }
    if (!above(wanted)) stops('trade.exit.not_number', `Set the ${field} as a price above zero, or say you want none.`);
    else if (!onStep(wanted, priceStepOf(market, wanted)))
      stops('trade.exit.off_step', `Prices in ${coin} move in steps of ${shown(priceStepOf(market, wanted))}.`);
    else if (mark === null)
      stops('trade.no_reference_price', `The price of ${coin} isn't known right now, so a ${field} can't be checked.`);
    else if (exitWrongSide(entry, role, wanted, mark))
      stops('trade.protection_wrong_side', `The ${field} would fire at once: the price is ${shown(mark)} now.`);
    else if (
      role === 'stop_loss' &&
      stopPastLiquidation({
        side: entry,
        stop: wanted,
        liquidation: position.liquidationPrice.known ? position.liquidationPrice.value : null,
        reduceOnly: false,
      })
    )
      stops(
        'next.stop_past_liquidation',
        `The exchange would close this trade near ${shown(position.liquidationPrice.known ? position.liquidationPrice.value : '')}, before your stop is reached.`,
      );
    else {
      const at = canonical(wanted);
      const whole = now.length === 1 && compare(dec(now[0]!.remaining) ?? ZERO, dec(position.size) ?? ZERO) >= 0 ? now[0]! : null;
      if (whole && canonical(whole.trigger!.price) === at) continue;
      if (whole) changes.push({ kind: 'move', order: whole, role, at });
      else {
        // The new one stands before an old one goes, so the position is never without.
        changes.push({ kind: 'place', role, at });
        changes.push(...now.map((order) => ({ kind: 'drop', order, role }) as const));
      }
    }
  }
  if (problems.length === 0 && changes.length === 0)
    problems.push({ field: 'stop', code: 'next.no_change', words: 'That is where it already is.', weight: 'stops' });
  const bps = wayOutBps(f);
  const sum = stillOf(f.soFar, position);
  const now = standsOn(position, f);
  /** Where it stands afterwards, and what the open part makes there by itself. */
  const there = (role: ExitLeg[0], wanted: string, kept: string | null): { at: string | null; makes: Scaled | null } => {
    if (wanted === 'none') return { at: null, makes: null };
    if (wanted === 'keep') return { at: kept, makes: guardedAt(position, f, role) };
    // A price that is refused stands nowhere, and one that is there already isn't a change.
    if (problems.some((one) => one.field === (role === 'stop_loss' ? 'stop' : 'target') && one.code !== 'next.no_change'))
      return { at: kept, makes: null };
    return { at: canonical(wanted), makes: bps === null ? null : leaves(position, position.size, wanted, bps) };
  };
  const stop = there('stop_loss', draft.stop, now.stop);
  const target = there('take_profit', draft.target, now.target);
  const whole = (makes: Scaled | null) => (makes === null || !sum ? null : str(add(dec(sum.net)!, makes)));
  /** The one exit that is asked for, by itself. */
  const asked = draft.target === 'keep' ? stop.makes : draft.stop === 'keep' ? target.makes : null;
  return {
    problems,
    order: problems.length > 0 ? null : { position, changes },
    preview: {
      ...preview,
      problems,
      removes: [...(draft.stop === 'none' ? ['stop' as const] : []), ...(draft.target === 'none' ? ['target' as const] : [])].filter(
        (kind) => protectionIn(f, position).includes(kind),
      ),
      size: position.size,
      value: valueOf(position.size, mark),
      exits: { stop: stop.at, target: target.at },
      ifStop: whole(stop.makes),
      ifTarget: whole(target.makes),
      ...(asked !== null && sum ? { fromEntry: str(sub(asked, dec(sum.carried)!)) } : {}),
      ...(sum?.parted ? { restIfStop: decOrNull(stop.makes), restIfTarget: decOrNull(target.makes) } : {}),
    },
  };
}
