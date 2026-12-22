import { useCallback, useMemo, useRef } from 'react';
import { useSeriesPrimitive } from '../../../../shared/chart-drawing';
import { useVisibleRange } from '../../../../shared/chart-view';
import type { ChartHost, ChartSeries } from '../chart-host';
import type { Bar } from './bars';
import { BehindCandles, type Sheet } from './behind-candles';
import { candleProfile, type CandleProfile } from './candle-profile';

const WIDEST = 0.2;
const WIDEST_PX = 260;
const INK = { control: 0.55, area: 0.3, rest: 0.14 } as const;
const ROW_GAP = 1;

function paintProfile({ context, width, y, ink }: Sheet, profile: CandleProfile, color: string): void {
  const most = profile.volumes[profile.control]!;
  const widest = Math.min(width * WIDEST, WIDEST_PX);
  context.fillStyle = ink(color);
  profile.volumes.forEach((volume, row) => {
    const bottom = y(profile.low + row * profile.step);
    const top = y(profile.low + (row + 1) * profile.step);
    if (top === null || bottom === null || volume === 0) return;
    const wide = (volume / most) * widest;
    const inArea = row >= profile.area[0] && row <= profile.area[1];
    context.globalAlpha = row === profile.control ? INK.control : inArea ? INK.area : INK.rest;
    context.fillRect(width - wide, top, wide, Math.max(1, bottom - top - ROW_GAP));
  });
}

interface Held {
  readonly of: (from: number, to: number) => CandleProfile | null;
  readonly from: number;
  readonly to: number;
  readonly profile: CandleProfile | null;
}

export function CandleProfileDrawn({
  host,
  bars,
  rows,
  color,
  onRead,
}: {
  host: ChartHost;
  bars: readonly Bar[];
  rows: number;
  color: string;
  onRead: (profile: CandleProfile | null) => void;
}) {
  const { chart, element, main } = host;
  const primitive = useMemo(() => new BehindCandles({ chart, element }), [chart, element]);
  const profileOf = useCallback(
    (from: number, to: number) =>
      candleProfile(
        bars.filter((bar) => bar.t >= from * 1000 && bar.t <= to * 1000),
        rows,
      ),
    [bars, rows],
  );
  const held = useRef<Held | null>(null);
  const read = useCallback(() => {
    const view = chart.timeScale().getVisibleRange();
    if (!view) return null;
    const { from, to } = view;
    const last = held.current;
    if (last?.of === profileOf && last.from === from && last.to === to) return last.profile;
    const profile = profileOf(from, to);
    held.current = { of: profileOf, from, to, profile };
    return profile;
  }, [chart, profileOf]);
  const paint = useCallback(
    (sheet: Sheet) => {
      const profile = read();
      if (profile) paintProfile(sheet, profile, color);
    },
    [read, color],
  );
  useSeriesPrimitive<ChartSeries>(main, element, primitive, { scene: paint, paint: () => primitive.show(paint) });
  useVisibleRange(chart, read, () => onRead(read()));
  return null;
}
