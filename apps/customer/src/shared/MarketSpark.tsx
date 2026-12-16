import { Sparkline, type Trend } from '@intafaced/ui/app';
import { dec } from '../data/decimal';
import { chartValue } from './chart-value';

const DAY_FLOOR_MS = 20 * 3_600_000;

export function MarketSpark({ points, times, trend }: { points: readonly (string | null)[]; times?: readonly number[]; trend: Trend }) {
  let shown: Trend = trend;
  if (shown !== 'flat') {
    const valid: Array<{ v: bigint; t?: number }> = [];
    for (let i = 0; i < points.length; i++) {
      const v = dec(points[i]);
      if (v !== null) valid.push({ v, t: times?.[i] });
    }
    const first = valid[0],
      last = valid.at(-1);
    const span = first?.t !== undefined && last?.t !== undefined ? last.t - first.t : null;
    if (!first || !last || (span !== null && span < DAY_FLOOR_MS)) shown = 'flat';
    else if ((shown === 'gain' && last.v < first.v) || (shown === 'loss' && last.v > first.v)) shown = 'flat';
  }
  return <Sparkline points={points} times={times} interval={3_600_000} trend={shown} chartValue={chartValue} />;
}
