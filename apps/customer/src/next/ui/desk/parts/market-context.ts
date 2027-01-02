import type { Candle, MarketId } from '../../../plug';
import { atr, columns, ema, rsi } from '@intafaced/conditions/studies';
import { HOUR } from './scanner-rules';

export const intervals = ['1m', '15m', '4h'] as const;
export const periods = [9, 21, 50, 200] as const;
const last = (values: Float64Array) => {
  const v = values.at(-1);
  return v !== undefined && Number.isFinite(v) ? v : null;
};

/** Match the studies drawn on the three main charts, at the last completed candle. */
export function readings(bars: readonly Candle[]) {
  const done = bars.slice(0, -1);
  const bar = done.at(-1);
  if (!bar || !(bar.c > 0)) return null;
  const c = columns(done);
  const average = last(atr(c, 14));
  return {
    at: bar.t,
    close: bar.c,
    change: bar.o > 0 ? bar.c / bar.o - 1 : null,
    strength: last(rsi(c.c, 14)),
    range: average === null ? null : average / bar.c,
    distances: periods.map((n) => {
      const value = last(ema(c.c, n));
      return value !== null && value > 0 ? bar.c / value - 1 : null;
    }),
  };
}

export type Sessions = Readonly<Record<MarketId, readonly Candle[]>>;
/** The newest bin is still filling. Holes stay holes on the same hourly axis for every market. */
export function hoursOf(bars: readonly Candle[], end: number, n = 24) {
  const from = end - (n - 1) * HOUR;
  const byHour = new Map(bars.filter((b) => b.t >= from && b.t <= end).map((b) => [b.t, b]));
  return Array.from({ length: n }, (_, i) => byHour.get(from + i * HOUR) ?? null);
}

export function comparison(days: Sessions, market: MarketId) {
  const ids = [...new Set([market, 'BTC-PERP', 'ETH-PERP', 'SOL-PERP', 'HYPE-PERP'])].slice(0, 4);
  // Require the same two endpoints. A late or newly listed market never starts midway at a made-up zero.
  const end = Math.max(...ids.map((id) => days[id]?.at(-1)?.t ?? -Infinity)) - HOUR;
  if (!Number.isFinite(end)) return null;
  const aligned = ids.map((id) => ({ id, bars: hoursOf(days[id] ?? [], end) }));
  const start = aligned[0]!.bars.findIndex((b) => b !== null && b.o > 0);
  if (start < 0 || start >= 23) return null;
  const series = aligned.flatMap(({ id, bars }) => {
    const open = bars[start]?.o,
      close = bars.at(-1)?.c;
    if (!open || open <= 0 || !close || close <= 0) return [];
    const points = [0, ...bars.slice(start).map((b) => (b && b.c > 0 ? b.c / open - 1 : null))];
    return [{ id, points, change: points.at(-1)! }];
  });
  if (series.length < 2 || series[0]!.id !== market) return null;
  const values = series.flatMap((s) => s.points.filter((v): v is number => v !== null));
  const high = Math.max(...values),
    low = Math.min(...values);
  return { series, high, low, from: end - (23 - start) * HOUR, to: end + HOUR };
}
