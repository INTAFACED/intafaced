import { useMemo } from 'react';
import { HistoryChart } from '../../../shared/HistoryChart';
import { drawnFrom } from './coin-math';
import { stepOf, type Candle } from './deps';
import { rangeById, type RangeSpec } from './ranges';
import { axisTime, dayAndTime, type Zone } from './time';

export interface CoinChartProps {
  interval?: RangeSpec['interval'];
  asset?: string;
  quote?: string;
  tickSize?: string | null;
  candles: readonly Candle[];
  range: RangeSpec['id'];
  timeZone: Zone;
  label: string;
  onScrub: (candle: Candle | null) => void;
  bodies?: boolean;
  baseline?: string | null;
}

export function CoinChart({
  interval: actual,
  candles,
  asset,
  quote,
  tickSize,
  range,
  timeZone,
  label,
  onScrub,
  bodies = false,
  baseline = drawnFrom(candles)[0]?.c,
}: CoinChartProps) {
  const interval = actual ?? rangeById(range).interval;
  const points = useMemo(
    () =>
      candles.map((c) => ({
        value: c.filled ? null : c.c,
        at: dayAndTime(c.t, timeZone),
        time: c.t,
        tick: axisTime(c.t, timeZone, range),
        ...(!c.filled ? { open: c.o, high: c.h, low: c.l, volume: c.v } : {}),
      })),
    [candles, range, timeZone],
  );
  const byTime = useMemo(() => new Map(candles.map((c) => [c.t, c])), [candles]);
  return (
    <div data-testid="coin-chart">
      <div data-testid="coin-chart__host">
        <HistoryChart
          key={range}
          kind="market"
          points={points}
          interval={stepOf(interval)}
          period={interval}
          label={label}
          asset={asset}
          quote={quote}
          tickSize={tickSize}
          candles={bodies}
          {...(baseline === undefined ? {} : { baseline })}
          onScrub={(p) => onScrub(p?.time !== undefined ? (byTime.get(p.time) ?? null) : null)}
        />
      </div>
    </div>
  );
}
