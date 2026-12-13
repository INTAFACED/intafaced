import { TIMEFRAME_MS } from '@intafaced/exchange-contract/schemas';
import { dec, decOrNull, fractionDigits, ratio, sub } from '../../../../data/decimal';
import { fmtAmount, fmtPct, fmtPrice } from '../../../../data/format';
import type { Candle, Decimal } from '../../../../data/types';
import { chartValue } from '../../../../shared/chart-value';
import { numberFormatter } from '@intafaced/i18n/display';

export const toSeconds = (ms: number): number => Math.floor(ms / 1000);

export interface Bar {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

export const toBar = (c: Candle): Bar => ({
  time: toSeconds(c.t),
  open: chartValue(c.o),
  high: chartValue(c.h),
  low: chartValue(c.l),
  close: chartValue(c.c),
});

export const toLinePoint = (c: Candle): { time: number; value: number } => ({ time: toSeconds(c.t), value: chartValue(c.c) });

export function toVolumeBar(c: Candle, colors: { up: string; down: string }): { time: number; value: number; color: string } {
  return { time: toSeconds(c.t), value: chartValue(c.v), color: chartValue(c.c) >= chartValue(c.o) ? colors.up : colors.down };
}

export function movingAverage(candles: readonly Candle[], period: number): Array<{ time: number; value: number }> {
  const out: Array<{ time: number; value: number }> = [];
  let sum = 0;
  const closes = candles.map((c) => chartValue(c.c));
  for (let i = 0; i < closes.length; i += 1) {
    sum += closes[i]!;
    if (i >= period) sum -= closes[i - period]!;
    if (i >= period - 1) out.push({ time: toSeconds(candles[i]!.t), value: sum / period });
  }
  return out;
}

export function priceFormat(tickSize: Decimal, locale = 'en'): { type: 'custom'; formatter: (price: number) => string; minMove: number } {
  const precision = fractionDigits(tickSize) ?? 2;
  const move = chartValue(tickSize);
  const format = numberFormatter({ minimumFractionDigits: precision, maximumFractionDigits: precision }, locale);
  return {
    type: 'custom',
    formatter: (price) => format.format(price),
    minMove: Number.isFinite(move) && move > 0 ? move : 10 ** -precision,
  };
}

export interface FillMark {
  at: number;
  side: 'buy' | 'sell';
}

export interface Marker {
  time: number;
  position: 'belowBar' | 'aboveBar';
  shape: 'arrowUp' | 'arrowDown';
  color: string;
  text: string;
}

export function fillMarkers(
  fills: readonly FillMark[],
  candles: readonly Candle[],
  stepMs: number,
  colors: { up: string; down: string },
  labels: { buy: string; sell: string },
): Marker[] {
  const present = new Set(candles.map((c) => c.t));
  const markers: Marker[] = [];
  for (const fill of fills) {
    const bucket = Math.floor(fill.at / stepMs) * stepMs;
    if (!present.has(bucket)) continue;
    markers.push(
      fill.side === 'buy'
        ? { time: toSeconds(bucket), position: 'belowBar', shape: 'arrowUp', color: colors.up, text: labels.buy }
        : { time: toSeconds(bucket), position: 'aboveBar', shape: 'arrowDown', color: colors.down, text: labels.sell },
    );
  }
  return markers.sort((a, b) => a.time - b.time);
}

export const stepOf = (interval: keyof typeof TIMEFRAME_MS): number => TIMEFRAME_MS[interval];

export interface LegendValues {
  open: string;
  high: string;
  low: string;
  close: string;
  change: string;
  direction: 'up' | 'down' | 'flat';
  volume: string;
}

const VOLUME_PLACES = 4;

export function legendValues(c: Candle, tickSize: Decimal, locale = 'en'): LegendValues {
  const open = dec(c.o);
  const close = dec(c.c);
  let change = '—';
  let direction: LegendValues['direction'] = 'flat';
  if (open !== null && close !== null) {
    const diff = sub(close, open);
    direction = diff > 0n ? 'up' : diff < 0n ? 'down' : 'flat';
    const pct = open > 0n ? fmtPct(decOrNull(ratio(diff, open)), { locale }) : '—';
    change = `${fmtPrice(decOrNull(diff), tickSize, { locale })} (${pct})`.replace(/^([^−+])/, diff > 0n ? '+$1' : '$1');
  }
  return {
    open: fmtPrice(c.o, tickSize, { locale }),
    high: fmtPrice(c.h, tickSize, { locale }),
    low: fmtPrice(c.l, tickSize, { locale }),
    close: fmtPrice(c.c, tickSize, { locale }),
    change,
    direction,
    volume: fmtAmount(c.v, { locale, places: VOLUME_PLACES, compact: true }),
  };
}

export function planUpdate(prev: readonly Candle[] | null, next: readonly Candle[]): { kind: 'reset' } | { kind: 'update'; from: number } {
  if (!prev || prev.length === 0 || next.length === 0) return { kind: 'reset' };
  if (prev[0]!.t !== next[0]!.t) return { kind: 'reset' };
  const lastPrev = prev[prev.length - 1]!;
  const at = next.findIndex((c) => c.t === lastPrev.t);
  if (at === -1) return { kind: 'reset' };
  for (let i = 0; i < at; i += 1) {
    const a = prev[i]!;
    const b = next[i]!;
    if (a.t !== b.t || a.c !== b.c || a.o !== b.o || a.h !== b.h || a.l !== b.l || a.v !== b.v) return { kind: 'reset' };
  }
  return { kind: 'update', from: at };
}
