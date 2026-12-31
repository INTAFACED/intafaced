import { partial } from '@intafaced/service-kit/testing';
import type { Hex } from 'viem';
import { describe, expect, it } from 'vitest';
import type { Chain, Header } from './chain.js';
import { firstBlock, wayTo, type Headers } from './way.js';

const hashOf = (branch: string, n: number): Hex => `0x${branch}${n.toString(16).padStart(8, '0')}`;
/** Blocks 0 to `length` - 1, twelve seconds apart, of the branch `a`, and of `b` from `fork` on. */
function branch(name: string, length: number, fork = 0): Header[] {
  const on = (n: number) => hashOf(n < fork ? 'a' : name, n);
  return Array.from({ length }, (_, n) => ({
    number: BigInt(n),
    hash: on(n),
    parent: on(Math.max(0, n - 1)),
    time: BigInt(n * 12),
    mayHold: false,
  }));
}
/** A node that shows these blocks by their numbers, and all of these by their hashes. */
function node(shown: Header[], all: Header[] = shown) {
  const state = { shown, asked: 0, refuse: (asked: number) => asked < 0, head: shown.at(-1)!, final: shown[0]! };
  const one = (find: () => Header | undefined) => {
    if (state.refuse(state.asked++)) throw new Error('too many requests');
    return find() ?? null;
  };
  const chain = partial<Chain>({
    block: async (which: bigint | Hex) =>
      one(() => (typeof which === 'bigint' ? state.shown[Number(which)] : all.find((b) => b.hash === which))),
    headers: async (numbers: readonly bigint[]) => numbers.map((n) => one(() => state.shown[Number(n)])),
    latest: async () => state.head,
    final: async () => state.final,
  });
  return { chain, state };
}
const knownOf = (blocks: readonly Header[]) => async (numbers: readonly bigint[]) =>
  new Map(blocks.filter((b) => numbers.includes(b.number)).map((b) => [b.number, b.hash]));

describe('the way up to the newest block', () => {
  const [a, b] = [branch('a', 400), branch('b', 400, 120)];

  it('a node that shows another branch under every number in between is not believed', async () => {
    // We know up to 100. The newest block is on `a`, and whoever answers by number is on the dead branch.
    const { chain } = node(b, [...a, ...b]);
    const way = await wayTo(chain, { top: a[399]!, cursor: 100n, lowest: 90n, known: knownOf(a.slice(90, 101)) });
    expect(way!.base).toBe(100n);
    expect(way!.blocks).toEqual(a.slice(101));
  });

  it('after a long absence it is walked whole, and goes on where a refusal stopped it', async () => {
    const long = branch('a', 8_000);
    const { chain, state } = node(long);
    const kept: Headers = new Map();
    state.refuse = (n) => n === 5_000;
    const walk = (top: Header) => wayTo(chain, { top, cursor: 10n, lowest: 0n, known: knownOf(long.slice(0, 11)), kept });
    await expect(walk(long[7_990]!)).rejects.toThrow('too many');
    // Newer blocks have come meanwhile.
    expect((await walk(long[7_999]!))!.blocks).toHaveLength(7_989);
    expect(state.asked).toBeLessThan(8_400);
  });

  it('when the chain has changed, it leads from the last block that is still there', async () => {
    const { chain } = node(b, [...a, ...b]);
    const way = await wayTo(chain, { top: b[200]!, cursor: 180n, lowest: 50n, known: knownOf(a.slice(50, 181)) });
    expect(way!.base).toBe(119n);
    expect(way!.blocks[0]).toEqual(b[120]);
  });

  it('a block that nobody has: nothing is known', async () => {
    const { chain } = node(a.slice(0, 300));
    expect(await wayTo(chain, { top: a[399]!, cursor: 100n, lowest: 90n, known: knownOf(a.slice(90, 101)) })).toBeNull();
  });

  it('nothing in common with what we know: an error, and never a new beginning', async () => {
    const { chain } = node(b, [...a, ...b]);
    await expect(wayTo(chain, { top: b[399]!, cursor: 390n, lowest: 200n, known: knownOf(a.slice(200, 391)) })).rejects.toThrow('too_deep');
  });
});

describe('the very first block', () => {
  const [a, b] = [branch('a', 400), branch('b', 400, 120)];
  const first = (chain: Chain, wanted: bigint) => firstBlock(chain, { wanted, old: 700n, read: new Map() });

  it('is the wanted one, when that is final and leads to the newest', async () => {
    const { chain, state } = node(a);
    state.final = a[330]!;
    expect(await first(chain, 200n)).toEqual(a[200]);
  });
  it('is never newer than the final one, nor younger than a final one can be', async () => {
    const { chain, state } = node(a);
    state.final = a[330]!;
    expect(await first(chain, 390n)).toEqual(a[330]);
    // A node that calls its newest block final.
    state.final = a[399]!;
    expect((await first(chain, 390n))!.number).toBeLessThanOrEqual(341n);
  });
  it('a node on a dead branch cannot put it there: neither by number nor by its final block', async () => {
    const { chain, state } = node(b, [...a, ...b]);
    state.head = a[399]!;
    state.final = a[330]!;
    expect(await first(chain, 200n)).toEqual(a[200]);
    state.final = b[330]!;
    expect(await first(chain, 200n)).toBeNull();
  });
});
