import type { PlacedLabel } from './label-rows';

const GAP_PX = 6;
const ROW_NEAR_PX = 26;
/** How far from the pointer's own row the tag may still stand. */
const ROW_FAR_PX = 80;
/** The bell that already follows the crosshair keeps the end of the row. */
const BELL_PX = 22;

/** On one line with all its keys, with its words on two lines, like that with the second key under them, or with the first key alone. */
export type TagShape = 'line' | 'folded' | 'stacked' | 'brief';

export type TagSizes = Readonly<Record<TagShape, { readonly w: number; readonly h: number }>>;

export interface PointedPlace {
  readonly x: number;
  readonly y: number;
  readonly slot: 'end' | 'inner' | 'beside';
  readonly shape: TagShape;
}

/**
 * Where the tag goes: on the pointer's row at the end of the plot beside the bell, or one tag further in while the pointer
 * is where it would sit, so that it never lies on the candle being read. Where other labels stand there, it takes whichever side of
 * the pointer has room for all its keys. It stays put while the pointer travels to it. With no such room it folds its words, then
 * puts its keys under each other, then takes one key less, and only then leaves the row, for the nearest one that is clear of every label.
 */
export function pointedPlace({
  at,
  sizes,
  plotEnd,
  top,
  bottom,
  taken,
  was,
}: {
  at: { x: number; y: number };
  sizes: TagSizes;
  plotEnd: number;
  top: number;
  bottom: number;
  taken: readonly PlacedLabel[];
  was: PointedPlace | null;
}): PointedPlace | null {
  if (sizes.line.w === 0) return null;
  const last = plotEnd - BELL_PX - GAP_PX;
  const first = was?.slot === 'inner' ? 'inner' : 'end';
  const clearOf = (h: number) => Math.max(ROW_NEAR_PX, (h + ROW_NEAR_PX) / 2);
  const placeAt = (shape: TagShape, row?: number): PointedPlace | null => {
    const { w, h } = sizes[shape];
    const [highest, lowest] = [top + h / 2, bottom - h / 2];
    const y = row ?? Math.min(Math.max(at.y, highest), lowest);
    if (y < highest || y > lowest) return null;
    const near = taken.filter((label) => Math.abs(label.y - y) < clearOf(h));
    const atEnd = Math.min(
      last,
      ...near.filter((label) => label.end >= last - w && label.start < last).map((label) => label.start - GAP_PX),
    );
    const placeOn = (slot: PointedPlace['slot'], x: number): PointedPlace | null => {
      const end = x + w;
      const onLabel = near.some((label) => x < label.end + GAP_PX && label.start - GAP_PX < end);
      // The pointer may come right up to the tag that stands, or it could never be pressed.
      const keep = was?.slot === slot && was.shape === shape ? 0 : GAP_PX;
      const onPointer = at.x > x - keep && at.x < end + keep;
      return x < 0 || end > last || onLabel || onPointer ? null : { x, y, slot, shape };
    };
    const placeIn = (slot: 'end' | 'inner') => placeOn(slot, (slot === 'end' ? atEnd : atEnd - w - GAP_PX) - w);
    const placeBeside = () => {
      const ends = [at.x, ...near.map((label) => label.start)].map((edge) => edge - GAP_PX - w);
      const starts = [at.x, ...near.map((label) => label.end)].map((edge) => edge + GAP_PX);
      const free = [...ends, ...starts].sort((a, b) => b - a).map((x) => placeOn('beside', x));
      return free.find((one) => one !== null) ?? null;
    };
    const stands = was?.slot === 'beside' && was.shape === shape ? placeOn('beside', was.x) : null;
    return stands ?? placeIn(first) ?? placeIn(first === 'end' ? 'inner' : 'end') ?? placeBeside();
  };
  const elsewhere = (shape: TagShape) => {
    const clear = clearOf(sizes[shape].h);
    const away = (row: number) => Math.abs(row - at.y);
    const rows = [{ y: at.y }, ...taken].flatMap(({ y }) => [y - clear, y + clear]);
    const nearest = rows.filter((row) => away(row) <= ROW_FAR_PX).sort((a, b) => away(a) - away(b));
    return nearest.map((row) => placeAt(shape, row)).find((one) => one !== null) ?? null;
  };
  return placeAt('line') ?? placeAt('folded') ?? placeAt('stacked') ?? placeAt('brief') ?? elsewhere('stacked') ?? elsewhere('brief');
}
