import { describe, expect, it, vi } from 'vitest';
import {
  CRYPTO_NATIVE_WATCHER_ID,
  CryptoChainWatcher,
  MemoryChainWatcherCursorStore,
  cursorOf,
  type ChainWatcherChain,
} from './chain-watcher.js';
import type { FinalizedInbound } from './evm-chain.js';

describe('CryptoChainWatcher — durable cursor; crash replay does not double-credit', () => {
  const secret = 'x'.repeat(32);
  const transfer = {
    txHash: '0xabc' as `0x${string}`,
    assetId: 'USDT',
    amount: 5_000_000n,
    from: '0x1111111111111111111111111111111111111111',
    confirmations: 12,
  };
  const address = '0x3333333333333333333333333333333333333333';
  const item: FinalizedInbound = { address, transfer, blockNumber: 42n, logIndex: 7 };

  it('persists last-seen block/hash/logIndex after a successful POST', async () => {
    const store = new MemoryChainWatcherCursorStore();
    const marked: string[] = [];
    const chain: ChainWatcherChain = {
      refresh: async () => undefined,
      drainFinalized: () => (marked.length ? [] : [item]),
      undeliveredInbound: () => (marked.length ? [] : [cursorOf(item)]),
      markFinalizedEmitted: (addr) => {
        marked.push(addr.toLowerCase());
      },
    };
    const watcher = new CryptoChainWatcher({
      chain,
      secret,
      webhookUrl: 'http://127.0.0.1:9/webhooks/crypto-native',
      cursorStore: store,
      fetchImpl: (async () => new Response('ok', { status: 200 })) as typeof fetch,
    });
    await watcher.tick();
    expect(await store.load(CRYPTO_NATIVE_WATCHER_ID)).toEqual({
      blockNumber: '42',
      txHash: '0xabc',
      logIndex: 7,
    });
  });

  it('does not persist the cursor when the webhook rejects', async () => {
    const store = new MemoryChainWatcherCursorStore();
    const chain: ChainWatcherChain = {
      refresh: async () => undefined,
      drainFinalized: () => [item],
      undeliveredInbound: () => [cursorOf(item)],
      markFinalizedEmitted: vi.fn(),
    };
    const watcher = new CryptoChainWatcher({
      chain,
      secret,
      webhookUrl: 'http://127.0.0.1:9/webhooks/crypto-native',
      cursorStore: store,
      fetchImpl: (async () => new Response('nope', { status: 500 })) as typeof fetch,
    });
    await watcher.tick();
    expect(await store.load(CRYPTO_NATIVE_WATCHER_ID)).toBeNull();
    expect(chain.markFinalizedEmitted).not.toHaveBeenCalled();
  });

  it('a new watcher sharing the store does not POST the same inbound again', async () => {
    const store = new MemoryChainWatcherCursorStore();
    const fetchImpl = vi.fn(async () => new Response('ok', { status: 200 }));
    const makeChain = (): { chain: ChainWatcherChain; marked: string[] } => {
      const marked: string[] = [];
      return {
        marked,
        chain: {
          refresh: async () => undefined,
          drainFinalized: () => (marked.length ? [] : [item]),
          undeliveredInbound: () => (marked.length ? [] : [cursorOf(item)]),
          markFinalizedEmitted: (addr) => {
            marked.push(addr.toLowerCase());
          },
        },
      };
    };

    const first = makeChain();
    await new CryptoChainWatcher({
      chain: first.chain,
      secret,
      webhookUrl: 'http://127.0.0.1:9/webhooks/crypto-native',
      cursorStore: store,
      fetchImpl: fetchImpl as typeof fetch,
    }).tick();
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    // Crash: new process, empty in-memory mark set, durable cursor survives.
    const replay = makeChain();
    await new CryptoChainWatcher({
      chain: replay.chain,
      secret,
      webhookUrl: 'http://127.0.0.1:9/webhooks/crypto-native',
      cursorStore: store,
      fetchImpl: fetchImpl as typeof fetch,
    }).tick();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(replay.marked).toContain(address.toLowerCase());
  });
});
