import { expect, test } from 'vitest';
import { gainsIn } from './gains.ts';
import { besideOf, drawRight, exposureOf, pen, scaleOf } from './hero-ink.ts';

// Catches: Home clips the first sentence or draws the second over the ticks (#18094). DOM visibility misses text inside a canvas.
test.each([
  { window: '855×700', edge: 715, x0: 504, x1: 655, h: 111, glyph: 5 },
  { window: '1024×700', edge: 553, x0: 400, x1: 493, h: 150, glyph: 6 },
])('both sentences fit between the heading and the percent scale at $window', ({ edge, x0, x1, h, glyph }) => {
  const lines: { text: string; x: number; y: number }[] = [];
  let ticks = Infinity,
    divider = NaN;
  const g = {
    measureText: (text: string) => ({ width: text.length * glyph }),
    fillRect(_x: number, y: number, width: number, height: number) {
      if (height > width) ticks = Math.min(ticks, y);
      else divider = y;
    },
    fillText(text: string, x: number, y: number) {
      lines.push({ text, x, y });
    },
  } as CanvasRenderingContext2D;
  const scale = scaleOf([], 100, [], h);
  drawRight(pen(g, 1, h), { x0, x1, edge, exposure: exposureOf([], false), flat: [], bent: null, stops: [] }, scale);

  expect(ticks).toBeLessThan(h);
  const copy = lines.filter(({ y }) => y < ticks);
  expect(copy.map(({ text }) => text).join(' ')).toBe(
    'Dollars stand still, whatever prices do. Buy a coin to see how price moves affect you.',
  );
  let previous = 14; // Bottom of the heading. Allow 9px above and 3px below each baseline.
  for (const { text, x, y } of copy) {
    expect(x).toBeGreaterThanOrEqual(x0);
    expect(x + g.measureText(text).width).toBeLessThanOrEqual(edge);
    expect(y - 9).toBeGreaterThanOrEqual(previous);
    expect(y + 3 < divider || y - 9 > divider).toBe(true);
    expect(y + 3).toBeLessThan(ticks);
    previous = y + 3;
  }
});

// Catches: with a short open, +$208 at −20 % stood at the end of a red line (Windows pictures, 25 Dec 2026).
test('a gain is green and a loss red on every side of now', () => {
  const bends = [
    { move: -0.2, change: 208 },
    { move: -0.02, change: -10 },
    { move: 0, change: 0 },
    { move: 0.2, change: 276 },
  ];
  const parts = gainsIn(bends);
  expect(parts.map(({ up }) => up)).toEqual([true, false, true]);
  expect(parts[0]!.part.at(-1)).toMatchObject({ change: 0 });
  // each piece begins where the one before it ends, and none of them changes its side
  parts.slice(1).forEach(({ part }, i) => expect(part[0]).toEqual(parts[i]!.part.at(-1)));
  for (const { up, part } of parts) expect(part.every(({ change }) => (up ? change >= 0 : change <= 0))).toBe(true);
  // nothing moves: neither a gain nor a loss
  expect(
    gainsIn([
      { move: -0.2, change: 0 },
      { move: 0.2, change: 0 },
    ]).map(({ up }) => up),
  ).toEqual([null]);
});

// Catches: the amount of a move beyond the edge of a small window, where the label beside the hand kept its side without room for it.
test('the label beside the hand stays inside the picture, on its own side wherever it fits there', () => {
  expect(besideOf(300, 178, 700, 'right')).toBe(314);
  expect(besideOf(300, 178, 700, 'left')).toBe(108);
  expect(besideOf(600, 178, 700, 'right')).toBe(408);
  expect(besideOf(100, 178, 700, 'left')).toBe(114);
  for (const side of ['left', 'right'] as const)
    for (let x = 0; x <= 320; x += 5) {
      const at = besideOf(x, 178, 320, side);
      expect([x, at >= 0 && at + 178 <= 320]).toEqual([x, true]);
    }
});

// Catches: a hedge or a small holding mistaken for an account with only dollars (#20095).
test.each([
  { positions: [{ side: 'short' }], coins: true, says: 'offset each other' },
  { positions: [], coins: true, says: 'little change' },
  { positions: [{ side: 'long' }], coins: false, says: 'little change' },
] as const)('a flat line with $positions and coins=$coins never asks its owner to buy a coin', ({ positions, coins, says }) => {
  const words: string[] = [];
  const g = {
    measureText: (text: string) => ({ width: text.length * 6 }),
    fillRect(_x: number, _y: number, _w: number, _h: number) {},
    fillText(text: string, _x: number, _y: number) {
      words.push(text);
    },
  } as CanvasRenderingContext2D;
  const exposure = exposureOf(positions, coins);
  drawRight(pen(g, 1, 150), { x0: 400, x1: 493, edge: 553, flat: [], bent: null, stops: [], exposure }, scaleOf([], 100, [], 150));
  expect(words.join(' ')).toContain(says);
  expect(words.join(' ')).not.toContain('Buy a coin');
});
