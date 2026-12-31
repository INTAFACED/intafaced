import { expect, it } from 'vitest';
import { readMany } from '../../test/support/many-lists.js';

/**
 * Whoever writes a list, wherever and with whatever: it is refused, or everybody in it gets exactly their amount at exactly their address.
 * `LISTS` random ones from `SEED`.
 */
const LISTS = Number(process.env.LISTS ?? 200_000);
const SEED = Number(process.env.SEED ?? 1);

it(`${LISTS} random lists, seed ${SEED}: refused, or exactly that amount for exactly that address`, async () => {
  const { lists, taken, ordinary, wrong, refused } = await readMany(SEED, LISTS);
  expect(lists).toBe(LISTS);
  expect(wrong.slice(0, 5), `${wrong.length} of ${LISTS} lists are read wrong`).toEqual([]);
  expect(refused.slice(0, 5), `${refused.length} ordinary lists are refused`).toEqual([]);
  // Otherwise it would prove nothing: refusing everything is right as well.
  expect(ordinary).toBeGreaterThan(LISTS / 50);
  expect(taken).toBeGreaterThan(LISTS / 10);
});
