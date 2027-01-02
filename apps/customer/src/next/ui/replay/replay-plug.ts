/**
 * Builds a completely isolated Plug from a ReplayScenarioPublic so our real Summit Desk runs at T0
 * with strictly pre-T0 candles (ending hidden) and intercepts the confirmed decision without ever
 * touching the user's real Plug or real account.
 */
import { abs, add, cmp, div, isZero, max, min, mul, sub, toPixel, toStep } from '../../base/dec';
import { moved } from '../../base/at-price';
import type {
  Account,
  Book,
  Candle,
  Danger,
  Dec,
  Draft,
  Exit,
  Fill,
  Holding,
  Known,
  Live,
  Market,
  MarketId,
  Order,
  Outcome,
  Plug,
  Position,
  Preview,
  Print,
  Problem,
  Quote,
  Refused,
  Reviewed,
  Short,
  Step,
  WhatIf,
  Who,
} from '../../plug';
import type { ReplayCandle, ReplayDecision, ReplayMarketInfo, ReplayPosition, ReplayScenarioPublic } from '../../plug/replay';

import { liquidationFirst, replayStep } from './prices';
import { coinOf, px as showPrice, usd } from './format';
const COIN_NAMES: Readonly<Record<string, string>> = {
  BTC: 'Bitcoin',
  ETH: 'Ethereum',
  SOL: 'Solana',
  HYPE: 'Hyperliquid',
  ARB: 'Arbitrum',
  SUI: 'Sui',
  DOGE: 'Dogecoin',
  XRP: 'XRP',
  AVAX: 'Avalanche',
  LINK: 'Chainlink',
};

const STEP_MS: Readonly<Record<Step, number>> = {
  '1m': 60_000,
  '5m': 300_000,
  '15m': 900_000,
  '1h': 3_600_000,
  '4h': 14_400_000,
  '1d': 86_400_000,
  '1w': 604_800_000,
};

function still<T>(value: T, at: number): Live<T> {
  const known: Known<T> = { is: 'known', value, at };
  return { read: () => known, watch: () => () => undefined };
}

/** Keeps `at` within the desk's 15-second freshness window without breaking useSyncExternalStore referential stability. */
function fresh<T>(value: T): Live<T> {
  let snap: Extract<Known<T>, { is: 'known' }> = { is: 'known', value, at: Date.now() };
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setInterval> | null = null;
  const tick = () => {
    snap = { is: 'known', value, at: Date.now() };
    for (const cb of listeners) cb();
  };
  return {
    read: () => snap,
    watch: (cb) => {
      listeners.add(cb);
      if (timer === null) {
        timer = setInterval(tick, 5_000);
      }
      return () => {
        listeners.delete(cb);
        if (listeners.size === 0 && timer !== null) {
          clearInterval(timer);
          timer = null;
        }
      };
    },
  };
}

function toChartCandles(raw: readonly ReplayCandle[], startMs: number, step: Step): readonly Candle[] {
  const pre = raw.filter((c) => c.openMs < startMs).sort((a, b) => a.openMs - b.openMs);
  const bucketMs = STEP_MS[step];
  if (step === '1m') {
    return pre.map((c) => ({
      t: c.openMs,
      o: toPixel(c.openPrice),
      h: toPixel(c.highPrice),
      l: toPixel(c.lowPrice),
      c: toPixel(c.closePrice),
      v: toPixel(c.baseVolume),
    }));
  }
  const out: Candle[] = [];
  for (const bar of pre) {
    const bucket = Math.floor(bar.openMs / bucketMs) * bucketMs;
    const o = toPixel(bar.openPrice);
    const h = toPixel(bar.highPrice);
    const l = toPixel(bar.lowPrice);
    const c = toPixel(bar.closePrice);
    const v = toPixel(bar.baseVolume);
    const prev = out.at(-1);
    if (prev && prev.t === bucket) {
      prev.h = Math.max(prev.h, h);
      prev.l = Math.min(prev.l, l);
      prev.c = c;
      prev.v += v;
    } else {
      out.push({ t: bucket, o, h, l, c, v });
    }
  }
  return out;
}

const BOOK_UNKNOWN: Known<Book> = {
  is: 'unknown',
  why: 'Historical order book depth is not published for this minute.',
};
const PRINTS_UNKNOWN: Known<readonly Print[]> = {
  is: 'unknown',
  why: 'Tick-by-tick historical trades are not published for this minute.',
};
const unknownBook: Live<Book> = { read: () => BOOK_UNKNOWN, watch: () => () => undefined };
const unknownPrints: Live<readonly Print[]> = { read: () => PRINTS_UNKNOWN, watch: () => () => undefined };

// The entry is rounded for display. Preserve the engine's original cost by
// moving from the opening mark and its exact open P&L.
const profitAt = (p: ReplayPosition, price: Dec) => add(p.unrealisedPnl, moved(p.side, p.size, p.markPrice, price));

/** What the exchange charges and our own part. Each is rounded by itself, as on a fill. */
interface Rate {
  readonly venue: Dec;
  readonly platform: Dec;
}

function replayFee(value: Dec, { venue, platform }: Rate): Dec {
  const part = (bps: Dec) => {
    const fee = div(mul(value, bps, 'half-up'), '10000', 'half-up');
    return toStep(fee, '0.000001', cmp(fee, '0') < 0 ? 'ceil' : 'floor');
  };
  return add(part(venue), part(platform));
}

function exitResult(pos: ReplayPosition, trigger: Dec, rate: Rate): Exit {
  const raw = profitAt(pos, trigger);
  const fee = replayFee(mul(pos.size, trigger, 'half-up'), rate);
  const net = sub(raw, fee);
  const aheadRaw =
    pos.side === 'long' ? mul(pos.size, sub(trigger, pos.markPrice), 'half-up') : mul(pos.size, sub(pos.markPrice, trigger), 'half-up');
  return {
    orderId: `exit-${pos.symbol}-${trigger}`,
    trigger,
    result: net,
    open: net,
    ahead: sub(aheadRaw, fee),
  };
}

/** Converts a real Desk Draft (and its resolved Preview) into an exact ReplayDecision. */
export /** Matches packages/venue-practice/src/engine.ts isolatedMarginLimits: 10% notional removal floor + open P&L. */
function isolatedLimits(pos: ReplayPosition): { readonly keeps: Dec; readonly removable: Dec } {
  const value = abs(mul(pos.size, pos.markPrice, 'half-up'));
  const initial = div(value, String(pos.leverage), 'ceil');
  const keeps = max(initial, mul(value, '0.1', 'ceil'));
  const excess = sub(add(pos.margin, pos.unrealisedPnl), keeps);
  const raw = cmp(pos.margin, excess) < 0 ? pos.margin : excess;
  const removable = cmp(raw, '0') > 0 ? toStep(raw, '0.000001', 'floor') : '0';
  return { keeps, removable };
}

function activeMarginMode(m: ReplayMarketInfo, pos: ReplayPosition | undefined): 'cross' | 'isolated' {
  return pos ? pos.marginMode : m.onlyIsolated ? 'isolated' : 'cross';
}

function draftToDecision(draft: Draft, preview: Preview, scenario: ReplayScenarioPublic): ReplayDecision | { readonly error: string } {
  switch (draft.do) {
    case 'protect':
      return {
        kind: 'protect',
        symbol: draft.market,
        stopAction: draft.stop === 'keep' ? 'keep' : draft.stop === 'none' ? 'none' : draft.stop === 'entry' ? 'entry' : 'set',
        stopPrice: draft.stop === 'keep' || draft.stop === 'none' || draft.stop === 'entry' ? null : draft.stop,
        targetAction: draft.target === 'keep' ? 'keep' : draft.target === 'none' ? 'none' : 'set',
        targetPrice: draft.target === 'keep' || draft.target === 'none' ? null : draft.target,
      };
    case 'close':
      if (draft.kind === 'limit' && (draft.stopTo !== undefined || draft.targetTo !== undefined)) {
        return { error: 'Stop loss and take profit edits apply to market closes only in a replay. Use Edit exits separately.' };
      }
      return {
        kind: 'close',
        symbol: draft.market,
        share: draft.share,
        orderType: draft.kind,
        price: draft.kind === 'limit' ? (draft.price ?? null) : null,
        ...(draft.stopTo !== undefined
          ? {
              stopAction: draft.stopTo === 'entry' ? 'entry' : 'set',
              stopPrice: draft.stopTo === 'entry' ? null : draft.stopTo,
            }
          : {}),
        ...(draft.targetTo !== undefined ? { targetAction: 'set', targetPrice: draft.targetTo } : {}),
      };
    case 'open': {
      if (draft.when !== undefined) return { error: 'Trigger entries are not offered in a replay. Use a market or limit order.' };
      if (draft.lasts && draft.lasts !== 'rests') return { error: 'Only standard resting limit orders are offered in a replay.' };
      const mOpen = scenario.markets.find((x) => x.symbol === draft.market);
      const posOpen = scenario.positions.find((x) => x.symbol === draft.market);
      if (mOpen && draft.marginMode) {
        const expectedMode = activeMarginMode(mOpen, posOpen);
        if (draft.marginMode !== expectedMode) {
          return { error: `This market runs in ${expectedMode} margin during this replay. Keep ${expectedMode} to open here.` };
        }
      }
      const size = preview.size;
      if (!size || cmp(size, '0') <= 0) return { error: 'Enter a size above zero.' };
      const lev = draft.leverage ? Math.round(Number(draft.leverage)) : null;
      return {
        kind: 'open',
        symbol: draft.market,
        side: draft.side,
        size,
        orderType: draft.kind,
        price: draft.kind === 'limit' ? (draft.price ?? null) : null,
        leverage: lev && Number.isFinite(lev) ? lev : null,
        stopPrice: draft.stop === 'none' ? null : draft.stop,
        targetPrice: draft.target === 'none' ? null : draft.target,
        reduceOnly: !!draft.closesOnly,
      };
    }
    case 'flip':
      return { kind: 'flip', symbol: draft.market };
    case 'close all':
      if (draft.only || draft.except?.length || (draft.share !== undefined && cmp(draft.share, '1') !== 0)) {
        return { error: 'Replay can close one position or all positions in full. Choose one of those.' };
      }
      return { kind: 'close_all' };
    case 'leave':
      return { error: 'Replay has nobody to leave it to. Set a stop or cancel an order by itself.' };
    case 'protect all':
      return { error: 'Replay can set one stop at a time.' };
    case 'leverage': {
      const lev = Math.round(Number(draft.leverage));
      if (!Number.isFinite(lev) || lev < 1) return { error: 'Leverage must be at least 1x.' };
      return { kind: 'leverage', symbol: draft.market, leverage: lev, marginMode: draft.marginMode };
    }
    case 'margin': {
      const posMarg = scenario.positions.find((x) => x.symbol === draft.market);
      if (!posMarg || posMarg.marginMode !== 'isolated') {
        return { error: 'Only an isolated position can change its own margin.' };
      }
      if (draft.change === 'take') {
        const { removable } = isolatedLimits(posMarg);
        if (cmp(draft.amount, removable) > 0) {
          return { error: `At most ${usd(removable)} can be removed while keeping required margin at this minute.` };
        }
      }
      return {
        kind: 'margin',
        symbol: draft.market,
        direction: draft.change === 'add' ? 'add' : 'remove',
        amount: draft.amount,
      };
    }
    case 'cancel':
      return {
        kind: 'cancel',
        orderIds: draft.orders === 'all' ? 'all' : [...draft.orders],
        symbol: draft.market ?? null,
      };
    case 'ladder':
      return { error: 'Ladder orders are not supported in a replay. Choose a single order, stop, or close.' };
    case 'withdraw':
      return { error: 'Withdrawals are not part of a replay.' };
    case 'change order':
    case 'move orders': {
      const hasOrders = scenario.orders.length > 0;
      return {
        error: hasOrders
          ? 'Cancel and replace an order, or adjust stops and positions directly in this replay.'
          : 'There are no open resting orders to move at the starting minute.',
      };
    }
  }
}

export type ReplayDecisionOutcome = { readonly ok: true } | { readonly ok: false; readonly words: string };

export interface ReplayPlugOptions {
  readonly scenario: ReplayScenarioPublic;
  readonly onDecision: (decision: ReplayDecision) => Promise<ReplayDecisionOutcome>;
  /** The boxes it opens with where it stands on the desk itself, in the places they have there. Its charts then show the hidden minutes as empty room. */
  readonly boxes?: unknown;
  /** What a review says where the decision is no choice between two futures. */
  readonly says?: (draft: Draft, preview: Preview) => string;
}

/**
 * Creates a self-contained Plug locked to `scenario` at T0.
 * Never reads or writes to any real account; confirming any Review runs `onDecision`.
 */
export function createReplayPlug({ scenario, onDecision, boxes, says }: ReplayPlugOptions): Plug {
  const at = scenario.startMs;
  const marketById = new Map<MarketId, ReplayMarketInfo>(scenario.markets.map((m) => [m.symbol, m]));
  const feesIn = (market: MarketId): { readonly maker: Rate; readonly taker: Rate } => {
    const m = marketById.get(market);
    const platform = m?.platformFeeBps ?? '0';
    return {
      maker: { venue: m?.makerFeeBps ?? scenario.makerFeeBps, platform },
      taker: { venue: m?.takerFeeBps ?? scenario.takerFeeBps, platform },
    };
  };
  const posByMarket = new Map<MarketId, ReplayPosition>(scenario.positions.map((p) => [p.symbol, p]));
  const leadByMarket = new Map<MarketId, readonly ReplayCandle[]>(scenario.leadCandles.map((s) => [s.symbol, s.candles]));

  const markets: readonly Market[] = scenario.markets.map((m) => ({
    id: m.symbol,
    base: coinOf(m.coin),
    quote: 'USDC',
    name: COIN_NAMES[m.coin] ?? coinOf(m.coin),
    kind: 'perp',
    group: 'crypto',
    open: true,
    closed: null,
    maxLeverage: m.maxLeverage,
    sizeStep: m.lotSize,
    priceStep: (price) => replayStep(m, price),
    minValue: '10',
    ...(m.onlyIsolated ? { isolatedOnly: true } : {}),
  }));

  const quotesRecord: Record<MarketId, Quote> = {};
  const quoteLives = new Map<MarketId, Live<Quote>>();
  const candleCache = new Map<string, Live<readonly Candle[]> & { older(): Promise<boolean> }>();

  for (const m of scenario.markets) {
    const q: Quote = {
      mark: m.markPrice,
      last: m.markPrice,
      index: null,
      bid: m.bid,
      ask: m.ask,
      change24h: null,
      high24h: null,
      low24h: null,
      volume24h: null,
      openInterest: null,
      funding: null,
    };
    quotesRecord[m.symbol] = q;
    quoteLives.set(m.symbol, fresh(q));
  }

  const orders: readonly Order[] = scenario.orders.map((o) => ({
    id: o.id,
    market: o.symbol,
    side: o.side,
    kind: o.kind,
    size: o.size,
    filled: '0',
    price: o.kind === 'limit' ? o.price : null,
    trigger: o.triggerPrice,
    closesOnly: o.reduceOnly,
    at: scenario.startMs,
  }));

  const isClosingTrigger = (pos: ReplayPosition, o: ReplayScenarioPublic['orders'][number], kind: 'stop' | 'target'): boolean => {
    const closeSide: 'buy' | 'sell' = pos.side === 'long' ? 'sell' : 'buy';
    return o.symbol === pos.symbol && o.kind === kind && o.reduceOnly && o.side === closeSide && o.triggerPrice !== null;
  };
  const closingTriggerCover = (pos: ReplayPosition, kind: 'stop' | 'target'): Dec => {
    const total = scenario.orders.filter((o) => isClosingTrigger(pos, o, kind)).reduce<Dec>((sum, o) => add(sum, o.size), '0');
    return min(pos.size, total);
  };
  const positionExit = (p: ReplayPosition, kind: 'stop' | 'target'): Exit | null => {
    const highFirst = (p.side === 'long' && kind === 'stop') || (p.side === 'short' && kind === 'target');
    const sorted = scenario.orders
      .filter((o) => isClosingTrigger(p, o, kind))
      .sort((a, b) => {
        const ta = a.triggerPrice ?? '0';
        const tb = b.triggerPrice ?? '0';
        return highFirst ? cmp(tb, ta) : cmp(ta, tb);
      });
    const first = sorted[0];
    if (!first || first.triggerPrice === null) return null;
    let remaining = p.size;
    const { taker } = feesIn(p.symbol);
    const parts: { readonly size: Dec; readonly trigger: Dec; readonly rate: Rate }[] = [];
    for (const ord of sorted) {
      if (cmp(remaining, '0') <= 0 || ord.triggerPrice === null) break;
      const take = min(remaining, ord.size);
      if (cmp(take, '0') <= 0) continue;
      parts.push({ size: take, trigger: ord.triggerPrice, rate: { ...taker, platform: ord.platformFeeBps ?? taker.platform } });
      remaining = sub(remaining, take);
    }
    if (cmp(remaining, '0') > 0 && cmp(p.size, '0') > 0) {
      const covered = sub(p.size, remaining);
      return {
        orderId: first.id,
        trigger: first.triggerPrice,
        result: null,
        open: null,
        covers: div(covered, p.size, 'floor'),
        bare: remaining,
      };
    }
    const aheadRaw = parts.reduce<Dec>((sum, pt) => add(sum, moved(p.side, pt.size, p.markPrice, pt.trigger)), '0');
    const fee = parts.reduce<Dec>((sum, pt) => add(sum, replayFee(mul(pt.size, pt.trigger, 'half-up'), pt.rate)), '0');
    const net = sub(add(p.unrealisedPnl, aheadRaw), fee);
    return {
      orderId: first.id,
      trigger: first.triggerPrice,
      result: net,
      open: net,
      ahead: sub(aheadRaw, fee),
    };
  };

  const positions: readonly Position[] = [...scenario.positions]
    .sort((a, b) => {
      if (a.symbol === scenario.primaryMarket && b.symbol !== scenario.primaryMarket) return -1;
      if (b.symbol === scenario.primaryMarket && a.symbol !== scenario.primaryMarket) return 1;
      return cmp(mul(b.size, b.markPrice, 'half-up'), mul(a.size, a.markPrice, 'half-up'));
    })
    .map((p) => {
      const value = mul(p.size, p.markPrice, 'half-up');
      const room =
        p.liquidationPrice && cmp(p.markPrice, '0') > 0 ? div(abs(sub(p.markPrice, p.liquidationPrice)), p.markPrice, 'half-up') : null;
      const guards = scenario.orders.flatMap((o) =>
        (isClosingTrigger(p, o, 'stop') || isClosingTrigger(p, o, 'target')) && o.triggerPrice !== null
          ? [
              {
                orderId: o.id,
                kind: o.kind === 'target' ? ('target' as const) : ('stop' as const),
                trigger: o.triggerPrice,
                covers: o.size,
                state: 'armed' as const,
                rests: 'exchange' as const,
              },
            ]
          : [],
      );
      return {
        market: p.symbol,
        side: p.side,
        size: p.size,
        entry: p.entryPrice,
        mark: p.markPrice,
        value,
        profit: p.unrealisedPnl,
        margin: p.margin,
        leverage: String(p.leverage),
        marginMode: p.marginMode,
        liquidation: p.liquidationPrice,
        ...(p.noLiquidation ? { noLiquidation: true } : {}),
        share: cmp(p.margin, '0') > 0 ? div(p.unrealisedPnl, p.margin, 'half-up') : null,
        room,
        stop: positionExit(p, 'stop'),
        target: positionExit(p, 'target'),
        guards,
        guardsRead: 'known',
        paid: null,
        openedAt: null,
      };
    });

  const account: Account = {
    equity: scenario.startEquity,
    free: scenario.free,
    withdrawable: '0',
    marginUsed: scenario.marginUsed,
    openProfit: scenario.openProfit,
    unread: ['withdrawable'],
    inTrading: scenario.startEquity,
  };

  const holdings: readonly Holding[] = [
    {
      asset: 'USDC',
      amount: scenario.startEquity,
      price: '1',
      value: scenario.startEquity,
      name: 'Dollars',
      where: 'trading',
      change24h: null,
    },
  ];

  const ordersComplete =
    scenario.ordersWhole ??
    ((scenario.source === 'practice' || scenario.source === 'recorded') &&
      !scenario.gaps.some((g) => g.includes('left out of the starting book')));
  const dangers: readonly Danger[] = ordersComplete
    ? positions
        .filter((p) => !p.stop)
        .map((p) => ({
          kind: 'no stop' as const,
          market: p.market,
          title: `${p.market.replace(/-PERP$/, '')} has no stop`,
          words: `${p.market.replace(/-PERP$/, '')} has no stop at this minute.`,
          cost: null,
          fix: null,
        }))
    : [];

  const who: Who = { as: 'person', name: null, blocked: null };
  const beforeShort: Short = { equity: scenario.startEquity, free: scenario.free, marginUsed: scenario.marginUsed };

  let watchlistSnap: Known<readonly MarketId[]> = {
    is: 'known',
    value: scenario.markets.map((m) => m.symbol),
    at,
  };
  const watchListeners = new Set<() => void>();
  const watchlist: Live<readonly MarketId[]> & { set(next: readonly MarketId[]): void } = {
    read: () => watchlistSnap,
    watch: (cb) => {
      watchListeners.add(cb);
      return () => watchListeners.delete(cb);
    },
    set(next) {
      watchlistSnap = { is: 'known', value: [...next], at };
      for (const cb of watchListeners) cb();
    },
  };

  function maxNotionalForFree(args: { readonly budget: Dec; readonly lev: Dec; readonly bps: Dec }): Dec {
    const rate = add(div('1', args.lev, 'ceil'), div(args.bps, '10000', 'ceil'));
    if (cmp(rate, '0') <= 0 || cmp(args.budget, '0') <= 0) return '0';
    return div(args.budget, rate, 'floor');
  }

  function resolveSize(args: {
    readonly draft: Extract<Draft, { do: 'open' }>;
    readonly m: ReplayMarketInfo;
    readonly refPrice: Dec;
    readonly lev: Dec;
    readonly bps: Dec;
  }): Dec | null {
    const { draft, m, refPrice, lev, bps } = args;
    const lot = cmp(m.lotSize, '0') > 0 ? m.lotSize : '0.001';
    if (draft.size.in === 'base') return toStep(draft.size.amount, lot, 'floor');
    if (draft.size.in === 'quote') return cmp(refPrice, '0') > 0 ? toStep(div(draft.size.amount, refPrice, 'floor'), lot, 'floor') : null;
    if (draft.size.in === 'free') {
      const budget = mul(scenario.free, draft.size.amount, 'floor');
      const notional = maxNotionalForFree({ budget, lev, bps });
      return cmp(refPrice, '0') > 0 ? toStep(div(notional, refPrice, 'floor'), lot, 'floor') : null;
    }
    if (draft.size.in === 'risk') {
      if (draft.stop === 'none') return null;
      const dist = abs(sub(refPrice, draft.stop));
      if (isZero(dist)) return null;
      return toStep(div(draft.size.amount, dist, 'floor'), lot, 'floor');
    }
    return null;
  }

  /** A limit away from the price only waits: nothing is closed, earned or paid until it fills. `way`: the side it buys or sells for. */
  const rests = (
    draft: { readonly kind: 'market' | 'limit'; readonly price?: Dec },
    way: ReplayPosition['side'],
    m: ReplayMarketInfo,
  ): boolean => draft.kind === 'limit' && !!draft.price && (way === 'long' ? cmp(draft.price, m.ask) < 0 : cmp(draft.price, m.bid) > 0);

  /** The account once these parts are closed and `setAside` is reserved anew. `net`: what the part brings, its fee taken off. */
  function once(gone: readonly { readonly pos: ReplayPosition; readonly part: Dec; readonly net: Dec }[], setAside: Dec = '0'): Short {
    let { startEquity: equity, free, marginUsed } = scenario;
    for (const { pos, part, net } of gone) {
      const share = (all: Dec): Dec => (cmp(part, pos.size) === 0 ? all : div(mul(all, part, 'half-up'), pos.size, 'half-up')),
        [profit, margin] = [share(pos.unrealisedPnl), share(pos.margin)],
        more = sub(net, profit);
      equity = add(equity, more);
      marginUsed = sub(marginUsed, margin);
      // On its own margin a profit comes free with the trade. Shared, it counted all along.
      free = add(free, add(add(margin, more), pos.marginMode === 'isolated' ? profit : '0'));
    }
    return { equity, free: max('0', sub(free, setAside)), marginUsed: add(marginUsed, setAside) };
  }

  function preview(draft: Draft): Preview {
    const problems: Problem[] = [];
    const baseEmpty: Preview = {
      problems,
      size: null,
      value: null,
      margin: null,
      price: null,
      slippage: '0',
      worst: null,
      fee: null,
      liquidation: { before: null, after: null },
      ifStop: null,
      ifTarget: null,
      before: beforeShort,
      after: beforeShort,
    };

    if (draft.do === 'withdraw' || draft.do === 'change order' || draft.do === 'move orders') {
      const msg = draftToDecision(draft, baseEmpty, scenario);
      problems.push({ field: 'account', words: msg && 'error' in msg ? msg.error : 'Not supported in replay.', weight: 'stops' });
      return baseEmpty;
    }

    if (draft.do === 'protect') {
      const pos = posByMarket.get(draft.market);
      const m = marketById.get(draft.market);
      if (!pos || !m) {
        problems.push({ field: 'market', words: `No open position in ${draft.market} at this minute.`, weight: 'stops' });
        return baseEmpty;
      }
      const stopPx = draft.stop === 'entry' ? pos.entryPrice : draft.stop === 'keep' || draft.stop === 'none' ? null : draft.stop;
      const targetPx = draft.target === 'keep' || draft.target === 'none' ? null : draft.target;
      if (stopPx !== null) {
        if (liquidationFirst(pos, stopPx))
          problems.push({ field: 'stop', words: 'Liquidation would come first. Move the stop closer to the mark.', weight: 'stops' });
        const wrongSide = pos.side === 'long' ? cmp(stopPx, m.markPrice) >= 0 : cmp(stopPx, m.markPrice) <= 0;
        if (wrongSide) {
          problems.push({
            field: 'stop',
            words:
              pos.side === 'long' ? `Stop must sit below ${m.markPrice} for a long.` : `Stop must sit above ${m.markPrice} for a short.`,
            weight: 'stops',
          });
        }
      }
      if (targetPx !== null) {
        const wrongSide = pos.side === 'long' ? cmp(targetPx, m.markPrice) <= 0 : cmp(targetPx, m.markPrice) >= 0;
        if (wrongSide) {
          problems.push({
            field: 'target',
            words:
              pos.side === 'long'
                ? `Take profit must sit above ${m.markPrice} for a long.`
                : `Take profit must sit below ${m.markPrice} for a short.`,
            weight: 'stops',
          });
        }
      }
      const stopInfo = stopPx ? exitResult(pos, stopPx, feesIn(draft.market).taker) : null;
      const targetInfo = targetPx ? exitResult(pos, targetPx, feesIn(draft.market).taker) : null;
      return {
        ...baseEmpty,
        price: m.markPrice,
        size: pos.size,
        value: mul(pos.size, m.markPrice, 'half-up'),
        fee: '0',
        liquidation: { before: pos.liquidationPrice, after: pos.liquidationPrice },
        ...(pos.noLiquidation ? { noLiquidationAfter: true } : {}),
        ifStop: stopInfo?.result ?? null,
        ifTarget: targetInfo?.result ?? null,
        aheadIfStop: stopInfo?.ahead ?? null,
        aheadIfTarget: targetInfo?.ahead ?? null,
        exits: { stop: stopPx, target: targetPx },
      };
    }

    if (draft.do === 'close') {
      const pos = posByMarket.get(draft.market);
      const m = marketById.get(draft.market);
      if (!pos || !m) {
        problems.push({ field: 'market', words: `No open position in ${draft.market} at this minute.`, weight: 'stops' });
        return baseEmpty;
      }
      if (draft.kind === 'limit' && (draft.stopTo !== undefined || draft.targetTo !== undefined)) {
        problems.push({
          field: 'price',
          words: 'Stop loss and take profit edits apply to market closes only in a replay. Use Edit exits separately.',
          weight: 'stops',
        });
        return baseEmpty;
      }
      // A limit through the market fills at the market, and pays as one.
      const waits = rests(draft, pos.side === 'long' ? 'short' : 'long', m);
      const px = waits && draft.price ? draft.price : pos.side === 'long' ? m.bid : m.ask;
      const sz = cmp(draft.share, '1') >= 0 ? pos.size : max(m.lotSize, toStep(mul(pos.size, draft.share, 'floor'), m.lotSize, 'floor'));
      const val = mul(sz, px, 'half-up');
      const fee = replayFee(val, feesIn(draft.market)[waits ? 'maker' : 'taker']);
      const gross = profitAt(pos, px);
      const rawPnl = cmp(sz, pos.size) === 0 ? gross : div(mul(gross, sz, 'half-up'), pos.size, 'half-up');
      const net = sub(rawPnl, fee);
      return {
        ...baseEmpty,
        effect: cmp(draft.share, '1') >= 0 ? 'closes' : 'shrinks',
        size: sz,
        value: val,
        price: px,
        fee,
        earns: { amount: net, whole: cmp(draft.share, '1') >= 0 },
        liquidation: { before: pos.liquidationPrice, after: cmp(draft.share, '1') >= 0 ? null : pos.liquidationPrice },
        // What stays is smaller than what the engine ruled it out for.
        ...(pos.noLiquidation && cmp(draft.share, '1') < 0 ? { noLiquidationAfter: true } : {}),
        after: waits ? beforeShort : once([{ pos, part: sz, net }]),
      };
    }

    if (draft.do === 'close all') {
      if (draft.only || draft.except?.length || (draft.share !== undefined && cmp(draft.share, '1') !== 0)) {
        problems.push({
          field: 'market',
          words: 'Replay can close one position or all positions together. Choose one of those.',
          weight: 'stops',
        });
        return baseEmpty;
      }
      let totalFee = '0';
      const gone: Parameters<typeof once>[0][number][] = [];
      const closes = scenario.positions.map((pos) => {
        const m = marketById.get(pos.symbol);
        if (!m) problems.push({ field: 'market', words: 'A closing quote is unavailable.', weight: 'stops' });
        const px = m ? (pos.side === 'long' ? m.bid : m.ask) : pos.markPrice;
        const val = mul(pos.size, px, 'half-up');
        const fee = replayFee(val, feesIn(pos.symbol).taker);
        totalFee = add(totalFee, fee);
        const brings = sub(profitAt(pos, px), fee);
        gone.push({ pos, part: pos.size, net: brings });
        return { market: pos.symbol, size: pos.size, brings };
      });
      if (closes.length === 0) problems.push({ field: 'account', words: 'There are no open positions at this minute.', weight: 'stops' });
      return { ...baseEmpty, effect: 'closes', fee: totalFee, closes, after: once(gone) };
    }

    if (draft.do === 'flip') {
      const pos = posByMarket.get(draft.market);
      const m = marketById.get(draft.market);
      if (!pos || !m) {
        problems.push({ field: 'market', words: `No open position in ${draft.market} at this minute.`, weight: 'stops' });
        return baseEmpty;
      }
      const px = pos.side === 'long' ? m.bid : m.ask;
      const sz = mul(pos.size, '2', 'floor');
      const val = mul(sz, px, 'half-up');
      const fee = replayFee(val, feesIn(draft.market).taker);
      return {
        ...baseEmpty,
        effect: 'turns',
        size: sz,
        value: val,
        price: px,
        fee,
        liquidation: { before: pos.liquidationPrice, after: null },
        after: once(
          [{ pos, part: pos.size, net: sub(profitAt(pos, px), fee) }],
          div(mul(pos.size, px, 'ceil'), String(pos.leverage), 'ceil'),
        ),
      };
    }

    if (draft.do === 'open') {
      const m = marketById.get(draft.market);
      if (!m) {
        problems.push({ field: 'market', words: `${draft.market} is not part of this replay.`, weight: 'stops' });
        return baseEmpty;
      }
      if (draft.when !== undefined) {
        problems.push({
          field: 'price',
          words: 'Trigger entries are not offered in a replay. Use a market or limit order.',
          weight: 'stops',
        });
      }
      if (draft.lasts && draft.lasts !== 'rests') {
        problems.push({
          field: 'price',
          words: 'Only standard resting limit orders are offered in a replay.',
          weight: 'stops',
        });
      }
      const pos = posByMarket.get(draft.market);
      const expectedMode = activeMarginMode(m, pos);
      if (draft.marginMode && draft.marginMode !== expectedMode) {
        problems.push({
          field: 'leverage',
          words: `This market runs in ${expectedMode} margin during this replay. Keep ${expectedMode} to open here.`,
          weight: 'stops',
        });
      }
      const lev = draft.leverage ?? (pos ? String(pos.leverage) : String(Math.min(10, m.maxLeverage)));
      const waits = rests(draft, draft.side, m);
      const px = waits && draft.price ? draft.price : draft.side === 'long' ? m.ask : m.bid;
      const { maker, taker } = feesIn(draft.market);
      const rate = waits ? maker : taker;
      const bps = add(rate.venue, rate.platform);
      const size = resolveSize({ draft, m, refPrice: px, lev, bps });
      if (!size || cmp(size, '0') <= 0) {
        problems.push({ field: 'size', words: 'Enter a size above zero.', weight: 'stops' });
        return baseEmpty;
      }
      const value = mul(size, px, 'half-up');
      const opposing = pos && pos.side !== draft.side;
      const effect: Preview['effect'] = !pos
        ? 'opens'
        : pos.side === draft.side
          ? 'adds'
          : cmp(size, pos.size) < 0
            ? 'shrinks'
            : cmp(size, pos.size) === 0
              ? 'closes'
              : 'turns';
      const closesAll = effect === 'closes';
      if (cmp(value, '10') < 0 && !draft.closesOnly && !closesAll) {
        problems.push({ field: 'size', words: 'Minimum order value is $10.', weight: 'stops' });
      }
      const openingSize = !opposing ? size : cmp(size, pos.size) > 0 ? sub(size, pos.size) : '0';
      const openingValue = mul(openingSize, px, 'ceil');
      const margin = cmp(openingSize, '0') > 0 ? div(openingValue, lev, 'ceil') : '0';
      const shrinks = opposing ? sub(size, openingSize) : '0';
      const fee = replayFee(value, rate);
      // What opens at one price closes at another, and always as a market order.
      const bothFees = (exit: Dec) => add(fee, replayFee(mul(size, exit, 'half-up'), taker));
      if (!draft.closesOnly && cmp(openingSize, '0') > 0 && cmp(add(margin, fee), scenario.free) > 0) {
        const lot = cmp(m.lotSize, '0') > 0 ? m.lotSize : '0.001';
        const fitsNotional = maxNotionalForFree({ budget: scenario.free, lev, bps });
        const fitsBase = cmp(px, '0') > 0 ? toStep(div(fitsNotional, px, 'floor'), lot, 'floor') : '0';
        const fits = add(mul(fitsBase, px, 'floor'), opposing ? mul(pos.size, px, 'floor') : '0');
        problems.push({
          field: 'size',
          words: `Needs ${usd(add(margin, fee))} free margin; ${usd(scenario.free)} is free at this minute.`,
          weight: 'stops',
          ...(cmp(fits, '0') > 0 ? { fits } : {}),
        });
      }
      if (pos && effect === 'adds' && draft.stop !== 'none') {
        if (liquidationFirst(pos, draft.stop))
          problems.push({ field: 'stop', words: 'The existing position would liquidate before this stop.', weight: 'stops' });
        problems.push({
          field: 'stop',
          words: `This stop covers only the new ${size} ${coinOf(m.coin)}. The existing ${pos.size} ${coinOf(m.coin)} keeps its own protection.`,
          weight: 'warns',
        });
      }
      const ifStop =
        draft.stop !== 'none'
          ? sub(
              draft.side === 'long' ? mul(size, sub(draft.stop, px), 'half-up') : mul(size, sub(px, draft.stop), 'half-up'),
              bothFees(draft.stop),
            )
          : null;
      const ifTarget =
        draft.target !== 'none'
          ? sub(
              draft.side === 'long' ? mul(size, sub(draft.target, px), 'half-up') : mul(size, sub(px, draft.target), 'half-up'),
              bothFees(draft.target),
            )
          : null;
      const own = { stop: draft.stop === 'none' ? null : draft.stop, target: draft.target === 'none' ? null : draft.target };
      return {
        ...baseEmpty,
        effect,
        size,
        value,
        margin,
        price: px,
        worst: px,
        fee,
        ifStop: effect === 'adds' ? null : ifStop,
        ifTarget: effect === 'adds' ? null : ifTarget,
        ...(effect === 'opens' && waits ? { ownAt: own } : effect === 'opens' || effect === 'turns' ? { exits: own } : {}),
        ...(pos && effect === 'adds'
          ? {
              ownIfStop: ifStop,
              ownIfTarget: ifTarget,
              ownAt: own,
              stops: {
                covers: add(closingTriggerCover(pos, 'stop'), draft.stop === 'none' ? '0' : size),
                of: add(pos.size, size),
              },
            }
          : {}),
        after: waits
          ? { ...beforeShort, free: max('0', sub(scenario.free, margin)), marginUsed: add(scenario.marginUsed, margin) }
          : opposing
            ? once([{ pos, part: shrinks, net: sub(div(mul(profitAt(pos, px), shrinks, 'half-up'), pos.size, 'half-up'), fee) }], margin)
            : {
                equity: sub(scenario.startEquity, fee),
                free: max('0', sub(scenario.free, add(margin, fee))),
                marginUsed: add(scenario.marginUsed, margin),
              },
      };
    }

    if (draft.do === 'leverage') {
      const m = marketById.get(draft.market);
      const lev = Number(draft.leverage);
      if (!m) {
        problems.push({ field: 'market', words: `${draft.market} is not part of this replay.`, weight: 'stops' });
      } else if (!Number.isFinite(lev) || lev < 1 || lev > m.maxLeverage) {
        problems.push({ field: 'leverage', words: `Leverage must be between 1× and ${m.maxLeverage}×.`, weight: 'stops' });
      }
      const pos = posByMarket.get(draft.market);
      if (pos && pos.marginMode !== draft.marginMode) {
        problems.push({ field: 'leverage', words: 'Cross and isolated margin can only be switched while flat.', weight: 'stops' });
      }
      return baseEmpty;
    }

    if (draft.do === 'margin') {
      const pos = posByMarket.get(draft.market);
      if (!pos || pos.marginMode !== 'isolated') {
        problems.push({ field: 'market', words: 'Only an isolated position can change its own margin.', weight: 'stops' });
        return baseEmpty;
      }
      const amt = draft.amount;
      const { keeps, removable } = isolatedLimits(pos);
      if (cmp(amt, '0') <= 0) problems.push({ field: 'size', words: 'Amount must be above zero.', weight: 'stops' });
      if (draft.change === 'add' && cmp(amt, scenario.free) > 0) {
        problems.push({ field: 'size', words: `Only ${usd(scenario.free)} is free to add at this minute.`, weight: 'stops' });
      }
      if (draft.change === 'take' && cmp(amt, removable) > 0) {
        problems.push({
          field: 'size',
          words: `At most ${usd(removable)} can be removed while keeping required margin at this minute.`,
          weight: 'stops',
        });
      }
      const newMargin = draft.change === 'add' ? add(pos.margin, amt) : max('0', sub(pos.margin, amt));
      const newFree = draft.change === 'add' ? max('0', sub(scenario.free, amt)) : add(scenario.free, amt);
      return {
        ...baseEmpty,
        size: amt,
        value: amt,
        ownMargin: {
          asset: 'USDC',
          most: draft.change === 'add' ? scenario.free : removable,
          keeps,
          before: { margin: pos.margin, free: scenario.free },
          after: problems.length === 0 ? { margin: newMargin, free: newFree } : null,
        },
        after: { equity: scenario.startEquity, free: newFree, marginUsed: scenario.marginUsed },
      };
    }

    if (draft.do === 'ladder') {
      problems.push({
        field: 'market',
        words: 'Ladder orders are not supported in a replay. Choose a single order, stop, or close.',
        weight: 'stops',
      });
      return baseEmpty;
    }

    if (draft.do === 'cancel') {
      if (scenario.orders.length === 0)
        problems.push({ field: 'market', words: 'There are no resting orders to cancel.', weight: 'stops' });
      return baseEmpty;
    }

    return baseEmpty;
  }

  let reviewSeq = 0;
  const sealedDecisions = new WeakMap<Reviewed, ReplayDecision>();

  function summaryFor(draft: Draft, p: Preview): string {
    if (draft.do === 'protect') return `Update ${draft.market.replace(/-PERP$/, '')} protection and run both 10-minute futures.`;
    if (draft.do === 'close')
      return `Close ${cmp(draft.share, '1') >= 0 ? 'all' : `${mul(draft.share, '100', 'half-up')}%`} of ${draft.market.replace(/-PERP$/, '')} and run both 10-minute futures.`;
    if (draft.do === 'close all') return 'Close all positions and run both 10-minute futures.';
    if (draft.do === 'flip') return `Reverse ${draft.market.replace(/-PERP$/, '')} and run both 10-minute futures.`;
    if (draft.do === 'open')
      return `${draft.side === 'long' ? 'Buy' : 'Sell'} ${p.size ?? ''} ${draft.market.replace(/-PERP$/, '')} and run both 10-minute futures.`;
    if (draft.do === 'margin')
      return `${draft.change === 'add' ? 'Add' : 'Remove'} $${draft.amount} margin on ${draft.market.replace(/-PERP$/, '')} and run both futures.`;
    if (draft.do === 'leverage')
      return `Set ${draft.market.replace(/-PERP$/, '')} to ${draft.leverage}× ${draft.marginMode} and run both futures.`;
    return 'Run both 10-minute futures with this decision.';
  }

  function whatIf(prices: Readonly<Record<MarketId, Dec>>): WhatIf {
    let equityDelta = '0';
    let freeDelta = '0';
    let openProfit = '0';
    let anyLiquidated = false;

    const posOut = scenario.positions.map((pos) => {
      const px = prices[pos.symbol] ?? pos.markPrice;
      const liq = pos.liquidationPrice;
      const hitLiq = liq !== null && (pos.side === 'long' ? cmp(px, liq) <= 0 : cmp(px, liq) >= 0);
      const rawPnlAt = profitAt(pos, px);

      if (hitLiq) {
        anyLiquidated = true;
        const capLoss = pos.marginMode === 'isolated' ? sub('0', pos.margin) : rawPnlAt;
        const effectivePnl = pos.marginMode === 'isolated' && cmp(rawPnlAt, capLoss) < 0 ? capLoss : rawPnlAt;
        const posDelta = sub(effectivePnl, pos.unrealisedPnl);
        equityDelta = add(equityDelta, posDelta);
        if (pos.marginMode === 'cross') freeDelta = add(freeDelta, posDelta);
        return { market: pos.symbol, profit: effectivePnl, ends: 'liquidation' as const, price: liq };
      }

      const posDelta = sub(rawPnlAt, pos.unrealisedPnl);
      equityDelta = add(equityDelta, posDelta);
      if (pos.marginMode === 'cross') freeDelta = add(freeDelta, posDelta);
      openProfit = add(openProfit, rawPnlAt);
      return { market: pos.symbol, profit: rawPnlAt, ends: null, price: px };
    });

    const nextEquity = max('0', add(scenario.startEquity, equityDelta));
    const nextFree = max('0', add(scenario.free, freeDelta));
    return {
      equity: nextEquity,
      change: sub(nextEquity, scenario.startEquity),
      ...(anyLiquidated ? { unsure: true } : {}),
      openProfit,
      free: nextFree,
      positions: posOut,
    };
  }

  const replayDeskBoxes: unknown = (() => {
    const box = (kind: string, chosen?: unknown) => ({ kind, link: 1, market: null, chosen });
    const fullBoxes = {
      strip1: box('strip'),
      chart1: box('chart', { step: '1m' }),
      book1: box('book'),
      trades1: box('trades'),
      ticket1: box('ticket'),
      watchlist1: box('watchlist'),
      account1: box('account'),
      positions1: box('positions'),
      orders1: box('orders'),
      history1: box('history'),
      funding1: box('funding'),
    };
    const wideTree = {
      dir: 'row',
      sizes: [1140, 290],
      parts: [
        {
          dir: 'col',
          sizes: [1000, 230],
          parts: [
            {
              dir: 'row',
              sizes: [224, 1000],
              parts: [
                {
                  dir: 'col',
                  sizes: [183, 1000],
                  parts: [
                    { g: 'account', tabs: ['account1'], on: 'account1' },
                    { g: 'watch', tabs: ['watchlist1'], on: 'watchlist1' },
                  ],
                },
                {
                  dir: 'col',
                  sizes: [46, 1000],
                  parts: [
                    { g: 'strip', tabs: ['strip1'], on: 'strip1' },
                    { g: 'chart', tabs: ['chart1'], on: 'chart1' },
                  ],
                },
              ],
            },
            { g: 'foot', tabs: ['positions1', 'orders1', 'history1', 'funding1', 'book1', 'trades1'], on: 'positions1' },
          ],
        },
        { g: 'ticket', tabs: ['ticket1'], on: 'ticket1' },
      ],
    };
    const halfTree = {
      dir: 'row',
      sizes: [700, 264],
      parts: [
        {
          dir: 'col',
          sizes: [1000, 210],
          parts: [
            {
              dir: 'col',
              sizes: [46, 1000],
              parts: [
                { g: 'strip', tabs: ['strip1'], on: 'strip1' },
                { g: 'chart', tabs: ['chart1'], on: 'chart1' },
              ],
            },
            { g: 'foot', tabs: ['positions1', 'orders1', 'watchlist1', 'account1', 'book1', 'trades1'], on: 'positions1' },
          ],
        },
        { g: 'ticket', tabs: ['ticket1'], on: 'ticket1' },
      ],
    };
    const wideDesk = { tree: wideTree, boxes: fullBoxes };
    const halfDesk = { tree: halfTree, boxes: fullBoxes };
    return {
      v: 2,
      on: 'trading',
      all: [
        {
          id: 'trading',
          name: 'Trading',
          made: 'trading',
          at: { half: halfDesk, laptop: wideDesk, wide: wideDesk, ultra: wideDesk },
        },
      ],
      gone: [],
      links: {},
    };
  })();

  const keptStores = new Map<string, Live<unknown> & { set(next: unknown): void }>();
  function kept<T>(name: string, first: T): Live<T> & { set(next: T): void } {
    const existing = keptStores.get(name);
    if (existing) return existing as Live<T> & { set(next: T): void };
    let initial = first;
    // Open ten-minute replay charts on 1-minute candles with full chart width instead of the desk's 1-hour default.
    if (name === 'desk:boxes' && first === null) {
      initial = (boxes ?? replayDeskBoxes) as T;
    } else if (name.startsWith('desk:chart:') && typeof first === 'object' && first !== null && 'step' in first) {
      initial = { ...(first as Record<string, unknown>), step: '1m' } as T;
    }
    let snap: Known<T> = { is: 'known', value: initial, at };
    const listeners = new Set<() => void>();
    const store: Live<T> & { set(next: T): void } = {
      read: () => snap,
      watch: (cb) => {
        listeners.add(cb);
        return () => listeners.delete(cb);
      },
      set: (next) => {
        snap = { is: 'known', value: next, at: Date.now() };
        for (const cb of listeners) cb();
      },
    };
    keptStores.set(name, store as Live<unknown> & { set(next: unknown): void });
    return store;
  }

  const fallbackQuote = fresh<Quote>(
    quotesRecord[scenario.primaryMarket] ?? {
      mark: '0',
      last: null,
      index: null,
      bid: null,
      ask: null,
      change24h: null,
      high24h: null,
      low24h: null,
      volume24h: null,
      openInterest: null,
      funding: null,
    },
  );
  const emptyWorth = still<readonly []>([], at);
  const unknownChangeSnap: Known<ReturnType<ReturnType<Plug['change']>['read']> extends Known<infer U> ? U : never> = {
    is: 'unknown',
    why: '24-hour account change is not shown for this historical minute.',
  };
  const unknownChange: ReturnType<Plug['change']> = {
    read: () => unknownChangeSnap,
    watch: () => () => undefined,
  };

  return {
    mode: 'practice',
    replayAt: scenario.startMs,
    replayUntil: scenario.endMs,
    who: fresh(who),
    markets: fresh(markets),
    quotes: fresh(quotesRecord),
    quote(market: MarketId) {
      return quoteLives.get(market) ?? fallbackQuote;
    },
    book() {
      return unknownBook;
    },
    prints() {
      return unknownPrints;
    },
    candles(market: MarketId, step: Step) {
      const key = `${market}:${step}`;
      const cached = candleCache.get(key);
      if (cached) return cached;
      const rows = toChartCandles(leadByMarket.get(market) ?? [], scenario.startMs, step);
      const live = { ...still(rows, at), older: async () => false };
      candleCache.set(key, live);
      return live;
    },
    account: fresh(account),
    worth: () => emptyWorth,
    change: () => unknownChange,
    holdings: fresh(holdings),
    positions: fresh(positions),
    orders: fresh(orders),
    fills: still<readonly Fill[]>([], at),
    events: still([], at),
    dangers: still(dangers, at),
    holds: still([], at),
    watchlist,
    kept,
    preview,
    whatIf,
    say: () => ({ draft: null, parts: [], problems: [], next: [] }),
    async review(draft: Draft): Promise<Reviewed | Refused> {
      const p = preview(draft);
      const blocking = p.problems.find((each) => each.weight === 'stops');
      if (blocking) return { refused: 'replay.invalid', words: blocking.words };
      const decision = draftToDecision(draft, p, scenario);
      if (decision && 'error' in decision) return { refused: 'replay.unsupported', words: decision.error };
      if (decision && (decision.kind === 'protect' || decision.kind === 'close' || decision.kind === 'open')) {
        const m = marketById.get(decision.symbol);
        if (!m) return { refused: 'replay.invalid', words: 'This market is unavailable.' };
        for (const price of [decision.stopPrice, decision.targetPrice, 'price' in decision ? decision.price : null]) {
          if (price == null) continue;
          const step = replayStep(m, price);
          const accepted = toStep(price, step, 'half-up');
          if (cmp(price, accepted) !== 0)
            return { refused: 'replay.invalid', words: `Use a valid price such as ${showPrice(accepted, step)} and review again.` };
        }
      }
      const rev = {
        id: `replay-rev-${++reviewSeq}`,
        draft,
        preview: p,
        words: says
          ? says(draft, p)
          : summaryFor(draft, p) +
            (decision && (decision.kind === 'protect' || decision.kind === 'open') && decision.stopPrice
              ? ' Stops fill at the trigger within a modeled minute or at the opening quote after a gap.'
              : '') +
            ' Simulated fills assume unlimited depth at the bid or ask. Actual slippage is unknown.',
        until: Date.now() + 120_000,
      } as Reviewed;
      sealedDecisions.set(rev, decision);
      return rev;
    },
    async send(reviewed: Reviewed, underway): Promise<Outcome> {
      const decision = sealedDecisions.get(reviewed);
      if (decision === undefined) {
        return { result: 'refused', code: 'replay.unsealed', words: 'Review this decision again before running.' };
      }
      sealedDecisions.delete(reviewed);
      underway?.left();
      const res = await onDecision(decision);
      if (!res.ok) {
        return { result: 'refused', code: 'replay.failed', words: res.words };
      }
      return {
        result: 'accepted',
        filled: reviewed.preview.size ?? '0',
        price: reviewed.preview.price,
        orders: [reviewed.id],
        protected: true,
      };
    },
  };
}
