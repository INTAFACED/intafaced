import { expect, it } from 'vitest';
import type { Drawing, P, Spot } from './drawings.ts';
import { stroked, strokeOn } from './stroke.ts';

const HOUR = 3_600_000,
  /** Twelve pixels for each hour, two for each dollar. */
  x = (t: number): number => (t - 1_700_000_000_000) / (HOUR / 12),
  y = (p: number): number => (60_000 - p) * 2,
  seen = (all: readonly Spot[]): P[] => all.map(({ t, p }) => [x(t), y(p)]),
  under = (px: number, py: number): Spot => ({ t: 1_700_000_000_000 + px * (HOUR / 12), p: 60_000 - py / 2 });
/** A hand that goes across the whole screen for half a minute: waves of every size, and it trembles by a third of a pixel. */
const long = Array.from({ length: 3_600 }, (_, i) =>
  under(20 + i / 2.4 + 30 * Math.sin(i / 90), 400 + 180 * Math.sin(i / 260) + 40 * Math.sin(i / 70) + 0.3 * Math.sin(i * 2.1)),
);
const short = Array.from({ length: 90 }, (_, i) => under(100 + 2 * i, 300 + 30 * Math.sin(i / 14)));
const kept = (all: readonly Spot[]): Drawing => ({ id: 'b', shape: 'line', as: 'brush', ...stroked(all, seen(all))! });
/** How far the point of the hand that is worst off lies from what is drawn. */
const worst = (all: readonly Spot[], d: Drawing): number => {
  const line = strokeOn(d, { x, y });
  return Math.max(
    ...seen(all).map(([px, py]) =>
      Math.min(
        ...line.slice(1).map((b, i) => {
          const a = line[i] as P,
            [dx, dy] = [b[0] - a[0], b[1] - a[1]],
            k = Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / (dx * dx + dy * dy || 1)));
          return Math.hypot(px - a[0] - k * dx, py - a[1] - k * dy);
        }),
      ),
    ),
  );
};
// Catches: one long line by hand that fills the record all of a person's drawings share, and then nothing they draw is kept any more.
it('keeps a long line by hand in under 800 characters, and it still looks the same', () => {
  const d = kept(long);
  expect(JSON.stringify(long).length).toBeGreaterThan(100_000);
  expect(JSON.stringify(d).length).toBeLessThan(800);
  expect(worst(long, d)).toBeLessThan(2);
  const small = kept(short);
  expect(JSON.stringify(small).length).toBeLessThan(250);
  expect(worst(short, small)).toBeLessThan(1);
});
it('keeps one that is level or upright, and nothing of one that went nowhere', () => {
  for (const all of [
    [under(10, 50), under(90, 50)],
    [under(10, 50), under(10, 90)],
  ])
    expect(worst(all, kept(all))).toBeLessThan(0.1);
  expect(stroked([under(10, 50), under(11, 50)], seen([under(10, 50), under(11, 50)]))).toBeNull();
});
