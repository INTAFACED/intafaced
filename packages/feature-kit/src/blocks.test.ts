import { expect, it } from 'vitest';
import { Blocks, type Header } from './blocks.js';

const name = (branch: string, n: number): `0x${string}` => `0x${branch}${n}`;
/** Two branches that part after block 50. */
const branch = (called: string, top: number): Header[] =>
  Array.from({ length: top + 1 }, (_, n) => ({
    number: BigInt(n),
    hash: name(n > 50 ? called : 'a', n),
    parentHash: name(n > 51 ? called : 'a', n - 1),
  }));
const [ours, other] = [branch('a', 400), branch('b', 400)];
/** Each question goes to a node of the next of these branches. */
function nodes(...all: Header[][]) {
  let asked = 0;
  const next = (find: (one: Header) => boolean) => {
    const found = all[asked++ % all.length]?.find(find);
    return found ? Promise.resolve(found) : Promise.reject(new Error('this node doesn’t have it'));
  };
  return {
    asked: () => asked,
    blocks: new Blocks({ byNumber: (n) => next((b) => b.number === n), byHash: (h) => next((b) => b.hash === h) }),
  };
}
const at = (all: Header[], n: number): Header => all[n] ?? expect.unreachable();

it('says what lies under a block, on whichever branch the nodes are that are asked', async () => {
  const { blocks } = nodes(ours);
  expect(await blocks.under(at(ours, 10), at(ours, 400))).toBe(true);
  expect(await blocks.under(at(ours, 400), at(ours, 400))).toBe(true);
  expect(await blocks.under(at(other, 60), at(ours, 400))).toBe(false);
  expect(await nodes(other).blocks.under(at(ours, 50), at(other, 400))).toBe(true);
  // A later block is never under an earlier one, and at the same height there is only one.
  expect(await blocks.under(at(ours, 61), at(ours, 60))).toBe(false);
  expect(await blocks.under(at(other, 60), at(ours, 60))).toBe(false);
});

it('two branches behind one address never make a block of the one lie under the other', async () => {
  for (const mix of [
    [ours, other],
    [other, ours, other],
    [other, other, ours, ours],
  ]) {
    const { blocks } = nodes(...mix);
    const ask = async (a: Header, b: Header): Promise<boolean | null> => {
      // One that finds only wrong nodes says that it doesn't know, and the next try goes on from there.
      for (let left = 1_000; left > 0; left--) {
        const said = await blocks.under(a, b).catch(() => null);
        if (said !== null) return said;
      }
      return null;
    };
    expect(await ask(at(ours, 60), at(ours, 400))).toBe(true);
    expect(await ask(at(other, 60), at(ours, 400))).toBe(false);
    expect(await ask(at(ours, 60), at(other, 400))).toBe(false);
  }
});

it('asks for each block once', async () => {
  const { blocks, asked } = nodes(ours);
  await Promise.all(Array.from({ length: 20 }, () => blocks.under(at(ours, 100), at(ours, 400))));
  const before = asked();
  expect(before).toBe(300);
  await blocks.under(at(ours, 150), at(ours, 390));
  expect(asked()).toBe(before);
});

it('where no node shows the way, nobody knows', async () => {
  const { blocks } = nodes(ours.filter(({ number }) => number !== 200n));
  await expect(blocks.under(at(ours, 100), at(ours, 400))).rejects.toThrow();
  expect(await blocks.under(at(ours, 201), at(ours, 400))).toBe(true);
});

it('a gap is closed in the end, however long it is', async () => {
  const long = branch('a', 60_000);
  let asked = 0;
  const find = (n: number) => (asked++, Promise.resolve(at(long, n)));
  const blocks = new Blocks({ byNumber: (n) => find(Number(n)), byHash: (h) => find(Number(h.slice(3))) });
  // The network goes on in the meantime.
  let tries = 0;
  for (let top = 50_000; ; top += 10, tries++) {
    const said = await blocks.under(at(long, 100), at(long, top)).catch(() => null);
    if (said === null && tries < 100) continue;
    expect(said).toBe(true);
    break;
  }
  expect(asked).toBeLessThan(55_000);
});
