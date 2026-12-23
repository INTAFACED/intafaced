import type { PlacedLabel } from './label-rows';

const GAP_PX = 6;
const ROW_NEAR_PX = 26;
/** The bell that already follows the crosshair keeps the end of the row. */
const BELL_PX = 22;

export interface PointedPlace {
  readonly x: number;
  readonly y: number;
  readonly slot: 'end' | 'inner';
  /** Only the first key: there is no room for both. */
  readonly brief: boolean;
}

/**
 * Where the tag goes: on the pointer's row at the end of the plot beside the bell, or one tag further in while the pointer
 * is where it would sit, so that it never lies on the candle being read. It stays put while the pointer travels to it.
 * Among other labels it takes one key less, and then the row just above or below.
 */
export function pointedPlace({
  at,
  size,
  plotEnd,
  top,
  bottom,
  taken,
  was,
}: {
  at: { x: number; y: number };
  size: { w: number; briefW: number; h: number };
  plotEnd: number;
  top: number;
  bottom: number;
  taken: readonly PlacedLabel[];
  was: PointedPlace | null;
}): PointedPlace | null {
  const half = size.h / 2;
  if (size.w === 0 || bottom - top < size.h) return null;
  const last = plotEnd - BELL_PX - GAP_PX;
  const first = was?.slot ?? 'end';
  const placeAt = (row: number, brief: boolean): PointedPlace | null => {
    const y = Math.min(Math.max(at.y, top + half), bottom - half) + row;
    if (y < top + half || y > bottom - half) return null;
    const w = brief ? size.briefW : size.w;
    const near = taken.filter((label) => Math.abs(label.y - y) < Math.max(ROW_NEAR_PX, half + ROW_NEAR_PX / 2));
    const atEnd = Math.min(
      last,
      ...near.filter((label) => label.end >= last - w && label.start < last).map((label) => label.start - GAP_PX),
    );
    const placeIn = (slot: PointedPlace['slot']): PointedPlace | null => {
      const end = slot === 'end' ? atEnd : atEnd - w - GAP_PX;
      const x = end - w;
      const onLabel = near.some((label) => x < label.end + GAP_PX && label.start - GAP_PX < end);
      // The pointer may come right up to the tag that stands, or it could never be pressed.
      const keep = was?.slot === slot && was.brief === brief ? 0 : GAP_PX;
      const onPointer = at.x > x - keep && at.x < end + keep;
      return x < 0 || onLabel || onPointer ? null : { x, y, slot, brief };
    };
    return placeIn(first) ?? placeIn(first === 'end' ? 'inner' : 'end');
  };
  const nextRow = half + ROW_NEAR_PX / 2 + GAP_PX;
  return placeAt(0, false) ?? placeAt(0, true) ?? placeAt(-nextRow, true) ?? placeAt(nextRow, true);
}
