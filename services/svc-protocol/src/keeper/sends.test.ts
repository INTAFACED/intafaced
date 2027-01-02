import { expect, it } from 'vitest';
import type { Address, Hex } from 'viem';
import { keeperClient } from './look.js';
import { whatIsOver, type Noted } from './sends.js';
import { memorySendNotes } from './sends.testkit.js';

const of = { chainId: 84_532, signer: `0x${'11'.repeat(20)}` as Address };
const word = (n: number): Hex => `0x${n.toString(16).padStart(64, '0')}`;
const PAYS = word(500);
const one = (nonce: number): Noted => ({
  hash: word(nonce + 1),
  nonce,
  call: PAYS,
  maxFeePerGas: 1n,
  maxPriorityFeePerGas: 1n,
  urgent: false,
  tooLow: false,
});
/** A network with 100 blocks. `failed`: the block in which the first one was turned down. `other`: a block that no other one lies on. */
async function overAt(at: { failed?: number; done?: number; used?: number; other?: number; replaced?: number }) {
  const { failed, done, used = 0, other, replaced } = at;
  const top = 100;
  const block = (n: number) => ({
    number: `0x${n.toString(16)}`,
    hash: word(n === other ? 9_000 + n : 1_000 + n),
    parentHash: word(999 + n),
  });
  /** `replaced`: so many were used in a block that this network has replaced since. A node that missed that still answers so for its height. */
  const usedIn = (at: unknown) =>
    typeof at === 'object' && at !== null && 'blockHash' in at && at.blockHash === block(97).hash ? used : replaced;
  const answers: Readonly<Record<string, (params: readonly string[]) => unknown>> = {
    eth_chainId: () => '0x14a34',
    eth_getBlockByNumber: ([at]) => (at === 'latest' ? block(top) : Number(at) > top ? null : block(Number(at))),
    eth_getTransactionCount: ([, at]) => `0x${(usedIn(at) ?? used).toString(16)}`,
    eth_getTransactionReceipt: ([hash]) => {
      const at = hash === word(1) ? (failed ?? done) : undefined;
      if (at === undefined) return null;
      return {
        transactionHash: hash,
        status: failed === undefined ? '0x1' : '0x0',
        blockNumber: `0x${at.toString(16)}`,
        blockHash: block(at).hash,
      };
    },
    eth_getTransactionByHash: () => null,
  };
  const client = Object.assign(keeperClient('http://127.0.0.1:1'), {
    request: async ({ method, params }: { method: string; params: string[] }) => answers[method]!(params),
  });
  const notes = memorySendNotes();
  await notes.note(of, one(0), () => false);
  return whatIsOver(client, notes, { ...of, call: PAYS });
}

// Catches: protected money that is paid twice, because the block that turned the first one down is taken back and then both go in.
it('one that was turned down can come back until enough blocks lie on it', async () => {
  for (const failed of [100, 99, 98]) expect((await overAt({ failed }))(one(0)), String(failed)).toBe(false);
  expect((await overAt({ failed: 97 }))(one(0))).toBe(true);
  await expect(overAt({ failed: 97, other: 97 }), 'no other block lies on that one').rejects.toThrow('can’t be read');
  expect((await overAt({ done: 100 }))(one(0)), 'it arrived, so the same thing again is a second one').toBe(true);
  expect((await overAt({}))(one(0)), 'nobody has seen it').toBe(false);
});
it('a number that something else used is over only in a block that the newest ones lie on', async () => {
  expect((await overAt({ used: 1 }))(one(0))).toBe(true);
  await expect(overAt({ used: 1, other: 97 })).rejects.toThrow('can’t be read');
  // Catches: a payment that can still go in and is called over, because a node counts in a block that was replaced.
  expect((await overAt({ used: 0, replaced: 1 }))(one(0))).toBe(false);
});
