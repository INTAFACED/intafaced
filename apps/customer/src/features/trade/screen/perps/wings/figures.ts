import { add, dec, ratio, SCALE, str, sub, times, ZERO, type Scaled } from '../../../../../data/decimal';
import type { VenueFill, VenueFundingPayment, VenueMarket, VenueOrder, VenuePosition } from '../../../venue-api';
import type { ProtectionView } from '@intafaced/contracts/trade-venue-door';
import { utcDay } from '../../../../../shared/time';
import { positionValue } from '../../futures/position-figures';
import { resultOf } from '../day-results';

const HUNDRED = 100n * SCALE;
const absOf = (value: Scaled): Scaled => (value < 0n ? -value : value);
const signed = (position: Pick<VenuePosition, 'side'>, value: Scaled): Scaled => (position.side === 'long' ? value : -value);
const byLargest =
  <T>(of: (one: T) => Scaled) =>
  (a: T, b: T) => {
    const [x, y] = [absOf(of(a)), absOf(of(b))];
    return x === y ? 0 : x > y ? -1 : 1;
  };

const byNearest =
  <T>(of: (one: T) => Scaled) =>
  (a: T, b: T) => {
    const [x, y] = [absOf(of(a)), absOf(of(b))];
    return x === y ? 0 : x < y ? -1 : 1;
  };

export function percentOfWhole(part: Scaled, whole: Scaled): string {
  const share = ratio(absOf(part), absOf(whole));
  if (share === null) return '0%';
  const capped = share > SCALE ? SCALE : share;
  return `${str((capped * HUNDRED) / SCALE)}%`;
}

export const largestOf = (values: readonly Scaled[]): Scaled => values.reduce((most, one) => (absOf(one) > most ? absOf(one) : most), ZERO);

export interface CoinExposure {
  symbol: string;
  value: Scaled;
}
export function exposureByCoin(positions: readonly VenuePosition[]): CoinExposure[] {
  return positions
    .flatMap((position) => {
      const value = dec(positionValue(position));
      return value === null ? [] : [{ symbol: position.symbol, value: signed(position, value) }];
    })
    .sort(byLargest((one) => one.value));
}

export function awayOf(price: string | null, mark: string | null): string | null {
  const at = dec(price);
  const now = dec(mark);
  if (at === null || now === null) return null;
  const away = ratio(absOf(sub(at, now)), now);
  return away === null ? null : str(away);
}

export interface AtRisk {
  position: VenuePosition;
  liquidation: string;
  away: string;
}
export function nearestToLiquidation(positions: readonly VenuePosition[]): AtRisk[] {
  return positions
    .flatMap((position) => {
      const liquidation = position.liquidationPrice.known ? position.liquidationPrice.value : null;
      const away = awayOf(liquidation, position.markPrice);
      return liquidation === null || away === null ? [] : [{ position, liquidation, away }];
    })
    .sort(byNearest((one) => dec(one.away) ?? ZERO));
}

export interface MoveResult {
  percent: number;
  pnl: string;
  equity: string;
  marginRatio: string | null;
  liquidated: number;
}
const MARKET_MOVES = [-20, -10, -5, 5, 10, 20] as const;
export function ifMarketsMove(positions: readonly VenuePosition[], equity: string, usedMargin: string): MoveResult[] | null {
  const held = dec(equity);
  const used = dec(usedMargin);
  const read = positions.flatMap((position) => {
    const size = dec(position.size);
    const mark = dec(position.markPrice);
    const liquidation = position.liquidationPrice.known ? dec(position.liquidationPrice.value) : null;
    return size === null || mark === null ? [] : [{ position, size, mark, liquidation }];
  });
  if (held === null || used === null || read.length < positions.length) return null;
  return MARKET_MOVES.map((percent) => {
    let pnl = ZERO;
    let liquidated = 0;
    for (const { position, size, mark, liquidation } of read) {
      const change = (mark * BigInt(percent)) / 100n;
      pnl = add(pnl, signed(position, times(change, size)));
      const there = add(mark, change);
      if (liquidation !== null && (position.side === 'long' ? there <= liquidation : there >= liquidation)) liquidated += 1;
    }
    const after = add(held, pnl);
    const left = after > 0n ? ratio(used, after) : null;
    return { percent, pnl: str(pnl), equity: str(after), marginRatio: left === null ? null : str(left), liquidated };
  });
}

export interface NextFunding {
  position: VenuePosition;
  rate: string;
  value: string;
  pays: string;
}
export function nextFundingOf(positions: readonly VenuePosition[], markets: readonly VenueMarket[]): NextFunding[] {
  return positions
    .flatMap((position) => {
      const market = markets.find((one) => one.symbol === position.symbol);
      const value = dec(positionValue(position));
      const rate = market?.funding.known ? dec(market.funding.value.rate) : null;
      if (value === null || rate === null) return [];
      return [{ position, rate: str(rate), value: str(value), pays: str(-signed(position, times(value, rate))) }];
    })
    .sort(byLargest((one) => dec(one.pays) ?? ZERO));
}

export const sumOf = (values: readonly string[]): string => str(values.reduce((sum: Scaled, one) => add(sum, dec(one) ?? ZERO), ZERO));

const ARMED = 'armed';
const exitPrice = (one: ProtectionView): string | null => one.currentTrigger ?? one.triggerPrice;

export type ProtectionRead = readonly ProtectionView[] | null;
export function exitPricesOf(
  position: VenuePosition,
  protections: readonly ProtectionView[],
): { target: string | null; stop: string | null } {
  const mark = dec(position.markPrice) ?? ZERO;
  const nearest = (role: ProtectionView['role']) =>
    protections
      .filter((one) => one.symbol === position.symbol && one.role === role && one.status === ARMED)
      .flatMap((one) => exitPrice(one) ?? [])
      .sort(byNearest((price) => sub(dec(price) ?? ZERO, mark)))[0] ?? null;
  return { target: nearest('take_profit'), stop: nearest('stop_loss') };
}

export interface ExitsHit {
  result: string;
  covered: number;
  open: number;
}
export function ifExitsHit(
  positions: readonly VenuePosition[],
  protections: readonly ProtectionView[],
  role: ProtectionView['role'],
): ExitsHit | null {
  let result = ZERO;
  let covered = 0;
  for (const position of positions) {
    const entry = dec(position.entryPrice);
    const held = dec(position.size);
    if (entry === null || held === null) continue;
    let left = held;
    const exits = protections
      .filter((one) => one.symbol === position.symbol && one.role === role && one.status === ARMED)
      .flatMap((one) => {
        const price = dec(exitPrice(one));
        const asked = dec(one.quantity);
        return price === null || asked === null ? [] : [{ price, asked }];
      })
      .sort(byNearest((one) => sub(one.price, dec(position.markPrice) ?? entry)));
    for (const { price, asked } of exits) {
      const size = asked > left ? left : asked;
      result = add(result, signed(position, times(sub(price, entry), size)));
      left = sub(left, size);
    }
    if (exits.length > 0) covered += 1;
  }
  return covered === 0 ? null : { result: str(result), covered, open: positions.length };
}

export interface WaitingPrice {
  key: string;
  symbol: string;
  kind: 'limit' | 'stop' | 'target';
  side: 'buy' | 'sell';
  price: string;
  mark: string;
  away: string;
  size: string;
}
export function nearestToFill(
  orders: readonly VenueOrder[],
  protections: readonly ProtectionView[],
  markOf: (symbol: string) => string | null,
): WaitingPrice[] {
  const waiting = [
    ...orders.map((order, i) => ({
      key: `order:${order.venueOrderId ?? order.venueClientOrderId ?? i}`,
      symbol: order.symbol,
      kind: order.trigger ? (order.trigger.role === 'take_profit' ? ('target' as const) : ('stop' as const)) : ('limit' as const),
      side: order.side,
      price: order.trigger?.price ?? order.price,
      size: order.remaining,
      ours: order.venueClientOrderId,
    })),
    ...protections
      .filter((one) => one.status === ARMED)
      .map((one) => ({
        key: `exit:${one.id}`,
        symbol: one.symbol,
        kind: one.role === 'take_profit' ? ('target' as const) : ('stop' as const),
        side: one.side,
        price: exitPrice(one),
        size: one.quantity,
        ours: one.venueClientOrderId,
      })),
  ];
  const seen = new Set<string>();
  return waiting
    .flatMap(({ ours, price, ...one }) => {
      if (ours !== null && seen.has(ours)) return [];
      if (ours !== null) seen.add(ours);
      const mark = markOf(one.symbol);
      const away = awayOf(price, mark);
      return price === null || mark === null || away === null ? [] : [{ ...one, price, mark, away }];
    })
    .sort(byNearest((one) => dec(one.away) ?? ZERO));
}

export function resultByMarket(fills: readonly VenueFill[], asset: string): CoinExposure[] {
  const sums = new Map<string, Scaled | null>();
  for (const fill of fills) {
    if (fill.realisedPnl === null) continue;
    const sum = sums.get(fill.symbol);
    const result = resultOf(fill, asset);
    sums.set(fill.symbol, sum === null || result === null ? null : add(sum ?? ZERO, result));
  }
  return [...sums].flatMap(([symbol, value]) => (value === null ? [] : [{ symbol, value }])).sort(byLargest((one) => one.value));
}

export function fundingByDay(payments: readonly VenueFundingPayment[], days: readonly string[]): { day: string; value: Scaled }[] {
  const sums = new Map<string, Scaled>();
  for (const payment of payments) {
    const day = utcDay(Date.parse(payment.periodAt));
    sums.set(day, add(sums.get(day) ?? ZERO, dec(payment.amount) ?? ZERO));
  }
  return days.map((day) => ({ day, value: sums.get(day) ?? ZERO }));
}

export interface BookSide {
  price: Scaled;
  total: Scaled;
}
export function depthWithin(levels: readonly { price: string; amount: string }[], middle: Scaled, reach: Scaled): BookSide[] {
  const out: BookSide[] = [];
  let total = ZERO;
  for (const level of levels) {
    const price = dec(level.price);
    const amount = dec(level.amount);
    if (price === null || amount === null || absOf(sub(price, middle)) > reach) continue;
    total = add(total, times(price, amount));
    out.push({ price, total });
  }
  return out;
}
