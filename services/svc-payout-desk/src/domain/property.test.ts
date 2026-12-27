import { expect, it } from 'vitest';
import { boxMany, readMany } from '../../test/support/many-lists.js';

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

it('probe: how it scales', async () => {
  const { setFlagsFromString } = await import('node:v8');
  for (const flags of ['', '--single-threaded-gc'])
    for (const n of flags === '' ? ['1', '2', '3', '4', '6'] : ['4']) {
      if (flags !== '') setFlagsFromString(flags);
      process.env.THREADS = n;
      process.stderr.write(`PROBE threads ${n} ${flags}\n`);
      await readMany(SEED, LISTS);
      await boxMany(2, 60_000);
    }
  delete process.env.THREADS;
});
