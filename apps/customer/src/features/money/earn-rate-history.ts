import { dateTimeFormatter } from '@intafaced/i18n/display';

export interface RecordedRate {
  rateBps: number;
  effectiveAt: string;
}

export interface StepChart {
  points: string;
  marks: Array<{ x: number; y: number; rateBps: number; effectiveAt: string }>;
  topBps: number;
}

export function stepChart(changes: readonly RecordedRate[], now: number, width: number, height: number): StepChart | null {
  const dated = changes
    .map((change) => ({ ...change, at: Date.parse(change.effectiveAt) }))
    .filter((change) => Number.isFinite(change.at))
    .sort((a, b) => a.at - b.at);
  if (dated.length === 0) return null;
  const start = dated[0]!.at;
  const end = Math.max(now, dated[dated.length - 1]!.at + 1);
  const topBps = Math.max(...dated.map((change) => change.rateBps), 1);
  const x = (at: number) => Math.round(((at - start) / (end - start)) * width * 100) / 100;
  const scaleBps = topBps * 1.25;
  const y = (bps: number) => Math.round((height - (bps / scaleBps) * height) * 100) / 100;
  const points: string[] = [];
  dated.forEach((change, index) => {
    if (index > 0) points.push(`${x(change.at)},${y(dated[index - 1]!.rateBps)}`);
    points.push(`${x(change.at)},${y(change.rateBps)}`);
  });
  points.push(`${width},${y(dated[dated.length - 1]!.rateBps)}`);
  return {
    points: points.join(' '),
    marks: dated.map((change) => ({ x: x(change.at), y: y(change.rateBps), rateBps: change.rateBps, effectiveAt: change.effectiveAt })),
    topBps,
  };
}

export function rowDiffers(values: readonly string[]): boolean {
  return values.length > 1 && values.some((value) => value !== values[0]);
}

export const COMPARE_MAX = 4;

export function togglePick(picked: readonly string[], id: string): string[] {
  if (picked.includes(id)) return picked.filter((one) => one !== id);
  return picked.length >= COMPARE_MAX ? [...picked] : [...picked, id];
}

export function utcDay(value: string): string {
  const at = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00Z` : value);
  if (!Number.isFinite(at)) return value;
  return dateTimeFormatter({ day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }, 'en-GB').format(at);
}
