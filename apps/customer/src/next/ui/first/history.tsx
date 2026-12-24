/** Only recorded values can be selected. A missing interval stays open, even when the pointer is in it. */
import { useMemo, useState, type PointerEvent } from 'react';
import type { Found } from '../../plug/copy.ts';
import { dateWords } from '../columns/locale.ts';
import { hour } from '../columns/kit.tsx';
import { dollars } from '../sheet/figures.ts';

const date = (t: number) => dateWords(t, { day: 'numeric', month: 'short', year: 'numeric' });
export function Past({ history }: { history: NonNullable<Found['history']> }) {
  const { points, words } = history;
  const first = points[0]!,
    last = points[points.length - 1]!;
  const [selected, select] = useState<number | null>(null);
  const ink = useMemo(() => {
    let lo = first.v,
      high = 0;
    for (const [i, p] of points.entries()) {
      if (p.v > points[high]!.v) high = i;
      lo = Math.min(lo, p.v);
    }
    const hi = points[high]!.v;
    const x = (t: number) => ((t - first.t) * 1000) / Math.max(1, last.t - first.t);
    const y = (v: number) => (hi === lo ? 85 : 157 - ((v - lo) * 144) / (hi - lo));
    return {
      lo,
      hi,
      high,
      x,
      y,
      path: points.map((p, i) => (i && !p.gap ? 'L' : 'M') + x(p.t).toFixed(2) + ' ' + y(p.v).toFixed(2)).join(' '),
    };
  }, [points, first, last]);
  const index = selected === null ? ink.high : Math.min(points.length - 1, selected);
  const point = points[index]!;
  const pick = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const instant = first.t + ((last.t - first.t) * (e.clientX - r.left)) / Math.max(1, r.width);
    let i = 0,
      j = points.length - 1;
    while (j - i > 1) {
      const k = (i + j) >> 1;
      if (points[k]!.t > instant) j = k;
      else i = k;
    }
    select(instant - points[i]!.t < points[j]!.t - instant ? i : j);
  };
  const number = dollars(point.v, 2);
  const time = date(point.t);
  return (
    <div className="ft-past">
      <div className="ft-record">
        {ink.hi !== ink.lo ? (
          <div className="ft-values" aria-hidden="true">
            <span>{dollars(ink.hi, 0)}</span>
            <span>{dollars((ink.hi + ink.lo) / 2, 0)}</span>
            <span>{dollars(ink.lo, 0)}</span>
          </div>
        ) : null}
        <div className="ft-samples">
          <div className="ft-when">
            {selected === null ? <span>Peak</span> : null}
            <b>{number}</b>
            <span>{time}</span>
            {selected !== null ? <span className="ft-clock">{hour(point.t)}</span> : null}
          </div>
          <div
            className="ft-bend"
            role="slider"
            tabIndex={0}
            aria-label={'Account value on Hyperliquid. ' + words}
            aria-valuemin={0}
            aria-valuemax={points.length - 1}
            aria-valuenow={index}
            aria-valuetext={(selected === null ? 'Peak, ' : '') + number + ', ' + time + ', ' + hour(point.t)}
            onPointerDown={(e) => {
              if (e.button === 0) {
                e.currentTarget.setPointerCapture(e.pointerId);
                pick(e);
              }
            }}
            onPointerMove={(e) => {
              if (e.pointerType === 'mouse' || e.currentTarget.hasPointerCapture(e.pointerId)) pick(e);
            }}
            onPointerLeave={(e) => {
              if (e.pointerType === 'mouse' && !e.currentTarget.hasPointerCapture(e.pointerId)) select(null);
            }}
            onPointerCancel={() => select(null)}
            onBlur={() => select(null)}
            onKeyDown={(e) => {
              switch (e.key) {
                case 'ArrowLeft':
                case 'ArrowDown':
                  select(Math.max(0, index - 1));
                  break;
                case 'ArrowRight':
                case 'ArrowUp':
                  select(Math.min(points.length - 1, index + 1));
                  break;
                case 'Home':
                  select(0);
                  break;
                case 'End':
                  select(points.length - 1);
                  break;
                case 'Escape':
                  if (selected === null) return;
                  select(null);
                  break;
                default:
                  return;
              }
              e.preventDefault();
            }}
          >
            <svg viewBox="0 0 1000 170" preserveAspectRatio="none" aria-hidden="true">
              {[13, 49, 85, 121, 157].map((t) => (
                <path key={t} d={'M0 ' + t + 'H1000'} stroke="var(--hair)" strokeDasharray="2 4" vectorEffect="non-scaling-stroke" />
              ))}
              <path
                className="ft-trace"
                d={ink.path}
                stroke="var(--w1)"
                strokeWidth="1.5"
                strokeLinejoin="round"
                strokeLinecap="round"
                fill="none"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
            <i style={{ left: ink.x(point.t) / 10 + '%' }}>
              <b style={{ top: ink.y(point.v) / 1.7 + '%' }} />
            </i>
          </div>
          <div className="ft-axis">
            <span>{date(first.t)}</span>
            <span>{date(last.t)}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
