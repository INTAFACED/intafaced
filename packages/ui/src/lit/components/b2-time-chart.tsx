import * as React from 'react';
import type { DecimalString } from '../templates/types.js';
import type { DataMarks } from './b2-table.js';

export interface TimePoint {
  at: string;
  value: DecimalString | null;
}

const TW = 1000;
const TH = 240;

const plot = (v: DecimalString): number => parseFloat(v);

export function timeLinePlaces(points: readonly TimePoint[]) {
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return null;
  const t0 = Date.parse(first.at);
  const span = Date.parse(last.at) - t0;
  if (!(span > 0)) return null;
  const known = points.flatMap((p) => (p.value === null ? [] : [plot(p.value)]));
  if (known.length === 0) return null;
  const top = Math.max(...known);
  const bottom = Math.min(...known);
  const range = top - bottom;
  const y = (v: number) => (range === 0 ? TH / 2 : TH - Math.floor(((v - bottom) * TH) / range));
  const xs = points.map((p) => Math.floor(((Date.parse(p.at) - t0) * TW) / span));
  const runs: { x: number; y: number }[][] = [];
  let run: { x: number; y: number }[] = [];
  points.forEach((p, i) => {
    if (p.value === null) {
      if (run.length > 0) runs.push(run);
      run = [];
      return;
    }
    run.push({ x: xs[i] ?? 0, y: y(plot(p.value)) });
  });
  if (run.length > 0) runs.push(run);
  return { runs, xs, zeroY: bottom <= 0 && top >= 0 ? y(0) : null, t0, span };
}

export function nearestPoint(points: readonly TimePoint[], share: number): number {
  const t0 = Date.parse(points[0]?.at ?? '');
  const at = t0 + share * (Date.parse(points[points.length - 1]?.at ?? '') - t0);
  let best = 0;
  let gap = Infinity;
  points.forEach((p, i) => {
    const off = Math.abs(Date.parse(p.at) - at);
    if (off < gap) [best, gap] = [i, off];
  });
  return best;
}

export function stepPoint(key: string, current: number | null, count: number): number | null | undefined {
  const last = count - 1;
  if (key === 'Escape') return null;
  if (key === 'Home') return 0;
  if (key === 'End') return last;
  if (key === 'ArrowRight') return current === null ? last : Math.min(last, current + 1);
  if (key === 'ArrowLeft') return current === null ? last : Math.max(0, current - 1);
  return undefined;
}

export function TimeLine({
  label,
  points,
  readout,
  keys,
  empty,
  caption,
  tone = 'neutral',
  marks,
}: {
  label: string;
  points: readonly TimePoint[];
  readout: (point: TimePoint) => React.ReactNode;
  keys: string;
  empty: React.ReactNode;
  caption?: React.ReactNode;
  tone?: 'up' | 'down' | 'neutral';
  marks?: DataMarks;
}) {
  const chart = React.useMemo(() => timeLinePlaces(points), [points]);
  const [at, setAt] = React.useState<number | null>(null);
  const focus = at === null ? null : (points[at] ?? null);
  if (!chart)
    return (
      <figure className="lt-chart lt-timeline" aria-label={label} data-empty="true">
        <p className="lt-timeline-empty" role="status">
          {empty}
        </p>
      </figure>
    );
  const pick = (event: React.PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width > 0) setAt(nearestPoint(points, (event.clientX - box.left) / box.width));
  };
  const key = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const next = stepPoint(event.key, at, points.length);
    if (next === undefined) return;
    event.preventDefault();
    setAt(next);
  };
  return (
    <figure className="lt-chart lt-timeline" data-tone={tone}>
      <div className="lt-timeline-plot" role="group" aria-label={keys} tabIndex={0} onKeyDown={key} onBlur={() => setAt(null)}>
        <svg
          viewBox={`0 0 ${TW} ${TH}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={label}
          {...marks}
          onPointerMove={pick}
          onPointerLeave={() => setAt(null)}
        >
          {chart.zeroY !== null ? (
            <line className="lt-timeline-zero" x1="0" x2={TW} y1={chart.zeroY} y2={chart.zeroY} vectorEffect="non-scaling-stroke" />
          ) : null}
          {chart.runs.map((run, index) =>
            run.length === 1 && run[0] ? (
              <line
                key={index}
                className="lt-chart-line lt-timeline-dot"
                x1={run[0].x}
                x2={run[0].x}
                y1={run[0].y}
                y2={run[0].y}
                vectorEffect="non-scaling-stroke"
                data-run={index}
              />
            ) : (
              <polyline
                key={index}
                className="lt-chart-line"
                points={run.map((p) => `${p.x},${p.y}`).join(' ')}
                vectorEffect="non-scaling-stroke"
                data-run={index}
              />
            ),
          )}
          {at !== null ? (
            <line className="lt-timeline-cursor" x1={chart.xs[at]} x2={chart.xs[at]} y1="0" y2={TH} vectorEffect="non-scaling-stroke" />
          ) : null}
        </svg>
        <p className="lt-timeline-readout" role="status" data-at={focus?.at}>
          {focus ? readout(focus) : null}
        </p>
      </div>
      {caption ? <figcaption>{caption}</figcaption> : null}
    </figure>
  );
}
