import { useId, useState, type PointerEvent } from 'react';
import { amountText } from '../amount.js';
import { walk } from '../walk.js';

export type ChartPoint = { value: string; at: string };

/**
 * What a chart draws. A real series comes from the API. `walk()`'s shape is drawn only for an empty chart (quiet, in
 * greys) or labelled demo data (TEST pages), never in place of a series.
 */
export type ChartData =
  | { kind: 'series'; points: readonly ChartPoint[] }
  | { kind: 'demo'; seed: number; count: number; start: string; end: string; volatility: number; at: (index: number) => string }
  | { kind: 'empty' };

const W = 1000;
const H = 100;
const PAD = 8;

function plotted(data: ChartData, decimals: number): { points: ChartPoint[]; ys: number[]; quiet: boolean } {
  if (data.kind === 'series') return { points: [...data.points], ys: data.points.map((p) => Number(p.value)), quiet: false };
  const demo = data.kind === 'demo' ? data : { seed: 1, count: 60, start: '100', end: '100', volatility: 0.01, at: () => '' };
  const ys = walk({ count: demo.count, start: Number(demo.start), end: Number(demo.end), volatility: demo.volatility, seed: demo.seed });
  return {
    points: ys.map((y, i) => ({ value: y.toFixed(decimals), at: demo.at(i) })),
    ys,
    quiet: data.kind === 'empty',
  };
}

/**
 * The chart: a line with a soft fill, a dotted base at the start, a crosshair and value pill under the pointer.
 * Lime when the range ends up, the down colour when it ends down, grey when empty.
 */
export function Chart({
  data,
  decimals = 2,
  label,
  onScrub,
}: {
  data: ChartData;
  decimals?: number;
  label: string;
  onScrub?: (point: ChartPoint | null) => void;
}) {
  const gid = useId();
  const [at, setAt] = useState<number | null>(null);
  const { points, ys, quiet } = plotted(data, decimals);
  if (points.length < 2) return <div className="app-chart app-chart--quiet" role="img" aria-label={label} />;
  const lo = Math.min(...ys);
  const hi = Math.max(...ys);
  const y = (v: number) => PAD + (1 - (v - lo) / (hi - lo || 1)) * (H - PAD * 2);
  const x = (i: number) => (i / (points.length - 1)) * W;
  const d = ys.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' ');
  const first = ys[0] ?? 0;
  const last = ys[ys.length - 1] ?? 0;
  const trend = quiet ? 'app-chart--quiet' : last >= first ? 'app-chart--gain' : 'app-chart--loss';

  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (quiet) return;
    const box = e.currentTarget.getBoundingClientRect();
    const i = Math.max(0, Math.min(points.length - 1, Math.round(((e.clientX - box.left) / box.width) * (points.length - 1))));
    setAt(i);
    onScrub?.(points[i] ?? null);
  };
  const leave = () => {
    setAt(null);
    onScrub?.(null);
  };
  const shown = at === null ? null : points[at];
  const left = at === null ? 0 : (at / (points.length - 1)) * 100;
  const top = at === null ? 0 : y(ys[at] ?? 0);

  return (
    <div
      className={`app-chart ${trend}`}
      role="img"
      aria-label={label}
      data-chart=""
      data-scrubbing={at !== null}
      onPointerMove={move}
      onPointerLeave={leave}
    >
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id={gid} x1="0" x2="0" y1="0" y2="1">
            <stop className="app-chart__fill" offset="0" stopOpacity="0.16" />
            <stop className="app-chart__fill" offset="1" stopOpacity="0" />
          </linearGradient>
        </defs>
        <line className="app-chart__base" x1="0" x2={W} y1={y(first)} y2={y(first)} />
        <path fill={`url(#${CSS.escape(gid)})`} d={`${d} L${W} ${H} L0 ${H}Z`} />
        <path className="app-chart__line" d={d} data-line="" />
        {at !== null && <line className="app-chart__x" x1={x(at)} x2={x(at)} y1="0" y2={H} />}
      </svg>
      {shown && (
        <div
          className="app-chart__pill"
          role="status"
          style={{ insetInlineStart: `${Math.max(4, Math.min(96, left))}%`, insetBlockStart: `${top}%` }}
        >
          <span className="app-num">{amountText(shown.value, decimals)}</span> <span className="app-t3">{shown.at}</span>
        </div>
      )}
    </div>
  );
}
