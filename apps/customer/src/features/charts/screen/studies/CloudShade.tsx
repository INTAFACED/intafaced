import { useCallback, useMemo } from 'react';
import { useSeriesPrimitive } from '../../../../shared/chart-drawing';
import type { ChartHost, ChartSeries } from '../chart-host';
import { BehindCandles, type Sheet } from './behind-candles';
import type { SeriesOut } from './compute';

type Points = SeriesOut['points'];
interface Edge {
  readonly x: number;
  readonly a: number;
  readonly b: number;
}

const INK = 0.14;

function edgesOf(sheet: Sheet, a: Points, b: Points): (Edge | null)[] {
  return a.map(({ time, value }, at) => {
    const other = b[at]?.value ?? null;
    if (value === null || other === null) return null;
    const [x, high, low] = [sheet.x(time), sheet.y(value), sheet.y(other)];
    return x === null || high === null || low === null ? null : { x, a: high, b: low };
  });
}

function crossing(from: Edge, to: Edge): Edge | null {
  const [before, after] = [from.b - from.a, to.b - to.a];
  if (before * after >= 0) return null;
  const share = before / (before - after);
  const y = from.a + (to.a - from.a) * share;
  return { x: from.x + (to.x - from.x) * share, a: y, b: y };
}

function paintCloud(sheet: Sheet, a: Points, b: Points): void {
  const { context, ink } = sheet;
  const parts = { up: new Path2D(), down: new Path2D() };
  const fill = (from: Edge, to: Edge) => {
    const path = from.a + to.a <= from.b + to.b ? parts.up : parts.down;
    path.moveTo(from.x, from.a);
    path.lineTo(to.x, to.a);
    path.lineTo(to.x, to.b);
    path.lineTo(from.x, from.b);
    path.closePath();
  };
  const edges = edgesOf(sheet, a, b);
  edges.forEach((to, at) => {
    const from = edges[at - 1];
    if (!from || !to) return;
    const turn = crossing(from, to);
    if (turn) fill(from, turn);
    fill(turn ?? from, to);
  });
  context.globalAlpha = INK;
  for (const tone of ['up', 'down'] as const) {
    context.fillStyle = ink(tone);
    context.fill(parts[tone]);
  }
}

export function CloudShade({ host, a, b }: { host: ChartHost; a: Points; b: Points }) {
  const { chart, element, main } = host;
  const primitive = useMemo(() => new BehindCandles({ chart, element }), [chart, element]);
  const paint = useCallback((sheet: Sheet) => paintCloud(sheet, a, b), [a, b]);
  useSeriesPrimitive<ChartSeries>(main, element, primitive, { scene: paint, paint: () => primitive.show(paint) });
  return null;
}
