import type { ChartHost } from '../../../charts';

export const FULL_CHART = 4;
export type ChartTier = 0 | 1 | 2 | 3 | 4;

const AIR: Readonly<Record<ChartTier, { least: number; share: number; most: number }>> = {
  0: { least: 12, share: 0.06, most: 20 },
  1: { least: 24, share: 0.13, most: 36 },
  2: { least: 40, share: 0.13, most: 56 },
  3: { least: 44, share: 0.13, most: 84 },
  4: { least: 44, share: 0.13, most: 84 },
};
const AT_REST_PX = 1.5;

export function airFor(plot: number, tier: ChartTier): number {
  const { least, share, most } = AIR[tier];
  return Math.round(Math.min(Math.max(plot * share, least), most));
}

const NEAREST_LEFT = -1;

export function barsAhead({ chart, main }: Pick<ChartHost, 'chart' | 'main'>): number {
  const time = chart.timeScale();
  const to = time.getVisibleLogicalRange()?.to;
  const last = main.dataByIndex(Number.MAX_SAFE_INTEGER, NEAREST_LEFT) as { time?: unknown } | null;
  const at = typeof last?.time === 'number' ? time.timeToIndex(last.time) : null;
  return to === undefined || at === null ? 0 : Math.max(0, Math.round(to - time.scrollPosition()) - at);
}

export function giveAir({ chart }: Pick<ChartHost, 'chart'>, air: number, showsRange: boolean): void {
  const time = chart.timeScale();
  const { barSpacing, rightOffsetPixels = air } = time.options();
  if (air === rightOffsetPixels) return;
  const at = time.scrollPosition();
  const atRest = Math.abs(at * barSpacing - rightOffsetPixels) < AT_REST_PX;
  const whole = showsRange && Math.abs(time.getVisibleLogicalRange()?.from ?? 1) < 1;
  time.applyOptions({ rightOffsetPixels: air });
  if (!atRest) time.scrollToPosition(at, false);
  else if (whole) time.fitContent();
}
