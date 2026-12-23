// Plot hourly closes from Nights.day and show the current mark as a dashed line.
import { memo } from 'react';
import { chartValue } from '../../../shared/chart-value';
import type { NightRow } from '../../night/answer';
import { ONE, type Dec } from '../../night/sums';
import { num } from '../../night/words';
import { price } from './say';

export const Prices = memo(function Prices({ values, mark }: { values: readonly number[] | undefined; mark?: Dec }) {
  if (!values || values.length < 2) return <span className="unavailable">No hourly history</span>;
  const current = mark === undefined ? undefined : chartValue(mark);
  const lo = Math.min(...values, current ?? Infinity);
  const hi = Math.max(...values, current ?? -Infinity);
  const y = (p: number) => (hi === lo ? 32 : 60 - (56 * (p - lo)) / (hi - lo));
  const x = (i: number) => (i * 398) / (values.length - 1) + 1;
  const last = values.at(-1)!;
  const points = values.map((p, i) => `${x(i)},${y(p)}`).join(' ');
  return (
    <svg className="prices" viewBox="0 0 400 64" preserveAspectRatio="none" aria-hidden="true">
      {mark !== undefined && (
        <g>
          <line x1="0" x2="400" y1={y(current!)} y2={y(current!)} vectorEffect="non-scaling-stroke" />
          <circle cx="399" cy={y(current!)} r=".15" stroke="currentColor" strokeWidth="3.5" vectorEffect="non-scaling-stroke" />
        </g>
      )}
      <polyline points={points} vectorEffect="non-scaling-stroke" className={last > values[0]! ? 'up' : last < values[0]! ? 'dn' : 'q'} />
    </svg>
  );
});

export function Key({ kind }: { kind: 'stop' | 'ring' | 'forced' }) {
  return <i className={`symbol ${kind}`} aria-hidden="true" />;
}

/** One mark for each factor of ten, from one percent on. */
const MARKS = [0, 1, 2, 3, 4];
export function RulerHead() {
  return (
    <span className="distances ticks">
      {MARKS.map((ten) => (
        <span key={ten}>
          {ten === 0 ? '≤' : ten === MARKS.length - 1 ? '≥' : ''}
          {num(ONE * 10n ** BigInt(ten))}%
        </span>
      ))}
    </span>
  );
}

// Draw only. Labels and decisions always use the prices and distances in NightRow.
// A common log scale keeps both nearby and very distant levels legible.
export function Ruler({ row: r }: { row: NightRow }) {
  const mark = chartValue(r.mark);
  const place = (distance: number) => Math.max(0, Math.min(100, (100 / (MARKS.length - 1)) * (Math.log10(distance) + 2)));
  const levels = [
    { kind: 'stop', at: r.stop, distance: r.toStop === null ? null : chartValue(r.toStop) },
    {
      kind: 'ring',
      at: r.ring?.price ?? null,
      distance: r.ring === null || mark <= 0 ? null : Math.abs(chartValue(r.ring.price) - mark) / mark,
    },
    { kind: 'forced', at: r.forced, distance: r.room === null ? null : chartValue(r.room) },
  ] as const;
  const points = levels.flatMap((level) =>
    level.at === null || level.distance === null ? [] : [{ ...level, at: level.at, x: place(level.distance) }],
  );
  if (!points.length || mark <= 0) return <span className="distances dim">No levels quoted</span>;
  return (
    <span className="distances ruler-line" aria-hidden="true">
      <span className="progress" style={{ width: `${Math.max(...points.map((p) => p.x))}%` }} />
      {MARKS.map((ten) => (
        <i key={ten} style={{ left: `${(100 * ten) / (MARKS.length - 1)}%` }} />
      ))}
      {points.map(({ kind, at, x }, i) => {
        const near = points.some((other) => other.kind !== kind && Math.abs(other.x - x) < 6);
        return (
          <span
            key={kind}
            className={`pin ${kind === 'ring' && r.ring?.set ? 'armed' : ''}`}
            style={{ left: `${x}%`, top: `calc(50% + ${near ? (i - (points.length - 1) / 2) * 13 : 0}px)` }}
            title={price(at)}
          >
            <Key kind={kind} />
          </span>
        );
      })}
    </span>
  );
}
