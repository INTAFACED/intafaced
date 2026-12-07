/**
 * A price-scale tick label is never drawn under a price tag. The chart library (Lightweight Charts 5.2.1, the
 * vendored build) draws its tick labels first and its tags (the last price, each price line's label) over them, and hides
 * no tick label a tag covers, so a tag cut tick labels in half. The main series' own seam for its scale's tick labels,
 * `priceFormat.tickmarksFormatter` (a custom price format's), writes them here: each one is the series' own price format,
 * or blank where a tag sits. It is the series' own, not the chart-wide `localization.tickmarksPriceFormatter`, so every
 * other scale (the volume's) keeps its own labels.
 *
 * The library writes tick labels again only when the scale moves, not when a tag does (a new last price, an order line
 * added). A primitive on the main series is told of every redraw; when the labels a tag covers have changed since they
 * were written, it has the library write them again (applying the price format once more does).
 */
import type { ChartSeries } from './chart-host';
import { stackLabels, type StackedLabel } from './label-stack';

/** The library's tag at a type size: the type with 2.5/12 of it above and below (its renderer options). */
export const tagHeight = (fontSize: number) => fontSize + 2 * ((2.5 / 12) * fontSize);

/**
 * Which tick labels a tag covers: a tick label is a line of type centred on its row, a tag a box centred on its own;
 * they touch when their rows are closer than half of each. Rows are pixels from the pane's top; a null row is off the scale.
 */
export function ticksUnderTags(ticks: readonly (number | null)[], tags: readonly number[], fontSize: number): boolean[] {
  const reach = tagHeight(fontSize) / 2 + fontSize / 2;
  return ticks.map((tick) => tick !== null && tags.some((tag) => Math.abs(tick - tag) < reach));
}

/** The parts of a series this reads, as the library hands them out. */
export type TaggedSeries = Pick<ChartSeries, 'options' | 'priceToCoordinate' | 'priceLines' | 'lastValueData' | 'getPane'>;

/**
 * Where each of the main series' tags is drawn (its last price, each price line with an axis label), after the library
 * moves close ones apart, away from the first. The last-price tag follows the last bar, or the last bar in view with
 * `priceLineSource` 1 (LastVisible). Only the main series is read: the library asks for tick labels while it is still
 * adding another series, and that one cannot be read until it is in place (`getSeries()` then throws).
 */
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

/**
 * The tick formatter for the main series' custom price format (`priceFormat.tickmarksFormatter`, on every series that
 * shares its scale) and the primitive to attach to it. `main` reads the series whose tags the price scale shows; `format`
 * writes one price as the series' price format does; `rewrite` has the library write the tick labels again (applying the
 * price format once more does), on the next frame, never inside the library's own redraw.
 */
export function tickClearance(
  main: () => TaggedSeries | null,
  fontSize: number,
  format: (price: number) => string,
  rewrite: (formatter: (prices: number[]) => string[]) => void,
) {
  let written: { prices: readonly number[]; covered: string } | null = null;
  let pending = false;
  const covered = (series: TaggedSeries, prices: readonly number[]) => {
    const rows = prices.map((price) => series.priceToCoordinate(price));
    return ticksUnderTags(rows, tagRows(series, fontSize), fontSize);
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
