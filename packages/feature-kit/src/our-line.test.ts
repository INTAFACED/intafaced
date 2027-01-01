import { expect, it } from 'vitest';
import { feesFor, Places, waitingOf, type LineNode, type Noted } from './index.js';

type Hex = `0x${string}`;
const US: Hex = `0x${'a1'.repeat(20)}`;
const TOKEN: Hex = `0x${'b2'.repeat(20)}`;
const hash = (n: number): Hex => `0x${n.toString(16).padStart(64, '0')}`;
interface Lies {
  readonly tx: Hex;
  readonly number: number;
  readonly most?: bigint;
  readonly data?: Hex;
  readonly block?: bigint;
}
/** A node with these in its line. The first number that no block has is 5. */
const node = (all: readonly Lies[], { end = 5 + all.length }: { readonly end?: number } = {}): LineNode => ({
  getTransactionCount: ({ blockTag }) => Promise.resolve(blockTag === 'latest' ? 5 : end),
  getBlock: () => Promise.resolve({ baseFeePerGas: 10n }),
  getTransaction: ({ hash: tx }) => {
    const one = all.find((its) => its.tx === tx);
    if (one === undefined) return Promise.reject(Object.assign(new Error('not there'), { name: 'TransactionNotFoundError' }));
    const { number: nonce, most = 20n, data = '0x01', block = null } = one;
    return Promise.resolve({ hash: tx, nonce, input: data, to: TOKEN, blockNumber: block, maxFeePerGas: most, maxPriorityFeePerGas: 1n });
  },
});
const note = (tx: Hex, number: number, what: string, at = 0): Noted => ({ tx, number, what, at: new Date(at) });
const call = { to: TOKEN, data: '0x01' } as const;
const places = (its: LineNode, ...notes: readonly Noted[]) => new Places(its, US, () => Promise.resolve(notes));

it('says who waits, who offers too little, and who stands behind one that does', async () => {
  const line = node([
    { tx: hash(3), number: 7 },
    { tx: hash(1), number: 5 },
    { tx: hash(2), number: 6, most: 10n },
  ]);
  const all = await waitingOf(
    line,
    US,
    [1, 2, 3].map((n) => ({ tx: hash(n) })),
  );
  expect(all.map(({ number, tooLow, stuck, known }) => [number, tooLow, stuck, known])).toEqual([
    [5, false, false, true],
    [6, true, true, true],
    [7, false, true, true],
  ]);
  // What we don't know all of can't be told.
  const some = await waitingOf(line, US, [{ tx: hash(3) }]);
  expect(some.map(({ stuck, known }) => [stuck, known])).toEqual([[false, false]]);
});
it('doesn’t count what is in a block, what is lost and what stands behind a gap', async () => {
  const line = node(
    [
      { tx: hash(1), number: 5, block: 9n },
      { tx: hash(2), number: 8 },
    ],
    { end: 6 },
  );
  expect(
    await waitingOf(
      line,
      US,
      [hash(1), hash(2), hash(3)].map((tx) => ({ tx })),
    ),
  ).toEqual([]);
});
it('throws while nobody can say, so that nothing is sent behind one that may be there', async () => {
  const broken: LineNode = { ...node([{ tx: hash(1), number: 5 }]), getTransaction: () => Promise.reject(new Error('busy')) };
  await expect(places(broken, note(hash(1), 5, 'a')).of('a', call)).rejects.toThrow('busy');
});

it('leaves what offers enough where it is, and gives the place of what doesn’t to the same thing', async () => {
  const line = node([
    { tx: hash(1), number: 5, most: 10n },
    { tx: hash(2), number: 6 },
  ]);
  const its = places(line, note(hash(1), 5, 'a'), note(hash(2), 6, 'b'));
  expect(await its.of('a', { ...call, data: '0x02' })).toMatchObject({ gives: true, one: { number: 5 } });
  expect(await its.of('b', call)).toMatchObject({ gives: false, one: { number: 6 } });
  // Another call, and there is no reason to take the place of the first: it may still be the one that counts.
  expect(await its.of('b', { ...call, data: '0x02' })).toBeNull();
  // Never the place of something else, though it is the very same call.
  expect(await its.of('c', call)).toBeNull();
});
it('finds the place by either of two that were written down for it', async () => {
  const notes = [note(hash(1), 5, 'a'), note(hash(2), 5, 'a')];
  for (const there of [1, 2])
    expect(await places(node([{ tx: hash(there), number: 5, most: 10n }]), ...notes).of('a', call)).toMatchObject({
      one: { tx: hash(there), number: 5 },
    });
});
it('names what nobody asks for any more, and only when it holds the others up', async () => {
  const line = node([
    { tx: hash(1), number: 5, most: 10n },
    { tx: hash(2), number: 6, most: 10n },
    { tx: hash(3), number: 7, most: 10n },
    { tx: hash(4), number: 8 },
  ]);
  const its = places(line, note(hash(1), 5, 'asked'), note(hash(2), 6, 'left'), note(hash(3), 7, 'new', 900), note(hash(4), 8, 'enough'));
  await its.of('asked', call);
  expect((await its.forsaken(new Date(500))).map((one) => one.what)).toEqual(['left']);
  // Asked for, and the network would refuse it.
  its.letGo('asked');
  expect((await its.forsaken(new Date(500))).map((one) => one.what)).toEqual(['asked', 'left']);
});
// Catches: a payment whose place went to nothing between two of its tries, so that it went out once more behind that, and both cost a fee.
it('a new try of the same thing counts for the one that lies there', async () => {
  const line = node([{ tx: hash(1), number: 5, most: 10n }]);
  const its = places(line, note(hash(1), 5, 'a'), note(hash(2), 5, 'a', 900), note(hash(3), 4, 'b', 900));
  expect(await its.forsaken(new Date(500))).toEqual([]);
  expect((await its.forsaken(new Date(950))).map((one) => one.tx)).toEqual([hash(1)]);
});
it('offers a tenth more of both than the one it takes the place of, and never less than what is asked now', () => {
  const there = { most: 1_000n, tip: 80n };
  const low = feesFor({ maxFeePerGas: 1n, maxPriorityFeePerGas: 1n }, there);
  expect([low.maxFeePerGas * 10n >= there.most * 11n, low.maxPriorityFeePerGas * 10n >= there.tip * 11n]).toEqual([true, true]);
  expect(feesFor({ maxFeePerGas: 5_000n, maxPriorityFeePerGas: 90n }, there)).toEqual({ maxFeePerGas: 10_000n, maxPriorityFeePerGas: 91n });
  expect(feesFor({ maxFeePerGas: 5n, maxPriorityFeePerGas: 2n }, null)).toEqual({ maxFeePerGas: 10n, maxPriorityFeePerGas: 2n });
});
