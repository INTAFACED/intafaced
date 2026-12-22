import { displayAmount, formatAmount, parseAmount } from '../../../../shared/money';
import { fractionDigits } from '../../../../data/decimal';
import type { VenueCandle } from '../../venue-api';
import { builtBars } from '../../../../data/built-candles';
import { forwardFill, type OhlcvRow } from '../../../../data/derive';
import type { Candle } from '../../../../data/types';
import { intervalMs, isBuilt, type ChartInterval } from '../../../../shared/chart-intervals';

export const BOOK_DEPTH = 10;
export const TAPE_ROWS = 30;
export const CANDLE_LIMIT = 240;

export { intervalLabel } from '../../../../shared/chart-intervals';

export function venueChartCandles(
  rows: readonly VenueCandle[],
  interval: ChartInterval,
  nowMs: number,
  limit: number = CANDLE_LIMIT,
): Candle[] {
  const ohlcv: OhlcvRow[] = rows.map((c) => [Date.parse(c.openAt), c.openPrice, c.highPrice, c.lowPrice, c.closePrice, c.baseVolume]);
  if (isBuilt(interval)) return builtBars(ohlcv, interval, nowMs).slice(-limit);
  if (interval === '1w') return ohlcv.map(([t, o, h, l, c, v]) => ({ t, o, h, l, c, v, filled: false }));
  const stepMs = intervalMs(interval);
  return forwardFill(ohlcv, { stepMs, nowMs, fromMs: Math.floor(nowMs / stepMs) * stepMs - (limit - 1) * stepMs }).slice(-limit);
}

export function spreadText(
  bid: string | undefined,
  ask: string | undefined,
  t: (key: 'Spread value', values: { spread: string; bps: string }) => string,
): string | undefined {
  if (!bid || !ask) return undefined;
  const b = parseAmount(bid);
  const diff = parseAmount(ask) - b;
  if (b <= 0n || diff < 0n) return undefined;
  const tenths = (diff * 100_000n) / b;
  return t('Spread value', { spread: formatAmount(diff), bps: `${tenths / 10n}.${tenths % 10n}` });
}

export function columnFormat(values: readonly string[], step: string): (value: string) => string {
  const cap = fractionDigits(step) ?? 0;
  const places = Math.min(cap, Math.max(0, ...values.map((v) => fractionDigits(v) ?? 0)));
  return (value) => displayAmount(value, places);
}

export function withDepth(asks: readonly VenueLevel[], bids: readonly VenueLevel[]) {
  const total = (levels: readonly VenueLevel[]) => levels.reduce((sum, l) => sum + parseAmount(l.amount), 0n);
  const whole = [total(asks), total(bids)].reduce((a, b) => (a > b ? a : b));
  const side = (levels: readonly VenueLevel[]) => {
    let running = 0n;
    return levels.map((l) => {
      running += parseAmount(l.amount);
      const milli = whole > 0n ? (running * 1000n) / whole : 0n;
      return { ...l, depth: formatAmount(milli * (parseAmount('1') / 1000n)) };
    });
  };
  return { asks: side(asks), bids: side(bids) };
}
type VenueLevel = { price: string; amount: string };
