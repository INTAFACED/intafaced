import {
  abs,
  add,
  compare,
  div,
  formatAmount,
  isZero,
  max,
  min,
  mul,
  neg,
  parseAmount,
  proRata,
  SCALE,
  sub,
  sum,
  ZERO,
  type Amount,
} from '@intafaced/ledger-client/money';
import { coinName } from '@intafaced/contracts/coin-name';
import type { JournalTradeFigures, ReplayBar, TradeJournal } from '@intafaced/contracts/trade-journal-procedures';
import {
  journalTradeComplete,
  sameFills,
  type JournalBook,
  type KeptReplay,
  type StoredJournalTrade,
  type TradeJournalStore,
} from './trade-journal-store.js';
import { REPLAY_BARS_BEFORE_ENTRY, TRADE_JOURNAL_MAX_DAYS, TRADE_JOURNAL_MAX_TRADES } from '@intafaced/contracts/trade-journal-procedures';
import {
  fillChainFrom,
  fundingMatchesTrade,
  fundingUnclear,
  isTestVenue,
  type AsOf,
  VENUE_CANDLE_INTERVALS,
  VenueRefusalError,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueFill,
  type UserVenueFundingPayment,
  type UserVenueMarket,
  type UserVenueOrderRecord,
  type UserVenuePosition,
  type VenueCandle,
  type VenueCandleInterval,
  type VenuePrint,
  venueClientOrderId,
} from '@intafaced/venue-contracts';
import type { DailyLossWarnedOrder } from './daily-loss-limit-store.js';
import type { CoolDownWarnedOrder } from './cool-down-store.js';
import type { PreparedActionStore, StoredVenueAction } from './prepared-action-store.js';

export type TradeJournalCode = 'trade.journal_unavailable' | 'trade.journal_request_invalid' | 'trade.journal_wallet_not_own';

export class TradeJournalError extends Error {
  constructor(
    message: string,
    readonly code: TradeJournalCode,
  ) {
    super(message);
    this.name = 'TradeJournalError';
  }
}

export interface TripPart {
  readonly fillId: string;
  readonly venueClientOrderId: string | null;
  readonly side: 'buy' | 'sell';
  readonly price: Amount;
  readonly amount: Amount;
  readonly venueFee: Amount;
  readonly builderFee: Amount;
  readonly realisedPnl: Amount | null;
  readonly settlementAdjustment?: Amount;
  readonly feeAsset: string;
  readonly filledAt: Date;
  readonly opening: boolean;
  readonly split: boolean;
}

export interface RoundTrip {
  readonly symbol: string;
  readonly side: 'long' | 'short';
  readonly parts: readonly TripPart[];
  readonly tradeId: string;
  readonly openedAt: Date;
  readonly closedAt: Date;
  readonly feeAsset: string;
  readonly largest: Amount;
}

const signed = (side: 'buy' | 'sell', amount: Amount): Amount => (side === 'buy' ? amount : neg(amount));
const sign = (a: Amount): -1 | 0 | 1 => compare(a, ZERO);
const USD_SETTLEMENT_ASSETS: ReadonlySet<string> = new Set(['USDC', 'USDT', 'USD']);
/** Whether an asset is a USD settlement coin (normalizing futures collateral names such as `USDC-PERP`). */
const isUsdSettlementAsset = (asset: string): boolean => USD_SETTLEMENT_ASSETS.has(coinName(asset.trim().toUpperCase()));

function executionOrder(fills: readonly UserVenueFill[], startPosition: ReadonlyMap<string, Amount>): UserVenueFill[] {
  const tied = new Map<string, { symbol: string; fills: UserVenueFill[] }>();
  for (const f of [...fills].sort((a, b) => a.filledAt.getTime() - b.filledAt.getTime())) {
    const key = `${f.filledAt.getTime()}|${f.symbol}`;
    const group = tied.get(key);
    if (group) group.fills.push(f);
    else tied.set(key, { symbol: f.symbol, fills: [f] });
  }
  const groups = [...tied.values()];
  const nextOf = new Map<(typeof groups)[number], (typeof groups)[number]>();
  const lastOn = new Map<string, (typeof groups)[number]>();
  for (const group of groups) {
    const before = lastOn.get(group.symbol);
    if (before) nextOf.set(before, group);
    lastOn.set(group.symbol, group);
  }
  const held = new Map<string, Amount>();
  return groups.flatMap((group) => {
    const { symbol } = group;
    const from = held.get(symbol) ?? startPosition.get(symbol) ?? ZERO;
    const into = (nextOf.get(group)?.fills ?? []).flatMap((f) => (f.positionBefore === undefined ? [] : [f.positionBefore]));
    const ordered = chained(group.fills, from, into);
    let position = from;
    for (const f of ordered) position = add(f.positionBefore ?? position, signed(f.side, f.amount));
    held.set(symbol, position);
    return ordered;
  });
}

function chained(group: readonly UserVenueFill[], from: Amount, into: readonly Amount[]): readonly UserVenueFill[] {
  const links = group.flatMap((fill) =>
    fill.positionBefore === undefined
      ? []
      : [{ fill, before: fill.positionBefore, after: add(fill.positionBefore, signed(fill.side, fill.amount)) }],
  );
  if (group.length < 2 || links.length !== group.length || new Set(links.map((l) => l.before)).size !== links.length) return group;
  const runs: (typeof links)[] = [];
  const left = new Set(links);
  for (const head of links.filter((l) => !links.some((o) => o !== l && compare(o.after, l.before) === 0))) {
    const run: typeof links = [];
    for (let at: (typeof links)[number] | undefined = head; at && left.has(at);) {
      run.push(at);
      left.delete(at);
      const reached: Amount = at.after;
      at = [...left].find((l) => compare(l.before, reached) === 0);
    }
    runs.push(run);
  }
  if (runs.length === 0) return fillChainFrom(from, group) ?? group;
  if (left.size !== 0) return group;
  const first = runs.find((r) => r[0] !== undefined && compare(r[0].before, from) === 0);
  const last = runs.find((r) => {
    const end = r.at(-1);
    return r !== first && end !== undefined && into.some((p) => compare(p, end.after) === 0);
  });
  const middle = runs.filter((r) => r !== first && r !== last);
  return [first, ...middle, last].flatMap((r) => (r ?? []).map((l) => l.fill));
}

export interface TradeWindow {
  readonly id: string | null;
  readonly symbol: string;
  readonly side: 'long' | 'short';
  readonly openedAt: number;
  readonly closedAt: number;
}

function walkRoundTrips(
  fills: readonly UserVenueFill[],
  startPosition: ReadonlyMap<string, Amount>,
): { readonly done: RoundTrip[]; readonly windows: TradeWindow[]; readonly rest: readonly TripPart[] } {
  const ordered = executionOrder(fills, startPosition);
  const state = new Map<
    string,
    { position: Amount; largest: Amount; parts: TripPart[] | null; untrackedFrom: number | null; lastFlatAt: number | null }
  >();
  const done: RoundTrip[] = [];
  const windows: TradeWindow[] = [];
  // Every part that was traded, so that what stands in no finished trade can be told too.
  const all: TripPart[] = [];
  for (const f of ordered) {
    const start = startPosition.get(f.symbol) ?? ZERO;
    let s = state.get(f.symbol);
    if (!s)
      state.set(
        f.symbol,
        (s = {
          position: start,
          largest: ZERO,
          parts: isZero(start) ? [] : null,
          untrackedFrom: isZero(start) ? null : Number.NEGATIVE_INFINITY,
          lastFlatAt: null,
        }),
      );
    if (f.positionBefore !== undefined && compare(f.positionBefore, s.position) !== 0) {
      if (!isZero(s.position)) {
        windows.push({
          id: null,
          symbol: f.symbol,
          side: sign(s.position) > 0 ? 'long' : 'short',
          openedAt: s.parts?.[0]?.filledAt.getTime() ?? s.untrackedFrom ?? Number.NEGATIVE_INFINITY,
          closedAt: f.filledAt.getTime(),
        });
      }
      s.position = f.positionBefore;
      s.largest = abs(f.positionBefore);
      s.parts = isZero(f.positionBefore) ? [] : null;
      s.untrackedFrom = isZero(f.positionBefore) ? null : (s.lastFlatAt ?? Number.NEGATIVE_INFINITY);
    }
    const part = (
      { amount, venueFee, builderFee }: { amount: Amount; venueFee: Amount; builderFee: Amount },
      { opening, split }: { opening: boolean; split: boolean },
    ): TripPart => {
      const one: TripPart = {
        fillId: f.fillId,
        venueClientOrderId: f.venueClientOrderId,
        side: f.side,
        price: f.price,
        amount,
        venueFee,
        builderFee,
        realisedPnl: opening ? null : f.realisedPnl,
        ...(!opening && f.settlementAdjustment !== undefined ? { settlementAdjustment: f.settlementAdjustment } : {}),
        feeAsset: f.feeAsset,
        filledAt: f.filledAt,
        opening,
        split,
      };
      all.push(one);
      return one;
    };
    const delta = signed(f.side, f.amount);
    if (isZero(s.position) || sign(delta) === sign(s.position)) {
      const more = part({ amount: f.amount, venueFee: f.venueFee, builderFee: f.builderFee }, { opening: true, split: false });
      s.parts?.push(more);
      s.position = add(s.position, delta);
      s.largest = max(s.largest, abs(s.position));
      continue;
    }
    const held = abs(s.position);
    const closing = min(held, f.amount);
    const rest = sub(f.amount, closing);
    const flip = !isZero(rest);
    const share = (fee: Amount) => (flip ? (proRata(fee, [closing, rest])[0] ?? ZERO) : fee);
    const closeVenueFee = share(f.venueFee);
    const closeBuilderFee = share(f.builderFee);
    const less = part({ amount: closing, venueFee: closeVenueFee, builderFee: closeBuilderFee }, { opening: false, split: flip });
    s.parts?.push(less);
    const side = sign(s.position) > 0 ? 'long' : 'short';
    s.position = add(s.position, delta);
    if (isZero(s.position) || flip) {
      const [first] = s.parts ?? [];
      if (s.parts && first) {
        done.push({
          symbol: f.symbol,
          side,
          parts: s.parts,
          tradeId: first.fillId,
          openedAt: first.filledAt,
          closedAt: f.filledAt,
          feeAsset: first.feeAsset,
          largest: s.largest,
        });
        windows.push({
          id: first.fillId,
          symbol: f.symbol,
          side,
          openedAt: first.filledAt.getTime(),
          closedAt: f.filledAt.getTime(),
        });
      } else {
        windows.push({
          id: null,
          symbol: f.symbol,
          side,
          openedAt: s.untrackedFrom ?? Number.NEGATIVE_INFINITY,
          closedAt: f.filledAt.getTime(),
        });
      }
      s.untrackedFrom = null;
      if (!flip) s.lastFlatAt = f.filledAt.getTime();
      s.parts = flip
        ? [
            part(
              { amount: rest, venueFee: sub(f.venueFee, closeVenueFee), builderFee: sub(f.builderFee, closeBuilderFee) },
              { opening: true, split: true },
            ),
          ]
        : [];
      s.largest = flip ? rest : ZERO;
    }
  }
  for (const [symbol, s] of state) {
    if (!isZero(s.position)) {
      windows.push({
        id: null,
        symbol,
        side: sign(s.position) > 0 ? 'long' : 'short',
        openedAt: s.parts?.[0]?.filledAt.getTime() ?? s.untrackedFrom ?? Number.NEGATIVE_INFINITY,
        closedAt: Number.POSITIVE_INFINITY,
      });
    }
  }
  const counted = new Set(done.flatMap((trip) => trip.parts));
  return { done, windows, rest: all.filter((one) => !counted.has(one)) };
}

/** An account's futures trades from what the exchange lists of it. `rest`: what was traded in trades that aren't over, or began before the first fill here. */
export function tradesOfAccount(
  markets: readonly Pick<UserVenueMarket, 'symbol' | 'kind'>[],
  fills: readonly UserVenueFill[],
  positions: readonly Pick<UserVenuePosition, 'symbol' | 'side' | 'size'>[],
) {
  const perps = new Set(markets.filter((m) => m.kind === 'perpetual').map((m) => m.symbol));
  const perpFills = fills.filter((f) => perps.has(f.symbol));
  const start = new Map<string, Amount>();
  for (const p of positions) if (perps.has(p.symbol)) start.set(p.symbol, p.side === 'long' ? p.size : neg(p.size));
  for (const f of perpFills) start.set(f.symbol, sub(start.get(f.symbol) ?? ZERO, signed(f.side, f.amount)));
  return { perps, perpFills, ...walkRoundTrips(perpFills, start) };
}

export function roundTrips(fills: readonly UserVenueFill[], startPosition: ReadonlyMap<string, Amount>): RoundTrip[] {
  return walkRoundTrips(fills, startPosition).done;
}

function averagePrice(parts: readonly TripPart[]): Amount {
  const amount = sum(parts.map((p) => p.amount));
  return div(sum(parts.map((p) => mul(p.price, p.amount))), amount);
}

export function roundTo(a: Amount, places: number): Amount {
  const step = SCALE / 10n ** BigInt(places);
  const q = abs(a) / step;
  const r = abs(a) % step;
  const out = (r * 2n >= step ? q + 1n : q) * step;
  return sign(a) < 0 ? neg(out) : out;
}

export function plannedLevels(
  trip: RoundTrip,
  orders: readonly UserVenueOrderRecord[],
  moves: readonly TriggerMove[] = [],
): { stop: Amount | null; target: Amount | null; laterStops: readonly Amount[] } {
  const timeline = stopTimeline(trip, orders, moves);
  return {
    stop: timeline[0]?.price ?? null,
    target: firstLevel(trip, orders, 'take_profit')?.order.trigger?.price ?? null,
    laterStops: timeline.slice(1).map((s) => s.price),
  };
}

function stopTimeline(
  trip: RoundTrip,
  orders: readonly UserVenueOrderRecord[],
  moves: readonly TriggerMove[],
): { price: Amount; placedAt: Date }[] {
  const first = firstLevel(trip, orders, 'stop_loss');
  if (!first) return [];
  const closedAt = trip.closedAt.getTime();
  return levelOrders(trip, orders, 'stop_loss')
    .filter((r) => r === first || (r.placedAt.getTime() > first.placedAt.getTime() && r.placedAt.getTime() < closedAt))
    .flatMap((r) => stopsOf(r, moves, closedAt))
    .sort((a, b) => a.placedAt.getTime() - b.placedAt.getTime());
}

function stopsOf(r: UserVenueOrderRecord, moves: readonly TriggerMove[], closedAt: number): { price: Amount; placedAt: Date }[] {
  if (!r.order.trigger) return [];
  const id = r.order.venueClientOrderId?.toLowerCase();
  const moved = id
    ? moves.filter((m) => m.venueClientOrderId === id && m.at.getTime() >= r.placedAt.getTime() && m.at.getTime() < closedAt)
    : [];
  const [firstMove] = moved;
  if (!firstMove) return [{ price: r.order.trigger.price, placedAt: r.placedAt }];
  const from = firstMove.from;
  return [...(from === null ? [] : [{ price: from, placedAt: r.placedAt }]), ...moved.map((m) => ({ price: m.to, placedAt: m.at }))];
}

interface TriggerMove {
  readonly venueClientOrderId: string;
  readonly from: Amount | null;
  readonly to: Amount;
  readonly at: Date;
}

async function triggerMovesOf(
  store: Pick<PreparedActionStore, 'listByPrefix' | 'placedOrder'>,
  userId: string,
  owner: string,
): Promise<readonly TriggerMove[]> {
  const rows = (await store.listByPrefix(userId, `trigger-move:${owner}:`))
    .filter((r) => r.prepared.intent.kind === 'move_trigger' && r.lastOutcome?.definite === true && r.lastOutcome.accepted)
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.businessKey.localeCompare(b.businessKey));
  const last = new Map<string, Amount>();
  const out: TriggerMove[] = [];
  for (const r of rows) {
    const intent = r.prepared.intent;
    if (intent.kind !== 'move_trigger') continue;
    const id = intent.venueClientOrderId.toLowerCase();
    const before = last.get(id);
    const from = before ?? placedTrigger(await store.placedOrder(userId, id), id);
    out.push({ venueClientOrderId: id, from, to: intent.triggerPrice, at: r.createdAt });
    last.set(id, intent.triggerPrice);
  }
  return out;
}

function placedTrigger(row: StoredVenueAction | null, id: string): Amount | null {
  if (!row) return null;
  const intent = row.prepared.intent;
  if (intent.kind === 'place_order') return row.prepared.venueClientOrderId?.toLowerCase() === id ? (intent.trigger?.price ?? null) : null;
  if (intent.kind === 'place_orders')
    return (
      intent.orders.find((o) => venueClientOrderId(row.prepared.venueId, o.clientOrderKey).toLowerCase() === id)?.trigger?.price ?? null
    );
  return null;
}

function levelOrders(trip: RoundTrip, orders: readonly UserVenueOrderRecord[], role: 'stop_loss' | 'take_profit') {
  const closeSide = trip.side === 'long' ? 'sell' : 'buy';
  return orders
    .filter((r) => r.order.symbol === trip.symbol && r.order.side === closeSide && r.order.reduceOnly && r.order.trigger?.role === role)
    .sort((a, b) => a.placedAt.getTime() - b.placedAt.getTime());
}

function firstLevel(
  trip: RoundTrip,
  orders: readonly UserVenueOrderRecord[],
  role: 'stop_loss' | 'take_profit',
): UserVenueOrderRecord | null {
  const entryOrder = trip.parts[0]?.venueClientOrderId ?? null;
  const openedAt = trip.openedAt.getTime();
  const nextOrder = trip.parts.find((p) => p.filledAt.getTime() > openedAt && (entryOrder === null || p.venueClientOrderId !== entryOrder));
  const before = (nextOrder?.filledAt ?? trip.closedAt).getTime();
  const list = levelOrders(trip, orders, role);
  const attached = entryOrder ? list.find((r) => r.order.parentClientOrderId === entryOrder) : undefined;
  const atOpen = list.find((r) => r.placedAt.getTime() >= openedAt && r.placedAt.getTime() < before);
  return attached ?? atOpen ?? null;
}

/**
 * A stop asked for with the entry can still be placed after its first fill: our engine covers what filled of a resting entry, and the app sets
 * a stop on its own that the exchange turned down beside the entry. Both take seconds.
 */
const STOP_FOLLOWS_ENTRY_MS = 30_000;

/** Whether the first stop of this trade was only added once it was open, so that nothing says what it risked when it opened. */
function stopCameLater(trip: RoundTrip, orders: readonly UserVenueOrderRecord[]): boolean {
  const first = firstLevel(trip, orders, 'stop_loss');
  const entryOrder = trip.parts[0]?.venueClientOrderId ?? null;
  if (!first || (entryOrder !== null && first.order.parentClientOrderId === entryOrder)) return false;
  return first.placedAt.getTime() - trip.openedAt.getTime() > STOP_FOLLOWS_ENTRY_MS;
}

/** It keeps `plannedStop`, the first stop it got: that is where this person puts their stops, and not what the trade risked. */
function openedWithoutStop(trade: JournalTradeFigures): JournalTradeFigures {
  const { rules, netPnl } = trade;
  const warned = rules.verdict === 'left_out' || rules.verdict === 'cooled_down';
  return {
    ...trade,
    risk: null,
    rMultiple: null,
    rMissing: 'no_stop_when_opened',
    rules: {
      ...rules,
      ...(warned ? {} : { verdict: netPnl === null ? 'incomplete' : 'no_stop', netPnl }),
      oneR: null,
      widenedStop: null,
    },
  };
}

export interface RulesContext {
  readonly warned: DailyLossWarnedOrder | null;
  readonly cooledDown: CoolDownWarnedOrder | null;
}

function keepingRules(args: {
  readonly long: boolean;
  readonly entry: Amount;
  readonly size: Amount;
  readonly fees: Amount | null;
  readonly net: Amount | null;
  readonly worst: Amount | null;
  readonly stop: Amount | null;
  readonly laterStops: readonly Amount[];
  readonly warned: DailyLossWarnedOrder | null;
  readonly cooledDown: CoolDownWarnedOrder | null;
}): JournalTradeFigures['rules'] {
  const { long, entry, size, fees, net, worst, stop, laterStops, warned, cooledDown } = args;
  const oneR = stop === null ? null : mul(abs(sub(entry, stop)), size);
  const wider = stop === null ? [] : laterStops.filter((p) => (long ? compare(p, stop) < 0 : compare(p, stop) > 0));
  const widenedStop = wider.length === 0 ? null : wider.reduce(long ? min : max);
  const out = (verdict: JournalTradeFigures['rules']['verdict'], value: Amount | null): JournalTradeFigures['rules'] => ({
    verdict,
    netPnl: value === null ? null : formatAmount(value),
    oneR: oneR === null ? null : formatAmount(oneR),
    widenedStop: widenedStop === null ? null : formatAmount(widenedStop),
    dailyLoss: warned
      ? {
          limit: formatAmount(warned.limit),
          loss: formatAmount(warned.loss),
          asset: warned.asset,
          warnedAt: warned.warnedAt.toISOString(),
        }
      : null,
    ...(cooledDown
      ? { coolDown: { minutes: cooledDown.minutes, lossAt: cooledDown.lossAt.toISOString(), warnedAt: cooledDown.warnedAt.toISOString() } }
      : {}),
  });
  if (warned) return out('left_out', ZERO);
  if (cooledDown) return out('cooled_down', ZERO);
  if (net === null || fees === null) return out('incomplete', null);
  if (stop === null || oneR === null) return out('no_stop', net);
  if (widenedStop === null) return out('kept', net);
  if (worst === null) return out('incomplete', null);
  const reached = long ? compare(worst, stop) <= 0 : compare(worst, stop) >= 0;
  if (!reached) return out('widened_unreached', net);
  const atFirstStop = sub(neg(oneR), fees);
  return out(compare(atFirstStop, net) >= 0 ? 'capped' : 'stopped', atFirstStop);
}

const JOURNAL_CANDLE_INTERVAL = '1m' satisfies VenueCandleInterval;
export const JOURNAL_CANDLES_PER_READ = 720;
const MINUTE_MS = VENUE_CANDLE_INTERVALS[JOURNAL_CANDLE_INTERVAL] * 1000;
const bucketOf = (t: Date) => Math.floor(t.getTime() / MINUTE_MS) * MINUTE_MS;

export function candlesCover(trip: RoundTrip, candles: readonly VenueCandle[]): boolean {
  const byMinute = new Map(candles.map((c) => [c.openAt.getTime(), c]));
  return trip.parts.every((p) => {
    const c = byMinute.get(bucketOf(p.filledAt));
    return c !== undefined && compare(c.lowPrice, p.price) <= 0 && compare(c.highPrice, p.price) >= 0;
  });
}

function sharedMinutes(trip: RoundTrip, fills: readonly UserVenueFill[]): number[] {
  const own = new Set(trip.parts.map((p) => p.fillId));
  const edges = [...new Set([bucketOf(trip.openedAt), bucketOf(trip.closedAt)])];
  return edges.filter((m) => fills.some((f) => f.symbol === trip.symbol && !own.has(f.fillId) && bucketOf(f.filledAt) === m));
}

type PriceRange = { readonly lowPrice: Amount; readonly highPrice: Amount };

function pricesIn(
  trip: RoundTrip,
  prints: readonly VenuePrint[] | null,
  { minute, from, to }: { readonly minute: number; readonly from: number; readonly to: number },
): PriceRange | null {
  const start = Math.max(minute, from);
  const end = Math.min(minute + MINUTE_MS - 1, to);
  const own = trip.parts.filter((p) => p.filledAt.getTime() >= start && p.filledAt.getTime() <= end).map((p) => p.price);
  const mine = prints?.filter((p) => p.symbol === trip.symbol) ?? [];
  const reaches = mine.some((p) => p.tradedAt.getTime() <= start);
  if (!reaches) return null;
  const seen = [...own, ...mine.filter((p) => p.tradedAt.getTime() >= start && p.tradedAt.getTime() <= end).map((p) => p.price)];
  if (seen.length === 0) return null;
  return { lowPrice: seen.reduce(min), highPrice: seen.reduce(max) };
}

/** All of it in dollars, or null where a part was paid in something else. */
export const fundingInDollars = (funding: readonly UserVenueFundingPayment[]): Amount | null =>
  funding.every((f) => isZero(f.amount) || isUsdSettlementAsset(f.asset)) ? sum(funding.map((f) => f.amount)) : null;

export function fundingFor(
  trip: RoundTrip,
  funding: readonly UserVenueFundingPayment[] | null,
  otherTrades: readonly Pick<TradeWindow, 'symbol' | 'side' | 'openedAt' | 'closedAt'>[] = [],
) {
  const { openedAt, closedAt } = trip;
  const tripWindow = { side: trip.side, openedAt: openedAt.getTime(), closedAt: closedAt.getTime() };
  const otherSameSide = otherTrades.filter((t) => t.symbol === trip.symbol && t.side === trip.side);
  const rows = (funding ?? []).filter((f) => f.symbol === trip.symbol);
  const windowOf = (f: UserVenueFundingPayment) => ({ periodAtMs: f.periodAt.getTime(), side: f.side, samples: f.samples });
  const paid = rows.filter((f) => fundingMatchesTrade(windowOf(f), tripWindow, otherSameSide));
  // A day's sum that is another trade's too can't be shared out, so nobody knows what this one paid.
  const unclear = rows.some((f) => !isZero(f.amount) && fundingUnclear(windowOf(f), tripWindow, otherSameSide));
  const fundingPriced = funding !== null && !unclear && paid.every((f) => isZero(f.amount) || isUsdSettlementAsset(f.asset));
  return {
    amount: fundingPriced ? sum(paid.map((f) => f.amount)) : null,
    count: funding === null ? null : paid.length,
  };
}

/** What these parts brought before funding, and what they cost. Null where the exchange didn't say a result, or took a fee in something that isn't a dollar. */
export function resultOf(parts: readonly TripPart[]) {
  const closes = parts.filter((p) => !p.opening);
  const venueFees = sum(parts.map((p) => p.venueFee));
  const builderFees = sum(parts.map((p) => p.builderFee));
  const fees = add(venueFees, builderFees);
  // Perp realisedPnl is in USD; never subtract non-USD fees (such as HYPE) or add non-USD funding into USD totals.
  const feesPriced = parts.every((p) => isUsdSettlementAsset(p.feeAsset) || isZero(add(p.venueFee, p.builderFee)));
  const realised = closes.some((p) => p.realisedPnl === null) ? null : sum(closes.map((p) => p.realisedPnl ?? ZERO));
  const adjustment = sum(closes.map((p) => p.settlementAdjustment ?? ZERO));
  const beforeFunding = realised === null || !feesPriced ? null : sub(add(realised, adjustment), fees);
  return { venueFees, builderFees, fees, feesPriced, realised, adjustment, beforeFunding };
}

export function journalTrade(
  trip: RoundTrip,
  levels: { stop: Amount | null; target: Amount | null; laterStops?: readonly Amount[] },
  read: {
    readonly candles: readonly VenueCandle[];
    readonly funding: readonly UserVenueFundingPayment[] | null;
    readonly otherTrades?: readonly Pick<TradeWindow, 'symbol' | 'side' | 'openedAt' | 'closedAt'>[];
    readonly boundary?: { readonly shared: readonly number[]; readonly prints: readonly VenuePrint[] | null };
  } & Partial<RulesContext>,
): JournalTradeFigures {
  const { candles, funding } = read;
  const opens = trip.parts.filter((p) => p.opening);
  const closes = trip.parts.filter((p) => !p.opening);
  const feeAsset = trip.feeAsset;
  if (trip.parts.some((p) => p.feeAsset !== feeAsset))
    throw new TradeJournalError(`a ${trip.symbol} trade was charged fees in more than one asset`, 'trade.journal_unavailable');
  const long = trip.side === 'long';
  const dir = long ? SCALE : neg(SCALE);
  const entry = averagePrice(opens);
  const exit = averagePrice(closes);
  const size = trip.largest;
  const opened = sum(opens.map((p) => p.amount));
  const { venueFees, builderFees, fees, feesPriced, realised, adjustment, beforeFunding } = resultOf(trip.parts);
  const { openedAt, closedAt } = trip;
  const paid = fundingFor(trip, funding, read.otherTrades);
  const net = beforeFunding === null || paid.amount === null ? null : add(beforeFunding, paid.amount);

  const fromEntry = candles.filter((c) => c.openAt.getTime() >= bucketOf(openedAt)).sort((a, b) => a.openAt.getTime() - b.openAt.getTime());
  const shared = new Set(read.boundary?.shared ?? []);
  const prints = read.boundary?.prints ?? null;
  const window: (PriceRange | null)[] = fromEntry
    .filter((c) => c.openAt.getTime() <= closedAt.getTime())
    .map((c) =>
      shared.has(c.openAt.getTime())
        ? pricesIn(trip, prints, { minute: c.openAt.getTime(), from: openedAt.getTime(), to: closedAt.getTime() })
        : c,
    );
  const complete = candlesCover(trip, candles) && window.every((c) => c !== null);
  const openMinute = bucketOf(openedAt);
  const planPath: PriceRange[] = fromEntry.flatMap((c) => {
    if (c.openAt.getTime() !== openMinute || !shared.has(openMinute)) return [c];
    const known = pricesIn(trip, prints, { minute: openMinute, from: openedAt.getTime(), to: Number.MAX_SAFE_INTEGER });
    if (known) return [known];
    const own = trip.parts.filter((p) => bucketOf(p.filledAt) === openMinute).map((p) => p.price);
    return own.length === 0 ? [] : [{ lowPrice: own.reduce(min), highPrice: own.reduce(max) }];
  });
  const excursion = (price: Amount, perUnit: Amount) => ({
    price: formatAmount(price),
    perUnit: formatAmount(perUnit),
    usd: formatAmount(mul(perUnit, size)),
    pct: formatAmount(roundTo(div(mul(perUnit, parseAmount('100')), entry), 2)),
  });
  let mae: JournalTradeFigures['excursion']['mae'] = null;
  let mfe: JournalTradeFigures['excursion']['mfe'] = null;
  if (complete) {
    const seen = window.filter((c): c is PriceRange => c !== null);
    const low = seen.map((c) => c.lowPrice).reduce(min);
    const high = seen.map((c) => c.highPrice).reduce(max);
    const worst = long ? low : high;
    const best = long ? high : low;
    mae = excursion(worst, max(ZERO, long ? sub(entry, worst) : sub(worst, entry)));
    mfe = excursion(best, max(ZERO, long ? sub(best, entry) : sub(entry, best)));
  }

  const risk = levels.stop === null ? null : mul(abs(sub(entry, levels.stop)), size);
  const rMultiple = risk === null || isZero(risk) || net === null ? null : roundTo(div(net, risk), 4);
  const rMissing =
    levels.stop === null
      ? 'no_stop_when_opened'
      : risk !== null && isZero(risk)
        ? 'stop_at_entry'
        : rMultiple === null
          ? 'no_result'
          : null;

  let disciplined: JournalTradeFigures['disciplined'] = { exit: 'no_plan', exitPrice: null, netPnl: null };
  if (levels.stop !== null || levels.target !== null) {
    disciplined = { exit: 'unresolved', exitPrice: null, netPnl: null };
    const { stop, target } = levels;
    for (const c of planPath) {
      const stopHit = stop !== null && (long ? compare(c.lowPrice, stop) <= 0 : compare(c.highPrice, stop) >= 0);
      const targetHit = target !== null && (long ? compare(c.highPrice, target) >= 0 : compare(c.lowPrice, target) <= 0);
      const level = stopHit ? stop : targetHit ? target : null;
      if (level === null) continue;
      const result = feesPriced ? sub(mul(mul(sub(level, entry), opened), dir), fees) : null;
      disciplined = {
        exit: stopHit ? 'stop' : 'target',
        exitPrice: formatAmount(level),
        netPnl: result === null ? null : formatAmount(result),
      };
      break;
    }
  }

  return {
    tradeId: trip.tradeId,
    symbol: trip.symbol,
    side: trip.side,
    openedAt: openedAt.toISOString(),
    closedAt: closedAt.toISOString(),
    entryPrice: formatAmount(entry),
    exitPrice: formatAmount(exit),
    size: formatAmount(size),
    fills: trip.parts.map((p) => ({
      fillId: p.fillId,
      filledAt: p.filledAt.toISOString(),
      side: p.side,
      price: formatAmount(p.price),
      amount: formatAmount(p.amount),
      venueFee: formatAmount(p.venueFee),
      builderFee: formatAmount(p.builderFee),
      feeAsset: p.feeAsset,
      opening: p.opening,
      split: p.split,
    })),
    feeAsset,
    realisedPnl: realised === null ? null : formatAmount(realised),
    ...(isZero(adjustment) ? {} : { settlementAdjustment: formatAmount(adjustment) }),
    venueFees: formatAmount(venueFees),
    builderFees: formatAmount(builderFees),
    funding: paid.amount === null ? null : formatAmount(paid.amount),
    fundingPayments: paid.count,
    netPnl: net === null ? null : formatAmount(net),
    plannedStop: levels.stop === null ? null : formatAmount(levels.stop),
    plannedTarget: levels.target === null ? null : formatAmount(levels.target),
    risk: risk === null ? null : formatAmount(risk),
    rMultiple: rMultiple === null ? null : formatAmount(rMultiple),
    rMissing,
    excursion: { interval: JOURNAL_CANDLE_INTERVAL, complete, mae, mfe },
    disciplined,
    rules: keepingRules({
      long,
      entry,
      size,
      fees: feesPriced ? fees : null,
      net,
      worst: mae === null ? null : parseAmount(mae.price),
      stop: levels.stop,
      laterStops: levels.laterStops ?? [],
      warned: read.warned ?? null,
      cooledDown: read.cooledDown ?? null,
    }),
    fillIds: [...new Set(trip.parts.map((p) => p.fillId))],
  };
}

export type JournalVenue = Pick<
  UserVenue,
  'venue' | 'markets' | 'fills' | 'positions' | 'orderHistory' | 'candles' | 'fundingPayments' | 'trades'
>;

export interface TradeJournalDeps {
  readonly venue: () => Promise<JournalVenue>;
  readonly account: (owner: string, subAccount: string | null) => Promise<UserVenueAccount>;
  readonly ownWallets: (userId: string, venueId: string) => Promise<readonly { readonly owner: string }[]>;
  readonly store: TradeJournalStore;
  readonly now: () => Date;
  readonly warned?: (key: { userId: string; venueId: string; owner: string }) => Promise<readonly DailyLossWarnedOrder[]>;
  readonly cooledDown?: (key: { userId: string; venueId: string; owner: string }) => Promise<readonly CoolDownWarnedOrder[]>;
  readonly doorActions?: Pick<PreparedActionStore, 'listByPrefix' | 'placedOrder'>;
}

export interface TradeJournalInput {
  readonly owner: string;
  readonly subAccount?: string | null;
  readonly since: string;
  readonly limit: number;
}

const DAY_MS = 86_400_000;

export async function readTradeJournal(deps: TradeJournalDeps, input: TradeJournalInput, userId: string): Promise<TradeJournal> {
  return (await workTradeJournal(deps, input, userId)).journal;
}

function replayBarsOf(trip: Pick<RoundTrip, 'openedAt' | 'closedAt'>, candles: readonly VenueCandle[]): ReplayBar[] {
  const from = bucketOf(trip.openedAt) - REPLAY_BARS_BEFORE_ENTRY * MINUTE_MS;
  return candles
    .filter((c) => c.openAt.getTime() >= from && c.openAt.getTime() <= trip.closedAt.getTime())
    .sort((a, b) => a.openAt.getTime() - b.openAt.getTime())
    .map((c) => ({
      openAt: c.openAt.toISOString(),
      openPrice: formatAmount(c.openPrice),
      highPrice: formatAmount(c.highPrice),
      lowPrice: formatAmount(c.lowPrice),
      closePrice: formatAmount(c.closePrice),
      baseVolume: formatAmount(c.baseVolume),
    }));
}

/** Older records can outlive their candles and orders. Keep their evidence and hypothetical exits intact. */
function settleRecord(
  trade: JournalTradeFigures,
  byId: ReadonlyMap<string, UserVenueFill>,
  paid?: ReturnType<typeof fundingFor>,
): JournalTradeFigures {
  const closes = trade.fills.filter((f) => !f.opening);
  const adjustment =
    trade.settlementAdjustment === undefined && closes.every((f) => byId.has(f.fillId))
      ? sum(closes.map((f) => byId.get(f.fillId)?.settlementAdjustment ?? ZERO))
      : ZERO;
  // A period can be published after the last fill. Reuse the chart even when its candles have aged out.
  const more =
    paid && paid.amount !== null && paid.count !== null && trade.funding !== null && paid.count > (trade.fundingPayments ?? 0)
      ? { funding: formatAmount(paid.amount), fundingPayments: paid.count, change: sub(paid.amount, parseAmount(trade.funding)) }
      : null;
  if (!more && isZero(adjustment)) return trade;
  const settled = { ...trade };
  if (!isZero(adjustment)) settled.settlementAdjustment = formatAmount(adjustment);
  if (more) {
    settled.funding = more.funding;
    settled.fundingPayments = more.fundingPayments;
  }
  if (trade.netPnl === null) return settled;
  const net = add(add(parseAmount(trade.netPnl), adjustment), more?.change ?? ZERO);
  settled.netPnl = formatAmount(net);
  if (trade.rMultiple !== null && trade.risk !== null) settled.rMultiple = formatAmount(roundTo(div(net, parseAmount(trade.risk)), 4));
  const { rules } = trade;
  if (rules.verdict === 'kept' || rules.verdict === 'no_stop' || rules.verdict === 'widened_unreached')
    settled.rules = { ...rules, netPnl: settled.netPnl };
  if ((rules.verdict === 'capped' || rules.verdict === 'stopped') && rules.netPnl !== null)
    settled.rules = { ...rules, verdict: compare(parseAmount(rules.netPnl), net) >= 0 ? 'capped' : 'stopped' };
  return settled;
}

const PRICES_SETTLE_MS = 3_600_000;
/**
 * Asking again brings no more prices: the trade went on for longer than one read reaches, or it was first read an hour after its close, when the
 * exchange lists every minute of it that it ever will.
 */
const pricesSettled = ({ trade, storedAt }: StoredJournalTrade): boolean => {
  const from = bucketOf(new Date(trade.openedAt)) - REPLAY_BARS_BEFORE_ENTRY * MINUTE_MS,
    closed = Date.parse(trade.closedAt);
  return (
    trade.funding !== null && (closed - from >= JOURNAL_CANDLES_PER_READ * MINUTE_MS || storedAt.getTime() - closed >= PRICES_SETTLE_MS)
  );
};

/** So long after a close a list of orders, also one that was kept for five minutes, names every stop that the trade had. */
const STOPS_LISTED_MS = 10 * 60_000;
const STOPS_KNOWN = 20_000;
/**
 * Whether the stop of a closed trade came later than its entry. That never changes again, and the venue tells it only with the whole history of orders:
 * the dearest read there is, which every open page would ask for every few minutes without one new trade.
 */
const stopsKnown = new WeakMap<TradeJournalStore, Map<string, boolean>>();

export async function workTradeJournal(
  deps: TradeJournalDeps,
  input: TradeJournalInput,
  userId: string,
): Promise<{ journal: TradeJournal; book: JournalBook }> {
  const now = deps.now();
  const since = new Date(input.since);
  if (Number.isNaN(since.getTime()) || since.getTime() > now.getTime() || now.getTime() - since.getTime() > TRADE_JOURNAL_MAX_DAYS * DAY_MS)
    throw new TradeJournalError(`since must be a time within the last ${TRADE_JOURNAL_MAX_DAYS} days`, 'trade.journal_request_invalid');
  if (!Number.isInteger(input.limit) || input.limit < 1 || input.limit > TRADE_JOURNAL_MAX_TRADES)
    throw new TradeJournalError(`limit must be a whole number from 1 to ${TRADE_JOURNAL_MAX_TRADES}`, 'trade.journal_request_invalid');
  const venue = await deps.venue();
  const candlesOf = venue.candles?.bind(venue);
  const historyOf = venue.orderHistory?.bind(venue);
  const fundingOf = venue.fundingPayments?.bind(venue);
  if (!historyOf || !candlesOf)
    throw new TradeJournalError('this venue publishes no order history or candles to journal from', 'trade.journal_unavailable');
  const named = (input.owner ?? '').trim().toLowerCase();
  if (!(await deps.ownWallets(userId, venue.venue.id)).some((w) => w.owner.toLowerCase() === named))
    throw new TradeJournalError(
      'The journal reads only a venue account your own wallet has signed for here; sign one action with that wallet on the desk first',
      'trade.journal_wallet_not_own',
    );
  const account = await deps.account(input.owner, input.subAccount ?? null);

  const fundingSince = new Date(Math.floor(since.getTime() / DAY_MS) * DAY_MS);
  const [markets, fills, positions, funding, warnings, moves, cooled] = await Promise.all([
    venue.markets(null),
    venue.fills(account, since),
    venue.positions(account),
    fundingOrUnknown(fundingOf, account, fundingSince),
    deps.warned ? deps.warned({ userId, venueId: venue.venue.id, owner: account.owner }) : Promise.resolve([]),
    deps.doorActions ? triggerMovesOf(deps.doorActions, userId, account.owner) : Promise.resolve([]),
    deps.cooledDown ? deps.cooledDown({ userId, venueId: venue.venue.id, owner: account.owner }) : Promise.resolve([]),
  ]);
  const warnedBy = new Map(warnings.map((w) => [w.venueClientOrderId.toLowerCase(), w]));
  const cooledBy = new Map(cooled.map((w) => [w.venueClientOrderId.toLowerCase(), w]));
  const openedBy = <W>(trip: RoundTrip, by: ReadonlyMap<string, W>): W | null =>
    trip.parts.flatMap((p) => {
      const w = p.opening && p.venueClientOrderId ? by.get(p.venueClientOrderId.toLowerCase()) : undefined;
      return w ? [w] : [];
    })[0] ?? null;
  const { perpFills, done: allTrips, windows } = tradesOfAccount(markets.value, fills.value, positions.value);
  const trips = allTrips.sort((a, b) => b.closedAt.getTime() - a.closedAt.getTime()).slice(0, input.limit);

  const book = { venueId: account.venueId, owner: account.owner, subAccount: account.subAccount };
  const byId = new Map(perpFills.map((f) => [f.fillId, f]));
  const keptComplete = new Map(
    (await deps.store.list(book, since, TRADE_JOURNAL_MAX_TRADES))
      .filter((r) => journalTradeComplete(r.trade) || pricesSettled(r))
      .map((r) => [r.trade.tradeId, r.trade] as const),
  );
  const keptOf = (trip: RoundTrip): JournalTradeFigures | null => {
    const kept = keptComplete.get(trip.tradeId);
    return kept && sameFills(kept.fillIds, [...new Set(trip.parts.map((p) => p.fillId))]) ? kept : null;
  };
  const stops = stopsKnown.get(deps.store) ?? new Map<string, boolean>();
  stopsKnown.set(deps.store, stops);
  const knownAs = (trip: RoundTrip) => `${book.venueId}:${book.owner.toLowerCase()}:${book.subAccount ?? ''}:${trip.tradeId}`;
  const isKnown = (trip: RoundTrip) => keptOf(trip) !== null && stops.has(knownAs(trip));
  const orders = trips.every(isKnown) ? [] : (await historyOf(account)).value;
  const stopLater = new Set<string>();
  for (const trip of trips) {
    const later = isKnown(trip) ? stops.get(knownAs(trip)) === true : stopCameLater(trip, orders);
    if (later) stopLater.add(trip.tradeId);
    if (isKnown(trip) || now.getTime() - trip.closedAt.getTime() < STOPS_LISTED_MS) continue;
    const [oldest] = stops.keys();
    if (oldest !== undefined && stops.size >= STOPS_KNOWN) stops.delete(oldest);
    stops.set(knownAs(trip), later);
  }
  // Also for a trade that was kept with a risk before this was asked.
  const risked = (trade: JournalTradeFigures) => (stopLater.has(trade.tradeId) ? openedWithoutStop(trade) : trade);
  const candleReads = new Map<string, Promise<readonly VenueCandle[]>>();
  const tradesOf = venue.trades?.bind(venue);
  const printReads = new Map<string, Promise<readonly VenuePrint[] | null>>();
  const printsFor = (symbol: string) => {
    let read = printReads.get(symbol);
    if (!read) {
      read = tradesOf ? printsOrUnknown(tradesOf, symbol) : Promise.resolve(null);
      printReads.set(symbol, read);
    }
    return read;
  };
  const replays: KeptReplay[] = [];
  const worked = await Promise.all(
    trips.map(async (trip) => {
      const kept = keptOf(trip);
      const otherTrades = windows.filter((w) => w.symbol === trip.symbol && w.id !== trip.tradeId);
      if (kept) return settleRecord(kept, byId, fundingFor(trip, funding?.value ?? null, otherTrades));
      const from = new Date(bucketOf(trip.openedAt) - REPLAY_BARS_BEFORE_ENTRY * MINUTE_MS);
      const key = `${trip.symbol}|${from.getTime()}`;
      let read = candleReads.get(key);
      if (!read) {
        read = candlesOf(trip.symbol, JOURNAL_CANDLE_INTERVAL, { limit: JOURNAL_CANDLES_PER_READ, since: from }).then((r) => r.value);
        candleReads.set(key, read);
      }
      const warned = openedBy(trip, warnedBy);
      const cooledDown = openedBy(trip, cooledBy);
      const candles = await read;
      const shared = sharedMinutes(trip, perpFills);
      const prints = shared.length === 0 ? null : await printsFor(trip.symbol);
      const trade = journalTrade(trip, plannedLevels(trip, orders, moves), {
        candles,
        boundary: { shared, prints },
        funding: funding?.value ?? null,
        otherTrades,
        warned,
        cooledDown,
      });
      replays.push({
        tradeId: trade.tradeId,
        complete: trade.excursion.complete,
        interval: JOURNAL_CANDLE_INTERVAL,
        bars: replayBarsOf(trip, candles),
        stops: stopTimeline(trip, orders, moves).map((x) => ({ price: formatAmount(x.price), placedAt: x.placedAt.toISOString() })),
      });
      return risked(trade);
    }),
  );
  await deps.store.keep(book, { trades: worked, at: now, observed: new Set(perpFills.map((f) => f.fillId)) });
  await deps.store.keepReplays(book, replays, now);
  const onVenue = new Set(worked.map((t) => t.tradeId));
  const trades = (await deps.store.list(book, since, input.limit)).map(({ trade, storedAt }) => ({
    ...settleRecord(risked(trade), byId),
    storedAt: storedAt.toISOString(),
    source: onVenue.has(trade.tradeId) ? ('venue' as const) : ('record' as const),
  }));

  const known = trades.flatMap((t) => (t.netPnl === null ? [] : [t.netPnl]));
  const resolved = trades.flatMap((t) =>
    t.disciplined.netPnl === null || t.netPnl === null ? [] : [{ actual: t.netPnl, disciplined: t.disciplined.netPnl }],
  );
  const total = (xs: readonly string[]) => formatAmount(sum(xs.map((x) => parseAmount(x))));
  const journal: TradeJournal = {
    venue: { id: venue.venue.id, name: venue.venue.displayName, test: isTestVenue(venue.venue) },
    owner: account.owner,
    subAccount: account.subAccount,
    since: since.toISOString(),
    asOf: fills.asOf.toISOString(),
    trades,
    totals: {
      count: trades.length,
      netPnl: total(known),
      netUnknown: trades.length - known.length,
      disciplinedCount: resolved.length,
      actualNetPnlOfDisciplined: total(resolved.map((t) => t.actual)),
      disciplinedNetPnl: total(resolved.map((t) => t.disciplined)),
      rulesNetPnl: total(trades.flatMap((t) => (t.rules.netPnl === null ? [] : [t.rules.netPnl]))),
    },
  };
  return { journal, book };
}

const JOURNAL_PRINTS_PER_READ = 500;

async function printsOrUnknown(tradesOf: NonNullable<UserVenue['trades']>, symbol: string): Promise<readonly VenuePrint[] | null> {
  try {
    return (await tradesOf(symbol, JOURNAL_PRINTS_PER_READ)).value;
  } catch (err) {
    if (err instanceof VenueRefusalError && err.refusal.code === 'not_offered') return null;
    throw err;
  }
}

export async function fundingOrUnknown(
  fundingOf: JournalVenue['fundingPayments'],
  account: UserVenueAccount,
  since: Date,
): Promise<AsOf<readonly UserVenueFundingPayment[]> | null> {
  if (!fundingOf) return null;
  try {
    return await fundingOf(account, since);
  } catch (err) {
    if (err instanceof VenueRefusalError && err.refusal.code === 'not_offered') return null;
    throw err;
  }
}

export function journalRefusal(err: unknown): TradeJournalError | undefined {
  if (err instanceof TradeJournalError) return err;
  if (err instanceof VenueRefusalError) return new TradeJournalError(err.refusal.detail, 'trade.journal_unavailable');
  return undefined;
}
