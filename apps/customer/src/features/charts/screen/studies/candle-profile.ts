import type { Bar } from './bars';

export interface CandleProfile {
  readonly low: number;
  readonly step: number;
  readonly volumes: readonly number[];
  readonly control: number;
  readonly area: readonly [number, number];
}

const AREA_SHARE = 0.7;

function areaAround(volumes: readonly number[], control: number): readonly [number, number] {
  const enough = volumes.reduce((sum, volume) => sum + volume, 0) * AREA_SHARE;
  let [from, to, held] = [control, control, volumes[control]!];
  while (held < enough && (from > 0 || to < volumes.length - 1)) {
    const [below, above] = [volumes[from - 1] ?? -1, volumes[to + 1] ?? -1];
    if (above >= below) to += 1;
    else from -= 1;
    held += Math.max(above, below);
  }
  return [from, to];
}

export function candleProfile(bars: readonly Bar[], rows: number): CandleProfile | null {
  const traded = bars.filter((bar) => bar.v !== null);
  if (traded.length === 0) return null;
  const low = traded.reduce((least, bar) => Math.min(least, bar.l), Infinity);
  const high = traded.reduce((most, bar) => Math.max(most, bar.h), -Infinity);
  const step = (high - low) / rows;
  if (step === 0) return { low, step, volumes: [traded.reduce((sum, bar) => sum + bar.v!, 0)], control: 0, area: [0, 0] };
  const volumes = Array.from({ length: rows }, () => 0);
  const rowOf = (price: number) => Math.min(rows - 1, Math.max(0, Math.floor((price - low) / step)));
  for (const { h, l, v } of traded) {
    const [first, last] = [rowOf(l), rowOf(h)];
    for (let row = first; row <= last; row += 1) {
      const inRow = Math.min(h, low + (row + 1) * step) - Math.max(l, low + row * step);
      volumes[row]! += h === l ? v! / (last - first + 1) : v! * Math.max(0, inRow / (h - l));
    }
  }
  const control = volumes.indexOf(Math.max(...volumes));
  return { low, step, volumes, control, area: areaAround(volumes, control) };
}
