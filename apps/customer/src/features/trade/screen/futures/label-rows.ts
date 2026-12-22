export const LABEL_START_PX = 8;
const LABEL_GAP_PX = 8;
const LABEL_NEAR_PX = 26;

export interface PlacedLabel {
  y: number;
  start: number;
  end: number;
  keyKeepsPx?: number;
}

export function placeLabel(
  placed: PlacedLabel[],
  y: number,
  width: number,
  stacked: boolean,
  alwaysClear: readonly PlacedLabel[] = [],
): number {
  const x = [...(stacked ? placed : []), ...alwaysClear].reduce(
    (at, p) => (Math.abs(p.y - y) < LABEL_NEAR_PX ? Math.max(at, p.end + LABEL_GAP_PX) : at),
    LABEL_START_PX,
  );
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
): { x: number; y: number; free: boolean } {
  const clearOf = (p: PlacedLabel) => p.keyKeepsPx ?? key.h / 2 + LABEL_NEAR_PX / 2;
  const over = (x: number, y: number) => taken.filter((p) => Math.abs(p.y - y) < clearOf(p) && x < p.end && p.start < x + key.w);
  const under = { x: at.start, y: at.row + at.apart };
  const above = { x: at.start, y: at.row - at.apart };
  const beside = ({ x, y }: { x: number; y: number }) => ({ x: Math.max(x, ...over(x, y).map((p) => p.end + LABEL_GAP_PX)), y });
  const pastUnder = { x: at.start, y: Math.max(under.y, ...over(under.x, under.y).map((p) => p.y + clearOf(p))) };
  const pastAbove = { x: at.start, y: Math.min(above.y, ...over(above.x, above.y).map((p) => p.y - clearOf(p))) };
  const fits = ({ x, y }: { x: number; y: number }) =>
    over(x, y).length === 0 && x + key.w <= plot.end && y - key.h / 2 >= plot.top && y + key.h / 2 <= plot.bottom;
  const free = [under, above, pastUnder, beside(under), beside(above), pastAbove].find(fits);
  return { ...(free ?? pastUnder), free: free !== undefined };
}
