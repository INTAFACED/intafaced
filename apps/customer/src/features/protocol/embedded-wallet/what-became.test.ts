import { describe, expect, it } from 'vitest';
import { landed } from '@intafaced/contracts/in-a-block';
import { LOST, NOT_THERE } from './nothing-sent';
import type { SendResult } from './provider-client';
import { canStillLand, fateOf, nextOf, type Asks, type Called } from './what-became';

const ME = `0x${'11'.repeat(20)}`;
const CHAIN = 11155111;
interface Sent {
  readonly hash: string;
  readonly nonce: number;
  readonly to: string;
  readonly value: string;
  readonly input: string;
  readonly fails?: boolean;
}
const hashOf = (n: number): string => `0x${n.toString(16).padStart(64, '0')}`;
const hex = (n: number): string => `0x${n.toString(16)}`;
let made = 0;
/** One of this wallet. `as`: it does the same as that one, as a wallet makes it that sends one anew with a higher fee. */
const sent = (nonce: number, as: Partial<Sent> = {}): Sent => ({
  nonce,
  to: `0x${'22'.repeat(20)}`,
  value: hex(1_000 + (made += 1)),
  input: '0x',
  ...as,
  hash: hashOf(made + 0xf00000),
});
const callOf = ({ to, value, input }: Sent): Called => ({ chainId: CHAIN, to, value: String(BigInt(value)), data: input });

/** A network whose blocks hang together, and which can put others in the place of the last ones. */
function network({ keeps = Infinity, chain = CHAIN }: { keeps?: number; chain?: number } = {}) {
  let final = 0;
  let blocks: { readonly hash: string; readonly has: readonly Sent[] }[] = [];
  let waiting: readonly Sent[] = [];
  let n = 0;
  const asked: string[] = [];
  const mine = (...has: Sent[]): void => {
    blocks = [...blocks, { hash: hashOf((n += 1)), has }];
    waiting = waiting.filter((one) => !has.some(({ nonce }) => nonce === one.nonce));
  };
  for (let i = 0; i < 6; i += 1) mine();
  const used = (height: number): number =>
    Math.max(0, ...blocks.slice(0, height + 1).flatMap(({ has }) => has.map(({ nonce }) => nonce + 1)));
  const top = (): number => blocks.length - 1;
  const heightOf = (at: unknown): number =>
    typeof at === 'object' && at !== null && 'blockHash' in at
      ? blocks.findIndex(({ hash }) => hash === at.blockHash)
      : at === 'latest'
        ? top()
        : at === 'finalized'
          ? final
          : Number(at);
  const own = (one: Sent) => ({ hash: one.hash, from: ME, to: one.to, nonce: hex(one.nonce), value: one.value, input: one.input });
  let before: () => void = () => undefined;
  const ask: Asks = async (method, params) => {
    asked.push(method);
    before();
    if (method === 'eth_chainId') return hex(chain);
    if (method === 'eth_getBlockByNumber') {
      const at = heightOf(params[0]);
      const one = blocks[at];
      if (!one) return null;
      const other = { hash: hashOf(0xabc), from: `0x${'99'.repeat(20)}`, to: ME, nonce: '0x0', value: '0x1', input: '0x' };
      return {
        number: hex(at),
        hash: one.hash,
        parentHash: blocks[at - 1]?.hash ?? hashOf(0),
        transactions: params[1] === true ? [other, ...one.has.map(own)] : one.has.map(({ hash }) => hash),
      };
    }
    if (method === 'eth_getTransactionCount') {
      if (params[1] === 'pending') {
        const all = new Set(waiting.map(({ nonce }) => nonce));
        let next = used(top());
        while (all.has(next)) next += 1;
        return hex(next);
      }
      const at = heightOf(params[1]);
      return top() - at > keeps ? undefined : hex(used(at));
    }
    const height = blocks.findIndex(({ has }) => has.some(({ hash }) => hash === params[0]));
    const it = blocks[height]?.has.find(({ hash }) => hash === params[0]) ?? waiting.find(({ hash }) => hash === params[0]);
    if (method === 'eth_getTransactionByHash') return it ? own(it) : null;
    if (method !== 'eth_getTransactionReceipt' || !it || height < 0) return null;
    return { transactionHash: it.hash, status: it.fails ? '0x0' : '0x1', blockNumber: hex(height), blockHash: blocks[height]!.hash };
  };
  return {
    ask,
    asked,
    mine,
    /** So many empty ones on top. */
    rests: (many: number) => Array.from({ length: many }).forEach(() => mine()),
    queues: (...those: Sent[]) => void (waiting = [...waiting, ...those]),
    forgets: () => void (waiting = []),
    /** From here on it calls everything final that is in it now. */
    finals: () => void (final = top()),
    /** Its last blocks are gone. Whatever was in them is nowhere until it is mined again. */
    takesBack: (many: number) => void (blocks = blocks.slice(0, blocks.length - many)),
    /** Told before each answer. */
    each: (does: () => void) => void (before = does),
  };
}
type Net = ReturnType<typeof network>;
const brought = (net: Net) => ({ ask: net.ask, address: ME, ours: null });
const may = (net: Net, taking: number | null) => canStillLand({ ask: net.ask, address: ME, handedIn: null }, taking);

describe('one transaction in its network', () => {
  it('is turned down on a real network only once the network itself calls that final', async () => {
    const net = network({ chain: 1 });
    const one = sent(0, { fails: true });
    net.mine(one);
    net.rests(40);
    expect(await landed(net.ask, one.hash)).toEqual({ is: 'waiting', nonce: null, isDown: true });
    net.finals();
    expect(await landed(net.ask, one.hash)).toEqual({ is: 'failed' });
  });
  // Catches: "turned down" about one that goes through in the block that takes the place of its own.
  it('is turned down only once no block can change that', async () => {
    const net = network();
    const one = sent(0, { fails: true });
    expect(await landed(net.ask, one.hash)).toEqual({ is: 'unseen' });
    net.queues(one);
    expect(await landed(net.ask, one.hash)).toEqual({ is: 'waiting', nonce: 0 });
    net.mine(one);
    for (let deep = 0; deep < 3; deep += 1) {
      expect(await landed(net.ask, one.hash), `${deep}`).toMatchObject({ is: 'waiting' });
      net.mine();
    }
    expect(await landed(net.ask, one.hash)).toEqual({ is: 'failed' });
  });
  // Catches: a depth that is counted by two numbers read at two moments, while the blocks between them were replaced.
  it('is not turned down when its block is replaced while that is looked up', async () => {
    for (let at = 1; at <= 8; at += 1) {
      const net = network();
      const one = sent(0, { fails: true });
      net.mine(one);
      net.rests(2);
      let n = 0;
      net.each(() => {
        n += 1;
        if (n !== at) return;
        net.takesBack(3);
        net.mine({ ...one, fails: false });
        net.rests(3);
      });
      // The new chain is one block longer from here on, so a number alone would do.
      const said = await landed(net.ask, one.hash);
      expect(said?.is, `${at}`).not.toBe('failed');
    }
  });
  it('says nothing where nobody answers, or where the answer is about another one', async () => {
    const one = sent(0);
    expect(await landed(async () => undefined, one.hash)).toBe(null);
    expect(await landed(async () => ({ transactionHash: hashOf(5), status: '0x0', blockNumber: '0x1' }), one.hash)).toBe(null);
  });
});

describe('what became of a number, in a wallet that they brought', () => {
  it('is on its way, then there, and unseen where the network has nothing under that number', async () => {
    const net = network();
    const one = sent(0);
    const asks = () => fateOf(brought(net), callOf(one), { nonce: 0, hash: one.hash });
    expect(await asks()).toEqual({ is: 'unseen' });
    expect(await fateOf(brought(net), callOf(one), { nonce: 0, hash: one.hash, soon: true })).toMatchObject({ is: 'waits' });
    net.queues(one);
    expect(await asks()).toMatchObject({ is: 'waits', hash: one.hash });
    net.mine(one);
    expect(await asks()).toEqual({ is: 'done', hash: one.hash, block: 6 });
  });
  // Catches: "the network knows of no such payment" while something with its number waits there, which can be this very one with a higher fee.
  it('waits while anything has its number, also under a hash that nobody told us', async () => {
    const net = network();
    const one = sent(0);
    net.queues(sent(0, one));
    for (const hash of [one.hash, null]) expect(await fateOf(brought(net), callOf(one), { nonce: 0, hash })).toMatchObject({ is: 'waits' });
  });
  // Catches: "it never took effect" about one that went in with a higher fee, which their wallet had given it by itself.
  it('finds the one that their wallet sent anew by itself, however long ago that was', async () => {
    for (const since of [0, 1, 5, 40, 700]) {
      const net = network();
      const first = sent(0);
      const faster = sent(0, first);
      expect(faster.hash).not.toBe(first.hash);
      net.mine(faster);
      net.mine(sent(1), sent(2));
      net.rests(since);
      for (const hash of [first.hash, null])
        expect(await fateOf(brought(net), callOf(first), { nonce: 0, hash }), `${since}`).toEqual({
          is: 'done',
          hash: faster.hash,
          block: 6,
        });
      expect(net.asked.length).toBeLessThan(80);
    }
  });
  // Catches: "send it again" while the block of the one that took its number can still be taken back, and the first one goes in after all.
  it('is replaced only once what has its number can’t be taken back', async () => {
    const net = network();
    const [one, cancel] = [sent(0), sent(0, { to: ME, value: '0x0' })];
    const asks = () => fateOf(brought(net), callOf(one), { nonce: 0, hash: one.hash });
    net.mine(cancel);
    for (let deep = 0; deep < 3; deep += 1) {
      expect(await asks(), `${deep}`).toMatchObject({ is: 'waits' });
      net.mine();
    }
    expect(await asks()).toEqual({ is: 'replaced' });
    net.takesBack(4);
    net.mine(one);
    expect(await asks()).toMatchObject({ is: 'done', hash: one.hash });
  });
  // Catches: "send it again" a few blocks after, on a network where money is real and which takes back more than three of them.
  it('is replaced on a real network only once the network itself calls that final', async () => {
    const net = network({ chain: 8453 });
    const [one, cancel] = [sent(0), sent(0, { to: ME, value: '0x0' })];
    const asks = () => fateOf(brought(net), callOf(one), { nonce: 0, hash: one.hash });
    net.mine(cancel);
    net.rests(40);
    expect(await asks()).toMatchObject({ is: 'waits' });
    net.finals();
    expect(await asks()).toEqual({ is: 'replaced' });
  });
  // Catches: "it never went" about one that is there under the number that their wallet chose.
  it('finds it under a later number, which their wallet gave it by itself', async () => {
    for (const [since, between] of [
      [3, 0],
      [5, 1],
      [700, 4],
    ] as const) {
      const net = network();
      const one = sent(0);
      const real = sent(1 + between, { ...one, nonce: 1 + between });
      net.mine(sent(0), ...Array.from({ length: between }, (_, n) => sent(n + 1)));
      net.mine();
      net.mine(real);
      net.rests(since);
      net.mine(sent(2 + between));
      net.rests(3);
      const said = await fateOf(brought(net), callOf(one), { nonce: 0, hash: null });
      expect(said, `${since}`).toEqual({ is: 'done', hash: real.hash, block: 8 });
      expect(net.asked.length).toBeLessThan(120);
    }
  });
  it('finds it under a later number in the very block of the one that took its own', async () => {
    const net = network();
    const one = sent(0);
    const real = sent(1, { ...one, nonce: 1 });
    net.mine(sent(0), real);
    net.rests(3);
    expect(await fateOf(brought(net), callOf(one), { nonce: 0, hash: null })).toEqual({ is: 'done', hash: real.hash, block: 6 });
  });
  it('isn’t replaced while something after it is on its way, or can still be taken back', async () => {
    const net = network();
    const one = sent(0);
    const asks = () => fateOf(brought(net), callOf(one), { nonce: 0, hash: null });
    net.mine(sent(0));
    net.rests(5);
    expect(await asks()).toEqual({ is: 'replaced' });
    const other = sent(1);
    net.queues(other);
    expect(await asks()).toMatchObject({ is: 'waits' });
    net.mine(other);
    expect(await asks()).toMatchObject({ is: 'waits' });
    net.rests(3);
    expect(await asks()).toEqual({ is: 'replaced' });
  });
  it('says of one under a later number that it was turned down, and only once that is over', async () => {
    const net = network({ chain: 8453 });
    const one = sent(0);
    const real = sent(1, { ...one, nonce: 1, fails: true });
    net.mine(sent(0));
    net.finals();
    net.mine(real);
    net.rests(40);
    const asks = (final: boolean) => fateOf(brought(net), callOf(one), { nonce: 0, hash: null, final });
    expect(await asks(true)).toMatchObject({ is: 'waits', isDown: true });
    net.finals();
    for (const final of [true, false]) expect(await asks(final)).toEqual({ is: 'turned down', hash: real.hash });
  });
  it('says nothing where so many came after it that nobody looks through them', async () => {
    const net = network();
    const one = sent(0);
    net.mine(...Array.from({ length: 300 }, (_, n) => sent(n)));
    net.rests(5);
    expect(await fateOf(brought(net), callOf(one), { nonce: 0, hash: null })).toMatchObject({ is: 'waits' });
  });
  // Catches: a browser that never lets anything out of that wallet again, because too much came after it or too long ago.
  it('finds out what became of it however much came after it, and however long ago', async () => {
    for (const [others, blocks] of [
      [70, 5],
      [1, 5_200],
    ] as const) {
      const net = network();
      const one = sent(0);
      for (let n = 0; n < others; n += 1) net.mine(sent(n));
      net.rests(blocks);
      expect(await fateOf(brought(net), callOf(one), { nonce: 0, hash: null }), `${others}`).toEqual({ is: 'replaced' });
      const real = sent(others, { ...one, nonce: others });
      net.mine(real);
      net.rests(blocks);
      expect(await fateOf(brought(net), callOf(one), { nonce: 0, hash: null }), `${others}`).toMatchObject({ is: 'done', hash: real.hash });
    }
  });
  // Catches: the same, on a network that only keeps its last blocks. There what its contract wrote down says it, and only once nothing can change that any more.
  it('goes by what its contract wrote down where nobody can look so far back', async () => {
    const net = network({ keeps: 90 });
    const one = sent(0);
    const asks = (is: boolean | null, written?: true) =>
      fateOf(brought(net), callOf(one), { nonce: 0, hash: null, there: async () => is, ...(written && { written }) });
    for (let n = 0; n < 300; n += 1) net.mine(sent(n));
    net.rests(59);
    expect(await asks(false, true)).toMatchObject({ is: 'waits' });
    net.rests(1);
    expect(await asks(false, true)).toEqual({ is: 'replaced' });
    // That nobody sees what it does is not the same as a contract that says so.
    expect(await asks(false)).toMatchObject({ is: 'waits' });
    expect(await asks(true, true)).toMatchObject({ is: 'done' });
    expect(await asks(null, true)).toMatchObject({ is: 'waits' });
    const next = sent(300);
    net.queues(next);
    expect(await asks(false, true)).toMatchObject({ is: 'waits' });
    net.mine(next);
    net.rests(59);
    expect(await asks(false, true)).toMatchObject({ is: 'waits' });
    net.rests(1);
    expect(await asks(false, true)).toEqual({ is: 'replaced' });
  });
  // Catches: "it isn't there" from somebody who sees less than the network, and the same thing goes out a second time.
  it('believes the later number, whoever doesn’t see what it did', async () => {
    for (const written of [undefined, true] as const) {
      const net = network();
      const one = sent(0);
      const real = sent(1, { ...one, nonce: 1 });
      net.mine(sent(0));
      net.mine(real);
      net.rests(100);
      const asked = { nonce: 0, hash: null, there: async () => false, ...(written && { written }) };
      expect(await fateOf(brought(net), callOf(one), asked)).toEqual({ is: 'done', hash: real.hash, block: 7 });
    }
  });
  // Catches: "it is in your wallet" about one that waits behind a number which the network forgot. Whoever pays again has paid twice once that is filled.
  it('is not unseen while a number before it is missing', async () => {
    const net = network();
    const [first, one] = [sent(0), sent(1)];
    // The answer to it was lost, so nobody has its hash.
    const asks = () => fateOf(brought(net), callOf(one), { nonce: 1, hash: null });
    net.queues(one);
    expect(await asks()).toMatchObject({ is: 'waits' });
    net.mine(first);
    expect(await asks()).toMatchObject({ is: 'waits' });
    net.mine(one);
    expect(await asks()).toMatchObject({ is: 'done', hash: one.hash });
  });
  it('goes by the number that it really has, where their wallet took another one', async () => {
    const net = network();
    const one = sent(3);
    net.queues(one);
    expect(await fateOf(brought(net), callOf(one), { nonce: 2, hash: one.hash })).toMatchObject({ is: 'waits', nonce: 3 });
  });
  // Catches: "replaced" or "unseen" by a network that doesn't keep its older blocks.
  it('says that it most likely went out where nobody can look up what took its number', async () => {
    const net = network({ keeps: 1 });
    const one = sent(0);
    net.mine(sent(0));
    net.rests(10);
    const [is, isnt] = [async () => true, async () => false];
    expect(await fateOf(brought(net), callOf(one), { nonce: 0 })).toMatchObject({
      is: 'waits',
      words: expect.stringMatching(/most likely/),
    });
    expect(await fateOf(brought(net), callOf(one), { nonce: 0, there: is })).toMatchObject({ is: 'done' });
    // What it does isn't there, and the count alone doesn't say how deep the other one is.
    expect(await fateOf(brought(net), callOf(one), { nonce: 0, there: isnt })).toMatchObject({ is: 'waits' });
    expect(await fateOf(brought(net), callOf(one), { nonce: 1, there: async () => null })).toMatchObject({ is: 'waits' });
  });
  // Catches: any other word than "nobody can say" where a question gets no answer, whichever of them it is.
  it('never says that it can’t go in where one question had no answer', async () => {
    const [one, other] = [sent(0), sent(0)];
    for (let at = 1; at <= 80; at += 1) {
      const net = network();
      net.mine(other);
      net.mine(sent(1), sent(2));
      net.rests(6);
      let n = 0;
      const deaf: Asks = async (method, params) => ((n += 1) === at ? undefined : net.ask(method, params));
      const said = await fateOf({ ...brought(net), ask: deaf }, callOf(one), { nonce: 0, hash: one.hash });
      if (n < at) return expect(said).toEqual({ is: 'replaced' });
      expect(said, `${at}`).toMatchObject({ is: 'waits' });
    }
    expect.unreachable();
  });
});

describe('what became of a number, in the wallet that we made', () => {
  const of = (net: Net, said: SendResult | Error) => ({
    ask: net.ask,
    address: ME,
    ours: async () => {
      if (said instanceof Error) throw said;
      return said;
    },
  });
  const one = sent(0);
  const ask = (net: Net, said: SendResult | Error, there?: boolean) =>
    fateOf(of(net, said), callOf(one), { nonce: 0, ...(there === undefined ? {} : { there: async () => there }) });
  it('is what our service says, and the network alone never says that it is over', async () => {
    const net = network();
    expect(await ask(net, { ...NOT_THERE, failure: 'replaced' })).toEqual({ is: 'never' });
    expect(await ask(net, { ok: false, failure: 'replaced', neverComes: true })).toEqual({ is: 'replaced' });
    // The same thing got there by another one of theirs.
    expect(await ask(net, { ok: false, failure: 'replaced', neverComes: true }, true)).toMatchObject({ is: 'done' });
    for (const said of [LOST, new Error('down')]) expect(await ask(net, said)).toMatchObject({ is: 'waits', again: true });
    expect(await ask(net, { ok: true, data: { hash: one.hash } as never })).toMatchObject({ is: 'waits', hash: one.hash });
    net.mine(one);
    expect(await ask(net, { ok: true, data: { hash: one.hash } as never })).toMatchObject({ is: 'done', hash: one.hash });
  });
});

describe('whether the next one may leave', () => {
  // Catches: nobody with a MetaMask ever gets anything out, because it counts what is on its way in plain numbers.
  it('reads how many are on their way, however their wallet writes it', async () => {
    const net = network();
    net.mine(sent(0), sent(1));
    net.queues(sent(2));
    for (const [said, is] of [
      [3, 3],
      ['0x3', 3],
      [-1, null],
      [1.5, null],
      ['3', null],
    ] as const) {
      const ask: Asks = (method, params) => (params[1] === 'pending' ? Promise.resolve(said) : net.ask(method, params));
      expect(await nextOf(ask, ME), String(said)).toBe(is);
    }
  });
  it('knows the number that it takes', async () => {
    const net = network();
    net.mine(sent(0));
    net.queues(sent(1));
    expect(await nextOf(net.ask, ME)).toBe(2);
    expect(await nextOf(async () => undefined, ME)).toBe(null);
  });
  // Catches: an order that is only signed and goes out beside one that still waits, because it takes no number and so replaces nothing.
  it('waits for what is on its way, unless it takes that number itself', async () => {
    const net = network();
    net.queues(sent(0));
    expect(await Promise.all([may(net, 0), may(net, 1), may(net, null)])).toEqual([false, true, true]);
    net.queues(sent(1));
    expect(await Promise.all([may(net, 0), may(net, 1), may(net, null)])).toEqual([true, true, true]);
    net.forgets();
    expect(await Promise.all([may(net, 0), may(net, null)])).toEqual([false, false]);
  });
  // Catches: a second order under the next number, counted while the first one stood in a block that is gone a moment later, and that comes back after it.
  it('waits where the number before it has nothing any more', async () => {
    const net = network();
    net.mine(sent(0, { fails: true }));
    const next = (await nextOf(net.ask, ME))!;
    net.takesBack(1);
    expect([next, await nextOf(net.ask, ME)]).toEqual([1, 0]);
    expect(await Promise.all([may(net, next), may(net, 0)])).toEqual([true, false]);
  });
  // Catches: a second one beside the first, which was turned down in a block that is then replaced by one in which it goes through.
  it('waits for one that was turned down until its block can’t be taken back', async () => {
    const net = network();
    net.mine(sent(0, { fails: true }));
    for (let deep = 0; deep < 3; deep += 1) {
      expect(await may(net, 1), `${deep}`).toBe(true);
      net.mine();
    }
    expect(await may(net, 1)).toBe(false);
  });
  // Catches: a second order beside the first, whose block was taken back right while that was looked up: in no block any more, and not waiting yet when it was asked.
  it('says no such thing about one whose block goes in the middle of it', async () => {
    for (const whose of ['ours', 'ours, and it went around us', 'theirs'])
      for (let at = 1; at <= 40; at += 1) {
        const net = network();
        const one = sent(0, { fails: true });
        net.mine(one);
        let n = 0;
        net.each(() => {
          n += 1;
          if (n !== at) return;
          net.takesBack(1);
          net.queues(one);
        });
        const row = { hash: one.hash, nonce: 0, call: one.value, to: ME, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, at: 0 };
        const handedIn = whose === 'theirs' ? null : async () => (whose === 'ours' ? [row] : []);
        const said = await canStillLand({ ask: net.ask, address: ME, handedIn }, 1);
        if (n < at) break;
        expect(said, `${whose} ${at}`).not.toBe(false);
        expect(at).toBeLessThan(40);
      }
  });
  // Catches: "nothing else can go in" by a node that names no transactions in its blocks, or not all of them.
  it('says nothing where a number is used and nobody shows by what', async () => {
    const net = network();
    net.mine(sent(0));
    const bare: Asks = async (method, params) => {
      const said = await net.ask(method, params);
      return method === 'eth_getBlockByNumber' && said ? { ...said, transactions: [] } : said;
    };
    expect(await canStillLand({ ask: bare, address: ME, handedIn: null }, 1)).toBe(null);
  });
  // Catches: a wait after each payment, for a minute, though nothing else can come of it.
  it('doesn’t wait for one that went through', async () => {
    const net = network();
    net.mine(sent(0), sent(1));
    expect(await Promise.all([may(net, 2), may(net, null)])).toEqual([false, false]);
  });
  // Catches: a quarter of an hour in which somebody with a wallet of their own can't pay a second time.
  it('on a real network nobody waits until a payment that went through is final', async () => {
    const net = network({ chain: 8453 });
    net.mine(sent(0));
    net.rests(4);
    expect(await may(net, 1)).toBe(false);
  });
  // Catches: a wait in which the one that took a number is known to be there, and what had it before can come back with its block.
  it('waits where the older one of a number can still come back', async () => {
    const net = network();
    const [first, later] = [sent(0), sent(0)];
    net.mine(later);
    const row = ({ hash, value }: Sent) => ({ hash, nonce: 0, call: value, to: ME, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, at: 0 });
    const ours = (taking: number | null) =>
      canStillLand({ ask: net.ask, address: ME, handedIn: async () => [row(first), row(later)] }, taking);
    expect(await ours(1)).toBe(true);
    net.rests(3);
    expect(await ours(1)).toBe(false);
  });
  it('and nobody says that it may where one question had no answer', async () => {
    for (let at = 1; at <= 40; at += 1) {
      const net = network();
      net.mine(sent(0, { fails: true }));
      net.rests(1);
      let n = 0;
      const deaf: Asks = async (method, params) => ((n += 1) === at ? undefined : net.ask(method, params));
      const said = await canStillLand({ ask: deaf, address: ME, handedIn: null }, 1);
      expect(said, `${at}`).not.toBe(false);
      if (n < at) return;
    }
    expect.unreachable();
  });
});
