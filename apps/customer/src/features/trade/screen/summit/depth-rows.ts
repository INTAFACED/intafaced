import { SCALE, roundScaled, times, toFixedString } from '../../../../data/decimal';
import { displayAmount, parseAmount } from '../../../../shared/money';
import type { VenueMarket, VenueOrder } from '../../venue-api';
import { priceStepOf } from '../perps/price-step';

export type DepthSide = 'ask' | 'bid';
export type DepthUnit = 'base' | 'quote';
export interface RawLevel {
  readonly price: string;
  readonly amount: string;
}
export interface DepthLevel {
  readonly price: bigint;
  readonly amount: bigint;
  readonly total: bigint;
  readonly atLeast: boolean;
}

const lower = (value: bigint, step: bigint) => value - (value % step);
const upper = (value: bigint, step: bigint) => (value % step === 0n ? value : lower(value, step) + step);
export const levelOf = (price: bigint, step: bigint, side: DepthSide) => (side === 'bid' ? lower(price, step) : upper(price, step));
const bestFirst = (side: DepthSide) => (a: bigint, b: bigint) => (a === b ? 0 : a < b === (side === 'ask') ? -1 : 1);

export function groupLevels(raw: readonly RawLevel[], step: bigint, side: DepthSide, unit: DepthUnit = 'base'): DepthLevel[] {
  const sums = new Map<bigint, bigint>();
  const read: bigint[] = [];
  for (const { price, amount } of raw) {
    const at = parseAmount(price);
    const size = parseAmount(amount);
    const level = levelOf(at, step, side);
    if (size <= 0n || level <= 0n) continue;
    read.push(at);
    sums.set(level, (sums.get(level) ?? 0n) + (unit === 'quote' ? times(at, size) : size));
  }
  const order = bestFirst(side);
  const outermost = read.sort(order).at(-1);
  let total = 0n;
  return [...sums.entries()]
    .sort(([a], [b]) => order(a, b))
    .map(([price, amount], i, all) => {
      total += amount;
      return { price, amount, total, atLeast: i === all.length - 1 && outermost !== price };
    });
}

export function baseStepOf(market: Pick<VenueMarket, 'tickSize' | 'priceSignificantFigures'>, prices: readonly string[]): bigint {
  const digits = Math.max(0, ...prices.map((price) => price.split('.')[1]?.replace(/0+$/, '').length ?? 0));
  const finest = SCALE / 10n ** BigInt(digits);
  const steps = [parseAmount(priceStepOf(market, prices[0] ?? null)), parseAmount(market.tickSize)];
  return steps.find((step) => step > 0n && prices.every((price) => parseAmount(price) % step === 0n)) ?? finest;
}

const MULTIPLES = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1_000, 2_000, 5_000, 10_000] as const;
const COARSEST_SHARE = 100n;

export const stepChoices = (base: bigint, price: bigint | null): number[] =>
  MULTIPLES.filter((many) => many === 1 || (price !== null && base * BigInt(many) * COARSEST_SHARE <= price));

const SPREAD_ROWS = 3n;
export function fittingChoice(base: bigint, spread: bigint | null, choices: readonly number[]): number {
  if (spread === null) return 1;
  return choices.find((many) => spread <= base * BigInt(many) * SPREAD_ROWS) ?? choices.at(-1) ?? 1;
}

export const heldChoice = (kept: number, choices: readonly number[]): number => choices.filter((many) => many <= kept).at(-1) ?? 1;

export function middleOf(bid: bigint | null, ask: bigint | null, last: bigint | null, step: bigint): bigint | null {
  const at = bid !== null && ask !== null ? (bid + ask) / 2n : (bid ?? ask ?? last);
  return at === null ? null : lower(at, step);
}

export interface AxisRow {
  readonly price: bigint;
  readonly bid: DepthLevel | null;
  readonly ask: DepthLevel | null;
}
export function axisRows(
  centre: bigint,
  step: bigint,
  count: number,
  sides: { readonly bids: readonly DepthLevel[]; readonly asks: readonly DepthLevel[] },
): AxisRow[] {
  const bids = new Map(sides.bids.map((level) => [level.price, level]));
  const asks = new Map(sides.asks.map((level) => [level.price, level]));
  const top = centre + step * BigInt(Math.floor(count / 2));
  return Array.from({ length: count }, (_, i) => {
    const price = top - step * BigInt(i);
    return { price, bid: bids.get(price) ?? null, ask: asks.get(price) ?? null };
  });
}

const LEADS = [10n, 15n, 20n, 30n, 40n, 50n, 60n, 80n, 100n];
export function steadyScale(most: bigint): bigint {
  if (most <= 0n) return 0n;
  const power = 10n ** BigInt(most.toString().length - 1);
  return (power * (LEADS.find((lead) => power * lead >= most * 10n) ?? 100n)) / 10n;
}
export const shareOf = (amount: bigint, scale: bigint): string => {
  if (scale <= 0n || amount <= 0n) return '0';
  const share = (amount * SCALE) / scale;
  return toFixedString(share > SCALE ? SCALE : share, 3);
};

export function placesFor(amounts: readonly bigint[], most: number): number {
  const sorted = [...amounts].filter((amount) => amount > 0n).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const middle = sorted[Math.floor(sorted.length / 2)];
  if (middle === undefined) return Math.min(2, most);
  const wholeDigits = middle.toString().length - SCALE.toString().length + 1;
  return Math.min(most, Math.max(0, 3 - Math.max(wholeDigits, -5)));
}

const SHORT = [
  { from: 1_000_000_000n, per: 1_000_000_000n, mark: 'B', places: 2 },
  { from: 1_000_000n, per: 1_000_000n, mark: 'M', places: 2 },
  { from: 10_000n, per: 1_000n, mark: 'K', places: 1 },
] as const;
export function sizeWords(amount: bigint, places: number): string {
  for (const { from, per, mark, places: short } of SHORT)
    if (amount >= from * SCALE) return `${displayAmount(toFixedString(roundScaled(amount / per, short), short))}${mark}`;
  const rounded = roundScaled(amount, places);
  if (rounded === 0n && amount > 0n) return `<${toFixedString(SCALE / 10n ** BigInt(places), places)}`;
  return displayAmount(toFixedString(rounded, places));
}

export interface OwnMark {
  readonly size: bigint;
  readonly orders: number;
  readonly waiting: boolean;
}
export const ownKey = (side: DepthSide, price: bigint) => `${side}:${price}`;
export function ownMarks(orders: readonly VenueOrder[], symbol: string, step: bigint): Map<string, OwnMark> {
  const marks = new Map<string, OwnMark>();
  for (const order of orders) {
    if (order.symbol !== symbol) continue;
    const at = parseAmount(order.trigger?.price ?? order.price);
    const size = parseAmount(order.remaining);
    if (at <= 0n || size <= 0n) continue;
    const side = order.side === 'buy' ? 'bid' : 'ask';
    const key = ownKey(side, levelOf(at, step, side));
    const had = marks.get(key);
    marks.set(key, {
      size: (had?.size ?? 0n) + size,
      orders: (had?.orders ?? 0) + 1,
      waiting: (had?.waiting ?? true) && Boolean(order.trigger),
    });
  }
  return marks;
}

export const crosses = (side: DepthSide, price: bigint, best: { readonly bid: bigint | null; readonly ask: bigint | null }): boolean =>
  side === 'bid' ? best.ask !== null && price >= best.ask : best.bid !== null && price <= best.bid;

export const turnOf = (prices: readonly string[]): 'up' | 'down' | 'flat' => {
  const [last] = prices;
  const before = prices.find((price) => price !== last);
  if (last === undefined || before === undefined) return 'flat';
  return parseAmount(last) > parseAmount(before) ? 'up' : 'down';
};
