/* oxlint-disable typescript/no-explicit-any -- open JSON from the service and fakes with only some of its parts */
import { describe, expect, it } from 'vitest';
import type { Hex } from 'viem';
import { HASHES_AT_ONCE, KEPT_HASHES, type Chain, type Header } from './chain.js';
import { Lines, type Line } from './line.js';

const hashOf = (branch: string, n: number): Hex => `0x${branch}${n.toString(16).padStart(8, '0')}`;
/** Blocks 0 to `length` - 1 of the branch `a`, and of `b` from `fork` on. */
function branch(name: string, length: number, fork = 0): Header[] {
  const on = (n: number) => hashOf(n < fork ? 'a' : name, n);
  return Array.from({ length }, (_, n) => ({ number: BigInt(n), hash: on(n), parent: on(n - 1 < 0 ? 0 : n - 1), time: BigInt(n) }));
}
/** The newest line under one name, and in one word what became of each new block. */
class OneAfterTheOther {
  readonly lines: Lines;
  constructor(readonly chain: Chain) {
    this.lines = new Lines(chain);
  }
  prove = async (...args: Parameters<Lines['prove']>) => {
    const line = await this.lines.prove(...args);
    return typeof line === 'string' ? line : 'proven';
  };
  has: Line['has'] = (block) => this.lines.now!.has(block);
  endsAt: Line['endsAt'] = (block) => this.lines.now?.endsAt(block) ?? false;
  at = async (number: bigint) => (await this.lines.now?.at(number)) ?? null;
  look: Line['look'] = (numbers) => this.lines.now!.look(numbers);
}
/** A chain that answers only what a line asks it. */
const partly = (chain: any): Chain => chain;
/** A node that shows these blocks by number, and those of all branches by hash. `keeps`: it can tell the past of a block at once. */
function node(shown: Header[], all: Header[][] = [shown], keeps = true) {
  const asked = { blocks: 0, past: 0, most: 0 };
  const byHash = new Map(all.flatMap((list) => list.map((b) => [b.hash, { b, list }] as const)));
  const state: { shown: Header[]; keeps: (of: Hex) => boolean; refuse: (n: number) => boolean; busy: () => void } = {
    shown,
    keeps: () => keeps,
    refuse: () => false,
    busy: () => undefined,
  };
  const block = async (which: bigint | Hex): Promise<Header | null> => {
    if (state.refuse(asked.blocks++)) throw new Error('too many requests');
    return (typeof which === 'bigint' ? state.shown[Number(which)] : byHash.get(which)?.b) ?? null;
  };
  const pastOf = async (of: Hex, numbers: readonly bigint[]): Promise<Hex[] | null> => {
    state.busy();
    asked.past++;
    asked.most = Math.max(asked.most, numbers.length);
    const at = byHash.get(of);
    if (!at) throw new Error('header not found');
    if (!state.keeps(of)) return null;
    // As the chain does it: never itself, never further back than it keeps them.
    if (numbers.some((n) => n >= at.b.number || n < at.b.number - KEPT_HASHES || n < 0n)) return null;
    return numbers.map((n) => at.list[Number(n)]!.hash);
  };
  return { asked, state, line: new OneAfterTheOther(partly({ block, pastOf })) };
}

describe('a node that knows the past of a block', () => {
  it('one question for each new block, however many lie between, and none for what is known', async () => {
    const a = branch('a', 6_000);
    const { asked, line } = node(a);
    expect(await line.prove(a[50]!, a[5_500]!)).toBe('proven');
    expect(await line.prove(a[60]!, a[5_510]!, [70n])).toBe('proven');
    expect(asked).toMatchObject({ past: 2, blocks: 0 });
    expect([line.has(a[50]!), line.has(a[60]!), line.has(a[70]!), line.has(a[5_500]!), line.endsAt(a[5_510]!)]).toEqual(
      Array(5).fill(true),
    );
    // Nobody has asked about this one, so it is not known. Asking makes it known.
    expect(line.has(a[3_000]!)).toBe(false);
    expect([await line.at(3_000n), line.has(a[3_000]!), await line.at(3_000n)]).toEqual([a[3_000]!.hash, true, a[3_000]!.hash]);
    expect(asked).toMatchObject({ past: 3, blocks: 0 });
    expect([await line.at(5_511n), await line.at(5_509n), await line.at(5_510n)]).toEqual([null, a[5_509]!.hash, a[5_510]!.hash]);
    expect(asked.past).toBe(3);
  });

  it('a day of Base: jumps, never too many hashes at once, and the same for one block far below', async () => {
    const a = branch('a', 120_000);
    const { asked, line } = node(a);
    expect(await line.prove(a[10]!, a[119_990]!)).toBe('proven');
    const jumps = Math.ceil(119_980 / Number(KEPT_HASHES));
    // For each but the first the header of the block it starts from: the answer has to fit to that.
    expect(asked).toMatchObject({ past: jumps, blocks: jumps - 1 });
    expect(await line.at(60_000n)).toBe(a[60_000]!.hash);
    // Known by now, or one question from a block that is: the jumps are not made again.
    asked.past = 0;
    for (let n = 500n; n < 110_000n; n += 2_000n) expect(await line.at(n)).toBe(a[Number(n)]!.hash);
    expect(asked.past).toBeLessThanOrEqual(55);
    const many = Array.from({ length: 3_000 }, (_, i) => BigInt(112_000 + i * 2));
    const found = await line.look(many);
    expect(many.every((n) => found.get(n) === a[Number(n)]!.hash)).toBe(true);
    expect(asked.most).toBeLessThanOrEqual(HASHES_AT_ONCE);
  });

  it('many blocks near the newest one are all asked there: an ordinary node has the state of the newest ones only', async () => {
    const a = branch('a', 6_000);
    const { state, line } = node(a);
    state.keeps = (of) => of === a[5_900]!.hash;
    expect(await line.prove(a[500]!, a[5_900]!)).toBe('proven');
    const many = Array.from({ length: 2_000 }, (_, i) => BigInt(600 + i * 2));
    expect((await line.look(many)).size).toBe(2_000);
  });
});

describe.each([
  ['a node that knows the past of a block', true],
  ['a node that has to be asked for every block', false],
])('%s', (_, keeps) => {
  it('what another node shows by number does not count, and a change of branch forgets the old one', async () => {
    const a = branch('a', 100);
    const b = branch('b', 100, 80);
    const { state, line } = node(b, [a, b], keeps);
    expect(await line.prove(a[50]!, a[99]!)).toBe('proven');
    expect([await line.at(90n), line.has(b[90]!)]).toEqual([a[90]!.hash, false]);
    // The chain changes to the other branch, and it is shorter.
    state.shown = a;
    expect(await line.prove(a[50]!, b[95]!)).toBe('proven');
    expect(line.has(a[90]!)).toBe(false);
    expect([await line.at(90n), await line.at(79n), await line.at(97n)]).toEqual([b[90]!.hash, a[79]!.hash, null]);
  });

  it('a newest block that does not come after the final one: says so, and the line stays as it was', async () => {
    const a = branch('a', 100);
    const b = branch('b', 100, 40);
    const { line } = node(a, [a, b], keeps);
    expect(await line.prove(a[50]!, a[90]!, [70n])).toBe('proven');
    expect(await line.prove(a[50]!, b[95]!, [71n])).toBe('other');
    expect([line.endsAt(a[90]!), line.has(a[70]!), line.has(b[71]!), await line.at(71n)]).toEqual([true, true, false, a[71]!.hash]);
  });

  it('a newest block that is before the final one says nothing', async () => {
    const a = branch('a', 100);
    const { line } = node(a, [a], keeps);
    expect(await line.prove(a[50]!, a[49]!)).toBe('unknown');
    expect(await line.at(10n)).toBeNull();
  });

  it('a block below the line: a node that shows its own one there is not believed', async () => {
    const a = branch('a', 100);
    const b = branch('b', 100, 40);
    const { state, line } = node(a, [a, b], keeps);
    expect(await line.prove(a[50]!, a[90]!)).toBe('proven');
    state.shown = b;
    expect(await line.at(45n)).toBe(a[45]!.hash);
  });
});

describe('the slow way', () => {
  it('one odd answer is only tried again; when they go on, every block is asked for, and nothing twice', async () => {
    const a = branch('a', 1_000);
    const { asked, state, line } = node(a, [a], false);
    expect(await line.prove(a[50]!, a[900]!)).toBe('unknown');
    expect(await line.prove(a[50]!, a[900]!)).toBe('unknown');
    expect(asked.blocks).toBe(0);
    state.refuse = (n) => n === 500;
    await expect(line.prove(a[50]!, a[900]!)).rejects.toThrow('too many');
    // Newer blocks have come meanwhile.
    expect(await line.prove(a[50]!, a[950]!)).toBe('proven');
    expect(asked.blocks).toBeLessThan(900 + 100);
    asked.blocks = 0;
    expect(await line.prove(a[60]!, a[960]!)).toBe('proven');
    expect(asked.blocks).toBeLessThanOrEqual(10);
    expect(await line.at(70n)).toBe(a[70]!.hash);
    expect(asked.blocks).toBeLessThanOrEqual(10);
    // As soon as it can say it again, it is asked again.
    state.keeps = () => true;
    asked.blocks = 0;
    expect(await line.prove(a[60]!, a[999]!)).toBe('proven');
    expect(asked.blocks).toBe(0);
  });

  it('after a day away with a node that has thrown its old states away: the first jump at once, the rest block by block', async () => {
    const a = branch('a', 30_000);
    const { asked, state, line } = node(a);
    state.keeps = (of) => of === a[29_900]!.hash;
    for (const answer of ['unknown', 'unknown', 'proven']) expect(await line.prove(a[10]!, a[29_900]!)).toBe(answer);
    // The first jump ends at a stop, at most as far before the furthest one as the chain keeps its hashes.
    expect(asked.blocks).toBeGreaterThan(29_890 - Number(KEPT_HASHES) - 1);
    expect(asked.blocks).toBeLessThan(29_890);
  });

  it('a block on the way that nobody has: nothing is proven', async () => {
    const a = branch('a', 100);
    const { line } = node(a.slice(0, 80), [a.slice(0, 80)], false);
    expect(await line.prove(a[50]!, a[99]!)).toBe('unknown');
    expect(line.endsAt(a[99]!)).toBe(false);
  });
});

describe('a node that takes no notice of which block it is asked about, and answers for its own newest one', () => {
  /** From `from` on it tells the past of `newest`, which is on another branch. */
  const deaf = (line: OneAfterTheOther, newest: Header[], from: (of: Hex) => boolean) => {
    const chain = partly(line.chain);
    const { pastOf } = chain;
    const end = BigInt(newest.length - 1);
    chain.pastOf = async (of, numbers) => {
      if (!from(of)) return pastOf(of, numbers);
      return numbers.some((n) => n >= end || end - n > KEPT_HASHES) ? null : numbers.map((n) => newest[Number(n)]!.hash);
    };
  };

  it('at the newest block: not believed, and every block is asked for', async () => {
    const a = branch('a', 300);
    const { line, asked } = node(a, [a, branch('b', 300, 100)]);
    deaf(line, branch('b', 300, 100), () => true);
    const answers = [];
    for (let i = 0; i < 3; i++) answers.push(await line.prove(a[150]!, a[290]!));
    expect(answers).toEqual(['unknown', 'unknown', 'proven']);
    expect(asked.blocks).toBeGreaterThan(100);
    expect(await line.at(200n)).toBe(a[200]!.hash);
  });

  it('on a jump further than the chain keeps its hashes: nothing of the dead branch gets onto the line', async () => {
    const a = branch('a', 20_005);
    const { line } = node(a);
    deaf(line, branch('b', 13_005, 6_000), (of) => of !== a[20_000]!.hash);
    const answers = [];
    for (let i = 0; i < 3; i++) answers.push(await line.prove(a[5_000]!, a[20_000]!, [10_000n]));
    expect(answers).toEqual(['unknown', 'unknown', 'proven']);
    expect(await line.at(10_000n)).toBe(a[10_000]!.hash);
  });

  it('and when its branch parted before our final block, ours is not taken for the wrong one', async () => {
    const a = branch('a', 20_005);
    const { line } = node(a);
    deaf(line, branch('b', 13_005, 4_000), (of) => of !== a[20_000]!.hash);
    const answers = [];
    for (let i = 0; i < 3; i++) answers.push(await line.prove(a[5_000]!, a[20_000]!));
    expect(answers).toEqual(['unknown', 'unknown', 'proven']);
  });

  it('for a block that is looked up later, from one in the middle', async () => {
    const a = branch('a', 20_005);
    const { line } = node(a);
    expect(await line.prove(a[5_000]!, a[20_000]!)).toBe('proven');
    deaf(line, branch('b', 13_005, 6_000), () => true);
    const found = [];
    for (let i = 0; i < 3; i++) found.push(await line.at(10_000n));
    expect(found).toEqual([null, null, a[10_000]!.hash]);
  });
});

it('while one loop looks something up, the chain changes and changes back: each line has its own blocks and nothing of the other', async () => {
  const a = branch('a', 20_020);
  const b = branch('b', 20_020, 5_000);
  const { state, line: all } = node(a, [a, b]);
  const { lines } = all;
  const first = (await lines.prove(a[50]!, a[20_000]!)) as Line;
  // While the first question is on its way the line of the other branch is made, and while the second one is, that of the old branch again.
  const changes = [() => lines.prove(a[50]!, b[20_005]!), () => lines.prove(a[50]!, a[20_010]!)];
  const made: Array<ReturnType<Lines['prove']>> = [];
  state.busy = () => {
    const change = changes.shift();
    if (change) made.push(change());
  };
  expect(await first.look([19_900n, 10_000n])).toEqual(
    new Map([
      [19_900n, a[19_900]!.hash],
      [10_000n, a[10_000]!.hash],
    ]),
  );
  const [other, again] = (await Promise.all(made)) as Line[];
  expect([await other!.at(10_000n), await again!.at(10_000n), await first.at(80n)]).toEqual([
    b[10_000]!.hash,
    a[10_000]!.hash,
    a[80]!.hash,
  ]);
  expect([other!.has(a[10_000]!), again!.has(b[10_000]!), first.has(b[10_000]!)]).toEqual([false, false, false]);
});

it('nothing before our own final block is asked for, whatever a node calls final and wherever the last line ended', async () => {
  const a = branch('a', 50_005);
  const { state, asked, line } = node(a);
  expect(await line.prove(a[50]!, a[100]!)).toBe('proven');
  state.keeps = (of) => of === a[50_000]!.hash;
  asked.past = 0;
  expect(await line.prove(a[49_500]!, a[50_000]!, [100n])).toBe('proven');
  expect(asked).toMatchObject({ past: 1, blocks: 0 });
  // A block from before it is still found when somebody needs one, and the next line does not keep too many of those.
  state.keeps = () => true;
  await line.look(Array.from({ length: 24_000 }, (_, i) => BigInt(100 + i)));
  expect(line.has(a[100]!)).toBe(true);
  expect(await line.prove(a[49_500]!, a[50_001]!)).toBe('proven');
  expect([line.has(a[100]!), line.has(a[49_500]!)]).toEqual([false, true]);
});

it.each(['cannot say it', 'answers for its own newest block'])(
  'two nodes in turn, and one of them %s: every round gets further, and the way is whole in the end',
  async (kind) => {
    const a = branch('a', 60_000);
    const { line } = node(a);
    const chain = partly(line.chain);
    const { pastOf } = chain;
    const dead = branch('b', 60_000, 500);
    let questions = 0;
    chain.pastOf = async (of, numbers) =>
      ++questions % 2 === 1 ? pastOf(of, numbers) : kind === 'cannot say it' ? null : numbers.map((n) => dead[Number(n)]!.hash);
    let rounds = 0;
    // The newest block is another one in every round.
    for (let end = 59_000; (await line.prove(a[1_000]!, a[end]!, [15_000n])) !== 'proven'; end += 10) expect(++rounds).toBeLessThan(30);
    expect(await line.at(15_000n)).toBe(a[15_000]!.hash);
  },
);

it('a node that refuses in words nobody knows: the slower way, and not standing still for ever', async () => {
  const a = branch('a', 1_000);
  const { state, line } = node(a);
  state.busy = () => {
    throw new Error('BlockOutOfRangeError: block height is 900 but requested was 1');
  };
  for (let i = 0; i < 2; i++) await expect(line.prove(a[50]!, a[900]!)).rejects.toThrow('BlockOutOfRange');
  expect(await line.prove(a[50]!, a[900]!)).toBe('proven');
  expect(await line.at(70n)).toBe(a[70]!.hash);
});
