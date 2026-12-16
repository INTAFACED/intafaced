import { Sparkline, type Trend } from '@intafaced/ui/app';
import { chartValue } from './chart-value';

export function MarketSpark({ points, times, trend }: { points: readonly (string | null)[]; times?: readonly number[]; trend: Trend }) {
  return <Sparkline points={points} times={times} interval={3_600_000} trend={trend} chartValue={chartValue} />;
}
