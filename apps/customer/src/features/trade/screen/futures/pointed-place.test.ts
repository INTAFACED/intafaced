import { expect, it } from 'vitest';
import type { PlacedLabel } from './label-rows';
import { pointedPlace, type PointedPlace, type TagSizes } from './pointed-place';

// Words that can't fold: two lines gain nothing.
const plain: TagSizes = {
  line: { w: 300, h: 24 },
  folded: { w: 300, h: 24 },
  stacked: { w: 220, h: 48 },
  brief: { w: 220, h: 24 },
};
// The market's own label holds the end of the row, and a line's label its start.
const taken = [
  { y: 300, start: 800, end: 1000 },
  { y: 300, start: 8, end: 250 },
];
const place = (x: number, was: PointedPlace | null = null) =>
  pointedPlace({ at: { x, y: 300 }, sizes: plain, plotEnd: 1000, top: 0, bottom: 600, taken, was });

// Catches: "Take half" gone from the tag while the row has room for it on the other side of the pointer.
it('keeps all its keys on whichever side of the pointer has room, and stays there while the pointer comes to it', () => {
  const there = place(600)!;
  expect(there).toMatchObject({ y: 300, shape: 'line' });
  expect([there.x > 250, there.x + 300 < 600]).toEqual([true, true]);
  for (const x of [598, there.x + 300]) expect(place(x, there)).toEqual(there);
  // With room on neither side it puts one key under the other.
  expect(place(530)).toMatchObject({ shape: 'stacked' });
});

// The chart of a desk 1710 wide, measured: a target's label at the start of its row, and the chart's own at the end.
const desk = { plotEnd: 911, top: 0, bottom: 656 };
const target = [
  { y: 589, start: 8, end: 167 },
  { y: 589, start: 767, end: 911 },
];
const wide: TagSizes = {
  line: { w: 390, h: 26 },
  folded: { w: 280, h: 42 },
  stacked: { w: 218, h: 68 },
  brief: { w: 218, h: 42 },
};
const covers = (one: PointedPlace, sizes: TagSizes, labels: readonly PlacedLabel[]) => {
  const { w, h } = sizes[one.shape];
  return labels.some((label) => Math.abs(label.y - one.y) < (h + 24) / 2 && one.x < label.end && label.start < one.x + w);
};

// Catches: "Take half" gone, or the whole tag, while the pointer is in the middle of a chart 1710 wide, beside the label of a target.
it('keeps both keys wherever the pointer is beside a label on a desk 1710 wide', () => {
  for (let y = 560; y <= 640; y += 4)
    for (let x = 180; x <= 760; x += 10) {
      const there = pointedPlace({ at: { x, y }, sizes: wide, ...desk, taken: target, was: null })!;
      expect([x, y, there?.shape === 'line' || there?.shape === 'folded']).toEqual([x, y, true]);
      expect([x, y, covers(there, wide, target)]).toEqual([x, y, false]);
    }
});

// Catches: the tag gone, or lying on a label, while the pointer is between the labels of two stops that rest close together.
it('finds a place between two close labels', () => {
  const stops = [548, 562].map((y) => ({ y, start: 8, end: 700 }));
  for (let y = 536; y <= 574; y += 2) {
    const there = pointedPlace({ at: { x: 500, y }, sizes: wide, ...desk, taken: stops, was: null });
    expect([y, there === null]).toEqual([y, false]);
    expect([y, covers(there!, wide, stops)]).toEqual([y, false]);
  }
});

// The same desk with a waiting order under the target, measured: long words beside a long label, and the pointer in between.
const long: TagSizes = {
  line: { w: 510, h: 26 },
  folded: { w: 337, h: 42 },
  stacked: { w: 257, h: 68 },
  brief: { w: 257, h: 42 },
};
const crowded = [
  { y: 503, start: 8, end: 291 },
  { y: 495, start: 855, end: 911 },
];

// Catches: "Move it here" or "Take half" gone from the tag while the row still has room for its words.
it('keeps the second key as long as the row has room for the words, on a desk 1710 wide', () => {
  for (let y = 490; y <= 516; y += 4)
    for (let x = 300; x <= 850; x += 10) {
      const there = pointedPlace({ at: { x, y }, sizes: long, ...desk, taken: crowded, was: null })!;
      expect([x, y, there?.shape]).not.toEqual([x, y, 'brief']);
      expect([x, y, there === null || covers(there, long, crowded)]).toEqual([x, y, false]);
    }
});
