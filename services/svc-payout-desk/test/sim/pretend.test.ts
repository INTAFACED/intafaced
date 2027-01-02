import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Address, Hex } from 'viem';
import { Chain } from '../../src/chain/chain.js';
import { TOKEN } from '../../src/chain/network.js';
import { Lines } from '../../src/chain/line.js';
import { addressOf } from '../support/sim-chain.js';
import type { LocalChain } from '../support/local-chain.js';
import { startPretendChain } from '../support/pretend-chain.js';

/** The pretend network answers what the service asks a real node, in the same form. Without this the short run would test nothing. */
let network: LocalChain;
let chain: Chain;
beforeAll(async () => {
  network = await startPretendChain();
  chain = new Chain(network.url, 200, { contract: network.contract });
});
afterAll(() => network?.stop());

it('the service would start with it: the token, its signing domain and the code of our contract', async () => {
  await expect(chain.checkAtBoot()).resolves.toBeUndefined();
});

it('the past of a block in one question, and a line of blocks proven with it', async () => {
  await network.client.mine({ blocks: 150 });
  const head = await chain.latest();
  const old = (await chain.block(head.number - 120n))!;
  expect(await chain.pastOf(head.hash, [head.number - 1n, old.number])).toEqual([head.parent, old.hash]);
  const line = await new Lines(chain).prove(old, head);
  expect(typeof line === 'string' ? line : line.has(old)).toBe(true);
});

it('whether the contract has paid, and how many transactions an account has sent, each for the block that was asked about', async () => {
  const [head, before] = [await chain.latest(), (await chain.block((await chain.latest()).number - 5n))!];
  const id = `0x${'ab'.repeat(32)}` as Hex;
  expect(await chain.paidAt(addressOf(1), id, before.hash)).toEqual({ paid: false, number: before.number, parent: before.parent });
  expect(await chain.sentAt(addressOf(2), head.hash)).toEqual({ count: 0n, number: head.number, parent: head.parent });
  await network.client.sendTransaction({ account: addressOf(2), to: TOKEN, data: '0x313ce567' } as never);
  const now = await chain.latest();
  expect(now.number).toBe(head.number + 1n);
  expect((await chain.sentAt(addressOf(2), now.hash)).count).toBe(1n);
  expect((await chain.sentAt(addressOf(2), head.hash)).count).toBe(0n);
});

it('whom USDC blocks, what is a contract, and what somebody holds', async () => {
  const [blocked, person] = [addressOf(3), addressOf(4)];
  await network.block(blocked);
  await network.mint(person, 1_500_000n);
  const found = await chain.checkAddresses([person, blocked, TOKEN as Address, network.contract]);
  expect([...found.blocked]).toContain(blocked);
  expect([...found.contracts].sort()).toEqual([TOKEN, network.contract].sort());
  expect(await chain.balance(person)).toBe(1_500_000n);
});
