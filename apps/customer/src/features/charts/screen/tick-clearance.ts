import type { ChartSeries } from './chart-host';
import { stackLabels, type StackedLabel } from './label-stack';

export const tagHeight = (fontSize: number) => fontSize + 2 * ((2.5 / 12) * fontSize);

export function ticksUnderTags(ticks: readonly (number | null)[], tags: readonly number[], fontSize: number): boolean[] {
  const reach = tagHeight(fontSize) / 2 + fontSize / 2;
  return ticks.map((tick) => tick !== null && tags.some((tag) => Math.abs(tick - tag) < reach));
}

export type TaggedSeries = Pick<ChartSeries, 'options' | 'priceToCoordinate' | 'priceLines' | 'lastValueData' | 'getPane'>;

export interface PinnedRoom {
  above: number;
  below: number;
}
const NOTHING_PINNED: PinnedRoom = { above: 0, below: 0 };

function tagRows(main: TaggedSeries, fontSize: number): number[] {
  const options = main.options();
  const labels: StackedLabel[] = [];
  if (options.lastValueVisible !== false) {
    const last = main.lastValueData(options.priceLineSource !== 1);
    const at = last.noData || last.price === undefined ? null : main.priceToCoordinate(last.price);
    if (at !== null) labels.push({ at, y: at });
  }
  for (const line of main.priceLines()) {
    const { axisLabelVisible, price } = line.options();
    const at = axisLabelVisible ? main.priceToCoordinate(price) : null;
    if (at !== null) labels.push({ at, y: at });
  }
  const height = main.getPane().getHeight();
  stackLabels(labels, { height, labelHeight: tagHeight(fontSize), centre: labels[0]?.at ?? height / 2 });
  return labels.map((label) => label.y);
}

export function tickClearance(
  main: () => TaggedSeries | null,
  fontSize: number,
  format: (price: number) => string,
  rewrite: (formatter: (prices: number[]) => string[]) => void,
  pinned: () => PinnedRoom = () => NOTHING_PINNED,
) {
  let written: { prices: readonly number[]; covered: string } | null = null;
  let pending = false;
  const covered = (series: TaggedSeries, prices: readonly number[]) => {
    const rows = prices.map((price) => series.priceToCoordinate(price));
    const { above, below } = pinned();
    const height = series.getPane().getHeight();
    const beyond = (row: number | null) => row !== null && ((above > 0 && row < above) || (below > 0 && row > height - below));
    return ticksUnderTags(rows, tagRows(series, fontSize), fontSize).map((under, i) => under || beyond(rows[i] ?? null));
  };
  const formatter = (prices: number[]): string[] => {
    const labels = prices.map(format);
    const series = main();
    if (!series) return labels;
    const under = covered(series, prices);
    written = { prices: [...prices], covered: under.join() };
    return labels.map((label, i) => (under[i] ? '' : label));
  };
  const check = () => {
    const series = main();
    if (!series || !written || pending || covered(series, written.prices).join() === written.covered) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      if (main()) rewrite(formatter);
    });
  };
  const primitive = { updateAllViews: check };
  return { formatter, primitive };
}
