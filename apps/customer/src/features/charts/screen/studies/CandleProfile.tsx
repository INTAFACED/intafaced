import { useCallback, useMemo, useRef } from 'react';
import { useSeriesPrimitive } from '../../../../shared/chart-drawing';
import { useVisibleRange } from '../../../../shared/chart-view';
import type { ChartHost, ChartSeries } from '../chart-host';
import type { Bar } from './bars';
import { BehindCandles, type Sheet } from './behind-candles';
import { candleProfile, type CandleProfile } from './candle-profile';
import type { StudyLook } from './CloudShade';

const LOOK = {
  bar: { share: 0.2, most: 260, control: 0.55, area: 0.3, rest: 0.14 },
  legend: { share: 0.14, most: 144, control: 0.6, area: 0.26, rest: 0.14 },
} as const;
export const USUAL_PROFILE = 'fg-2';
const CONTROL_INK = 'link-1';
const ROW_GAP = 1;

function paintProfile({ context, width, y, ink }: Sheet, profile: CandleProfile, drawn: { color: string; look: StudyLook }): void {
  const most = profile.volumes[profile.control]!;
  const at = LOOK[drawn.look];
  const widest = Math.min(width * at.share, at.most);
  const own = ink(drawn.color);
  const control = drawn.look === 'legend' && drawn.color === USUAL_PROFILE ? ink(CONTROL_INK) : own;
  profile.volumes.forEach((volume, row) => {
    const bottom = y(profile.low + row * profile.step);
    const top = y(profile.low + (row + 1) * profile.step);
    if (top === null || bottom === null || volume === 0) return;
    const wide = (volume / most) * widest;
    const inArea = row >= profile.area[0] && row <= profile.area[1];
    context.fillStyle = row === profile.control ? control : own;
    context.globalAlpha = row === profile.control ? at.control : inArea ? at.area : at.rest;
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
  look,
  onRead,
}: {
  host: ChartHost;
  bars: readonly Bar[];
  rows: number;
  color: string;
  look: StudyLook;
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
      if (profile) paintProfile(sheet, profile, { color, look });
    },
    [read, color, look],
  );
  useSeriesPrimitive<ChartSeries>(main, element, primitive, { scene: paint, paint: () => primitive.show(paint) });
  useVisibleRange(chart, read, () => onRead(read()));
  return null;
}
