import { expect, it } from 'vitest';
import { cameWords } from './came.ts';

const wide = (said: string): number => said.length * 6;

// Catches: two deposits a few hours apart written on top of each other under Home's line (#18812), the sum of several rounded to whole dollars,
// and a deposit that is in no label at all.
it('says every deposit once, and one exact sum where two would lie on each other', () => {
  const said = (came: readonly (readonly [x: number, amount: string])[]) => {
    const all = cameWords(
      came.map(([x, amount]) => ({ x, amount })),
      200,
      wide,
    );
    for (const [i, a] of all.entries()) for (const b of all.slice(i + 1)) expect(a.to < b.from || b.to < a.from).toBe(true);
    for (const a of all) expect(a.from).toBeGreaterThanOrEqual(20);
    return all.map((x) => x.said);
  };
  expect(said([[100, '5']])).toEqual(['+$5 added']);
  // The newest first, as the list has them.
  expect(
    said([
      [175, '10'],
      [171, '5'],
    ]),
  ).toEqual(['+$15 added']);
  expect(
    said([
      [30, '1000'],
      [125, '5'],
    ]),
  ).toEqual(['+$1,000 added', '+$5 added']);
  // One stands after its mark, the other before its own, so they meet in the middle.
  expect(
    said([
      [125, '5.4'],
      [190, '10.35'],
    ]),
  ).toEqual(['+$15.75 added']);
  // A sum is wider than its parts and reaches the next one, which goes in too.
  expect(
    said([
      [30, '1234567.89'],
      [50, '0.1'],
      [140, '0.2'],
      [195, '1'],
    ]),
  ).toEqual(['+$1,234,569.19 added']);
});
