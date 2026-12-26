import { expect, it } from 'vitest';
import { movedWords } from './came.ts';

const wide = (said: string): number => said.length * 6;
const said = (moved: readonly (readonly [x: number, amount: string])[], low?: readonly [number, number]) => {
  const all = movedWords(
    moved.map(([x, amount]) => ({ x, amount })),
    { gut: 50, end: 600, most: 634, taken: low ? [{ from: low[0], to: low[1] }] : [], wide },
  );
  for (const [i, a] of all.entries()) {
    expect(a.from).toBeGreaterThanOrEqual(50);
    expect(a.from + wide(a.said)).toBeLessThan(634);
    if (low) expect(a.from + wide(a.said) <= low[0] || a.from >= low[1]).toBe(true);
    for (const b of all.slice(i + 1)) expect(a.from + wide(a.said) < b.from || b.from + wide(b.said) < a.from).toBe(true);
  }
  return all.map((x) => x.said);
};

// Catches: with two deposits, a laptop's Home wrote only the newest under its line, and the other nowhere (#19044).
it('says all money that came or went, and one exact sum where two have no room beside each other', () => {
  expect(said([[300, '5']])).toEqual(['+$5 added']);
  // The newest first, as the list has them.
  expect(
    said([
      [303, '5'],
      [300, '10'],
    ]),
  ).toEqual(['+$15 added']);
  expect(
    said([
      [500, '5'],
      [100, '10'],
    ]),
  ).toEqual(['+$10 added', '+$5 added']);
  // Three in one place, one of them with cents.
  expect(
    said([
      [303, '5.4'],
      [301, '10.35'],
      [300, '1'],
    ]),
  ).toEqual(['+$16.75 added']);
});

it('never takes money that went out from money that came in, and keeps off the lowest value', () => {
  const both = said([
    [60, '10'],
    [62, '-4.5'],
  ]);
  expect(both).toEqual(['+$10 added, −$4.50 taken out']);
  expect(said([[300, '5']], [306, 330])).toEqual(['+$5 added']);
  // Two just now, with the lowest value right before them (seen on the beta): past now, or before the lowest value when even that is too narrow.
  const now = (x: number) =>
    said(
      [
        [x + 1, '7.5'],
        [x, '5.25'],
      ],
      [x - 70, x - 30],
    );
  expect(now(548)).toEqual(['+$12.75 added']);
  expect(now(590)).toEqual(['+$12.75 added']);
});
