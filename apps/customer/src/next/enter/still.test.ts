import { expect, test } from 'vitest';
import { STILL } from '../../app/boot';
import { kinds } from '../ui/desk/boxes/Boxes.tsx';
import { ready } from '../ui/desk/boxes/desks.ts';
import { stand } from '../ui/desk/boxes/layout.ts';

// Catches: boxes that stand beside the desk's own, so that the desk jumps when it comes, after somebody changed how "Order flow" is laid out.
test.each([
  [1626, 774],
  [1829, 869],
  [2286, 1131],
  [3048, 1548],
  [6095, 1583],
])('while the desk of a window of %i x %i is on its way, each empty box stands where its own will be', (W, H) => {
  const boxes = (new Function(`return ${STILL}`)() as (narrow: boolean, W: number, H: number) => number[][])(false, W, H),
    know = (id: string) => kinds.get(id.replace(/\d+$/, ''))!,
    // Between the bar above it (39) and the one below it (23), as ui/desk/desk.css has them.
    desk = [...stand(ready('flow', W - 8, H - 62, kinds).tree, { x: 4, y: 39, w: W - 8, h: H - 62 }, know).groups.values()];
  expect(boxes).toHaveLength(desk.length);
  for (const { x, y, w, h } of desk) {
    const off = Math.min(...boxes.map((box) => Math.max(...[x, y, w, h].map((is, i) => Math.abs(is - box[i]!)))));
    expect(off).toBeLessThan(3);
  }
});
