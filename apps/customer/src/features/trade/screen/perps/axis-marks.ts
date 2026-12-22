export type AxisMark = 'labelled' | 'line' | 'out of view';

export interface AxisRoom {
  height: number;
  clearTop: number;
  labelHeight: number;
}

export function axisMarks(rows: readonly (number | null)[], room: AxisRoom, taken: readonly number[]): AxisMark[] {
  const labels = [...taken];
  const half = room.labelHeight / 2;
  return rows.map((y) => {
    if (y === null || !Number.isFinite(y) || y < room.clearTop || y > room.height) return 'out of view';
    const whole = y - half >= room.clearTop && y + half <= room.height;
    if (!whole || labels.some((label) => Math.abs(label - y) < room.labelHeight)) return 'line';
    labels.push(y);
    return 'labelled';
  });
}
