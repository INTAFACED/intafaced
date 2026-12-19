import { TestnetSigner } from './evm-signer.js';
import { TestnetDepositAddresses } from './deposit-source.js';
import { describe, expect, it, vi } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client';
import { MemoryBroadcastStore } from './broadcast-store.js';
import { parseEvmAssets } from './evm-assets.js';
import { EvmLiveChain } from './evm-chain.js';
import { restoreOpenDepositWatches } from './watch-restore.js';

const MNEMONIC = 'test test test test test test test test test test test junk';
const HOT_KEY = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d' as const;
const mk = () =>
  new EvmLiveChain({
    rpcUrl: 'http://127.0.0.1:9',
    chainId: 31337,
    deposits: TestnetDepositAddresses.fromFixturePhrase(MNEMONIC),
    signer: TestnetSigner.fromFixtureKey(HOT_KEY),
    assets: parseEvmAssets('ETH:native'),
    broadcasts: new MemoryBroadcastStore(),
    minConfirmations: 1,
  });

function installDeposit(chain: EvmLiveChain, to: string) {
  const hash = `0x${'ab'.repeat(32)}` as const;
  (chain as unknown as { public: unknown }).public = {
    getBlockNumber: async () => 3n,
    getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({
      number: blockNumber,
      transactions:
        blockNumber === 1n
          ? [{ to, from: '0x0000000000000000000000000000000000000001', value: 10n ** 16n, hash, transactionIndex: 0 }]
          : [],
    }),
    getLogs: async () => [],
    getTransactionReceipt: async () => ({ status: 'success', transactionHash: hash, blockNumber: 1n, logs: [] }),
  };
  return hash;
}

describe('a restart does not stop watching payments that are waiting for a deposit', () => {
  it('a restarted chain sees the deposit to an open payment only after its watch is restored', async () => {
    const before = mk();
    const address = await before.acceptanceAddress('pay-open-1', 'ETH');

    const restarted = mk();
    installDeposit(restarted, address);
    const log = vi.fn();
    const restored = await restoreOpenDepositWatches(restarted, async () => [{ paymentId: 'pay-open-1', assetId: 'ETH' }], log);
    expect(restored).toBe(1);
    await restarted.refresh();
    expect(await restarted.inboundTransfer(address)).toMatchObject({ assetId: 'ETH' });
  });

  // Catches: a restart that sums an open payment from recent blocks only, so a bill paid in two parts reads as short.
  it('counts a part paid thousands of blocks before the restart', async () => {
    const restarted = mk();
    const address = await mk().acceptanceAddress('pay-two-parts', 'ETH');
    const secondsAt = (block: bigint) => 1_790_000_000n + block * 2n;
    const parts = [
      { to: address, block: 100n, value: 60n * 10n ** 18n, hash: `0x${'a1'.repeat(32)}` },
      { to: address, block: 9_950n, value: 40n * 10n ** 18n, hash: `0x${'a2'.repeat(32)}` },
    ];
    Reflect.set(restarted, 'public', {
      getBlockNumber: async () => 10_000n,
      getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({
        number: blockNumber,
        timestamp: secondsAt(blockNumber),
        transactions: parts
          .filter((part) => part.block === blockNumber)
          .map((part) => ({ ...part, from: '0x0000000000000000000000000000000000000001', transactionIndex: 0 })),
      }),
      getLogs: async () => [],
      getBalance: async () => 100n * 10n ** 18n,
      getTransactionCount: async () => 0,
      getTransactionReceipt: async ({ hash }: { hash: string }) => ({
        status: 'success',
        transactionHash: hash,
        blockNumber: parts.find((part) => part.hash === hash)?.block,
        logs: [],
      }),
    });
    const open = [{ paymentId: 'pay-two-parts', assetId: 'ETH', createdAt: new Date(Number(secondsAt(90n)) * 1_000) }];
    await restoreOpenDepositWatches(restarted, async () => open, vi.fn());

    const received = await restarted.inboundTransfers(address);
    expect(received.map((transfer) => transfer.amount)).toEqual([parseAmount('60'), parseAmount('40')]);
  });

  it('skips a payment whose asset is gone and still restores the rest', async () => {
    const chain = mk();
    const log = vi.fn();
    const restored = await restoreOpenDepositWatches(
      chain,
      async () => [
        { paymentId: 'a', assetId: 'DOGE' },
        { paymentId: 'b', assetId: 'ETH' },
      ],
      log,
    );
    expect(restored).toBe(1);
    expect(log).toHaveBeenCalledTimes(1);
  });
});
