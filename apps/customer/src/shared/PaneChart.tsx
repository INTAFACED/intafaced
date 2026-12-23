import { useMemo } from 'react';
import type { VenueCandle } from '@intafaced/contracts/trade-venue-door';
import { dates } from '../data/dates';
import { forwardFill, TIMEFRAME_MS } from '../data/derive';
import type { VenueSpan } from '../data/venue-day';
import { VENUE_SPANS } from '../data/venue-day';
import { HistoryChart } from './HistoryChart';
import { usePreferences } from './preferences';

/** The one simple price chart of a side pane: real closes with their range and volume, and level where nobody traded. */
export function PaneChart({
  candles,
  span,
  asOf,
  market,
  label,
  baseline,
}: {
  candles: readonly VenueCandle[];
  span: VenueSpan;
  asOf: number;
  market: { base: string; quote: string; tickSize: string | null };
  label: string;
  baseline?: string | null;
}) {
  const { timeZone } = usePreferences();
  const { interval } = VENUE_SPANS[span];
  const points = useMemo(() => {
    const rows = candles.map((c) => [Date.parse(c.openAt), c.openPrice, c.highPrice, c.lowPrice, c.closePrice, c.baseVolume] as const);
    return forwardFill(rows, { stepMs: TIMEFRAME_MS[interval], nowMs: asOf }).map((c) => {
      const at = new Date(c.t).toISOString();
      return {
        value: c.filled ? null : c.c,
        at: dates.stamp(at, timeZone),
        time: c.t,
        tick: span === '1d' ? dates.clock(at, timeZone, { bare: true }) : dates.day(at, timeZone),
        ...(c.filled ? {} : { open: c.o, high: c.h, low: c.l, volume: c.v }),
      };
    });
  }, [candles, interval, asOf, span, timeZone]);
  return (
    <HistoryChart
      key={span}
      kind="market"
      points={points}
      interval={TIMEFRAME_MS[interval]}
      period={interval}
      asset={market.base}
      quote={market.quote}
      tickSize={market.tickSize}
      label={label}
      {...(baseline === undefined ? {} : { baseline })}
    />
  );
}
