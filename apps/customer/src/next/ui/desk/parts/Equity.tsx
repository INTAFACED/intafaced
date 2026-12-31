import { toPixel } from '../../../base/dec.ts';
import { useId } from 'react';
import { cash, tone } from '../core';
import type { Point } from '../../../plug';

/** A cent on a new account must not look like a drawdown. Keep at least
 * one percent of the current equity in view, centred on the actual range. */
/** `equity` only says how high a small change may be drawn. */
export function EquityCurve({ points, equity, change }: { points: readonly Point[]; equity: string | null; change?: string | null }) {
  const gradient = useId();
  if (points.length < 2) return null;
  const values = points.map((p) => p.v),
    low = Math.min(...values),
    high = Math.max(...values);
  const span = Math.max(0.01, Math.abs(toPixel(equity ?? '0')) / 100, high - low);
  const center = (high + low) / 2;
  const line = values
    .map((v, i) => (i ? 'L' : 'M') + ((100 * i) / (values.length - 1)).toFixed(3) + ' ' + (50 - (84 * (v - center)) / span).toFixed(2))
    .join('');
  const trend = tone(change);
  return (
    <svg
      role="img"
      className={'spark ' + (trend || 'muted')}
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      aria-label={'Equity over 24 hours, low ' + cash(low) + ', high ' + cash(high) + ', change ' + cash(change, true)}
    >
      <defs>
        <linearGradient id={gradient} x2="0" y2="1">
          <stop stopColor="currentColor" stopOpacity=".17" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      {trend && <path d={line + 'V100H0Z'} fill={'url(#' + gradient + ')'} />}
      <path d={line} fill="none" stroke="currentColor" vectorEffect="non-scaling-stroke" strokeWidth="1.15" strokeLinejoin="round" />
    </svg>
  );
}
