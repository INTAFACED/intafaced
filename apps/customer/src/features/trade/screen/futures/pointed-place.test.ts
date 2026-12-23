import { expect, it } from 'vitest';
import { pointedPlace, type PointedPlace } from './pointed-place';

const size = { w: 300, briefW: 220, h: 24 };
// The market's own label holds the end of the row, and a line's label its start.
const taken = [
  { y: 300, start: 800, end: 1000 },
  { y: 300, start: 8, end: 250 },
];
const place = (x: number, was: PointedPlace | null = null) =>
  pointedPlace({ at: { x, y: 300 }, size, plotEnd: 1000, top: 0, bottom: 600, taken, was });

// Catches: "Take half" gone from the tag while the row has room for it on the other side of the pointer.
it('keeps all its keys on whichever side of the pointer has room, and stays there while the pointer comes to it', () => {
  const there = place(600)!;
  expect(there).toMatchObject({ y: 300, brief: false });
  expect([there.x > 250, there.x + size.w < 600]).toEqual([true, true]);
  for (const x of [598, there.x + size.w]) expect(place(x, there)).toEqual(there);
  // With room on neither side it takes one key less.
  expect(place(530)).toMatchObject({ brief: true });
});
