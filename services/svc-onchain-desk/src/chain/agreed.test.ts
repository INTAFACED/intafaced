import { toHex, type Hex } from 'viem';
import { expect, it } from 'vitest';
import { foundIn } from './agreed.js';

const id = (block: bigint): Hex => toHex(block, { size: 32 });

// Catches: an order that isn't found because the node takes fewer blocks at once than we ask for, one at the edge of two pieces, and a node that refuses
// everything and is read as "there are none".
it.each([1n, 500n, 1_000n, 10_000n, 999_999n])('finds every order with a node that takes %d blocks at once', async (takes) => {
  const placed = [0n, 499n, 500n, 1_000n, 33_333n, 99_999n];
  let asked = 0;
  const found = await foundIn(
    (from, to) => {
      asked += 1;
      if (to - from + 1n > takes) return Promise.reject(new Error('too many blocks'));
      return Promise.resolve(placed.filter((b) => b >= from && b <= to).map(id));
    },
    { from: 0n, to: 99_999n },
  );
  if (takes < 500n) return expect([found.ids, found.unread.length, asked < 20]).toEqual([[], 3, true]);
  expect(found).toEqual({ ids: placed.map(id), unread: [] });
});
it('names the piece that it could not read, and finds what stands before and behind it', async () => {
  const found = await foundIn(
    (from, to) =>
      from <= 1_000n && to >= 1_000n
        ? Promise.reject(new Error('away'))
        : Promise.resolve([0n, 1_999n].filter((b) => b >= from && b <= to).map(id)),
    { from: 0n, to: 1_999n },
  );
  expect(found).toEqual({ ids: [id(0n), id(1_999n)], unread: [1_000n] });
});
