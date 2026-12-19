import { useId, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import { OnlyOn } from '../../product.js';
import { amountText } from '../amount.js';
import { walk } from '../walk.js';

export type ChartPoint = { value: string; at: string };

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

function roundValues(lo: number, hi: number): number[] {
  if (!(hi > lo)) return [];
  const third = (hi - lo) / 3;
  const ten = 10 ** Math.floor(Math.log10(third));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * ten).find((s) => s >= third) ?? 10 * ten;
  const from = Math.ceil(lo / step);
  return Array.from({ length: Math.max(0, Math.floor(hi / step) - from + 1) }, (_, i) => (from + i) * step);
}

export function Chart({
  data,
  decimals = 2,
  label,
  side,
  inspect,
  onScrub,
}: {
  data: ChartData;
  decimals?: number;
  label: string;
  side?: (value: string) => ReactNode;
  inspect?: (value: string) => string;
  onScrub?: (point: ChartPoint | null) => void;
}) {
  const gid = useId();
  const [index, setAt] = useState<number | null>(null);
  const { points, ys, quiet } = plotted(data, decimals);
  const end = points.length - 1;
  const at = index === null ? null : Math.min(end, index);
  const current = points[at ?? end];
  if (!current || points.length < 2) return <div className="app-chart app-chart--quiet" role="img" aria-label={label} />;
  const lo = Math.min(...ys);
  const hi = Math.max(...ys);
  const y = (v: number) => (hi === lo ? H / 2 : PAD + (1 - (v - lo) / (hi - lo)) * (H - PAD * 2));
  const x = (i: number) => (i / (points.length - 1)) * W;
  const d = ys.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' ');
  const first = ys[0] ?? 0;
  const last = ys[ys.length - 1] ?? 0;
  const trend = quiet ? 'app-chart--quiet' : last === first ? 'app-chart--flat' : last > first ? 'app-chart--gain' : 'app-chart--loss';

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
  const marks = side ? roundValues(lo, hi) : [];
  const shown = at === null ? null : points[at];
  const left = at === null ? 0 : (at / (points.length - 1)) * 100;
  const traceStyle: (CSSProperties & { '--cursor': string }) | undefined = inspect && shown ? { '--cursor': left + '%' } : undefined;
  const top = at === null ? 0 : y(ys[at] ?? 0);

  return (
    <div
      className={`app-chart ${trend}`}
      role={inspect ? 'slider' : 'img'}
      tabIndex={inspect ? 0 : undefined}
      aria-valuemin={inspect ? 0 : undefined}
      aria-valuemax={inspect ? end : undefined}
      aria-valuenow={inspect ? (at ?? end) : undefined}
      aria-valuetext={inspect ? inspect(current.value) + ' ' + current.at : undefined}
      onKeyDown={
        inspect
          ? (event) => {
              const cursor = at ?? end;
              const target: Record<string, number> = {
                Home: 0,
                End: end,
                ArrowLeft: cursor - 1,
                ArrowRight: cursor + 1,
                ArrowUp: cursor + 1,
                ArrowDown: cursor - 1,
              };
              if (event.key === 'Escape') return leave();
              const next = target[event.key];
              if (typeof next !== 'number') return;
              event.preventDefault();
              const i = Math.max(0, Math.min(end, next));
              setAt(i);
              onScrub?.(points[i] ?? null);
            }
          : undefined
      }
      onBlur={inspect ? leave : undefined}
      onPointerDown={inspect ? move : undefined}
      onPointerCancel={inspect ? leave : undefined}
      onPointerUp={
        inspect
          ? (event) => {
              if (event.pointerType !== 'mouse') leave();
            }
          : undefined
      }
      aria-label={label}
      data-chart=""
      data-scrubbing={at !== null}
      onPointerMove={move}
      onPointerLeave={leave}
    >
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id={gid} x1="0" x2="0" y1="0" y2="1">
            <stop className="app-chart__fill" offset="0" stopOpacity={inspect ? 0.17 : 0.16} />
            <stop className="app-chart__fill" offset="1" stopOpacity="0" />
          </linearGradient>
        </defs>
        {marks.map((v) => (
          <line key={v} className="app-chart__grid" x1="0" x2={W} y1={y(v)} y2={y(v)} />
        ))}
        <line className="app-chart__base" x1="0" x2={W} y1={y(first)} y2={y(first)} />
        <g className="app-chart__trace" style={traceStyle}>
          <path fill={`url(#${CSS.escape(gid)})`} d={`${d} L${W} ${H} L0 ${H}Z`} />
          <path className="app-chart__line" d={d} data-line="" />
        </g>
        {at === null ? (
          <path className="app-chart__endpoint" d={`M${W} ${y(last).toFixed(1)}h.01`} />
        ) : (
          <line className="app-chart__x" x1={x(at)} x2={x(at)} y1="0" y2={H} />
        )}
      </svg>
      {side && (
        <OnlyOn on="desktop">
          <div className="app-chart__side app-num" aria-hidden="true">
            {marks.map((v) => (
              <span key={v} style={{ insetBlockStart: `${y(v)}%` }}>
                {side(v.toFixed(8))}
              </span>
            ))}
          </div>
        </OnlyOn>
      )}
      {inspect && shown && <span className="app-lens" aria-hidden="true" style={{ left: left + '%', top: top + '%' }} />}
      {shown && (
        <div
          className="app-chart__pill"
          role="status"
          style={
            inspect
              ? {
                  left: left + '%',
                  top: top + '%',
                  transform: `translate(-${left}%,${top > 45 ? 'calc(-100% - var(--app-sp-3))' : 'var(--app-sp-3)'})`,
                }
              : { insetInlineStart: `${Math.max(4, Math.min(96, left))}%`, insetBlockStart: `${top}%` }
          }
        >
          <span className="app-num">{inspect ? inspect(shown.value) : amountText(shown.value, decimals)}</span>{' '}
          <span className="app-t3">{shown.at}</span>
        </div>
      )}
    </div>
  );
}
