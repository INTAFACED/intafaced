import { useMemo } from 'react';
import { Chart, type ChartPoint } from '@intafaced/ui/app';
import { dec, fmtPrice, fractionDigits, str, type Candle } from './deps';
import type { RangeSpec } from './ranges';
import { axisTime, dayAndTime, type Zone } from './time';

export interface CoinChartProps {
  candles: readonly Candle[];
  tickSize: string;
  range: RangeSpec['id'];
  timeZone: Zone;
  label: string;
  onScrub: (candle: Candle | null) => void;
}

const TIMES = 6;

function priceAxis(candles: readonly Candle[], tickSize: string): string[] {
  const closes = candles.map((c) => dec(c.c)).filter((v): v is bigint => v !== null);
  if (closes.length < 2) return [];
  const hi = closes.reduce((a, b) => (b > a ? b : a));
  const lo = closes.reduce((a, b) => (b < a ? b : a));
  return [hi, (hi + lo) / 2n, lo].map((v) => fmtPrice(str(v), tickSize));
}

export function CoinChart({ candles, tickSize, range, timeZone, label, onScrub }: CoinChartProps) {
  const decimals = fractionDigits(tickSize) ?? 2;
  const points = useMemo<ChartPoint[]>(() => candles.map((c) => ({ value: c.c, at: dayAndTime(c.t, timeZone) })), [candles, timeZone]);
  const byPoint = useMemo(() => new Map(points.map((point, i) => [point, candles[i]!])), [points, candles]);
  const axis = useMemo(() => priceAxis(candles, tickSize), [candles, tickSize]);
  const times = useMemo(
    () =>
      Array.from({ length: TIMES }, (_, i) => candles[Math.round((i * (candles.length - 1)) / (TIMES - 1))]!).map((c) =>
        axisTime(c.t, timeZone, range),
      ),
    [candles, timeZone, range],
  );
  return (
    <div className="coin-chart coin-chart--axis" data-testid="coin-chart">
      <div className="coin-chart__host" data-testid="coin-chart__host">
        <Chart
          data={{ kind: 'series', points }}
          decimals={decimals}
          label={label}
          onScrub={(point) => onScrub(point ? (byPoint.get(point) ?? null) : null)}
        />
        <div className="coin-axis app-only-l" aria-hidden="true">
          {axis.map((text, i) => (
            <span key={i}>{text}</span>
          ))}
        </div>
      </div>
      <div className="coin-xaxis app-only-l" aria-hidden="true">
        {times.map((text, i) => (
          <span key={i}>{text}</span>
        ))}
      </div>
    </div>
  );
}
