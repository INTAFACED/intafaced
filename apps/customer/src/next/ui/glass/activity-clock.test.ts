/** Where the trades and coins of a busy day stand. TEST figures. */
import { expect, test } from 'vitest';
import type { Trade } from '../../plug.ts';
import { FACE, coinsOn, markedAt } from './activity-clock.ts';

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
