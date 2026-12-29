import { isDeepStrictEqual } from 'node:util';
import { abs, add, compare, div, formatAmount, min, mul, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import {
  marketFeeRate,
  VenueRefusalError,
  venueClientOrderId,
  type OrderBuilderFee,
  type PlaceUserOrderIntent,
  type ReplayBreakdown,
  type ReplayDecision,
  type ReplayEvent,
  type ReplayFrame,
  type ReplayFutureOutcome,
  type ReplayMarketInfo,
  type ReplayOrder,
  type ReplayPlatformFees,
  type ReplayPosition,
  type ReplayReceiptLine,
  type ReplayRunResult,
  type ReplayScenarioPublic,
  type ReplayStepMarks,
} from '@intafaced/venue-contracts';
import { atLeastZero, entryPriceOf, hourOf, moneyIn, settingOf, type PlacedOrder, type PositionRisk } from '../account.js';
import type { AccountChange } from '../change.js';
import { ASSET, BUILDER_FEE_CAP_BPS, crossesTrigger, isolatedMarginLimits, PracticeEngine, toMoney, type Market } from '../engine.js';
import { dayOf, tierAt } from '../fees.js';
import type { PracticeMarket } from '../market.js';
import { PracticeStore } from '../store.js';
import {
  downToStep,
  protectivePrice,
  roundToCent,
  snapVenuePrice,
  syntheticBookAt,
  type ReplayFundingRate,
  type ReplayScenarioInternal,
  type ReplayStep,
} from './types.js';

/** Fixed synthetic owner inside the isolated :memory: SQLite store. Never corresponds to any real user account. */
const REPLAY_OWNER = '0x0000000000000000000000000000000000000001';
/** Who our own part goes to inside that store. */
const PLATFORM = '0x0000000000000000000000000000000000000002';
const REPLAY_VENUE_ID = 'intafaced-replay';
const BOOK_DEPTH_SIZE = '1000000000000';

const times = (x: number): Amount => parseAmount(String(x));
const withCommas = (s: string): string => {
  const neg = s.startsWith('-');
  const body = neg ? s.slice(1) : s;
  const dot = body.indexOf('.');
  const whole = dot < 0 ? body : body.slice(0, dot);
  const frac = dot < 0 ? '' : body.slice(dot);
  let grouped = '';
  for (let i = 0; i < whole.length; i += 1) {
    if (i > 0 && (whole.length - i) % 3 === 0) grouped += ',';
    grouped += whole[i];
  }
  return `${neg ? '-' : ''}${grouped}${frac}`;
};
const fmtShort = (a: Amount): string => {
  const s = formatAmount(roundToCent(a));
  return withCommas(s.includes('.') ? s.replace(/\.(\d)$/, '.$10') : `${s}.00`);
};
const fmtPx = (a: Amount): string => withCommas(formatAmount(a));

function mapPosition(r: PositionRisk, tick: Amount): ReplayPosition {
  return {
    symbol: r.symbol,
    side: r.position.size > ZERO ? 'long' : 'short',
    size: abs(r.position.size),
    entryPrice: entryPriceOf(r.position, tick),
    markPrice: r.mark,
    value: abs(r.value),
    margin: r.mode === 'isolated' ? r.position.margin : r.initial,
    leverage: r.x,
    marginMode: r.mode,
    unrealisedPnl: r.unrealised,
    liquidationPrice: r.liquidation.known ? r.liquidation.value : null,
    ...('none' in r.liquidation ? { noLiquidation: true as const } : {}),
  };
}

function mapOrder(o: PlacedOrder, platform: boolean): ReplayOrder {
  const { order } = o;
  const kind: ReplayOrder['kind'] = order.trigger ? (order.trigger.role === 'take_profit' ? 'target' : 'stop') : 'limit';
  return {
    id: order.venueClientOrderId ?? order.venueOrderId ?? '',
    symbol: order.symbol,
    side: order.side,
    kind,
    price: order.price,
    triggerPrice: order.trigger?.price ?? null,
    size: order.remaining,
    reduceOnly: order.reduceOnly,
    ...(platform ? { platformFeeBps: o.builderFee?.feeBps ?? ZERO } : {}),
  };
}

/**
 * Isolated in-memory PracticeEngine subclass for deterministic replay.
 * Uses a fresh :memory: PracticeStore per run and NEVER touches any disk DB, user account, or live venue.
 */
class ReplayEngine extends PracticeEngine {
  private orderSeq = 0;
  private readonly platformFees: ReplayPlatformFees | undefined;

  constructor(
    private readonly time: { now: number },
    scenario: ReplayScenarioInternal,
    store: PracticeStore,
  ) {
    const ratesByCoin = new Map<string, ReplayFundingRate[]>();
    for (const r of scenario.fundingRates) {
      ratesByCoin.set(r.coin, [...(ratesByCoin.get(r.coin) ?? []), r]);
    }
    super({
      id: REPLAY_VENUE_ID,
      displayName: 'Replay',
      clock: () => new Date(time.now),
      store,
      markets: scenario.listedCoins,
      start: ZERO,
      history: {
        wideBook: async () => {
          throw new Error('wideBook is unused in replay');
        },
        candles: async () => [],
        candlesSoFar: async ({ endMs }) => ({ rows: [], wholeToMs: endMs }),
        fundingHistory: async ({ coin, startMs }) =>
          (ratesByCoin.get(coin) ?? [])
            .filter((r) => r.timeMs >= startMs)
            .map((r) => ({ timeMs: r.timeMs, rate: formatAmount(r.rate), premium: null })),
      },
    });
    this.platformFees = scenario.platformFees;
  }

  private platformBps(symbol: string): Amount {
    const fees = this.platformFees;
    return fees?.markets.find((m) => m.symbol === symbol)?.feeBps ?? fees?.feeBps ?? ZERO;
  }

  /** Our own part, on every order as on the real one. A liquidation carries none, there as here. */
  private platformFee(symbol: string): OrderBuilderFee | null {
    const feeBps = this.platformBps(symbol);
    return feeBps > ZERO ? { builder: PLATFORM, feeBps } : null;
  }

  private nextKey(tag: string): string {
    this.orderSeq += 1;
    return `replay:${tag}:${this.orderSeq}`;
  }

  feedStep(step: ReplayStep): void {
    this.time.now = step.atMs;
    for (const q of step.quotes) {
      this.onBook({
        coin: q.coin,
        timeMs: step.atMs,
        bids: [{ px: formatAmount(q.bid), sz: BOOK_DEPTH_SIZE }],
        asks: [{ px: formatAmount(q.ask), sz: BOOK_DEPTH_SIZE }],
      });
    }
    for (const q of step.quotes) {
      this.onPrices({
        coin: q.coin,
        mark: formatAmount(q.mark),
        oracle: formatAmount(q.oracle),
        dayOpen: null,
        funding: null,
        openInterest: null,
        dayBaseVolume: null,
        dayVolume: null,
      });
    }
  }

  /** Between the open, extremes and close we assume continuous movement. Match a
   * resting stop at the first touch, before consuming the rest of the move.
   * At an opening gap only the new book exists. Captured quotes stay discrete. */
  matchStops(no: number, before: ReplayStep, next: ReplayStep): void {
    if (!next.withinCandle) return;
    const hits = [];
    for (const placed of this.loaded(no).orders.values()) {
      const { symbol, trigger, side } = placed.order;
      if (trigger?.role !== 'stop_loss' || trigger.state !== 'waiting' || placed.parent?.live === true) continue;
      const start = before.quotes.find((q) => q.symbol === symbol);
      const end = next.quotes.find((q) => q.symbol === symbol);
      if (!start || !end || crossesTrigger(side, trigger, start.mark) || !crossesTrigger(side, trigger, end.mark)) continue;
      const tick = this.marketOf(symbol).tick;
      const book = syntheticBookAt(trigger.price, tick);
      // A buy touches the offer on the way up. A sell touches the bid on the way down.
      const bid = side === 'buy' ? snapVenuePrice(sub(trigger.price, tick), tick) : book.bid;
      const ask = side === 'buy' ? trigger.price : book.ask;
      if (bid >= ask) continue;
      const fraction = div(abs(sub(trigger.price, start.mark)), abs(sub(end.mark, start.mark)), 'floor');
      hits.push({ fraction, quote: { ...end, mark: trigger.price, oracle: trigger.price, bid, ask } });
    }
    for (const hit of hits.sort((a, b) => compare(a.fraction, b.fraction))) {
      this.feedStep({ atMs: next.atMs, quotes: [hit.quote] });
    }
  }

  seed(scenario: ReplayScenarioInternal): number {
    const account = this.accountOf(REPLAY_OWNER);
    const startHour = hourOf(scenario.startMs);
    this.change(account.no, (tx) => {
      const s = tx.state;
      let totalBooked = scenario.initialCash;
      for (const pos of scenario.initialPositions) totalBooked = add(totalBooked, pos.margin);
      tx.put('copy', 'replay:seed', totalBooked);
      s.cash = scenario.initialCash;
      // An order here is one the person could send, so they agreed to our part.
      s.builderApprovals.set(PLATFORM, BUILDER_FEE_CAP_BPS);
      if (scenario.volume14d > ZERO) s.volume.set(dayOf(tx.now), scenario.volume14d);
      for (const pos of scenario.initialPositions) {
        s.positions.set(pos.symbol, {
          size: pos.size,
          cost: pos.cost,
          margin: pos.margin,
          fundedThrough: startHour,
        });
        s.settings.set(pos.symbol, { x: pos.leverage, mode: pos.marginMode });
      }
      for (const ord of scenario.initialOrders) {
        const cloid = venueClientOrderId(REPLAY_VENUE_ID, `replay:init:${ord.id}`);
        const parentCloid = ord.parentId ? venueClientOrderId(REPLAY_VENUE_ID, `replay:init:${ord.parentId}`) : null;
        const type = ord.orderType ?? (ord.triggerPrice ? 'market' : 'limit');
        const seq = tx.next();
        const placed: PlacedOrder = {
          seq,
          placedAt: new Date(scenario.startMs - 1),
          builderFee: ord.platformFeeBps ? { builder: PLATFORM, feeBps: ord.platformFeeBps } : null,
          parent: parentCloid ? { cloid: parentCloid, live: true } : null,
          order: {
            venueOrderId: `replay-init-${seq}`,
            venueClientOrderId: cloid,
            symbol: ord.symbol,
            side: ord.side,
            type,
            timeInForce: type === 'limit' ? 'GTC' : 'IOC',
            price: ord.price,
            amount: ord.size,
            filled: ZERO,
            remaining: ord.size,
            averagePrice: null,
            status: 'open',
            locked: ZERO,
            lockedAsset: ASSET,
            reduceOnly: ord.reduceOnly,
            cancelReason: null,
            origin: ord.kind === 'stop' ? 'stop' : ord.kind === 'target' ? 'take_profit' : 'user',
            originRef: null,
            ...(parentCloid ? { parentClientOrderId: parentCloid, waitsForEntry: true } : {}),
            ...(ord.triggerPrice
              ? {
                  trigger: {
                    price: ord.triggerPrice,
                    source: 'mark',
                    role: ord.kind === 'target' ? 'take_profit' : 'stop_loss',
                    state: 'waiting',
                    triggeredAt: null,
                    failure: null,
                  },
                }
              : {}),
          },
        };
        s.orders.set(cloid, placed);
        tx.touched.add(cloid);
      }
    });
    return account.no;
  }

  snapshot(no: number): {
    readonly equity: Amount;
    readonly cash: Amount;
    readonly free: Amount;
    readonly marginUsed: Amount;
    readonly openProfit: Amount;
    readonly booked: Amount;
    readonly positions: readonly ReplayPosition[];
    readonly orders: readonly ReplayOrder[];
  } {
    const s = this.loaded(no);
    const r = this.risk(s);
    const positions = r.positions.map((p) => mapPosition(p, this.marketOf(p.symbol).tick)).sort((a, b) => a.symbol.localeCompare(b.symbol));
    const openProfit = r.positions.reduce((sum, p) => add(sum, p.unrealised), ZERO);
    const isolatedMargin = r.positions.reduce((sum, p) => (p.mode === 'isolated' ? add(sum, atLeastZero(p.position.margin)) : sum), ZERO);
    const marginUsed = add(add(r.crossInitial, isolatedMargin), r.held);
    const orders = [...s.orders.values()]
      .filter((o) => o.parent?.live !== true)
      .sort((a, b) => a.seq - b.seq)
      .map((o) => mapOrder(o, this.platformFees !== undefined));
    return {
      equity: r.equity,
      cash: s.cash,
      free: atLeastZero(r.free),
      marginUsed,
      openProfit,
      booked: moneyIn(s),
      positions,
      orders,
    };
  }

  marketInfos(no: number): readonly ReplayMarketInfo[] {
    const own = this.feeRates(no);
    return [...this.traded.values()]
      .sort((a, b) => a.symbol.localeCompare(b.symbol))
      .map((m) => ({
        symbol: m.symbol,
        coin: m.coin,
        szDecimals: m.szDecimals,
        maxLeverage: m.maxLeverage,
        onlyIsolated: m.onlyIsolated,
        tickSize: m.tick,
        lotSize: m.lot,
        markPrice: m.prices?.mark ?? ZERO,
        bid: m.book?.bids[0]?.price ?? m.prices?.mark ?? ZERO,
        ask: m.book?.asks[0]?.price ?? m.prices?.mark ?? ZERO,
        ...ratesIn(m, own),
        ...(this.platformFees ? { platformFeeBps: this.platformBps(m.symbol) } : {}),
      }));
  }

  feeRates(no: number): { readonly makerFeeBps: Amount; readonly takerFeeBps: Amount } {
    const s = this.loaded(no);
    const volume = [...s.volume.values()].reduce(add, ZERO);
    const tier = tierAt(volume);
    return { makerFeeBps: tier.maker, takerFeeBps: tier.taker };
  }

  /** Applies the single user decision at T0. Returns refusal text if exchange rules reject it. */
  applyDecision(no: number, decision: ReplayDecision): { readonly label: string; readonly refused: string | null } {
    if (decision === null) return { label: 'Do nothing', refused: null };
    const label = describeDecision(decision);
    try {
      // A reviewed price is binding. Never run a different stop or limit in its place.
      if (decision.kind === 'protect' || decision.kind === 'open' || decision.kind === 'close') {
        const market = this.market(decision.symbol);
        const prices = [decision.stopPrice, decision.targetPrice, 'price' in decision ? decision.price : null];
        for (const price of prices) {
          if (price != null && price !== snapVenuePrice(price, market.tick))
            this.refuse('venue_rejected', 'Review a valid price for this market before running.');
        }
      }
      this.change(no, (tx) => {
        switch (decision.kind) {
          case 'protect':
            this.applyProtect(tx, decision);
            return;
          case 'close':
            this.applyClose(tx, decision);
            return;
          case 'open':
            this.applyOpen(tx, decision);
            return;
          case 'flip':
            this.applyFlip(tx, decision.symbol);
            return;
          case 'close_all':
            this.applyCloseAll(tx);
            return;
          case 'leverage':
            this.applyLeverage(tx, decision);
            return;
          case 'margin':
            this.applyMargin(tx, decision);
            return;
          case 'cancel':
            this.applyCancel(tx, decision.orderIds, decision.symbol);
            return;
        }
      });
      return { label, refused: null };
    } catch (error) {
      if (error instanceof VenueRefusalError) return { label, refused: error.refusal.detail };
      return { label, refused: error instanceof Error ? error.message : String(error) };
    }
  }

  private placeTriggerExit(
    tx: AccountChange,
    m: Market,
    spec: {
      readonly side: 'buy' | 'sell';
      readonly size: Amount;
      readonly role: 'stop_loss' | 'take_profit';
      readonly triggerPrice: Amount;
    },
  ): void {
    const { side, size, role, triggerPrice } = spec;
    const { mark } = this.openFor(m);
    const snapped = snapVenuePrice(triggerPrice, m.tick);
    const trigger = { price: snapped, source: 'mark' as const, role };
    if (crossesTrigger(side, trigger, mark)) {
      const what = role === 'take_profit' ? 'target' : 'stop';
      this.refuse('venue_rejected', `this ${what} (${fmtPx(snapped)}) would fire immediately at the current mark (${fmtPx(mark)})`);
    }
    const intent: PlaceUserOrderIntent = {
      kind: 'place_order',
      symbol: m.symbol,
      side,
      type: 'market',
      timeInForce: 'IOC',
      amount: size,
      price: protectivePrice(side, snapped, m.tick),
      reduceOnly: true,
      trigger,
      clientOrderKey: this.nextKey(role === 'take_profit' ? 'target' : 'stop'),
      builderFee: this.platformFee(m.symbol),
    };
    this.placeOrder(tx, intent, 'refuse');
  }

  private cancelTriggers(tx: AccountChange, symbol: string, role: 'stop_loss' | 'take_profit'): void {
    const matching = [...tx.state.orders.values()].filter(
      (o) => o.order.symbol === symbol && o.order.reduceOnly && o.order.trigger?.role === role && o.parent?.live !== true,
    );
    for (const o of matching) this.cancel(tx, o, null);
  }

  private applyProtect(tx: AccountChange, d: Extract<ReplayDecision, { readonly kind: 'protect' }>): void {
    const m = this.market(d.symbol);
    const p = tx.state.positions.get(m.symbol);
    if (!p || p.size === ZERO) this.refuse('venue_rejected', `there is no open position in ${m.symbol}`);
    const exitSide: 'buy' | 'sell' = p.size > ZERO ? 'sell' : 'buy';
    const size = abs(p.size);
    if (d.stopAction !== 'keep') {
      this.cancelTriggers(tx, m.symbol, 'stop_loss');
      if (d.stopAction === 'set' && d.stopPrice !== null) {
        this.placeTriggerExit(tx, m, { side: exitSide, size, role: 'stop_loss', triggerPrice: d.stopPrice });
      } else if (d.stopAction === 'entry') {
        this.placeTriggerExit(tx, m, { side: exitSide, size, role: 'stop_loss', triggerPrice: entryPriceOf(p, m.tick) });
      }
    }
    if (d.targetAction !== 'keep') {
      this.cancelTriggers(tx, m.symbol, 'take_profit');
      if (d.targetAction === 'set' && d.targetPrice !== null) {
        this.placeTriggerExit(tx, m, { side: exitSide, size, role: 'take_profit', triggerPrice: d.targetPrice });
      }
    }
  }

  private applyClose(tx: AccountChange, d: Extract<ReplayDecision, { readonly kind: 'close' }>): void {
    const m = this.market(d.symbol);
    const p = tx.state.positions.get(m.symbol);
    if (!p || p.size === ZERO) this.refuse('venue_rejected', `there is no open position in ${m.symbol}`);
    const held = abs(p.size);
    const one = parseAmount('1');
    const rawSize = compare(d.share, one) >= 0 ? held : downToStep(mul(held, d.share), m.lot);
    const size = rawSize > ZERO ? min(held, rawSize) : min(held, m.lot);
    const exitSide: 'buy' | 'sell' = p.size > ZERO ? 'sell' : 'buy';
    const { mark } = this.openFor(m);
    const price = d.orderType === 'limit' && d.price !== null ? snapVenuePrice(d.price, m.tick) : protectivePrice(exitSide, mark, m.tick);
    const intent: PlaceUserOrderIntent = {
      kind: 'place_order',
      symbol: m.symbol,
      side: exitSide,
      type: d.orderType,
      timeInForce: d.orderType === 'limit' ? 'GTC' : 'IOC',
      amount: size,
      price,
      reduceOnly: true,
      clientOrderKey: this.nextKey('close'),
      builderFee: this.platformFee(m.symbol),
    };
    this.placeOrder(tx, intent, 'refuse');
    if (d.orderType === 'market' && (d.stopAction || d.targetAction)) {
      const rest = tx.state.positions.get(m.symbol);
      if (rest && rest.size !== ZERO) {
        this.applyProtect(tx, {
          kind: 'protect',
          symbol: m.symbol,
          stopAction: d.stopAction ?? 'keep',
          stopPrice: d.stopPrice ?? null,
          targetAction: d.targetAction ?? 'keep',
          targetPrice: d.targetPrice ?? null,
        });
      }
    }
  }

  private applyOpen(tx: AccountChange, d: Extract<ReplayDecision, { readonly kind: 'open' }>): void {
    const m = this.market(d.symbol);
    if (d.leverage !== null) {
      const current = settingOf(tx.state, m);
      if (d.leverage !== current.x) this.applyLeverage(tx, { symbol: m.symbol, leverage: d.leverage, marginMode: current.mode });
    }
    const { mark } = this.openFor(m);
    const side: 'buy' | 'sell' = d.side === 'long' ? 'buy' : 'sell';
    const size = downToStep(d.size, m.lot);
    if (size <= ZERO) this.refuse('venue_rejected', 'the size is smaller than the market lot step');
    const price = d.orderType === 'limit' && d.price !== null ? snapVenuePrice(d.price, m.tick) : protectivePrice(side, mark, m.tick);
    const entryKey = this.nextKey('open');
    const intent: PlaceUserOrderIntent = {
      kind: 'place_order',
      symbol: m.symbol,
      side,
      type: d.orderType,
      timeInForce: d.orderType === 'limit' ? 'GTC' : 'IOC',
      amount: size,
      price,
      reduceOnly: d.reduceOnly,
      clientOrderKey: entryKey,
      builderFee: this.platformFee(m.symbol),
    };
    this.placeOrder(tx, intent, 'refuse');
    const exitSide: 'buy' | 'sell' = side === 'buy' ? 'sell' : 'buy';
    const rests = d.orderType === 'limit' && tx.state.orders.has(venueClientOrderId(REPLAY_VENUE_ID, entryKey));
    if (d.stopPrice !== null) {
      const snapped = snapVenuePrice(d.stopPrice, m.tick);
      if (!rests) this.placeTriggerExit(tx, m, { side: exitSide, size, role: 'stop_loss', triggerPrice: snapped });
      else {
        this.placeOrder(
          tx,
          {
            kind: 'place_order',
            symbol: m.symbol,
            side: exitSide,
            type: 'market',
            timeInForce: 'IOC',
            amount: size,
            price: protectivePrice(exitSide, snapped, m.tick),
            reduceOnly: true,
            trigger: { price: snapped, source: 'mark', role: 'stop_loss' },
            parentClientOrderKey: entryKey,
            clientOrderKey: this.nextKey('stop'),
            builderFee: this.platformFee(m.symbol),
          },
          'refuse',
        );
      }
    }
    if (d.targetPrice !== null) {
      const snapped = snapVenuePrice(d.targetPrice, m.tick);
      if (!rests) this.placeTriggerExit(tx, m, { side: exitSide, size, role: 'take_profit', triggerPrice: snapped });
      else {
        this.placeOrder(
          tx,
          {
            kind: 'place_order',
            symbol: m.symbol,
            side: exitSide,
            type: 'market',
            timeInForce: 'IOC',
            amount: size,
            price: protectivePrice(exitSide, snapped, m.tick),
            reduceOnly: true,
            trigger: { price: snapped, source: 'mark', role: 'take_profit' },
            parentClientOrderKey: entryKey,
            clientOrderKey: this.nextKey('target'),
            builderFee: this.platformFee(m.symbol),
          },
          'refuse',
        );
      }
    }
  }

  private applyFlip(tx: AccountChange, symbol: string): void {
    const m = this.market(symbol);
    const p = tx.state.positions.get(m.symbol);
    if (!p || p.size === ZERO) this.refuse('venue_rejected', `there is no open position in ${m.symbol}`);
    const flipSide: 'buy' | 'sell' = p.size > ZERO ? 'sell' : 'buy';
    const { mark } = this.openFor(m);
    const intent: PlaceUserOrderIntent = {
      kind: 'place_order',
      symbol: m.symbol,
      side: flipSide,
      type: 'market',
      timeInForce: 'IOC',
      amount: mul(abs(p.size), parseAmount('2')),
      price: protectivePrice(flipSide, mark, m.tick),
      reduceOnly: false,
      clientOrderKey: this.nextKey('flip'),
      builderFee: this.platformFee(m.symbol),
    };
    this.placeOrder(tx, intent, 'refuse');
  }

  private applyCloseAll(tx: AccountChange): void {
    const symbols = [...tx.state.positions.keys()].sort();
    if (symbols.length === 0) this.refuse('venue_rejected', 'there are no open positions to close');
    for (const symbol of symbols) {
      this.applyClose(tx, { kind: 'close', symbol, share: parseAmount('1'), orderType: 'market', price: null });
    }
  }

  private applyLeverage(
    tx: AccountChange,
    args: { readonly symbol: string; readonly leverage: number; readonly marginMode: 'cross' | 'isolated' },
  ): void {
    const { symbol, leverage, marginMode: mode } = args;
    const m = this.market(symbol);
    const x = Math.round(leverage);
    if (!Number.isSafeInteger(x) || x < 1) this.refuse('not_offered', 'leverage must be a whole number from 1x');
    if (x > m.maxLeverage) this.refuse('leverage_above_cap', `${m.symbol} offers at most ${m.maxLeverage}x`);
    if (mode === 'cross' && m.onlyIsolated) this.refuse('not_offered', `${m.symbol} offers isolated margin only`);
    const before = settingOf(tx.state, m);
    const p = tx.state.positions.get(m.symbol);
    if (p && before.mode !== mode)
      this.refuse('venue_rejected', 'cross and isolated margin are changed while no position is open in this market');
    if (p) {
      const { mark } = this.openFor(m);
      const needed = div(mul(abs(p.size), mark, 'ceil'), times(x), 'ceil');
      if (before.mode === 'isolated' && x < before.x && compare(needed, add(p.margin, sub(mul(p.size, mark), p.cost))) > 0)
        this.refuse('venue_rejected', `this position's own margin is too small for ${x}x: add margin to it first`);
    }
    tx.state.settings.set(m.symbol, { x, mode });
    tx.dirty = true;
    if (x < before.x && this.risk(tx.state).free < ZERO)
      this.refuse('insufficient_balance', `${x}x needs more margin than the money you have free`);
  }

  private applyMargin(
    tx: AccountChange,
    args: { readonly symbol: string; readonly direction: 'add' | 'remove'; readonly amount: Amount },
  ): void {
    const { symbol, direction, amount: rawAmount } = args;
    const m = this.market(symbol);
    this.openFor(m);
    const amount = toMoney(rawAmount);
    if (amount <= ZERO) this.refuse('venue_rejected', 'the margin change must be above zero');
    const r = this.risk(tx.state);
    const pr = r.positions.find((each) => each.symbol === m.symbol);
    if (!pr || pr.mode !== 'isolated') this.refuse('venue_rejected', `no isolated position is open on ${m.symbol}`);
    if (direction === 'add') {
      const free = atLeastZero(r.free);
      if (compare(amount, free) > 0) this.refuse('insufficient_balance', `only ${formatAmount(free)} ${ASSET} is free to add to margin`);
    } else {
      const { removable } = isolatedMarginLimits(pr);
      if (compare(amount, removable) > 0)
        this.refuse('insufficient_balance', `at most ${formatAmount(removable)} ${ASSET} can be removed from margin`);
    }
    const signed = direction === 'add' ? amount : -amount;
    tx.state.cash = sub(tx.state.cash, signed);
    pr.position.margin = add(pr.position.margin, signed);
    tx.dirty = true;
  }

  private applyCancel(tx: AccountChange, orderIds: readonly string[] | 'all', symbol: string | null): void {
    const targets = [...tx.state.orders.values()].filter((o) => {
      if (symbol && o.order.symbol !== symbol) return false;
      if (orderIds === 'all') return true;
      const id = o.order.venueClientOrderId ?? o.order.venueOrderId;
      return id !== null && orderIds.includes(id);
    });
    if (targets.length === 0) this.refuse('unknown_order', 'there is no matching open order to cancel');
    for (const o of targets) {
      const key = o.order.venueClientOrderId ?? o.order.venueOrderId;
      if (key !== null && tx.state.orders.has(key)) this.cancel(tx, o, null);
    }
  }

  /** Whether any open position has crossed an uncounted hour boundary. */
  needsFundingSettlement(no: number): boolean {
    const s = this.loaded(no);
    return s.owed.length > 0;
  }

  /** Reads every order status for classifying fill origins (stop vs target vs limit vs liquidation). */
  orderOriginMap(no: number): Map<string, { readonly kind: 'stop' | 'target' | 'limit' | 'market'; readonly trigger: Amount | null }> {
    const out = new Map<string, { readonly kind: 'stop' | 'target' | 'limit' | 'market'; readonly trigger: Amount | null }>();
    for (const rec of this.store.orderHistory(no, 500)) {
      const o = rec.order;
      const key = o.venueClientOrderId ?? o.venueOrderId;
      if (!key) continue;
      const kind = o.trigger ? (o.trigger.role === 'take_profit' ? 'target' : 'stop') : o.type === 'limit' ? 'limit' : 'market';
      out.set(key, { kind, trigger: o.trigger?.price ?? null });
    }
    return out;
  }
}

function ratesIn(
  { feeTerms }: PracticeMarket,
  own: { readonly makerFeeBps: Amount; readonly takerFeeBps: Amount },
): Pick<ReplayMarketInfo, 'makerFeeBps' | 'takerFeeBps'> {
  const maker = marketFeeRate({ known: true, value: own.makerFeeBps }, feeTerms);
  const taker = marketFeeRate({ known: true, value: own.takerFeeBps }, feeTerms);
  return { ...(maker.known ? { makerFeeBps: maker.value } : {}), ...(taker.known ? { takerFeeBps: taker.value } : {}) };
}

export function describeDecision(decision: ReplayDecision): string {
  if (decision === null) return 'Do nothing';
  const coin = (sym: string) => sym.replace(/-PERP$/, '');
  switch (decision.kind) {
    case 'protect': {
      const bits: string[] = [];
      if (decision.stopAction === 'set' && decision.stopPrice !== null) bits.push(`stop at ${fmtPx(decision.stopPrice)}`);
      else if (decision.stopAction === 'entry') bits.push('stop at entry');
      else if (decision.stopAction === 'none') bits.push('remove stop');
      if (decision.targetAction === 'set' && decision.targetPrice !== null) bits.push(`target at ${fmtPx(decision.targetPrice)}`);
      else if (decision.targetAction === 'none') bits.push('remove target');
      return bits.length ? `${coin(decision.symbol)}: ${bits.join(', ')}` : `Keep ${coin(decision.symbol)} exits`;
    }
    case 'close': {
      const pct = compare(decision.share, parseAmount('1')) >= 0 ? 'all' : `${formatAmount(mul(decision.share, parseAmount('100')))}%`;
      const how = decision.orderType === 'limit' && decision.price !== null ? `limit ${fmtPx(decision.price)}` : 'at market';
      return `Close ${pct} of ${coin(decision.symbol)} ${how}`;
    }
    case 'open': {
      const how = decision.orderType === 'limit' && decision.price !== null ? `at ${fmtPx(decision.price)}` : 'at market';
      const stop = decision.stopPrice !== null ? `, stop ${fmtPx(decision.stopPrice)}` : '';
      return `${decision.side === 'long' ? 'Long' : 'Short'} ${formatAmount(decision.size)} ${coin(decision.symbol)} ${how}${stop}`;
    }
    case 'flip':
      return `Reverse ${coin(decision.symbol)}`;
    case 'close_all':
      return 'Close all positions';
    case 'leverage':
      return `Set ${coin(decision.symbol)} to ${decision.leverage}× ${decision.marginMode}`;
    case 'margin':
      return `${decision.direction === 'add' ? 'Add' : 'Remove'} $${fmtShort(decision.amount)} ${coin(decision.symbol)} margin`;
    case 'cancel':
      return decision.symbol ? `Cancel ${coin(decision.symbol)} orders` : 'Cancel orders';
  }
}

/** Builds the pre-run public snapshot (T0 + leading candles ONLY; post-T0 prices stay hidden). */
export function buildPublicScenario(scenario: ReplayScenarioInternal): ReplayScenarioPublic {
  const firstStep = scenario.steps[0];
  if (!firstStep) throw new Error(`replay scenario ${scenario.id} has no market steps`);
  const store = new PracticeStore(':memory:');
  try {
    const time = { now: scenario.startMs };
    const engine = new ReplayEngine(time, scenario, store);
    engine.feedStep(firstStep);
    const no = engine.seed(scenario);
    const snap = engine.snapshot(no);
    const rates = engine.feeRates(no);
    return {
      id: scenario.id,
      title: scenario.title,
      subtitle: scenario.subtitle,
      source: scenario.source,
      address: scenario.address,
      ...(scenario.tradeScoped ? { tradeScoped: true } : {}),
      ...(scenario.partialSearch ? { partialSearch: true } : {}),
      startMs: scenario.startMs,
      endMs: scenario.endMs,
      primaryMarket: scenario.primaryMarket,
      markets: engine.marketInfos(no),
      leadCandles: scenario.leadCandles,
      startEquity: snap.equity,
      startCash: snap.cash,
      free: snap.free,
      marginUsed: snap.marginUsed,
      openProfit: snap.openProfit,
      positions: snap.positions,
      orders: snap.orders,
      ...(scenario.ordersWhole === undefined ? {} : { ordersWhole: scenario.ordersWhole }),
      makerFeeBps: rates.makerFeeBps,
      takerFeeBps: rates.takerFeeBps,
      gaps: scenario.gaps,
    };
  } finally {
    store.close();
  }
}

/** Runs ONE isolated future from T0 through all scenario steps in a brand-new :memory: PracticeStore. */
async function runSingleFuture(
  scenario: ReplayScenarioInternal,
  decision: ReplayDecision,
  byMarket: Map<string, Amount>,
): Promise<ReplayFutureOutcome> {
  const firstStep = scenario.steps[0];
  if (!firstStep) throw new Error(`replay scenario ${scenario.id} has no market steps`);
  const store = new PracticeStore(':memory:');
  try {
    const time = { now: scenario.startMs };
    const engine = new ReplayEngine(time, scenario, store);
    engine.feedStep(firstStep);
    const no = engine.seed(scenario);
    const startSnap = engine.snapshot(no);

    let seenFills = 0;
    let seenFundings = 0;
    const allEvents: ReplayEvent[] = [];
    const frames: ReplayFrame[] = [];

    const collectNewEvents = (atMs: number, initial: readonly ReplayEvent[] = []): ReplayEvent[] => {
      const stepEvents: ReplayEvent[] = [...initial];
      const fills = store.fills(no, 0);
      const liqs = store.liquidations(no, 0);
      const liqPartIds = new Set(liqs.flatMap((l) => l.parts.map((p) => p.partId)));
      const origins = engine.orderOriginMap(no);
      for (const f of fills.slice(seenFills)) {
        const isLiq = liqPartIds.has(f.fillId);
        const orig = f.venueClientOrderId ? origins.get(f.venueClientOrderId) : undefined;
        const what: ReplayEvent['what'] = isLiq
          ? 'liquidation'
          : orig?.kind === 'stop'
            ? 'stop'
            : orig?.kind === 'target'
              ? 'target'
              : 'fill';
        const coin = f.symbol.replace(/-PERP$/, '');
        const action = isLiq
          ? 'Liquidated'
          : what === 'stop'
            ? 'Stop filled'
            : what === 'target'
              ? 'Target filled'
              : f.side === 'buy'
                ? 'Bought'
                : 'Sold';
        let words = `${action} ${fmtPx(f.amount)} ${coin} at $${fmtPx(f.price)}`;
        if (what === 'stop' && orig?.trigger != null) {
          const move = f.side === 'sell' ? sub(f.price, orig.trigger) : sub(orig.trigger, f.price);
          const effect = mul(move, f.amount);
          words += `. Trigger $${fmtPx(orig.trigger)}. `;
          words +=
            move === ZERO
              ? 'Filled at trigger ($0.00 gap).'
              : `The next quote was $${fmtPx(abs(move))} per ${coin} away. Gap ${effect < ZERO ? 'cost' : 'saved'} $${fmtShort(abs(effect))} before fees.`;
        }
        stepEvents.push({
          atMs: f.filledAt.getTime(),
          symbol: f.symbol,
          what,
          side: f.side,
          size: f.amount,
          price: f.price,
          fee: add(f.venueFee, f.builderFee),
          realisedPnl: f.settledPnl ?? f.realisedPnl,
          words,
        });
      }
      seenFills = fills.length;

      const fundings = store.fundings(no, 0);
      for (const fn of fundings.slice(seenFundings)) {
        const coin = fn.symbol.replace(/-PERP$/, '');
        stepEvents.push({
          atMs: fn.periodAt.getTime(),
          symbol: fn.symbol,
          what: 'funding',
          side: null,
          size: fn.size,
          price: fn.markPrice,
          fee: null,
          realisedPnl: fn.amount,
          words: `${coin} funding ${fn.amount >= ZERO ? '+' : '−'}$${fmtShort(abs(fn.amount))}`,
        });
      }
      seenFundings = fundings.length;
      void atMs;
      allEvents.push(...stepEvents);
      return stepEvents;
    };

    // Apply decision at T0 (step 0)
    const { label, refused } = engine.applyDecision(no, decision);
    const t0Intro: ReplayEvent[] = [];
    if (refused) {
      t0Intro.push({
        atMs: scenario.startMs,
        symbol: decision && 'symbol' in decision && decision.symbol ? decision.symbol : scenario.primaryMarket,
        what: 'refused',
        side: null,
        size: null,
        price: null,
        fee: null,
        realisedPnl: null,
        words: `${label} refused: ${refused}`,
      });
    } else if (decision !== null) {
      t0Intro.push({
        atMs: scenario.startMs,
        symbol: 'symbol' in decision && decision.symbol ? decision.symbol : scenario.primaryMarket,
        what: 'decision',
        side: null,
        size: null,
        price: null,
        fee: null,
        realisedPnl: null,
        words: label,
      });
    }
    const t0Events = collectNewEvents(scenario.startMs, t0Intro);
    const afterT0 = engine.snapshot(no);
    frames.push({
      atMs: scenario.startMs,
      equity: afterT0.equity,
      openProfit: afterT0.openProfit,
      cash: afterT0.cash,
      positions: afterT0.positions,
      events: t0Events,
    });

    // Step through remaining market tape [step 1 .. N-1]
    let previous = firstStep;
    for (const step of scenario.steps.slice(1)) {
      engine.matchStops(no, previous, step);
      engine.feedStep(step);
      previous = step;
      engine.tick();
      if (engine.needsFundingSettlement(no)) await engine.settleFunding();
      const events = collectNewEvents(step.atMs);
      const snap = engine.snapshot(no);
      frames.push({
        atMs: step.atMs,
        equity: snap.equity,
        openProfit: snap.openProfit,
        cash: snap.cash,
        positions: snap.positions,
        events,
      });
    }

    const endSnap = engine.snapshot(no);
    const allFills = store.fills(no, 0);
    const allFundings = store.fundings(no, 0);
    const liqPartIds = new Set(store.liquidations(no, 0).flatMap((l) => l.parts.map((p) => p.partId)));

    const initialBySymbol = new Map<string, { readonly side: 'long' | 'short'; remainingSize: Amount; remainingUnrealised: Amount }>();
    for (const p of startSnap.positions) {
      if (p.size > ZERO) {
        initialBySymbol.set(p.symbol, { side: p.side, remainingSize: p.size, remainingUnrealised: p.unrealisedPnl });
      }
    }

    const priceMove = (symbol: string, delta: Amount) => byMarket.set(symbol, add(byMarket.get(symbol) ?? ZERO, delta));
    for (const p of startSnap.positions) priceMove(p.symbol, -p.unrealisedPnl);
    for (const p of endSnap.positions) priceMove(p.symbol, p.unrealisedPnl);
    let nonLiqRealised = ZERO;
    let liqRealised = ZERO;
    let preT0ClosedByLiq = ZERO;
    let feesTotal = ZERO;
    for (const f of allFills) {
      const settled = f.settledPnl ?? f.realisedPnl ?? ZERO;
      const totalFee = add(f.venueFee, f.builderFee);
      feesTotal = sub(feesTotal, totalFee);
      const isLiq = liqPartIds.has(f.fillId);
      if (isLiq) liqRealised = add(liqRealised, settled);
      else {
        nonLiqRealised = add(nonLiqRealised, settled);
        priceMove(f.symbol, settled);
      }

      const init = initialBySymbol.get(f.symbol);
      const reducesInit =
        init !== undefined &&
        init.remainingSize > ZERO &&
        ((init.side === 'long' && f.side === 'sell') || (init.side === 'short' && f.side === 'buy'));
      if (reducesInit) {
        const closedQty = min(init.remainingSize, f.amount);
        let preT0Part: Amount;
        if (closedQty === init.remainingSize) {
          preT0Part = init.remainingUnrealised;
          init.remainingSize = ZERO;
          init.remainingUnrealised = ZERO;
        } else {
          preT0Part = div(mul(init.remainingUnrealised, closedQty, 'half-up'), init.remainingSize, 'half-up');
          init.remainingSize = sub(init.remainingSize, closedQty);
          init.remainingUnrealised = sub(init.remainingUnrealised, preT0Part);
        }
        if (isLiq) {
          preT0ClosedByLiq = add(preT0ClosedByLiq, preT0Part);
          priceMove(f.symbol, preT0Part);
        }
      }
    }
    const fundingTotal = allFundings.reduce((sum, fn) => add(sum, fn.amount), ZERO);
    // Exact forfeit + isolated covered = (endBooked - startBooked) - (nonLiqRealised + liqRealised + feesTotal + fundingTotal).
    const bookedDelta = sub(endSnap.booked, startSnap.booked);
    const accountedBooked = add(add(nonLiqRealised, liqRealised), add(feesTotal, fundingTotal));
    const forfeitAndCovered = sub(bookedDelta, accountedBooked);

    const pricePnl = add(add(nonLiqRealised, sub(endSnap.openProfit, startSnap.openProfit)), preT0ClosedByLiq);
    if ([...byMarket.values()].reduce(add, ZERO) !== pricePnl) throw new Error('Replay market contributions do not match the price change');
    const liquidationPnl = add(sub(liqRealised, preT0ClosedByLiq), forfeitAndCovered);
    const change = sub(endSnap.equity, startSnap.equity);

    const breakdown: ReplayBreakdown = { pricePnl, liquidationPnl, feesTotal, fundingTotal };
    const checksum = add(add(breakdown.pricePnl, breakdown.liquidationPnl), add(breakdown.feesTotal, breakdown.fundingTotal));
    if (checksum !== change) {
      throw new Error(`replay accounting mismatch: breakdown ${formatAmount(checksum)} !== change ${formatAmount(change)}`);
    }

    return {
      label,
      refused,
      startEquity: startSnap.equity,
      endEquity: endSnap.equity,
      change,
      breakdown,
      endPositions: endSnap.positions,
      events: allEvents,
      frames,
    };
  } finally {
    store.close();
  }
}

function legs(a: ReplayFutureOutcome, b: ReplayFutureOutcome, liquidation: boolean): string {
  return [a, b]
    .flatMap((outcome, i) =>
      outcome.events
        .filter((e) => (liquidation ? e.what === 'liquidation' : e.what === 'fill' || e.what === 'stop' || e.what === 'target'))
        .map((e) => `${i === 0 ? 'A' : 'B'} · ${e.words}`),
    )
    .join(' · ');
}

function contributions(a: Map<string, Amount>, b: Map<string, Amount>): string {
  return [...new Set([...a.keys(), ...b.keys()])]
    .sort()
    .map((symbol) => {
      const move = sub(b.get(symbol) ?? ZERO, a.get(symbol) ?? ZERO);
      return `${symbol.replace(/-PERP$/, '')} ${move < ZERO ? '−' : move > ZERO ? '+' : ''}$${withCommas(formatAmount(abs(move)))}`;
    })
    .join(' · ');
}

/**
 * Compares two isolated runs and builds the exact cent-reconciled receipt showing where every dollar
 * of (changed.endEquity - baseline.endEquity) came from.
 */
export function buildReceipt(
  baseline: ReplayFutureOutcome,
  changed: ReplayFutureOutcome,
  byMarket = '',
): {
  readonly difference: Amount;
  readonly differenceCents: Amount;
  readonly receipt: readonly ReplayReceiptLine[];
  readonly identical: boolean;
} {
  const difference = sub(changed.endEquity, baseline.endEquity);
  const differenceCents = sub(roundToCent(changed.endEquity), roundToCent(baseline.endEquity));

  const lines: ReplayReceiptLine[] = [];
  let sumA = ZERO;
  let sumB = ZERO;
  function line({ key, label, detail }: Pick<ReplayReceiptLine, 'key' | 'label' | 'detail'>, a: Amount, b: Amount) {
    const centsA = roundToCent(a);
    const centsB = roundToCent(b);
    sumA = add(sumA, centsA);
    sumB = add(sumB, centsB);
    lines.push({ key, label, detail, amount: sub(b, a), cents: sub(centsB, centsA) });
  }
  const a = baseline.breakdown;
  const b = changed.breakdown;
  if (a.pricePnl !== ZERO || b.pricePnl !== ZERO || (a.liquidationPnl === ZERO && b.liquidationPnl === ZERO)) {
    line(
      {
        key: 'price',
        label: 'Price & exit',
        detail: [byMarket, legs(baseline, changed, false)].filter(Boolean).join(' · ') || 'Change since the opening mark',
      },
      a.pricePnl,
      b.pricePnl,
    );
  }
  if (a.liquidationPnl !== ZERO || b.liquidationPnl !== ZERO || legs(baseline, changed, true)) {
    line(
      { key: 'liquidation', label: 'Liquidation', detail: legs(baseline, changed, true) || 'Forced close since the opening mark' },
      a.liquidationPnl,
      b.liquidationPnl,
    );
  }
  if (a.feesTotal !== ZERO || b.feesTotal !== ZERO)
    line({ key: 'fees', label: 'Trading fees', detail: 'Fees on simulated fills' }, a.feesTotal, b.feesTotal);
  if (a.fundingTotal !== ZERO || b.fundingTotal !== ZERO)
    line({ key: 'funding', label: 'Funding', detail: 'Hourly payments on positions still open' }, a.fundingTotal, b.fundingTotal);

  // Subtract the same rounded cells a person sees. Each column starts and ends at displayed equity.
  const displayedChange = (o: ReplayFutureOutcome) => sub(roundToCent(o.endEquity), roundToCent(o.startEquity));
  const remainderA = sub(displayedChange(baseline), sumA);
  const remainderB = sub(displayedChange(changed), sumB);
  if (remainderA !== ZERO || remainderB !== ZERO) {
    lines.push({
      key: 'rounding',
      label: 'Rounding',
      detail: 'Each balance and component is rounded separately to cents.',
      amount: ZERO,
      cents: sub(remainderB, remainderA),
    });
  }

  const exactSum = lines.reduce((sum, l) => add(sum, l.amount), ZERO);
  if (exactSum !== difference) {
    throw new Error(`receipt exact sum ${formatAmount(exactSum)} !== difference ${formatAmount(difference)}`);
  }
  const finalCentSum = lines.reduce((sum, l) => add(sum, l.cents), ZERO);
  if (finalCentSum !== differenceCents) {
    throw new Error(`receipt cent sum ${formatAmount(finalCentSum)} !== differenceCents ${formatAmount(differenceCents)}`);
  }

  // Two unfilled orders can have the same profit and event count. Only report
  // identity when the decisions, fills, positions and equity path all match.
  const identical = isDeepStrictEqual(baseline, changed);

  return { difference, differenceCents, receipt: lines, identical };
}

/**
 * Runs both futures independently through the exact same market steps and clock.
 * Two identical decisions ALWAYS yield identical receipts (difference === ZERO, identical === true).
 */
export async function runTwinFutures(
  scenario: ReplayScenarioInternal,
  decisionB: ReplayDecision,
  decisionA: ReplayDecision = null,
): Promise<ReplayRunResult> {
  const a = new Map<string, Amount>();
  const b = new Map<string, Amount>();
  const baseline = await runSingleFuture(scenario, decisionA, a);
  const changed = await runSingleFuture(scenario, decisionB, b);
  const { difference, differenceCents, receipt, identical } = buildReceipt(baseline, changed, contributions(a, b));
  const stepMarks: ReplayStepMarks[] = scenario.steps.map((s) => ({
    atMs: s.atMs,
    marks: s.quotes.map((q) => ({ symbol: q.symbol, markPrice: q.mark })),
  }));
  return {
    scenarioId: scenario.id,
    startMs: scenario.startMs,
    endMs: scenario.endMs,
    startEquity: baseline.startEquity,
    revealedCandles: scenario.revealedCandles,
    stepMarks,
    baseline,
    changed,
    difference,
    differenceCents,
    receipt,
    priceByMarket: [...new Set([...a.keys(), ...b.keys()])].map((symbol) => ({
      symbol,
      pricePnlA: a.get(symbol) ?? ZERO,
      pricePnlB: b.get(symbol) ?? ZERO,
    })),
    ...(scenario.traderChangeBeforeFunding === undefined ? {} : { traderChangeBeforeFunding: scenario.traderChangeBeforeFunding }),
    identical: identical && isDeepStrictEqual(decisionA, decisionB),
    // The exchange's public list of trades names both sides of each, so one exact trade of an account that we lend would tell whose it is.
    actualEvents: scenario.source === 'borrowed' ? [] : scenario.actualEvents,
    gaps: scenario.selectionNote ? [scenario.selectionNote, ...scenario.gaps] : scenario.gaps,
  };
}
