import type { Hex } from 'viem';
import { describe, expect, it } from 'vitest';
import { Line, type Header } from './line.js';

const hash = (branch: string, n: bigint): Hex => `0x${branch}${n.toString(16)}`;
/** Up to `from` it is branch a, and from there on this one. */
const on = (branch: string, from: bigint, n: bigint): Hex => hash(n < from ? 'a' : branch, n);
const block = (branch: string, from: bigint, number: bigint): Header => ({
  number,
  hash: on(branch, from, number),
  parentHash: on(branch, from, number - 1n),
});
const node =
  (branch = 'a', since = 0n) =>
  (from: bigint, to: bigint): Promise<Header[]> =>
    Promise.resolve(Array.from({ length: Number(to - from) + 1 }, (_, i) => block(branch, since, from + BigInt(i))));

describe('what nothing can take back', () => {
  it('is what the final block follows from, back to the block somebody waits for, and no further', async () => {
    const line = new Line(node());
    await line.follow(block('a', 0n, 950n), 700n);
    expect([line.at(700n), line.at(950n), line.at(699n), line.at(951n)]).toEqual([hash('a', 700n), hash('a', 950n), null, null]);
    await line.follow(block('a', 0n, 1_300n), 900n);
    expect([line.at(899n), line.at(900n), line.at(1_299n)]).toEqual([null, hash('a', 900n), hash('a', 1_299n)]);
    await line.follow(block('a', 0n, 1_300n), 850n);
    expect(line.at(850n)).toBe(hash('a', 850n));
  });

  it('is never what a node of another branch says, and is found again once the right one answers', async () => {
    let read = node('b', 800n);
    const line = new Line((from, to) => read(from, to));
    await line.follow(block('a', 0n, 950n), 700n);
    expect([line.at(949n), line.at(820n), line.at(700n), line.at(950n)]).toEqual([null, null, null, hash('a', 950n)]);
    // The new blocks come from there as well: they don't lead up from what was final.
    await expect(line.follow(block('a', 0n, 1_000n), 700n)).rejects.toThrow('doesn’t follow the one before it');
    expect([line.at(970n), line.at(820n), line.at(950n)]).toEqual([null, null, hash('a', 950n)]);
    read = node();
    await line.follow(block('a', 0n, 1_000n), 700n);
    expect([line.at(970n), line.at(820n), line.at(700n)]).toEqual([hash('a', 970n), hash('a', 820n), hash('a', 700n)]);
  });

  it.each([
    ['in its very place', 950n],
    ['a little later', 1_000n],
    ['after a long time away', 9_000n],
  ])('is never changed by a final block of another branch, %s, and goes on with the right one', async (_when, number) => {
    let read = node();
    const line = new Line((from, to) => read(from, to));
    await line.follow(block('a', 0n, 950n), 900n);
    read = node('b', 940n);
    await expect(line.follow(block('b', 940n, number), 900n)).rejects.toThrow('doesn’t follow the one before it');
    expect([line.at(950n), line.at(number)]).toEqual([hash('a', 950n), number === 950n ? hash('a', 950n) : null]);
    read = node();
    await line.follow(block('a', 0n, 9_001n), 9_001n);
    expect(line.at(9_001n)).toBe(hash('a', 9_001n));
  });

  it('a gap inside of what a node hands out proves nothing', async () => {
    const line = new Line(async (from, to) => (await node()(from, to)).filter((b) => b.number !== 940n));
    await line.follow(block('a', 0n, 950n), 900n);
    expect(line.at(930n)).toBeNull();
  });

  it('after a long night it gets there round by round, while new blocks become final', async () => {
    const line = new Line(node());
    let final = 90_000n;
    for (let round = 0; round < 60 && line.at(5n) === null; round++) await line.follow(block('a', 0n, (final += 40n)), 5n);
    expect([line.at(5n), line.at(final)]).toEqual([hash('a', 5n), hash('a', final)]);
  });
});
