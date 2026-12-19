import { expect, it } from 'vitest';
import type { Hex } from 'viem';
import { parseAmount } from '@intafaced/ledger-client';
import { MemoryBroadcastStore } from './broadcast-store.js';
import { CryptoChainWatcher, MemoryChainWatcherCursorStore } from './chain-watcher.js';
import { TestnetDepositAddresses } from './deposit-source.js';
import { parseEvmAssets } from './evm-assets.js';
import { EvmLiveChain } from './evm-chain.js';
import { TestnetSigner } from './evm-signer.js';

const pays = [
  { id: 'a', to: '0x00000000000000000000000000000000000000aa', hash: `0x${'a1'.repeat(32)}` as Hex, block: 10n },
  { id: 'b', to: '0x00000000000000000000000000000000000000bb', hash: `0x${'b1'.repeat(32)}` as Hex, block: 11n },
];

async function processWith(cursorStore: MemoryChainWatcherCursorStore, failA: () => boolean, tip: () => bigint, posted: string[]) {
  const chain = new EvmLiveChain({
    rpcUrl: 'http://127.0.0.1:9',
    chainId: 31337,
    deposits: TestnetDepositAddresses.default(),
    signer: TestnetSigner.ephemeral(),
    assets: parseEvmAssets('ETH:native'),
    broadcasts: new MemoryBroadcastStore(),
    minConfirmations: 1,
  });
  for (const p of pays) await chain.watchAddress(p.id, 'ETH', p.to);
  Reflect.set(chain, 'public', {
    getBlockNumber: async () => tip(),
    getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({
      number: blockNumber,
      transactions: pays
        .filter((p) => p.block === blockNumber)
        .map((p) => ({
          to: p.to,
          from: '0x0000000000000000000000000000000000000001',
          value: parseAmount('1'),
          hash: p.hash,
          transactionIndex: 0,
        })),
    }),
    getLogs: async () => [],
    getTransactionReceipt: async ({ hash }: { hash: Hex }) => {
      const p = pays.find((x) => x.hash === hash)!;
      if (failA() && p.id === 'a') throw new Error('429 from the node');
      return { status: 'success', transactionHash: hash, blockNumber: p.block, to: p.to, logs: [] };
    },
  });
  const fetchImpl: typeof fetch = async (_url, init) => {
    posted.push(JSON.parse(String(init?.body)).txHash);
    return new Response('{}', { status: 200 });
  };
  return new CryptoChainWatcher({
    chain,
    secret: 's'.repeat(32),
    webhookUrl: 'http://x/webhooks/crypto-native',
    cursorStore,
    fetchImpl,
  });
}

it('one failed receipt read never loses a payment when a later block is delivered first', async () => {
  let tick = 0;
  const posted: string[] = [];
  const watcher = await processWith(
    new MemoryChainWatcherCursorStore(),
    () => tick === 0,
    () => 12n + BigInt(tick),
    posted,
  );
  for (; tick < 5; tick++) await watcher.tick();
  expect(posted.sort()).toEqual(pays.map((p) => p.hash));
});

it('the same holds across a restart: the saved cursor never passes the undelivered payment', async () => {
  const cursors = new MemoryChainWatcherCursorStore();
  const posted: string[] = [];
  await (
    await processWith(
      cursors,
      () => true,
      () => 12n,
      posted,
    )
  ).tick();
  expect(posted).toEqual([pays[1]!.hash]);
  expect((await cursors.load('crypto-native'))?.blockNumber ?? null).not.toBe('11');
  await (
    await processWith(
      cursors,
      () => false,
      () => 13n,
      posted,
    )
  ).tick();
  expect(posted).toContain(pays[0]!.hash);
});
