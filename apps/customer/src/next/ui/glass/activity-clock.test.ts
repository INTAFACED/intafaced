/** Where the trades and coins of a busy day stand. TEST figures. */
import { expect, test } from 'vitest';
import type { Trade } from '../../plug.ts';
import { AROUND, FACE, block, clockHolds, coinsOn, markedAt, scaleOf } from './activity-clock.ts';

const W = 390,
  H = 337,
  LINE = 170;
const day = (n: number, hour: (i: number) => number, result: (i: number) => number): Trade[] =>
  Array.from(
    { length: n },
    (_, i) => ({ id: `${i}`, result: `${result(i)}`, closedAt: new Date(2026, 11, 3).getTime() + hour(i) * 3_600_000 }) as Trade,
  );
const mixed = (i: number): number => (i === 5 ? 900 : i % 3 ? 5 + (i % 7) * 8 : -4 - (i % 5) * 9);

// Catches: a coin on another coin, on a mark or cut off at the edge, and a trade that stands at another time than its own (#20016).
test.each([
  ['98 over the whole day', day(98, (i) => (i * 24) / 98, mixed)],
  ['98 in three bursts', day(98, (i) => [2, 12, 23.9][i % 3]! + i / 1000, mixed)],
  ['98 in one moment', day(98, () => 15, mixed)],
  ['400', day(400, (i) => (i * 24) / 400, mixed)],
  [
    '30, all of them won',
    day(
      30,
      (i) => (i * 24) / 30,
      (i) => 5 + i,
    ),
  ],
])('%s: every trade stands at its time, and no coin lies on anything', (_, of) => {
  const marks = markedAt(of, 11, W),
    coins = [...coinsOn(marks, { w: W, h: H, line: LINE })];
  marks.forEach((m, i) => {
    const d = new Date(of[i]!.closedAt),
      time = ((d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600) / 24) * W;
    expect(m.left).toBeGreaterThanOrEqual(0);
    expect(m.left + m.width).toBeLessThanOrEqual(W + 0.001);
    // no further from its time than a moment shared by many takes, or than the edge of the day pushes it
    expect(Math.abs(m.mid - Math.max(m.width / 2, Math.min(W - m.width / 2, time)))).toBeLessThan(4.6);
  });
  expect(coins.length).toBeGreaterThan(1);
  coins.forEach(([i, c], n) => {
    expect(c.x).toBeGreaterThanOrEqual(0);
    expect(c.y).toBeGreaterThanOrEqual(0);
    expect(c.x + FACE).toBeLessThanOrEqual(W);
    expect(c.y + FACE).toBeLessThanOrEqual(H);
    for (const [, o] of coins.slice(n + 1)) expect(Math.abs(o.x - c.x) >= FACE || Math.abs(o.y - c.y) >= FACE).toBe(true);
    for (const m of marks) {
      const top = m.won ? LINE - m.height : LINE,
        apart = m.left >= c.x + FACE || m.left + m.width <= c.x || top >= c.y + FACE || top + m.height <= c.y;
      expect(apart, `coin ${i}`).toBe(true);
    }
  });
});

test('every single one of 98 trades that ended in one moment gets its own coin when it shines', () => {
  const marks = markedAt(
      day(98, () => 15, mixed),
      11,
      W,
    ),
    room = { w: W, h: H, line: LINE },
    stand = coinsOn(marks, room);
  marks.forEach((_, i) => expect([...coinsOn(marks, room, { shine: (n) => n === i, stand }).keys()]).toEqual([i]));
  expect(new Set(marks.map((m) => m.mid)).size).toBe(98);
});

const SIZES = [
    [414, 397],
    [414, 280],
    [414, 200],
    [331, 151],
    [600, 152],
  ] as const,
  scaled = (days: Trade[][], wide: number, tall: number) => {
    const vs = days.flat().map((t) => Number(t.result)),
      root = (way: number): number => Math.sqrt(Math.max(1, ...vs.map((v) => v * way)));
    return scaleOf(days, { wide, tall, words: 66, won: root(1), lost: root(-1), clock: true });
  };
// Catches: a short wide day whose blocks leave no room for a coin on one side of the line or on both (#20028).
test.each(SIZES)(
  'on a day of %i × %i px trades that stand close have coins for wins and for losses, and none hides another',
  (wide, tall) => {
    const w = wide - 24,
      h = tall - AROUND;
    for (const [name, hour] of [
      ['spread', (i: number) => (i * 23.999) / 97],
      ['noon', () => 12],
    ] as const)
      for (const result of [(i: number) => (i % 3 ? 9 : -4), (i: number) => (i % 3 ? 4 : -9), mixed]) {
        const of = day(98, hour, result),
          { k, zero } = scaled([of], wide, tall),
          line = zero * h,
          marks = markedAt(of, k, w),
          coins = [...coinsOn(marks, { w, h, line })];
        for (const side of [true, false])
          expect(
            coins.some(([i]) => marks[i]!.won === side),
            `${name}, won: ${side}`,
          ).toBe(true);
        for (const m of marks) expect(m.height).toBeLessThanOrEqual((m.won ? line : h - line) + 0.001);
        coins.forEach(([i, c], n) => {
          expect(c.y >= 0 && c.y + FACE <= h).toBe(true);
          // it stands at its own trade
          expect(Math.abs(c.x + FACE / 2 - marks[i]!.mid)).toBeLessThanOrEqual(FACE / 2);
          for (const [, o] of coins.slice(n + 1)) expect(Math.abs(o.x - c.x) >= FACE || Math.abs(o.y - c.y) >= FACE).toBe(true);
        });
      }
  },
);
// Catches: a month of wins alone whose full clocks lay their coins on "12:00" and on "7 of 7 won", met while repairing #20028.
test.each(SIZES)('on a day of %i × %i px a full clock has room for its coins across the line', (wide, tall) => {
  const few = day(
      7,
      (i) => i * 4,
      (i) => (i ? 9 : 900),
    ),
    { k, zero } = scaled([few], wide, tall),
    h = tall - AROUND;
  expect(clockHolds(few, k, wide - 24)).toBe(true);
  expect(h - zero * h).toBeGreaterThanOrEqual(6 + FACE);
  expect(block(900, k).height).toBeLessThanOrEqual(zero * h + 0.001);
});
// Catches: amounts standing smaller where the coins had room all along.
test('a tall day keeps its scale and its line', () => {
  const { k, zero } = scaled(
    [
      day(
        98,
        (i) => (i * 23.999) / 97,
        (i) => (i % 3 ? 9 : -4),
      ),
    ],
    414,
    397,
  );
  expect(k).toBeCloseTo((414 * 0.22) ** 2 / 9, 6);
  expect(zero).toBeCloseTo(0.6, 9);
});
