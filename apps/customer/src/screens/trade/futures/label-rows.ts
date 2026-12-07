/**
 * Where the exit lines' labels sit on the chart (ExitLines): each at its price's row, starting at the kit's inset. With
 * labels stacked (the chart look's `stackLabels`, on by default), a label whose price sits near an earlier one's is set
 * after it on the same row instead of over it; unstacked, every label starts at the inset.
 */

/** Where the first label on a price starts, from the chart's inline start: the kit's own inset for a line's label. */
export const LABEL_START_PX = 8;
/** The gap between two marks set side by side on one row. */
export const LABEL_GAP_PX = 8;
/**
 * Two labels whose prices sit closer than this many pixels would cover each other (each is at least 24px tall, centred
 * on its price), so the later one is set after the earlier one on the same row instead of on top of it.
 */
export const LABEL_NEAR_PX = 26;

/** A label already set: its row (the price's pixel) and its inline extent. */
export interface PlacedLabel {
  y: number;
  start: number;
  end: number;
}

/** Where a label of this width on row `y` starts, given the labels set before it; it is added to `placed`. */
export function placeLabel(placed: PlacedLabel[], y: number, width: number, stacked: boolean): number {
  const x = stacked
    ? placed.reduce((at, p) => (Math.abs(p.y - y) < LABEL_NEAR_PX ? Math.max(at, p.end + LABEL_GAP_PX) : at), LABEL_START_PX)
    : LABEL_START_PX;
  placed.push({ y, start: x, end: x + width });
  return x;
}

const CHART_OWN_LABEL_PX = 144;

export const chartOwnLabel = (y: number, plotEnd: number): PlacedLabel => ({ y, start: plotEnd - CHART_OWN_LABEL_PX, end: plotEnd });

export function placeKey(
  taken: readonly PlacedLabel[],
  at: { row: number; start: number; apart: number },
  key: { w: number; h: number },
  plot: { top: number; bottom: number; end: number },
): { x: number; y: number } {
  const clear = key.h / 2 + LABEL_NEAR_PX / 2;
  const over = (x: number, y: number) => taken.filter((p) => Math.abs(p.y - y) < clear && x < p.end && p.start < x + key.w);
  const under = { x: at.start, y: at.row + at.apart };
  const above = { x: at.start, y: at.row - at.apart };
  const beside = ({ x, y }: { x: number; y: number }) => ({ x: Math.max(x, ...over(x, y).map((p) => p.end + LABEL_GAP_PX)), y });
  const pastUnder = { x: at.start, y: Math.max(under.y, ...over(under.x, under.y).map((p) => p.y + clear)) };
  const pastAbove = { x: at.start, y: Math.min(above.y, ...over(above.x, above.y).map((p) => p.y - clear)) };
  const fits = ({ x, y }: { x: number; y: number }) =>
    over(x, y).length === 0 && x + key.w <= plot.end && y - key.h / 2 >= plot.top && y + key.h / 2 <= plot.bottom;
  return [under, above, pastUnder, beside(under), beside(above), pastAbove].find(fits) ?? pastUnder;
}
