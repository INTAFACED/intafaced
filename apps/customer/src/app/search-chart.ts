import { formatAmount, parseAmount } from '../shared/money';
import { chartValue } from '../shared/chart-value';
import { num } from '../data/figures';

export interface PricePoint {
  at: number;
  price: string;
}
export type CardRange = '1D' | '1W' | '1M' | '1Y';
export const CARD_RANGES: readonly CardRange[] = ['1D', '1W', '1M', '1Y'];
const DAYS: Record<Exclude<CardRange, '1D'>, number> = { '1W': 7, '1M': 30, '1Y': 365 };

type Candle = { openAt: string; openPrice: string; closePrice: string };

const HOURS_IN_DAY = 24;
export const pastDay = (hours: readonly Candle[] | undefined) => hours?.slice(-HOURS_IN_DAY);

export function pointsOf(
  range: CardRange,
  day: readonly Candle[] | undefined,
  year: readonly Candle[] | undefined,
): PricePoint[] | undefined {
  const candles = range === '1D' ? pastDay(day) : year?.slice(-DAYS[range]);
  if (!candles?.length) return undefined;
  return candles.map((candle) => ({ at: Date.parse(candle.openAt), price: candle.closePrice }));
}

export function changeAcross(candles: readonly Candle[]): string | null {
  const first = candles[0];
  const last = candles.at(-1);
  if (!first || !last) return null;
  const from = parseAmount(first.openPrice);
  return from > 0n ? formatAmount(((parseAmount(last.closePrice) - from) * 10n ** 18n) / from) : null;
}

export const yearPart = (range: Exclude<CardRange, '1D'>, year: readonly Candle[] | undefined) => {
  const candles = year?.slice(-DAYS[range]) ?? [];
  return { candles, whole: candles.length === DAYS[range] };
};

const DAY_MS = 86_400_000;
export function lastDailyClose(year: readonly Candle[] | undefined, now: number): string | null {
  const today = Math.floor(now / DAY_MS) * DAY_MS;
  return year?.findLast((candle) => Date.parse(candle.openAt) < today)?.closePrice ?? null;
}

export interface CardChart {
  line: string;
  area: string;
  level: number | null;
  prices: readonly { y: number; text: string }[];
  times: readonly { x: number; at: number }[];
}

const WIDE = 1000;
const TALL = 100;
const AIR = 0.06;
const NICE = [1, 2, 2.5, 5, 10];
const PRICE_LINES = 4;
const TIME_LABELS = 5;

function niceStep(span: number): { step: number; places: number } {
  const rough = span / PRICE_LINES;
  const power = Math.floor(Math.log10(rough));
  const unit = 10 ** power;
  const nice = NICE.find((one) => one * unit >= rough) ?? 10;
  return { step: nice * unit, places: Math.max(0, -power + (nice === 2.5 ? 1 : 0)) };
}

const place = (spot: number) => Math.round(spot * 100) / 100;

function axisPrice(value: number, places: number): string {
  const smallest = 10n ** BigInt(18 - Math.min(places, 18));
  return num.historyAxisPrice(formatAmount(BigInt(Math.round(value * 10 ** places)) * smallest), formatAmount(smallest));
}

export function cardChart(points: readonly PricePoint[], close: string | null): CardChart | null {
  const values = points.map((point) => chartValue(point.price)).filter(Number.isFinite);
  if (values.length < 2 || values.length !== points.length) return null;
  let low = Math.min(...values);
  let high = Math.max(...values);
  const level = close === null ? null : chartValue(close);
  const near = level !== null && level > low - (high - low) && level < high + (high - low);
  if (near) {
    low = Math.min(low, level);
    high = Math.max(high, level);
  }
  if (high === low) {
    high += Math.abs(high) / 100 || 1;
    low -= Math.abs(low) / 100 || 1;
  }
  const air = (high - low) * AIR;
  low -= air;
  high += air;
  const y = (value: number) => TALL - ((value - low) / (high - low)) * TALL;
  const x = (at: number) => (at / (values.length - 1)) * WIDE;
  const line = values.map((value, at) => `${at ? 'L' : 'M'}${place(x(at))} ${place(y(value))}`).join('');
  const { step, places } = niceStep(high - low);
  const prices: { y: number; text: string }[] = [];
  for (let tick = Math.ceil(low / step); tick * step <= high; tick++)
    prices.push({ y: y(tick * step), text: axisPrice(tick * step, places) });
  const labels = Math.min(TIME_LABELS, values.length);
  return {
    line,
    area: `${line}L${WIDE} ${TALL}L0 ${TALL}Z`,
    level: near ? y(level) : null,
    prices,
    times: Array.from({ length: labels }, (_, i) => {
      const at = Math.round((i / (labels - 1)) * (values.length - 1));
      return { x: x(at) / WIDE, at: points[at]!.at };
    }),
  };
}
