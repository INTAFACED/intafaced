import type { ChartInterval } from './deps';

export interface RangeSpec {
  id: '1D' | '1W' | '1M' | '6M' | '1Y' | 'All';
  interval: ChartInterval;
  limit: number;
}

export const RANGES: readonly RangeSpec[] = [
  { id: '1D', interval: '5m', limit: 288 },
  { id: '1W', interval: '1h', limit: 168 },
  { id: '1M', interval: '4h', limit: 180 },
  { id: '6M', interval: '1d', limit: 180 },
  { id: '1Y', interval: '1d', limit: 365 },
  { id: 'All', interval: '1w', limit: 260 },
];

export const DEFAULT_RANGE: RangeSpec['id'] = '1D';

export const rangeById = (id: string): RangeSpec => RANGES.find((range) => range.id === id) ?? RANGES[0]!;

export function candleLadder(id: RangeSpec['id']): readonly Pick<RangeSpec, 'interval' | 'limit'>[] {
  const at = RANGES.findIndex((range) => range.id === id);
  return RANGES.slice(0, Math.max(at, 0) + 1)
    .reverse()
    .filter((range, index, steps) => index === 0 || steps[index - 1]!.interval !== range.interval)
    .map(({ interval, limit }) => ({ interval, limit }));
}
