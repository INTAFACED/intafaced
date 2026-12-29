import { abs, add, div, formatAmount, min, mul, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { MarketReaderError } from '@intafaced/market-reader';
import type { RealFill } from '@intafaced/address-reader';
import type {
  ReplayCandle,
  ReplayEvent,
  ReplayMarketCandles,
  ReplayPlatformFees,
  ReplayTradeScope,
  UserVenueFill,
  VenueMarginMode,
} from '@intafaced/venue-contracts';
import { hourOf, HOUR_MS, type PlacedOrder } from '../account.js';
import { orderKey } from '../change.js';
import { coinOf } from '../coins.js';
import type { RealHistory } from '../engine.js';
import { firstSetting, practiceMarket, symbolOf, type ListedCoin } from '../market.js';
import {
  activeCoinsInWindow,
  buildTradeCandidates,
  CANDLE_REACH_MS,
  exhaustiveActiveSpan,
  formatReadyUtc,
  formatUtcMoment,
  nameOf,
  parseValidCandles,
  rankLosingFills,
  rankPortfolioDrops,
  resolveTradeScope,
  worstWindowWithMin,
  type BuiltAddressScenario,
  type CandidateWindow,
  type SearchInterval,
  type Tape,
  type TradeScopeBounds,
} from './from-address.js';
import {
  buildStepsFromCandles,
  downToStep,
  MINUTE_MS,
  TEN_MINUTES_MS,
  type ReplayFundingRate,
  type ReplayInitialOrder,
  type ReplayInitialPosition,
} from './types.js';

export interface PracticeReplayPosition {
  readonly size: Amount;
  readonly cost: Amount;
  readonly margin: Amount;
}

export interface PracticeReplayPoint {
  readonly atMs: number;
  readonly value: Amount;
  readonly pnl: Amount;
}

export interface PracticeReplaySnapshot {
  readonly accountStartMs: number;
  readonly isCopy: boolean;
  readonly fills: readonly UserVenueFill[];
  readonly orders?: readonly PlacedOrder[];
  readonly liqFillIds: ReadonlySet<string>;
  readonly positions: ReadonlyMap<string, PracticeReplayPosition>;
  readonly settings: ReadonlyMap<string, { readonly x: number; readonly mode: VenueMarginMode }>;
  readonly volume14d: Amount;
  /** What our own part of the fee is on the next order of this account. */
  readonly platformFees?: ReplayPlatformFees;
  readonly points: readonly PracticeReplayPoint[];
  readonly bookedBefore: (beforeMs: number) => Amount;
  /** What a position on its own margin held right before that moment, with the size it had. Null: it wasn't written down then. */
  readonly ownMarginBefore: (symbol: string, beforeMs: number) => { readonly size: Amount; readonly margin: Amount } | null;
}

const LEAD_MINUTES = 60;
const MAX_MARKETS = 24;
const MAX_CANDIDATE_SPAN_MS = 4 * HOUR_MS;
const MAX_CANDIDATES = 6;
const MIN_PLAY_LOSS_USDC = parseAmount('0.01');
const MILLIONTH = parseAmount('0.000001');

const cutTo = (a: Amount, step: Amount): Amount => (a / step) * step;
const floorMinute = (ms: number): number => Math.floor(ms / MINUTE_MS) * MINUTE_MS;
const ceilMinute = (ms: number): number => Math.ceil(ms / MINUTE_MS) * MINUTE_MS;
const signed = (f: RealFill): Amount => (f.side === 'buy' ? f.size : -f.size);
const perpCoinOf = (symbol: string): string => (symbol.endsWith('-PERP') ? symbol.slice(0, -5) : symbol);

const CANCELLED: BuiltAddressScenario = { ok: false, failure: 'no_answer', words: 'Lookup was cancelled.', cancelled: true };

const isCancelledError = (_error: unknown, signal?: AbortSignal): boolean => signal?.aborted === true;

export type PracticeEligibility =
  | {
      readonly ok: true;
      readonly baseFrom: number;
      readonly maxEndMs: number;
      readonly perpFills: readonly UserVenueFill[];
      readonly tradeBounds: TradeScopeBounds | null;
    }
  | { readonly ok: false; readonly outcome: Extract<BuiltAddressScenario, { readonly ok: false }> };

/**
 * Synchronous check of whether a practice account has enough local history for a ten-minute replay.
 * When `trade` is supplied, validates strictly against that trade's [openedAt, closedAt] window (never falling back silently).
 * When there is too little history, answers in one plain sentence saying from when it works (zero upstream calls).
 */
export function checkPracticeEligibility(snapshot: PracticeReplaySnapshot, nowMs: number, trade?: ReplayTradeScope): PracticeEligibility {
  const perpFills = snapshot.fills.filter((f) => coinOf(f.symbol) === null);
  const openPerpSymbols = [...snapshot.positions.keys()].filter((sym) => coinOf(sym) === null);
  if (perpFills.length === 0 && openPerpSymbols.length === 0) {
    return {
      ok: false,
      outcome: {
        ok: false,
        failure: 'nothing_there',
        words: trade
          ? 'That trade is not in your play account history.'
          : 'Place a perpetual trade and hold it for ten complete minutes to replay your own play account.',
      },
    };
  }

  const maxEndMs = floorMinute(nowMs);
  const reachStartMs = maxEndMs - CANDLE_REACH_MS;

  if (trade) {
    const copyMinStart = snapshot.isCopy ? floorMinute(snapshot.accountStartMs) + MINUTE_MS : undefined;
    const resolved = resolveTradeScope({
      trade,
      nowMs,
      ...(copyMinStart !== undefined ? { minStartMs: copyMinStart } : {}),
    });
    if (!resolved.ok) return resolved;
    const { bounds } = resolved;
    const hasSymbol =
      perpFills.some((f) => f.symbol === bounds.tradeSymbol || perpCoinOf(f.symbol) === bounds.tradeCoin) ||
      openPerpSymbols.some((sym) => sym === bounds.tradeSymbol || perpCoinOf(sym) === bounds.tradeCoin);
    if (!hasSymbol) {
      return {
        ok: false,
        outcome: {
          ok: false,
          failure: 'no_window',
          words: `No ${nameOf(bounds.tradeCoin)} trade was found in your play account history for that time.`,
        },
      };
    }
    return { ok: true, baseFrom: bounds.searchStartFrom, maxEndMs, perpFills, tradeBounds: bounds };
  }

  const firstFillMs = perpFills[0]?.filledAt.getTime();
  const firstHeldMs = snapshot.isCopy
    ? Math.min(snapshot.accountStartMs, firstFillMs ?? Number.POSITIVE_INFINITY)
    : (firstFillMs ?? snapshot.accountStartMs);
  const firstEligibleStartMs = floorMinute(firstHeldMs) + MINUTE_MS;
  const readyAtMs = firstEligibleStartMs + TEN_MINUTES_MS;
  if (readyAtMs > maxEndMs) {
    return {
      ok: false,
      outcome: {
        ok: false,
        failure: 'no_window',
        words: `Your play account needs ten complete minutes with an open position and will work from ${formatReadyUtc(readyAtMs, nowMs)}.`,
      },
    };
  }

  if (openPerpSymbols.length === 0) {
    const lastFillMs = perpFills.at(-1)?.filledAt.getTime() ?? 0;
    if (lastFillMs < reachStartMs) {
      return {
        ok: false,
        outcome: {
          ok: false,
          failure: 'too_old',
          words: 'Your last play trades are older than three days; open a new position and hold it for ten minutes to replay from then.',
        },
      };
    }
  }

  const baseFrom = Math.max(firstEligibleStartMs, reachStartMs);
  return { ok: true, baseFrom, maxEndMs, perpFills, tradeBounds: null };
}

function toRealFills(
  perpFills: readonly UserVenueFill[],
  positions: ReadonlyMap<string, PracticeReplayPosition>,
  liqFillIds: ReadonlySet<string>,
): readonly RealFill[] {
  const bySymbol = new Map<string, UserVenueFill[]>();
  for (const f of perpFills) {
    const list = bySymbol.get(f.symbol);
    if (list) list.push(f);
    else bySymbol.set(f.symbol, [f]);
  }
  const out: RealFill[] = [];
  for (const [symbol, list] of bySymbol) {
    let running = positions.get(symbol)?.size ?? ZERO;
    const befores: Amount[] = Array.from({ length: list.length }, () => ZERO);
    for (let i = list.length - 1; i >= 0; i -= 1) {
      const f = list[i];
      if (!f) continue;
      const delta = f.side === 'buy' ? f.amount : -f.amount;
      const before = f.positionBefore ?? sub(running, delta);
      befores[i] = before;
      running = before;
    }
    const coin = perpCoinOf(symbol);
    for (let i = 0; i < list.length; i += 1) {
      const f = list[i];
      if (!f) continue;
      out.push({
        id: f.fillId,
        orderId: f.venueOrderId ?? f.venueClientOrderId ?? f.fillId,
        coin,
        side: f.side,
        size: f.amount,
        price: f.price,
        taker: f.role === 'taker',
        fee: add(f.venueFee, f.builderFee),
        feeCoin: f.feeAsset,
        made: f.settledPnl ?? f.realisedPnl,
        before: befores[i] ?? ZERO,
        atMs: f.filledAt.getTime(),
        liquidates: f.origin === 'liquidation' || liqFillIds.has(f.fillId),
      });
    }
  }
  return out.sort((a, b) => a.atMs - b.atMs);
}

function reconstructPracticePositionAtT0(args: {
  readonly coin: string;
  readonly t0Ms: number;
  readonly fills: readonly RealFill[];
  readonly currentPos: PracticeReplayPosition | null;
  readonly isCopy: boolean;
}): { readonly size: Amount; readonly cost: Amount; readonly entryEstimated: boolean; readonly hasAfterFills: boolean } | null {
  const { coin, t0Ms, fills, currentPos, isCopy } = args;
  const coinFills = fills.filter((f) => f.coin === coin);
  const firstAtOrAfter = coinFills.find((f) => f.atMs >= t0Ms);
  const hasAfterFills = firstAtOrAfter !== undefined;

  let sizeAtT0: Amount;
  if (firstAtOrAfter) {
    sizeAtT0 = firstAtOrAfter.before;
  } else if (currentPos && currentPos.size !== ZERO) {
    sizeAtT0 = currentPos.size;
  } else {
    const lastBefore = coinFills.at(-1);
    if (!lastBefore) return null;
    sizeAtT0 = add(lastBefore.before, signed(lastBefore));
  }
  if (sizeAtT0 === ZERO) return null;

  // Walk fills strictly before T0 matching PracticeEngine.bookFill's exact cost rule.
  let trackedSize = ZERO;
  let trackedCost = ZERO;
  let openedCleanly = !isCopy;
  for (const f of coinFills) {
    if (f.atMs >= t0Ms) break;
    const after = add(f.before, signed(f));
    if (f.before === ZERO || (after !== ZERO && after > ZERO !== f.before > ZERO)) {
      trackedSize = after;
      trackedCost = mul(after, f.price);
      openedCleanly = true;
      continue;
    }
    if (!openedCleanly) continue;
    if (trackedSize !== f.before) {
      openedCleanly = false;
      continue;
    }
    const bought = f.side === 'buy';
    const held = abs(trackedSize);
    const closes = trackedSize !== ZERO && trackedSize > ZERO !== bought ? min(held, f.size) : ZERO;
    const opens = sub(f.size, closes);
    if (closes > ZERO) {
      const remaining = sub(held, closes);
      trackedCost = remaining === ZERO ? ZERO : cutTo((trackedCost * remaining) / held, MILLIONTH);
      trackedSize = trackedSize > ZERO ? sub(trackedSize, closes) : add(trackedSize, closes);
    }
    if (opens > ZERO) {
      const val = mul(opens, f.price);
      trackedSize = bought ? add(trackedSize, opens) : sub(trackedSize, opens);
      trackedCost = bought ? add(trackedCost, val) : sub(trackedCost, val);
    }
  }

  if (openedCleanly && trackedSize === sizeAtT0) {
    return { size: sizeAtT0, cost: trackedCost, entryEstimated: false, hasAfterFills };
  }

  // Inherited copy position without a clean open in local fills: use current exact cost if untouched since T0,
  // or back out post-T0 additions against the first reduction / current position.
  if (!hasAfterFills && currentPos && currentPos.size === sizeAtT0) {
    return { size: sizeAtT0, cost: currentPos.cost, entryEstimated: false, hasAfterFills: false };
  }
  let size = sizeAtT0;
  let addedCost = ZERO;
  for (const f of coinFills) {
    if (f.atMs < t0Ms) continue;
    if (f.before !== size || f.size <= ZERO) return null;
    if ((f.side === 'buy') === size > ZERO) {
      const delta = signed(f);
      addedCost = add(addedCost, mul(delta, f.price, 'half-up'));
      size = add(size, delta);
      continue;
    }
    if (f.made === null) return null;
    const closed = min(abs(size), f.size);
    const movement = div(f.made, closed, 'half-up');
    const entry = size > ZERO ? sub(f.price, movement) : add(f.price, movement);
    const cost = sub(mul(size, entry, 'half-up'), addedCost);
    if (cost === ZERO || cost > ZERO !== sizeAtT0 > ZERO) return null;
    return { size: sizeAtT0, cost, entryEstimated: true, hasAfterFills };
  }
  if (currentPos && currentPos.size === size) {
    const cost = sub(currentPos.cost, addedCost);
    if (cost === ZERO || cost > ZERO !== sizeAtT0 > ZERO) return null;
    return { size: sizeAtT0, cost, entryEstimated: addedCost !== ZERO, hasAfterFills };
  }
  return null;
}

/**
 * Reconstructs every waiting stop, target, and resting limit order that stood on a play account at `startMs` (`T0`).
 * Uses `endedAt` when present, and also recovers legacy rows saved before `endedAt` existed when their exit reason
 * (`position_closed`, `linked`, or post-`T0` fill) proves they stood at `T0`. Never invents orders with unknown cancel times.
 */
function reconstructOrdersAtT0(args: {
  readonly orders: readonly PlacedOrder[];
  readonly fills: readonly UserVenueFill[];
  readonly realFills: readonly RealFill[];
  readonly positionsAtT0: ReadonlyMap<string, ReplayInitialPosition>;
  readonly validSymbols: ReadonlySet<string>;
  readonly startMs: number;
}): {
  readonly initialOrders: readonly ReplayInitialOrder[];
  readonly unknownLegacyOrders: number;
  readonly legacyUnrecordedMoves: boolean;
} {
  const { orders, fills, realFills, positionsAtT0, validSymbols, startMs } = args;
  if (orders.length === 0) return { initialOrders: [], unknownLegacyOrders: 0, legacyUnrecordedMoves: false };

  const orderByKey = new Map<string, PlacedOrder>();
  for (const o of orders) orderByKey.set(orderKey(o).toLowerCase(), o);

  const fillsByCloid = new Map<string, UserVenueFill[]>();
  const fillsByOid = new Map<string, UserVenueFill[]>();
  for (const f of fills) {
    if (f.venueClientOrderId) {
      const k = f.venueClientOrderId.toLowerCase();
      const list = fillsByCloid.get(k);
      if (list) list.push(f);
      else fillsByCloid.set(k, [f]);
    }
    if (f.venueOrderId) {
      const list = fillsByOid.get(f.venueOrderId);
      if (list) list.push(f);
      else fillsByOid.set(f.venueOrderId, [f]);
    }
  }

  const fillsOf = (o: PlacedOrder): readonly UserVenueFill[] => {
    const cloid = o.order.venueClientOrderId?.toLowerCase();
    if (cloid) {
      const byCloid = fillsByCloid.get(cloid);
      if (byCloid) return byCloid;
    }
    return (o.order.venueOrderId ? fillsByOid.get(o.order.venueOrderId) : undefined) ?? [];
  };

  const completedAtMs = (o: PlacedOrder): number | null => {
    if (o.endedAt !== undefined) return o.endedAt.getTime();
    if (o.order.status !== 'filled') return null;
    const list = fillsOf(o);
    let last = o.placedAt.getTime();
    for (const f of list) last = Math.max(last, f.filledAt.getTime());
    return last;
  };

  const stayedOpenSameSide = (symbol: string, fromMs: number, posSizeAtT0: Amount): boolean => {
    const coin = perpCoinOf(symbol);
    const sameSign = (v: Amount): boolean => v !== ZERO && v > ZERO === posSizeAtT0 > ZERO;
    const between = realFills.filter((f) => f.coin === coin && f.atMs >= fromMs && f.atMs < startMs);
    if (between.length === 0) return true;
    for (const f of between) {
      const after = add(f.before, signed(f));
      if (!sameSign(after)) return false;
      // An opening fill in the same tick as an attached stop transitions 0 -> open; strictly later fills must stay open before and after.
      if (f.atMs > fromMs && !sameSign(f.before)) return false;
      if (f.atMs === fromMs && f.before !== ZERO && !sameSign(f.before)) return false;
    }
    return true;
  };

  const positionReducedIn = (symbol: string, untilMs: number, posSizeAtT0: Amount): boolean => {
    const coin = perpCoinOf(symbol);
    const closingSide: 'buy' | 'sell' = posSizeAtT0 > ZERO ? 'sell' : 'buy';
    return realFills.some((f) => f.coin === coin && f.atMs >= startMs && f.atMs < untilMs && f.side === closingSide);
  };

  const initialOrders: ReplayInitialOrder[] = [];
  const seededIdByKey = new Map<string, string>();
  const deferredChildren: PlacedOrder[] = [];
  let unknownLegacyOrders = 0;
  let legacyUnrecordedMoves = false;

  const resolveAmountAtT0 = (
    o: PlacedOrder,
    kind: ReplayInitialOrder['kind'],
    posAtT0: ReplayInitialPosition | undefined,
  ): Amount | null => {
    const { order } = o;
    if (o.amountHistory && o.amountHistory.length > 0) {
      let rev = o.amountHistory[0];
      for (const item of o.amountHistory) {
        if (item.atMs < startMs) rev = item;
      }
      return rev ? rev.amount : null;
    }
    if (o.endedAt === undefined) {
      // Legacy row saved before `amountHistory`: if a triggered stop/target or reduce-only limit saw a post-T0 reduction before firing/ending,
      // `order.amount` may have been shrunk to the smaller post-reduction size; refuse to guess and disclose honestly.
      const trigMs = order.trigger?.triggeredAt?.getTime() ?? null;
      const firedAfterReduction =
        (kind === 'stop' || kind === 'target') &&
        trigMs !== null &&
        posAtT0 !== undefined &&
        positionReducedIn(order.symbol, trigMs, posAtT0.size);
      const limitAfterReduction =
        kind === 'limit' &&
        order.reduceOnly &&
        posAtT0 !== undefined &&
        positionReducedIn(order.symbol, Number.POSITIVE_INFINITY, posAtT0.size);
      if (firedAfterReduction || limitAfterReduction) return null;
    }
    return order.amount;
  };

  const resolveTriggerAtT0 = (
    o: PlacedOrder,
    kind: ReplayInitialOrder['kind'],
  ): { readonly ok: true; readonly triggerPrice: Amount | null; readonly price: Amount } | { readonly ok: false } => {
    const { order } = o;
    if (kind === 'limit') return { ok: true, triggerPrice: null, price: order.price };
    if (o.triggerHistory && o.triggerHistory.length > 0) {
      let rev = o.triggerHistory[0];
      for (const item of o.triggerHistory) {
        if (item.atMs < startMs) rev = item;
      }
      if (!rev) return { ok: false };
      return { ok: true, triggerPrice: rev.triggerPrice, price: rev.price };
    }
    if (!order.trigger) return { ok: false };
    // Any trigger order without `triggerHistory` predates move tracking (open or closed).
    legacyUnrecordedMoves = true;
    return { ok: true, triggerPrice: order.trigger.price, price: order.price };
  };

  for (const o of orders) {
    const { order } = o;
    if (!validSymbols.has(order.symbol)) continue;
    if (o.placedAt.getTime() >= startMs) continue;

    const rawKind: ReplayInitialOrder['kind'] | null =
      order.trigger?.role === 'stop_loss'
        ? 'stop'
        : order.trigger?.role === 'take_profit'
          ? 'target'
          : !order.trigger && order.type === 'limit' && order.timeInForce !== 'IOC'
            ? 'limit'
            : null;
    if (rawKind === null) continue;
    // Non-trigger rejections never rested; trigger rejections can stand at T0 and fail only when triggered later.
    if (order.status === 'rejected' && rawKind === 'limit') continue;

    let armedAtMs = o.placedAt.getTime();
    if (o.parent !== null) {
      const parentOrd = orderByKey.get(o.parent.cloid.toLowerCase());
      if (!parentOrd) continue;
      const parentDoneMs = parentOrd.order.status === 'filled' ? completedAtMs(parentOrd) : null;
      if (parentDoneMs === null || parentDoneMs >= startMs) {
        // Parent had not finished filling before T0: evaluate in pass 2 if that parent itself is seeded resting at T0.
        deferredChildren.push(o);
        continue;
      }
      armedAtMs = Math.max(armedAtMs, parentDoneMs);
    }

    const trigAt = order.trigger?.triggeredAt;
    const triggeredBeforeT0 = trigAt !== null && trigAt !== undefined && trigAt.getTime() < startMs;
    if (triggeredBeforeT0 && order.type !== 'limit') continue;
    // A trigger-limit order that already triggered before T0 rests on the book as an ordinary limit order if unfilled.
    const kind: ReplayInitialOrder['kind'] = triggeredBeforeT0 && order.type === 'limit' ? 'limit' : rawKind;

    const posAtT0 = positionsAtT0.get(order.symbol);
    if (order.reduceOnly) {
      if (!posAtT0 || posAtT0.size === ZERO) continue;
      const expectedSide: 'buy' | 'sell' = posAtT0.size > ZERO ? 'sell' : 'buy';
      if (order.side !== expectedSide) continue;
    }

    let stoodAtT0 = false;
    if (order.status === 'open' || order.status === 'partially_filled') {
      stoodAtT0 = true;
    } else if (o.endedAt !== undefined) {
      stoodAtT0 = o.endedAt.getTime() >= startMs;
    } else if (order.status === 'filled') {
      stoodAtT0 = true;
    } else if (order.status === 'rejected') {
      // Legacy trigger failure without `endedAt`: only certain if triggeredAt >= startMs; otherwise disclose and omit.
      if (order.trigger?.triggeredAt && order.trigger.triggeredAt.getTime() >= startMs) {
        stoodAtT0 = true;
      } else {
        const relevant = order.reduceOnly
          ? posAtT0 !== undefined && stayedOpenSameSide(order.symbol, armedAtMs, posAtT0.size)
          : startMs - armedAtMs <= 24 * HOUR_MS;
        if (relevant) unknownLegacyOrders += 1;
        stoodAtT0 = false;
      }
    } else if (order.status === 'canceled') {
      const reason = order.cancelReason;
      if (reason === 'entry_ended' || reason === 'self_trade') {
        stoodAtT0 = false;
      } else if (reason === 'position_closed') {
        stoodAtT0 = posAtT0 !== undefined && stayedOpenSameSide(order.symbol, armedAtMs, posAtT0.size);
      } else if (reason === 'linked' && o.parent !== null) {
        const parentCloid = o.parent.cloid.toLowerCase();
        const myKey = orderKey(o).toLowerCase();
        const sibFilledAtOrAfter = orders.some((sib) => {
          if (sib.parent?.cloid.toLowerCase() !== parentCloid || orderKey(sib).toLowerCase() === myKey) return false;
          if (sib.order.status !== 'filled') return false;
          const done = completedAtMs(sib);
          return done !== null && done >= startMs;
        });
        stoodAtT0 = sibFilledAtOrAfter && posAtT0 !== undefined && stayedOpenSameSide(order.symbol, armedAtMs, posAtT0.size);
      } else {
        // Legacy manual cancel (`null`), `reduce_only`, `margin`, or `scheduled_cancel` without `endedAt`: do not guess.
        const relevant = order.reduceOnly
          ? posAtT0 !== undefined && stayedOpenSameSide(order.symbol, armedAtMs, posAtT0.size)
          : startMs - armedAtMs <= 24 * HOUR_MS;
        if (relevant) unknownLegacyOrders += 1;
        stoodAtT0 = false;
      }
    }
    if (!stoodAtT0) continue;

    const amountAtT0 = resolveAmountAtT0(o, kind, posAtT0);
    if (amountAtT0 === null) {
      unknownLegacyOrders += 1;
      continue;
    }

    const filledBeforeT0 = fillsOf(o)
      .filter((f) => f.filledAt.getTime() < startMs)
      .reduce((sum, f) => add(sum, f.amount), ZERO);
    const remainingAtT0 = sub(amountAtT0, filledBeforeT0);
    if (remainingAtT0 <= ZERO) continue;

    const trig = resolveTriggerAtT0(o, kind);
    if (!trig.ok) continue;

    const size = order.reduceOnly && posAtT0 ? min(remainingAtT0, abs(posAtT0.size)) : remainingAtT0;
    if (size <= ZERO) continue;

    const id = order.venueClientOrderId ?? order.venueOrderId ?? `ord-${o.seq}`;
    const orderType: 'limit' | 'market' = order.type === 'limit' ? 'limit' : 'market';
    seededIdByKey.set(orderKey(o).toLowerCase(), id);
    initialOrders.push({
      id,
      symbol: order.symbol,
      side: order.side,
      kind,
      orderType,
      price: trig.price,
      triggerPrice: trig.triggerPrice,
      size,
      reduceOnly: order.reduceOnly,
      platformFeeBps: o.builderFee?.feeBps ?? ZERO,
    });
  }

  // Pass 2: seed attached exits (`waitsForEntry`) waiting behind any resting parent entry that was seeded at T0.
  // If any child attached to a resting parent cannot be verified (legacy unknown cancel/resize), drop the whole pair rather than fill unprotected.
  const unsafeParents = new Set<string>();
  for (const o of deferredChildren) {
    if (o.parent === null) continue;
    const parentSeedId = seededIdByKey.get(o.parent.cloid.toLowerCase());
    if (parentSeedId === undefined) continue;
    const { order } = o;
    const kind: ReplayInitialOrder['kind'] | null =
      order.trigger?.role === 'stop_loss' ? 'stop' : order.trigger?.role === 'take_profit' ? 'target' : null;
    if (kind === null) continue;

    let stoodWaiting = false;
    let uncertain = false;
    if (order.status === 'open' || order.status === 'partially_filled' || order.status === 'filled') {
      stoodWaiting = true;
    } else if (o.endedAt !== undefined) {
      stoodWaiting = o.endedAt.getTime() >= startMs;
    } else if (order.status === 'canceled') {
      const reason = order.cancelReason;
      if (reason === 'entry_ended' || reason === 'position_closed' || reason === 'linked') {
        // The parent itself was still resting at T0, so its end/fill/close/link occurred strictly at or after T0.
        stoodWaiting = true;
      } else if (reason !== 'self_trade') {
        uncertain = true;
      }
    } else if (order.status === 'rejected') {
      if (order.trigger?.triggeredAt && order.trigger.triggeredAt.getTime() >= startMs) stoodWaiting = true;
      else uncertain = true;
    }
    if (uncertain) {
      unsafeParents.add(parentSeedId);
      unknownLegacyOrders += 1;
      continue;
    }
    if (!stoodWaiting) continue;

    const amountAtT0 = resolveAmountAtT0(o, kind, positionsAtT0.get(order.symbol));
    if (amountAtT0 === null || amountAtT0 <= ZERO) {
      unsafeParents.add(parentSeedId);
      unknownLegacyOrders += 1;
      continue;
    }
    const trig = resolveTriggerAtT0(o, kind);
    if (!trig.ok) {
      unsafeParents.add(parentSeedId);
      unknownLegacyOrders += 1;
      continue;
    }

    initialOrders.push({
      id: order.venueClientOrderId ?? order.venueOrderId ?? `ord-${o.seq}`,
      symbol: order.symbol,
      side: order.side,
      kind,
      orderType: order.type === 'limit' ? 'limit' : 'market',
      price: trig.price,
      triggerPrice: trig.triggerPrice,
      size: amountAtT0,
      reduceOnly: order.reduceOnly,
      platformFeeBps: o.builderFee?.feeBps ?? ZERO,
      parentId: parentSeedId,
    });
  }

  const finalOrders =
    unsafeParents.size > 0
      ? initialOrders.filter((ord) => !unsafeParents.has(ord.id) && !(ord.parentId !== undefined && unsafeParents.has(ord.parentId)))
      : initialOrders;

  return { initialOrders: finalOrders, unknownLegacyOrders, legacyUnrecordedMoves };
}

/**
 * Builds an isolated ten-minute twin-future replay from our practice exchange's own local SQLite history
 * (never querying public Hyperliquid for account fills or positions; only fetching 1-minute market candles on the `'replay'` turn).
 */
export async function buildScenarioFromPractice(args: {
  readonly id: string;
  readonly nowMs: number;
  readonly snapshot: PracticeReplaySnapshot;
  readonly listedCoins: readonly ListedCoin[];
  readonly history: RealHistory;
  readonly trade?: ReplayTradeScope;
  readonly signal?: AbortSignal;
  readonly onProgress?: (phase: string) => void;
}): Promise<BuiltAddressScenario> {
  const { id, nowMs, snapshot, listedCoins, history, trade, signal, onProgress } = args;
  const report = (phase: string) => {
    if (!signal?.aborted) onProgress?.(phase);
  };
  if (signal?.aborted) return CANCELLED;

  report(trade ? 'Checking that trade in your play history…' : 'Checking your play account history…');
  const eligible = checkPracticeEligibility(snapshot, nowMs, trade);
  if (!eligible.ok) return eligible.outcome;
  const { baseFrom, maxEndMs, perpFills, tradeBounds } = eligible;

  const listedByCoin = new Map(listedCoins.map((c) => [c.coin, c]));
  const listedSet = new Set(listedByCoin.keys());
  if (tradeBounds && !listedSet.has(tradeBounds.tradeCoin)) {
    return {
      ok: false,
      failure: 'no_window',
      words: `One-minute prices for ${nameOf(tradeBounds.tradeCoin)} are not available on this exchange.`,
    };
  }
  const currentByCoin = new Map<string, PracticeReplayPosition>();
  for (const [symbol, pos] of snapshot.positions) {
    if (coinOf(symbol) !== null || pos.size === ZERO) continue;
    currentByCoin.set(perpCoinOf(symbol), pos);
  }
  const realFills = toRealFills(perpFills, snapshot.positions, snapshot.liqFillIds);

  const syntheticRecord =
    snapshot.points.length >= 2
      ? {
          now: { worth: snapshot.points.at(-1)?.value ?? ZERO, futures: snapshot.points.at(-1)?.pnl ?? ZERO },
          points: snapshot.points.map((p) => ({ atMs: p.atMs, worth: p.value, made: p.pnl })),
          futures: snapshot.points.map((p) => ({ atMs: p.atMs, worth: p.value, made: p.pnl })),
        }
      : null;

  // Build candidate search intervals: strictly inside [searchStartFrom, windowEndLimit] when scoped to one trade,
  // otherwise full active-span scan for 1–2 coins or candidate drops/recent stretches for wider play accounts.
  const candidates: SearchInterval[] = [];
  let scannedFullReach = false;
  if (tradeBounds) {
    const builtTradeCands = await buildTradeCandidates({
      bounds: tradeBounds,
      effectiveStartFrom: tradeBounds.searchStartFrom,
      record: syntheticRecord,
      fills: realFills,
      currentSize: currentByCoin.get(tradeBounds.tradeCoin)?.size ?? ZERO,
      listedSet,
      history,
      minLoss: MIN_PLAY_LOSS_USDC,
      ...(signal ? { signal } : {}),
      onProgress: report,
    });
    if (!builtTradeCands.ok) return CANCELLED;
    candidates.push(...builtTradeCands.candidates);
  } else {
    const fullSpan = exhaustiveActiveSpan({
      fills: realFills,
      currentPositions: currentByCoin,
      listedSet,
      fromMs: baseFrom,
      maxEndMs,
    });
    if (fullSpan) {
      candidates.push(fullSpan);
      scannedFullReach = true;
    } else if (maxEndMs - baseFrom <= MAX_CANDIDATE_SPAN_MS && maxEndMs - baseFrom >= TEN_MINUTES_MS) {
      candidates.push({ fromMs: baseFrom, untilMs: maxEndMs, estDrop: ZERO, reason: 'full play account history' });
      scannedFullReach = true;
    } else {
      const addCandidate = (cand: SearchInterval) => {
        if (cand.untilMs - cand.fromMs < TEN_MINUTES_MS || candidates.length >= MAX_CANDIDATES) return;
        if (candidates.some((c) => c.fromMs <= cand.fromMs && c.untilMs >= cand.untilMs)) return;
        candidates.push(cand);
      };

      if (syntheticRecord) {
        for (const drop of rankPortfolioDrops(syntheticRecord, baseFrom, maxEndMs)) addCandidate(drop);
      }
      for (const loss of rankLosingFills({ fills: realFills, listedSet, fromMs: baseFrom, maxEndMs, minLoss: MIN_PLAY_LOSS_USDC })) {
        addCandidate(loss);
      }
      // Always inspect the most recent active stretch (up to 4h) so fresh play trades with few 5-minute points are found immediately.
      const recentFrom = Math.max(baseFrom, maxEndMs - MAX_CANDIDATE_SPAN_MS);
      if (maxEndMs - recentFrom >= TEN_MINUTES_MS) {
        addCandidate({ fromMs: recentFrom, untilMs: maxEndMs, estDrop: ZERO, reason: 'recent play trading' });
      }
      // Also cover any older active fill cluster inside [baseFrom, recentFrom) not yet searched.
      for (let i = realFills.length - 1; i >= 0 && candidates.length < MAX_CANDIDATES; i -= 1) {
        const f = realFills[i];
        if (!f || f.atMs < baseFrom || f.atMs >= recentFrom) continue;
        const fromMs = Math.max(baseFrom, floorMinute(f.atMs) - 15 * MINUTE_MS);
        const untilMs = Math.min(maxEndMs, ceilMinute(f.atMs) + 45 * MINUTE_MS);
        addCandidate({ fromMs, untilMs, estDrop: ZERO, reason: `play activity near ${formatUtcMoment(f.atMs)}` });
      }
    }
  }

  const candleCache = new Map<
    string,
    { readonly bars: Map<number, ReplayCandle>; readonly spans: { readonly fromMs: number; readonly toMs: number }[] }
  >();

  const loadMinuteCandles = async (
    names: readonly string[],
    wantStartMs: number,
    wantEndMs: number,
  ): Promise<
    { readonly ok: true; readonly pricedUntil: number } | { readonly ok: false; readonly cancelled?: true; readonly reason: string }
  > => {
    let pricedUntil = wantEndMs;
    const total = names.length;
    let done = 0;
    const need = names.filter((coin) => {
      const held = candleCache.get(coin);
      if (held?.spans.some((s) => s.fromMs <= wantStartMs && s.toMs >= wantEndMs - MINUTE_MS)) {
        done += 1;
        return false;
      }
      return true;
    });
    if (need.length > 0) {
      report(`Checking 1-minute prices for ${total} ${total === 1 ? 'market' : 'markets'} (${done} of ${total})…`);
    }
    for (let i = 0; i < need.length; i += 6) {
      if (signal?.aborted) return { ok: false, cancelled: true, reason: 'cancelled' };
      const batch = await Promise.allSettled(
        need.slice(i, i + 6).map(async (coin) => {
          const want = {
            coin,
            interval: '1m',
            startMs: wantStartMs,
            endMs: wantEndMs - 1,
            turn: 'replay',
            ...(signal ? { signal } : {}),
          } as const;
          const rows = await history.candles(want).catch(async (err: unknown) => {
            if (!(err instanceof MarketReaderError) || err.code !== 'busy') throw err;
            const held = await history.candlesSoFar({ ...want, patienceMs: 1_000 });
            const whole = floorMinute(held.wholeToMs + 1);
            if (whole < wantEndMs - 3 * MINUTE_MS) throw err;
            pricedUntil = Math.min(pricedUntil, whole);
            return held.rows;
          });
          const existing = candleCache.get(coin) ?? { bars: new Map<number, ReplayCandle>(), spans: [] };
          parseValidCandles(rows, existing.bars);
          existing.spans.push({ fromMs: wantStartMs, toMs: pricedUntil - MINUTE_MS });
          candleCache.set(coin, existing);
          done += 1;
          report(`Checking 1-minute prices for ${total} ${total === 1 ? 'market' : 'markets'} (${done} of ${total})…`);
          return coin;
        }),
      );
      if (signal?.aborted) return { ok: false, cancelled: true, reason: 'cancelled' };
      for (const [idx, item] of batch.entries()) {
        if (item.status === 'rejected') {
          if (isCancelledError(item.reason, signal)) return { ok: false, cancelled: true, reason: 'cancelled' };
          return { ok: false, reason: `1-minute prices for ${nameOf(need[i + idx] ?? 'a market')} did not arrive` };
        }
      }
    }
    return { ok: true, pricedUntil };
  };

  interface ScoredCandidate {
    readonly cand: SearchInterval;
    readonly effectiveFrom: number;
    readonly pricedUntil: number;
    readonly best: CandidateWindow;
  }
  const scoredCandidates: ScoredCandidate[] = [];
  const scoredStarts = new Set<number>();
  const searchedRanges: { readonly fromMs: number; readonly untilMs: number }[] = [];
  const skippedNotes: string[] = [];
  let totalCompared = 0;
  let totalSkippedWindows = 0;

  for (const cand of candidates) {
    if (signal?.aborted) return CANCELLED;
    const effectiveFrom = Math.max(cand.fromMs, baseFrom);
    if (cand.untilMs - effectiveFrom < TEN_MINUTES_MS) continue;
    if (tradeBounds && effectiveFrom > tradeBounds.searchStartUntil) continue;

    const activeCoins = activeCoinsInWindow({
      fills: realFills,
      currentPositions: currentByCoin,
      fromMs: effectiveFrom,
      untilMs: cand.untilMs,
    });
    if (activeCoins.size === 0) continue;
    if (tradeBounds && !activeCoins.has(tradeBounds.tradeCoin)) continue;

    const unsupported = [...activeCoins].filter((c) => !listedSet.has(c)).sort();
    if (unsupported.length > 0) {
      skippedNotes.push(`${formatUtcMoment(effectiveFrom)} held unpriced market ${unsupported.map(nameOf).join(', ')}`);
      continue;
    }
    if (activeCoins.size > MAX_MARKETS) {
      skippedNotes.push(`${formatUtcMoment(effectiveFrom)} had ${activeCoins.size} open markets together (limit ${MAX_MARKETS})`);
      continue;
    }

    const names = [...activeCoins].sort();
    const candleRes = await loadMinuteCandles(names, effectiveFrom - LEAD_MINUTES * MINUTE_MS, cand.untilMs);
    if (!candleRes.ok) {
      if (candleRes.cancelled) return CANCELLED;
      skippedNotes.push(`${candleRes.reason} near ${formatUtcMoment(effectiveFrom)}`);
      continue;
    }

    const tapes: Tape[] = [];
    for (const coin of names) {
      const spec = listedByCoin.get(coin);
      const bars = candleCache.get(coin)?.bars;
      if (!spec || !bars) continue;
      tapes.push({
        spec,
        bars,
        fills: realFills.filter((f) => f.coin === coin),
        current: currentByCoin.get(coin)?.size ?? ZERO,
      });
    }

    const selection = tradeBounds
      ? worstWindowWithMin(tapes, {
          from: effectiveFrom,
          until: candleRes.pricedUntil,
          maxStartMs: tradeBounds.searchStartUntil,
          requiredCoin: tradeBounds.tradeCoin,
          allowAnyChange: true,
          minLoss: MIN_PLAY_LOSS_USDC,
        })
      : worstWindowWithMin(tapes, { from: effectiveFrom, until: candleRes.pricedUntil, minLoss: MIN_PLAY_LOSS_USDC });
    totalCompared += selection.compared;
    totalSkippedWindows += selection.skipped;
    searchedRanges.push({ fromMs: effectiveFrom, untilMs: candleRes.pricedUntil });
    for (const rankedWin of selection.ranked) {
      if (scoredStarts.has(rankedWin.startMs)) continue;
      scoredStarts.add(rankedWin.startMs);
      scoredCandidates.push({ cand, effectiveFrom, pricedUntil: candleRes.pricedUntil, best: rankedWin });
    }
  }

  scoredCandidates.sort((a, b) => {
    const ra = a.best.rankLoss ?? a.best.loss;
    const rb = b.best.rankLoss ?? b.best.loss;
    if (ra !== rb) return ra < rb ? -1 : 1;
    if (a.best.loss !== b.best.loss) return a.best.loss < b.best.loss ? -1 : 1;
    return b.best.startMs - a.best.startMs;
  });

  for (const winner of scoredCandidates) {
    if (signal?.aborted) return CANCELLED;
    const { cand, effectiveFrom, pricedUntil, best } = winner;
    const { startMs, endMs, primaryCoin, held, loss } = best;

    const leadFromMs = startMs - LEAD_MINUTES * MINUTE_MS;
    const leadCandles: ReplayMarketCandles[] = [];
    const revealedCandles: ReplayMarketCandles[] = [];
    const validCoins: ListedCoin[] = [];
    const t0OpenByCoin = new Map<string, Amount>();
    let missingOpen = false;
    for (const { spec, bars } of held) {
      const candles = [...bars.values()].sort((a, b) => a.openMs - b.openMs);
      const symbol = symbolOf(spec.coin);
      validCoins.push(spec);
      leadCandles.push({ symbol, candles: candles.filter((c) => c.openMs >= leadFromMs && c.openMs < startMs) });
      revealedCandles.push({ symbol, candles: candles.filter((c) => c.openMs >= startMs && c.openMs < endMs) });
      const start = bars.get(startMs);
      if (!start) {
        missingOpen = true;
        break;
      }
      t0OpenByCoin.set(spec.coin, start.openPrice);
    }
    if (missingOpen) {
      skippedNotes.push(`opening prices at ${formatUtcMoment(startMs)} were incomplete`);
      continue;
    }

    const fundingRates: ReplayFundingRate[] = [];
    if (hourOf(endMs - 1) > hourOf(startMs)) {
      if (signal?.aborted) return CANCELLED;
      report('Checking hourly funding…');
      const rateReads = await Promise.allSettled(
        validCoins.map(async (coinSpec) => {
          const rows = await history.fundingHistory({
            coin: coinSpec.coin,
            startMs: hourOf(startMs),
            endMs,
            turn: 'replay',
            ...(signal ? { signal } : {}),
          });
          return rows.map((r) => ({ coin: coinSpec.coin, timeMs: r.timeMs, rate: parseAmount(r.rate) }));
        }),
      );
      if (signal?.aborted) return CANCELLED;
      let fundingMissing = false;
      for (const r of rateReads) {
        if (r.status === 'rejected' && isCancelledError(r.reason, signal)) return CANCELLED;
        if (r.status !== 'fulfilled' || !r.value.some((rate) => rate.timeMs > startMs && rate.timeMs < endMs)) {
          fundingMissing = true;
          break;
        }
        fundingRates.push(...r.value);
      }
      if (fundingMissing) {
        skippedNotes.push(`the window at ${formatUtcMoment(startMs)} crossed an hour with no funding rate`);
        continue;
      }
    }

    let anyEntryEstimated = false;
    let anyMarginEstimated = false;
    const initialPositions: ReplayInitialPosition[] = [];
    let totalUnrealisedAtT0 = ZERO;
    let missingCoinEntry: string | null = null;

    for (const coinSpec of validCoins) {
      const t0Open = t0OpenByCoin.get(coinSpec.coin);
      if (t0Open === undefined) continue;
      const currentPos = currentByCoin.get(coinSpec.coin) ?? null;
      const recon = reconstructPracticePositionAtT0({
        coin: coinSpec.coin,
        t0Ms: startMs,
        fills: realFills,
        currentPos,
        isCopy: snapshot.isCopy,
      });
      if (!recon) {
        missingCoinEntry = coinSpec.coin;
        break;
      }
      if (recon.entryEstimated) anyEntryEstimated = true;

      const pm = practiceMarket(coinSpec);
      const setting = snapshot.settings.get(pm.symbol) ?? firstSetting(pm);
      const valueAtT0 = mul(recon.size, t0Open);
      const unrealised = sub(valueAtT0, recon.cost);
      let isoMargin = ZERO;
      if (setting.mode === 'isolated') {
        const written = snapshot.ownMarginBefore(pm.symbol, startMs);
        if (written && written.size === recon.size && written.margin >= ZERO) {
          isoMargin = downToStep(written.margin, MILLIONTH);
        } else if (!recon.hasAfterFills && currentPos && currentPos.size === recon.size && currentPos.margin >= ZERO) {
          isoMargin = downToStep(currentPos.margin, MILLIONTH);
        } else {
          isoMargin = downToStep(div(abs(recon.cost), parseAmount(String(setting.x)), 'ceil'), MILLIONTH);
          anyMarginEstimated = true;
        }
      }

      initialPositions.push({
        symbol: pm.symbol,
        size: recon.size,
        cost: recon.cost,
        margin: isoMargin,
        leverage: setting.x,
        marginMode: setting.mode,
      });
      totalUnrealisedAtT0 = add(totalUnrealisedAtT0, unrealised);
    }

    if (missingCoinEntry !== null) {
      skippedNotes.push(`${nameOf(missingCoinEntry)} entry price at ${formatUtcMoment(startMs)} could not be verified`);
      continue;
    }
    if (initialPositions.length === 0) continue;

    const bookedAtT0 = downToStep(snapshot.bookedBefore(startMs), MILLIONTH);
    const isolatedSum = initialPositions.reduce((sum, pos) => add(sum, pos.margin), ZERO);
    const targetEquity = downToStep(add(bookedAtT0, totalUnrealisedAtT0), MILLIONTH);
    const initialCash = downToStep(sub(bookedAtT0, isolatedSum), MILLIONTH);
    if (targetEquity <= ZERO || initialCash < ZERO) {
      skippedNotes.push(`play account balance at ${formatUtcMoment(startMs)} did not cover reconstructed margin`);
      continue;
    }

    const positionsAtT0 = new Map(initialPositions.map((p) => [p.symbol, p]));
    const validSymbols = new Set(validCoins.map((c) => symbolOf(c.coin)));
    const { initialOrders, unknownLegacyOrders, legacyUnrecordedMoves } = reconstructOrdersAtT0({
      orders: snapshot.orders ?? [],
      fills: snapshot.fills,
      realFills,
      positionsAtT0,
      validSymbols,
      startMs,
    });

    const partialSearch =
      !tradeBounds && (!scannedFullReach || skippedNotes.length > 0 || totalSkippedWindows > 0 || pricedUntil < cand.untilMs);
    const searchedFrom = searchedRanges.reduce((m, r) => Math.min(m, r.fromMs), effectiveFrom);
    const searchedUntil = searchedRanges.reduce((m, r) => Math.max(m, r.untilMs), pricedUntil);
    const orderSummaryGap =
      initialOrders.length > 0 && unknownLegacyOrders === 0
        ? `Included ${initialOrders.length} standing ${initialOrders.length === 1 ? 'order' : 'orders'} from your play account at that minute in the starting book, so Do nothing runs with the protection you had set.`
        : initialOrders.length > 0
          ? `Included ${initialOrders.length} verified standing ${initialOrders.length === 1 ? 'order' : 'orders'} from your play account at that minute in the starting book.`
          : unknownLegacyOrders === 0
            ? 'Standing stops, targets, and limit orders from your play account at that minute are included in the starting book (none stood at this minute).'
            : null;
    const gaps: string[] = [
      'Historical order book depth and tick-by-tick trades aren’t stored minute by minute. Both futures step through Hyperliquid’s real 1-minute candles (open, high, low and close).',
      ...(orderSummaryGap ? [orderSummaryGap] : []),
    ];
    if (unknownLegacyOrders > 0) {
      gaps.push(
        `${unknownLegacyOrders} older ${unknownLegacyOrders === 1 ? 'order has' : 'orders have'} incomplete lifecycle history (cancel, failure, or resize time not stored) and ${unknownLegacyOrders === 1 ? 'was' : 'were'} left out of the starting book.`,
      );
    }
    if (legacyUnrecordedMoves) {
      gaps.push('Older stops saved before trigger-move tracking use their last recorded trigger price.');
    }
    if (skippedNotes.length > 0) {
      gaps.push(
        `Another window could not be verified completely (${skippedNotes.join('; ')}). Showing a verified ten minutes with complete, verified prices and positions.`,
      );
    }
    if (totalSkippedWindows > 0) {
      gaps.push(
        `${totalSkippedWindows} ten-minute ${totalSkippedWindows === 1 ? 'window was' : 'windows were'} skipped because of missing minute bars or fill-sequence mismatches.`,
      );
    }
    gaps.push(
      `Compared ${totalCompared} complete ten-minute windows from your play account history between ${formatUtcMoment(searchedFrom)} and ${formatUtcMoment(searchedUntil)}. Ranked by opening to closing price changes with your play fills and fees, before funding.`,
      'Starting cash and positions come from your play account’s booked entries and fills. Current leverage and margin mode settings are used for each market.',
      'Simulated fills assume unlimited depth at the bid or ask. Candle extremes are ordered low then high for up minutes and high then low for down minutes.',
    );
    if (pricedUntil < cand.untilMs) {
      gaps.push(`New prices are still arriving. All markets use complete minutes through ${formatUtcMoment(pricedUntil)}.`);
    }
    if (anyEntryEstimated) {
      gaps.push('Some inherited entries are estimated from realised profit and fill prices.');
    }
    if (anyMarginEstimated) {
      gaps.push(
        'What an isolated trade had set aside at that minute wasn’t recorded yet, so it is estimated from its entry and leverage. “Available” can be off by about its opening fee.',
      );
    }

    const actualEvents: ReplayEvent[] = realFills
      .filter((f) => f.atMs >= startMs && f.atMs < endMs && listedSet.has(f.coin))
      .map((f) => ({
        atMs: f.atMs,
        symbol: symbolOf(f.coin),
        what: f.liquidates ? 'liquidation' : 'fill',
        side: f.side,
        size: f.size,
        price: f.price,
        fee: f.fee,
        realisedPnl: f.made,
        words: `${f.liquidates ? 'Liquidated' : f.side === 'buy' ? 'Bought' : 'Sold'} ${formatAmount(f.size)} ${f.coin} at $${formatAmount(f.price)}`,
      }));

    const steps = buildStepsFromCandles({ coins: validCoins, tenMinCandles: revealedCandles, startMs, endMs });
    return {
      ok: true,
      scenario: {
        id,
        title: tradeBounds ? `Your ${tradeBounds.tradeCoin} trade` : `Your play account · ${primaryCoin} ten minutes`,
        subtitle: `${formatUtcMoment(startMs)} · Play account history`,
        source: 'practice',
        address: null,
        ...(tradeBounds ? { tradeScoped: true } : {}),
        ...(partialSearch ? { partialSearch: true } : {}),
        startMs,
        endMs,
        primaryMarket: tradeBounds ? tradeBounds.tradeSymbol : symbolOf(primaryCoin),
        listedCoins: validCoins,
        leadCandles,
        revealedCandles,
        steps,
        fundingRates,
        initialCash,
        initialPositions,
        initialOrders,
        volume14d: snapshot.volume14d,
        ...(snapshot.platformFees ? { platformFees: snapshot.platformFees } : {}),
        actualEvents,
        selectionNote: tradeBounds
          ? `This was the costliest ten-minute window starting while your ${tradeBounds.tradeCoin} trade was open (across ${totalCompared} eligible windows in your play account history).`
          : `This was the largest ten-minute drop across ${totalCompared} eligible windows in your play account history, including your play fills and fees before funding.`,
        traderChangeBeforeFunding: loss,
        gaps,
      },
    };
  }

  if (skippedNotes.length > 0) {
    return { ok: false, failure: 'no_window', words: `Could not verify a complete ten-minute window: ${skippedNotes[0]}.` };
  }
  if (tradeBounds) {
    return {
      ok: false,
      failure: 'no_window',
      words: `No complete ten minutes were found while your ${nameOf(tradeBounds.tradeCoin)} trade was open.`,
    };
  }
  if (totalCompared === 0) {
    return {
      ok: false,
      failure: 'no_window',
      words: 'Your play account needs a position held across ten complete minutes; hold a trade for ten minutes to replay from then.',
    };
  }
  return {
    ok: false,
    failure: 'no_window',
    words: 'Your play account has not had a losing ten-minute window yet — it works once a held position dips over ten complete minutes.',
  };
}
