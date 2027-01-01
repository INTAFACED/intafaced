import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { takeBack } from './take-back.js';

interface Asked {
  readonly id: number;
  readonly method: string;
  readonly params: never[];
}
interface Block {
  readonly hash: string;
  readonly parentHash: string;
}
/** A made-up network. A payment comes in while it takes blocks back: made into a block at once, it lands on top of one that is gone. */
let node: Server, url: string;
let chain: Block[] = [];
let [byItself, refuses, hasHole] = [true, false, false];
let waiting = 0;
let made = 0;
const mine = (on: string | undefined = chain.at(-1)?.hash) => void chain.push({ hash: `b${++made}`, parentHash: on ?? 'none' });
const answers: Record<string, (...params: never[]) => unknown> = {
  eth_blockNumber: () => `0x${(chain.length - 1).toString(16)}`,
  eth_getBlockByNumber: (at: string) => chain[Number(at)] ?? null,
  anvil_getAutomine: () => byItself,
  evm_setAutomine: (on: boolean) => {
    // One was just being made.
    if (!on) mine();
    byItself = on;
    return null;
  },
  txpool_status: () => ({ pending: `0x${waiting.toString(16)}`, queued: '0x0' }),
  evm_mine: () => {
    mine();
    waiting = 0;
    return '0x0';
  },
  // What comes in a moment later isn't dropped any more.
  anvil_dropAllTransactions: () => {
    if (!byItself) waiting = 1;
    return null;
  },
  anvil_reorg: (depth: number) => {
    const gone = chain.at(-1)?.hash;
    chain.splice(-depth);
    for (let i = 0; i < depth; i++) mine();
    if (byItself || hasHole) mine(gone);
    return null;
  },
};
beforeAll(async () => {
  node = createServer((req, res) => {
    void (async () => {
      const parts: Buffer[] = [];
      for await (const part of req) parts.push(Buffer.from(part as Uint8Array));
      const asked: Asked | Asked[] = JSON.parse(Buffer.concat(parts).toString('utf8'));
      const say = ({ id, method, params }: Asked) => {
        const refused = method === 'anvil_reorg' && refuses;
        return refused ? { id, error: { code: -32001, message: 'Resource not found' } } : { id, result: answers[method]?.(...params) };
      };
      // Whoever asks several things at once can get the answers in any order.
      res.end(JSON.stringify(Array.isArray(asked) ? asked.map(say).reverse() : say(asked)));
    })();
  });
  await new Promise<void>((ready) => node.listen(0, '127.0.0.1', ready));
  url = `http://127.0.0.1:${(node.address() as AddressInfo).port}`;
  for (let i = 0; i < 30; i++) mine();
});
afterAll(() => void node.close());

// Catches: a service that waits for ever, because the practice network has a block whose parent nobody can show.
it('leaves each block with the one before it, and the payment of that moment goes in right after', async () => {
  const [kept, old] = [chain[27]?.hash, chain[28]?.hash];
  await takeBack(url, 2);
  expect([chain[27]?.hash, chain[28]?.hash === old]).toEqual([kept, false]);
  expect([chain.length, waiting, byItself]).toEqual([32, 0, true]);
  for (const [i, one] of chain.entries()) if (i > 0) expect(one.parentHash).toBe(chain[i - 1]?.hash);
});

// Catches: a test that holds blocks back itself, and gets one it didn't ask for.
it('makes no block when the test makes them by hand', async () => {
  byItself = false;
  await takeBack(url, 3);
  expect([chain.length, waiting, byItself]).toEqual([32, 1, false]);
  byItself = true;
});

// Catches: a test that goes on as if nothing was wrong, and a network that never makes a block again.
it('says so when it is refused, or when a block is left without the one before it', async () => {
  refuses = true;
  await expect(takeBack(url, 1)).rejects.toThrow('Resource not found');
  expect(byItself).toBe(true);
  [refuses, hasHole] = [false, true];
  await expect(takeBack(url, 1)).rejects.toThrow('without the one before it');
});
