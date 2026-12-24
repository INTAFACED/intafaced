import { expect, it } from 'vitest';
import { takes } from './finger';

// A chart 300 px wide. The line in hand stands at 113; its price is drawn 32 px lower, because other prices needed the room. TEST figures.
const LINE = 113,
  GRIP = { left: 210, top: 134, bottom: 156 };

// Catches: a finger on the handle that moves nothing, or one that makes the price jump by as much as the handle was drawn aside.
it('takes a line by the price that is drawn for it, at the height of the line', () => {
  for (const at of [
    { x: 250, y: 145 },
    { x: 205, y: 156 },
    { x: 290, y: 165 },
    { x: 40, y: LINE + 30 },
    { x: 40, y: LINE - 30 },
  ])
    expect(takes(at, LINE, GRIP), JSON.stringify(at)).toBe(LINE);
});

// Catches: a price at the edge of the picture whose line is far outside it, which jumped to the edge once it was taken.
it('leaves a line outside the picture where it is', () => {
  const edge = { left: 170, top: 0, bottom: 21 };
  expect(takes({ x: 200, y: 12 }, -840, edge)).toBe(-840);
  expect(takes({ x: 60, y: 12 }, -840, edge)).toBeNull();
});

it('takes nothing beside both, and nothing where no line can be dragged', () => {
  expect(takes({ x: 100, y: 145 }, LINE, GRIP)).toBeNull();
  expect(takes({ x: 250, y: 170 }, LINE, GRIP)).toBeNull();
  expect(takes({ x: 250, y: 145 }, null, null)).toBeNull();
  expect(takes({ x: 250, y: 145 }, LINE, null)).toBeNull();
});
