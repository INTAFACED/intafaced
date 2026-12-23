import { describe, expect, it } from 'vitest';
import { createEdgeContext } from '@intafaced/contracts';
import { MemoryProjectionStore } from './projection/memory-store.js';
import { MemoryChainSource } from './chain/memory-source.js';
import { Indexer } from './indexer.js';
import { createIndexerRouter } from './router.js';
import type { ChainEvent } from './chain/source.js';

process.env.INTAFACED_SCREENING_FAIL_CLOSED = 'off';

const ask = (price: string, quantity: string, logIndex = 0): ChainEvent => ({
  kind: 'book_level',
  logIndex,
  market: 'IFC-USD',
  side: 'ask',
  price,
  quantity,
});

async function harness(finalityDepth: number) {
  const store = new MemoryProjectionStore(31337);
  const source = new MemoryChainSource(31337);
  const indexer = new Indexer({ source, store, finalityDepth, ingestEnabled: () => true, startHeight: 0 });
  const router = createIndexerRouter({ store, indexer, chainId: 31337, finalityDepth, ingestEnabled: () => true, chainSource: 'memory' });
  const ctx = createEdgeContext({ secret: 'test-only-fixture-secret-32-bytes!', serviceName: 'svc-indexer' })({
    headers: { 'x-intafaced-region': 'DE' },
    id: 'fixture',
  } as never);
  const caller = router.createCaller(ctx);
  return { source, indexer, caller };
}

describe('DEX quote over a healthy indexer', () => {
  it('never serves a block above finalized: head-only liquidity is absent from the quote', async () => {
    const { source, indexer, caller } = await harness(1);
    source.append([ask('101', '2')]);
    source.append([ask('101', '5')]);
    source.append([ask('101', '9'), ask('102', '4', 1)]);
    await indexer.sync();

    const book = await caller.book({ market: 'IFC-USD', depth: 10 });
    expect(book.asOfHeight).toBe(1);
    expect(book.asks).toEqual([['101', '5']]);
  });
});
