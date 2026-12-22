import type { ChartSeries } from './chart-host';
import { stackLabels, type StackedLabel } from './label-stack';
import { LABEL_PX } from './latest-label';

export const PRICE_AXIS_TYPE = 13;
export const tagHeight = (fontSize: number) => fontSize + 2 * ((2.5 / 12) * fontSize);

export const COUNTDOWN_UNDER_PX = 0.01;

export function axisLabelHeight(chart: { options?(): Record<string, unknown> }): number {
  const { fontSize } = (chart.options?.().layout ?? {}) as { fontSize?: number };
  return fontSize === undefined ? LABEL_PX : tagHeight(fontSize);
}

export function ticksUnderTags(ticks: readonly (number | null)[], tags: readonly number[], fontSize: number): boolean[] {
  const reach = tagHeight(fontSize) / 2 + fontSize / 2;
  return ticks.map((tick) => tick !== null && tags.some((tag) => Math.abs(tick - tag) < reach));
}

export type TaggedSeries = Pick<ChartSeries, 'options' | 'priceToCoordinate' | 'priceLines' | 'lastValueData' | 'getPane'>;

function tagRows(main: TaggedSeries, fontSize: number, countdown: boolean): number[] {
  const options = main.options();
  const last = options.lastValueVisible === false ? null : main.lastValueData(options.priceLineSource !== 1);
  const at = !last || last.noData || last.price === undefined ? null : main.priceToCoordinate(last.price);
  return stackedPriceRows(main, at, main.getPane().getHeight(), fontSize, countdown);
}

export function stackedPriceRows(
  main: Pick<TaggedSeries, 'priceToCoordinate' | 'priceLines'>,
  last: number | null,
  height: number,
  fontSize: number,
  countdown = false,
): number[] {
  const labels: StackedLabel[] = last === null ? [] : [{ at: last, y: last }];
  if (last !== null && countdown) labels.push({ at: last + COUNTDOWN_UNDER_PX, y: last });
  for (const line of main.priceLines()) {
    const { axisLabelVisible, price } = line.options();
    const at = axisLabelVisible ? main.priceToCoordinate(price) : null;
    if (at !== null) labels.push({ at, y: at });
  }
  stackLabels(labels, { height, labelHeight: tagHeight(fontSize), centre: labels[0]?.at ?? height / 2 });
  return labels.map((label) => label.y);
}

export function rowsBesideScale(main: TaggedSeries, fontSize: number, countdown: boolean): number[] {
  const lines = main
    .priceLines()
    .map((line) => line.options())
    .filter(({ axisLabelVisible, price }) => axisLabelVisible && main.priceToCoordinate(price) !== null);
  const rows = tagRows(main, fontSize, countdown);
  const own = rows.slice(0, rows.length - lines.length);
  return [...own.slice(0, 1), ...rows.slice(own.length).filter((_, n) => !!lines[n]?.title)];
}

export function tickClearance(
  main: () => TaggedSeries | null,
  fontSize: number,
  format: (price: number) => string,
  rewrite: (formatter: (prices: number[]) => string[]) => void,
  countdown: () => boolean = () => false,
) {
  let written: { prices: readonly number[]; covered: string } | null = null;
  let pending = false;
  const covered = (series: TaggedSeries, prices: readonly number[]) => {
    const rows = prices.map((price) => series.priceToCoordinate(price));
    return ticksUnderTags(rows, tagRows(series, fontSize, countdown()), fontSize);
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
