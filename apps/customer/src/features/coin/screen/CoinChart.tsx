import { useMemo } from 'react';
import { Chart, type ChartPoint } from '@intafaced/ui/app';
import { num, pricePlaces, type Candle } from './deps';
import type { RangeSpec } from './ranges';
import { axisTime, dayAndTime, type Zone } from './time';

export interface CoinChartProps {
  candles: readonly Candle[];
  range: RangeSpec['id'];
  timeZone: Zone;
  label: string;
  onScrub: (candle: Candle | null) => void;
}

const TIMES = 6;

export function CoinChart({ candles, range, timeZone, label, onScrub }: CoinChartProps) {
  const decimals = useMemo(() => Math.max(...candles.map((c) => pricePlaces(c.c))), [candles]);
  const points = useMemo<ChartPoint[]>(() => candles.map((c) => ({ value: c.c, at: dayAndTime(c.t, timeZone) })), [candles, timeZone]);
  const byPoint = useMemo(() => new Map(points.map((point, i) => [point, candles[i]!])), [points, candles]);
  const times = useMemo(
    () =>
      Array.from({ length: TIMES }, (_, i) => candles[Math.round((i * (candles.length - 1)) / (TIMES - 1))]!).map((c) =>
        axisTime(c.t, timeZone, range),
      ),
    [candles, timeZone, range],
  );
  return (
    <div data-testid="coin-chart">
      <div style={{ position: 'relative' }} data-testid="coin-chart__host">
        <Chart
          data={{ kind: 'series', points }}
          decimals={decimals}
          label={label}
          side={(value) => num.tick(value)}
          onScrub={(point) => onScrub(point ? (byPoint.get(point) ?? null) : null)}
        />
      </div>
      <div
        className="app-only-l app-label app-t3"
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          paddingInlineStart: 'var(--app-pad)',
          paddingInlineEnd: 'calc(var(--app-chart-gutter) + var(--app-pad))',
          paddingBlockStart: 'var(--app-sp-2)',
        }}
        aria-hidden="true"
      >
        {times.map((text, i) => (
          <span key={i}>{text}</span>
        ))}
      </div>
    </div>
  );
}
