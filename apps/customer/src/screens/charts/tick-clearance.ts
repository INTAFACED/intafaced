/**
 * A price-scale tick label is never drawn under a price tag. The chart library (Lightweight Charts 5.2.1, the
 * vendored build) draws its tick labels first and its tags (the last price, each price line's label) over them, and hides
 * no tick label a tag covers, so a tag cut tick labels in half. The library's own seam for tick labels,
 * `localization.tickmarksPriceFormatter`, writes them here: each one is the series' own label, or blank where a tag sits.
 *
 * The library writes tick labels again only when the scale moves, not when a tag does (a new last price, an order line
 * added). A primitive on the main series is told of every redraw; when the labels a tag covers have changed since they
 * were written, it has the library write them again.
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
export type TaggedSeries = Pick<
  ChartSeries,
  'options' | 'priceToCoordinate' | 'priceLines' | 'lastValueData' | 'priceFormatter' | 'getPane'
>;

/**
 * Where each tag on the main series' price scale is drawn, after the library moves close ones apart, away from the first
 * tag of the first series on the scale. A series' last-price tag follows its last bar, or its last bar in view with
 * `priceLineSource` 1 (LastVisible).
 */
export function tagRows(main: TaggedSeries, fontSize: number): number[] {
  const pane = main.getPane();
  const scale = main.options().priceScaleId;
  const labels: StackedLabel[] = [];
  let centre: number | null = null;
  for (const series of pane.getSeries()) {
    const options = series.options();
    if (options.priceScaleId !== scale || options.visible === false) continue;
    const own: StackedLabel[] = [];
    if (options.lastValueVisible !== false) {
      const last = series.lastValueData(options.priceLineSource !== 1);
      const at = last.noData || last.price === undefined ? null : series.priceToCoordinate(last.price);
      if (at !== null) own.push({ at, y: at });
    }
    for (const line of series.priceLines()) {
      const { axisLabelVisible, price } = line.options();
      const at = axisLabelVisible ? series.priceToCoordinate(price) : null;
      if (at !== null) own.push({ at, y: at });
    }
    if (centre === null && own[0]) centre = own[0].at;
    labels.push(...own);
  }
  const height = pane.getHeight();
  stackLabels(labels, { height, labelHeight: tagHeight(fontSize), centre: centre ?? height / 2 });
  return labels.map((label) => label.y);
}

/**
 * The tick formatter to hand the chart (`localization.tickmarksPriceFormatter`) and the primitive to attach to each main
 * series it shows. `main` reads the series whose labels and tags the price scale shows; `rewrite` has the library write
 * its tick labels again (applying the formatter once more does), on the next frame, never inside the library's own redraw.
 */
export function tickClearance(
  main: () => TaggedSeries | null,
  fontSize: number,
  rewrite: (formatter: (prices: number[]) => string[]) => void,
) {
  let written: { prices: readonly number[]; covered: string } | null = null;
  let pending = false;
  const covered = (series: TaggedSeries, prices: readonly number[]) => {
    const rows = prices.map((price) => series.priceToCoordinate(price));
    return ticksUnderTags(rows, tagRows(series, fontSize), fontSize);
  };
  const formatter = (prices: number[]): string[] => {
    const series = main();
    if (!series) return prices.map(String);
    const labels = series.priceFormatter().formatTickmarks(prices);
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
