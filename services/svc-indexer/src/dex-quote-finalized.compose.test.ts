/**
 * Unit card — a healthy indexer yields a quotable book
 *
 * 1. Promise: when svc-indexer is synced, not halted and has finalized blocks,
 *    it serves the finalized book, which the DEX quote adapter can price from.
 * 2. Break: the indexer served the book at its head height H while status says
 *    finalized = H - finalityDepth; the adapter rightly refuses any book above
 *    finalized, so every healthy head was refused as reorg_unconfirmed and the
 *    protocol DEX could never quote.
 * 3. Done bar: real Indexer + router (memory chain, finalityDepth 1) serve a
 *    book as of finalizedHeight, never including a block above it, and a reorg
 *    above finalized leaves it unchanged. The adapter's side (it prices that
 *    book and refuses one above finalized or with no finalized block) is
 *    crates/svc-dex/tests/indexer_venue.rs.
 * 4. Class M
 * 5. Paths: services/svc-indexer/src/router.ts, projection stores
 * 6. RED on 94403f7a: indexedHeight 2, finalizedHeight 1, book asOfHeight 2 → reorg_unconfirmed
 */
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
  it('serves a priceable book from a synced, unhalted indexer with finalized blocks', async () => {
    const { source, indexer, caller } = await harness(1);
    source.append([ask('101', '2')]);
    source.append([]);
    source.append([]);
    await indexer.sync();

    const status = await caller.status();
    const book = await caller.book({ market: 'IFC-USD', depth: 10 });
    expect(status.indexedHeight).toBe(2);
    expect(status.finalizedHeight).toBe(1);
    // The served book is the finalized one, and says so.
    expect(book.asOfHeight).toBe(status.finalizedHeight);
    expect(book.asks).toEqual([['101', '2']]);
  });

  it('never serves a block above finalized: head-only liquidity is absent from the quote', async () => {
    const { source, indexer, caller } = await harness(1);
    source.append([ask('101', '2')]); // 0
    source.append([ask('101', '5')]); // 1 — finalized
    source.append([ask('101', '9'), ask('102', '4', 1)]); // 2 — head, not final
    await indexer.sync();

    const book = await caller.book({ market: 'IFC-USD', depth: 10 });
    expect(book.asOfHeight).toBe(1);
    expect(book.asks).toEqual([['101', '5']]);
  });

  it('a reorg above finalized leaves the finalized book unchanged', async () => {
    const { source, indexer, caller } = await harness(2);
    source.append([ask('101', '1')]); // 0
    source.append([ask('101', '2')]); // 1
    source.append([ask('101', '3')]); // 2 — finalized (head 4, depth 2)
    source.append([ask('101', '4')]); // 3
    source.append([ask('101', '5')]); // 4
    await indexer.sync();
    const before = await caller.book({ market: 'IFC-USD', depth: 10 });
    expect(before.asOfHeight).toBe(2);
    expect(before.asks).toEqual([['101', '3']]);

    // Blocks 3 and 4 are replaced; the fork is at 2, the finalized block.
    source.reorg(2, [[ask('101', '40'), ask('103', '1', 1)], [ask('101', '50')]]);
    const pass = await indexer.sync();
    expect(pass.reorgs).toBe(1);

    const after = await caller.book({ market: 'IFC-USD', depth: 10 });
    expect(after).toMatchObject({ asOfHeight: 2, asOfHash: before.asOfHash });
    expect(after.asks).toEqual(before.asks);
  });

  it('with no finalized block yet it stays honestly empty', async () => {
    const { caller } = await harness(1);
    const book = await caller.book({ market: 'IFC-USD', depth: 10 });
    expect(book).toMatchObject({ asOfHeight: null, asOfHash: null, bids: [], asks: [] });
  });
});
