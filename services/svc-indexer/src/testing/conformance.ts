import { describe, expect, it, beforeEach } from 'vitest';
import { formatAmount } from '@intafaced/ledger-client/money';
import { MemoryChainSource } from '../chain/memory-source.js';
import type { ChainEvent } from '../chain/source.js';
import { Indexer, ReorgTooDeepError } from '../indexer.js';
import type { ProjectionStore } from '../projection/store.js';

export const CHAIN_ID = 31337;

const ALICE = '0xAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const BOB = '0xBBbBbBBbbBbBbbBbbbbbBBbBbbbbBbBbBbbBBbB0';

export interface ProjectionHarness {
  readonly store: ProjectionStore;
  reset(): Promise<void>;
}

let logIndex = 0;
function nextLog(): number {
  return logIndex++;
}
function block(...events: ChainEvent[]): ChainEvent[] {
  logIndex = 0;
  return events;
}

function level(market: string, side: 'bid' | 'ask', price: string, quantity: string): ChainEvent {
  return { kind: 'book_level', logIndex: nextLog(), market, side, price, quantity };
}
function fill(market: string, price: string, quantity: string, takerSide: 'buy' | 'sell' = 'buy'): ChainEvent {
  return { kind: 'fill', logIndex: nextLog(), market, price, quantity, takerSide, maker: ALICE, taker: BOB };
}
function position(market: string, account: string, size: string, entryPrice: string): ChainEvent {
  return { kind: 'position', logIndex: nextLog(), market, account, size, entryPrice };
}

function levels(rows: readonly { price: bigint; quantity: bigint }[]): string[][] {
  return rows.map((l) => [formatAmount(l.price), formatAmount(l.quantity)]);
}

const MARKET = 'IFC-USD';

export function runProjectionConformance(label: string, makeHarness: () => Promise<ProjectionHarness>): void {
  describe(`${label} — projection`, () => {
    let harness: ProjectionHarness;
    let store: ProjectionStore;
    let source: MemoryChainSource;
    let indexer: Indexer;

    const newIndexer = (finalityDepth = 64) => new Indexer({ source, store, finalityDepth, ingestEnabled: () => true, startHeight: 0 });

    beforeEach(async () => {
      harness ??= await makeHarness();
      await harness.reset();
      store = harness.store;
      source = new MemoryChainSource(CHAIN_ID);
      indexer = newIndexer();
    });

    it('serves an empty book with no head rather than failing', async () => {
      const view = await store.book(MARKET, 10);
      expect(view).toMatchObject({ market: MARKET, chainId: CHAIN_ID, asOfHeight: null, asOfHash: null });
      expect(view.bids).toEqual([]);
      expect(view.asks).toEqual([]);
      expect(await store.markets(10)).toEqual([]);
    });

    it('projects levels, fills and positions from a block', async () => {
      source.append(block(level(MARKET, 'bid', '100', '5'), level(MARKET, 'ask', '101', '3'), fill(MARKET, '100.5', '2')));
      source.append(block(position(MARKET, ALICE, '-4', '100.25')));

      const result = await indexer.sync();
      expect(result.blocksApplied).toBe(2);

      const view = await store.book(MARKET, 10);
      expect(levels(view.bids)).toEqual([['100', '5']]);
      expect(levels(view.asks)).toEqual([['101', '3']]);
      expect(view.asOfHeight).toBe(1);

      const tape = await store.recentFills(MARKET, 10);
      expect(tape).toHaveLength(1);
      expect(formatAmount(tape[0]!.price)).toBe('100.5');
      expect(formatAmount(tape[0]!.quantity)).toBe('2');

      const pos = await store.position(MARKET, ALICE);
      expect(formatAmount(pos!.size)).toBe('-4');
      expect(formatAmount(pos!.entryPrice)).toBe('100.25');

      expect(await store.markets(10)).toEqual([MARKET]);
    });

    it('orders bids descending and asks ascending, and honours depth', async () => {
      source.append(
        block(
          level(MARKET, 'bid', '99', '1'),
          level(MARKET, 'bid', '100', '2'),
          level(MARKET, 'bid', '98', '3'),
          level(MARKET, 'ask', '103', '1'),
          level(MARKET, 'ask', '101', '2'),
          level(MARKET, 'ask', '102', '3'),
        ),
      );
      await indexer.sync();

      const view = await store.book(MARKET, 2);
      expect(levels(view.bids)).toEqual([
        ['100', '2'],
        ['99', '1'],
      ]);
      expect(levels(view.asks)).toEqual([
        ['101', '2'],
        ['102', '3'],
      ]);
    });

    it('treats a level as ABSOLUTE, not a delta', async () => {
      source.append(block(level(MARKET, 'bid', '100', '5')));
      source.append(block(level(MARKET, 'bid', '100', '9')));
      await indexer.sync();

      expect(levels((await store.book(MARKET, 10)).bids)).toEqual([['100', '9']]);
    });

    it('removes a level at quantity zero, and does not fall back to its old depth', async () => {
      source.append(block(level(MARKET, 'bid', '100', '5'), level(MARKET, 'bid', '99', '1')));
      source.append(block(level(MARKET, 'bid', '100', '0')));
      await indexer.sync();

      expect(levels((await store.book(MARKET, 10)).bids)).toEqual([['99', '1']]);
    });

    it('keys price levels by VALUE, so 100 and 100.000 are one level', async () => {
      source.append(block(level(MARKET, 'bid', '100', '5')));
      source.append(block(level(MARKET, 'bid', '100.000', '7')));
      await indexer.sync();

      expect(levels((await store.book(MARKET, 10)).bids)).toEqual([['100', '7']]);
    });

    it('carries 18 decimal places without going through a float', async () => {
      source.append(block(level(MARKET, 'bid', '0.000000000000000001', '123456789.123456789123456789')));
      await indexer.sync();

      expect(levels((await store.book(MARKET, 10)).bids)).toEqual([['0.000000000000000001', '123456789.123456789123456789']]);
    });

    it('re-applying the same block changes nothing — levels, fills or positions', async () => {
      const b0 = source.append(block(level(MARKET, 'bid', '100', '5'), fill(MARKET, '100', '2'), position(MARKET, ALICE, '2', '100')));
      await indexer.sync();

      const before = {
        book: levels((await store.book(MARKET, 10)).bids),
        fills: (await store.recentFills(MARKET, 50)).length,
        size: formatAmount((await store.position(MARKET, ALICE))!.size),
      };

      const first = await store.applyBlock(b0);
      const second = await store.applyBlock(b0);
      expect(first.duplicate).toBe(true);
      expect(second.duplicate).toBe(true);

      expect(levels((await store.book(MARKET, 10)).bids)).toEqual(before.book);
      expect(await store.recentFills(MARKET, 50)).toHaveLength(before.fills);
      expect(formatAmount((await store.position(MARKET, ALICE))!.size)).toBe(before.size);
    });

    it('a second sync over an unchanged chain applies nothing', async () => {
      source.append(block(level(MARKET, 'bid', '100', '5'), fill(MARKET, '100', '2')));
      source.append(block(fill(MARKET, '101', '1')));

      expect((await indexer.sync()).blocksApplied).toBe(2);
      expect((await indexer.sync()).blocksApplied).toBe(0);
      expect(await store.recentFills(MARKET, 50)).toHaveLength(2);
    });

    it('refuses a second canonical block at a height that is already occupied', async () => {
      source.append(block(level(MARKET, 'bid', '100', '5')));
      await indexer.sync();

      const impostor = {
        chainId: CHAIN_ID,
        height: 0,
        hash: `0x${'1'.repeat(64)}`,
        parentHash: `0x${'2'.repeat(64)}`,
        timestamp: 1_700_000_000,
        events: [],
      };
      await expect(store.applyBlock(impostor)).rejects.toThrow();
    });

    it('serves the book AS OF a height: later versions and later levels stay out, and the as-of is that block', async () => {
      source.append(block(level(MARKET, 'bid', '100', '5'), level(MARKET, 'ask', '101', '3')));
      source.append(block(level(MARKET, 'bid', '100', '9')));
      source.append(block(level(MARKET, 'bid', '100', '12'), level(MARKET, 'ask', '102', '4')));
      await indexer.sync();

      const at1 = await store.book(MARKET, 10, 1);
      expect(levels(at1.bids)).toEqual([['100', '9']]);
      expect(levels(at1.asks)).toEqual([['101', '3']]);
      expect(at1.asOfHeight).toBe(1);
      expect(at1.asOfHash).toBe((await store.blockAt(1))!.hash);

      expect(levels((await store.book(MARKET, 10)).bids)).toEqual([['100', '12']]);
      expect(await store.book(MARKET, 10, 2)).toEqual(await store.book(MARKET, 10));
    });

    it('a level emptied above the height is still there at the height; one emptied at it is gone', async () => {
      source.append(block(level(MARKET, 'bid', '100', '5'), level(MARKET, 'bid', '99', '1')));
      source.append(block(level(MARKET, 'bid', '99', '0')));
      source.append(block(level(MARKET, 'bid', '100', '0')));
      await indexer.sync();

      expect(levels((await store.book(MARKET, 10, 0)).bids)).toEqual([
        ['100', '5'],
        ['99', '1'],
      ]);
      expect(levels((await store.book(MARKET, 10, 1)).bids)).toEqual([['100', '5']]);
      expect(levels((await store.book(MARKET, 10, 2)).bids)).toEqual([]);
    });

    it('a height with no canonical block is an empty book with a null as-of, never the nearest block', async () => {
      source.append(block(level(MARKET, 'bid', '100', '5')));
      source.append(block(level(MARKET, 'bid', '100', '6')));
      await indexer.sync();

      for (const height of [2, 50]) {
        const view = await store.book(MARKET, 10, height);
        expect(view).toMatchObject({ market: MARKET, chainId: CHAIN_ID, asOfHeight: null, asOfHash: null });
        expect(view.bids).toEqual([]);
        expect(view.asks).toEqual([]);
      }
      await harness.reset();
      expect((await harness.store.book(MARKET, 10, 0)).asOfHeight).toBeNull();
    });

    it('a reorg above the height leaves the book at that height unchanged; one at it changes it', async () => {
      for (const qty of ['1', '2', '3', '4', '5']) source.append(block(level(MARKET, 'bid', '100', qty)));
      await indexer.sync();
      const before = await store.book(MARKET, 10, 2);
      expect(levels(before.bids)).toEqual([['100', '3']]);

      source.reorg(2, [block(level(MARKET, 'bid', '100', '40'), level(MARKET, 'ask', '103', '1')), block()]);
      expect((await indexer.sync()).reorgs).toBe(1);

      expect(await store.book(MARKET, 10, 2)).toEqual(before);
      expect(levels((await store.book(MARKET, 10)).bids)).toEqual([['100', '40']]);

      source.reorg(1, [block(level(MARKET, 'bid', '100', '77'))]);
      await indexer.sync();
      const after = await store.book(MARKET, 10, 2);
      expect(levels(after.bids)).toEqual([['100', '77']]);
      expect(after.asOfHash).not.toBe(before.asOfHash);
    });

    it('stays exact at the prune horizon: pruning through H does not change the book at H', async () => {
      for (const qty of ['1', '2', '3', '4', '5', '6'])
        source.append(block(level(MARKET, 'bid', '100', qty), level(MARKET, 'ask', '101', qty)));
      await indexer.sync();

      const before = await store.book(MARKET, 10, 3);
      expect(levels(before.bids)).toEqual([['100', '4']]);
      expect(await store.prune(3)).toBeGreaterThan(0);
      expect(await store.book(MARKET, 10, 3)).toEqual(before);
    });

    it('bookFinalized is one snapshot: a prune landing after the head read cannot drop a live level', async () => {
      source.append(block(level(MARKET, 'ask', '101', '2'), level(MARKET, 'ask', '102', '2')));
      source.append(block());
      source.append(block());
      const shallow = newIndexer(1);
      await shallow.sync();
      expect((await store.head())!.height).toBe(2);

      const realHead = store.head.bind(store);
      let armed = true;
      store.head = async () => {
        const head = await realHead();
        if (armed) {
          armed = false;
          source.append(block(level(MARKET, 'ask', '101', '5')));
          source.append(block());
          await shallow.sync();
        }
        return head;
      };
      try {
        const view = await store.bookFinalized(MARKET, 10, 1);
        expect(levels(view.asks).map(([price]) => price)).toEqual(['101', '102']);
        expect(view.asOfHeight).not.toBeNull();
      } finally {
        store.head = realHead;
      }
    });

    it('bookFinalized is the book at head - finalityDepth, and empty with no finalized block', async () => {
      expect(await store.bookFinalized(MARKET, 10, 1)).toMatchObject({ asOfHeight: null, asOfHash: null, bids: [], asks: [] });

      source.append(block(level(MARKET, 'bid', '100', '5')));
      source.append(block(level(MARKET, 'bid', '100', '6')));
      source.append(block(level(MARKET, 'bid', '100', '7')));
      await indexer.sync();

      expect(await store.bookFinalized(MARKET, 10, 1)).toEqual(await store.book(MARKET, 10, 1));
      expect(await store.bookFinalized(MARKET, 10, 0)).toEqual(await store.book(MARKET, 10));
      expect((await store.bookFinalized(MARKET, 10, 50)).asOfHeight).toBe(0);
    });

    it('unwinds an orphaned block and matches the NEW canonical chain', async () => {
      source.append(block(level(MARKET, 'bid', '100', '5')));
      source.append(block(level(MARKET, 'bid', '100', '9'), fill(MARKET, '100', '1')));
      source.append(block(level(MARKET, 'bid', '100', '12'), fill(MARKET, '101', '2')));
      await indexer.sync();
      expect(levels((await store.book(MARKET, 10)).bids)).toEqual([['100', '12']]);
      expect(await store.recentFills(MARKET, 50)).toHaveLength(2);

      source.reorg(1, [block(level(MARKET, 'bid', '100', '7'), fill(MARKET, '99', '3'))]);

      const result = await indexer.sync();
      expect(result.reorgs).toBe(1);

      expect(levels((await store.book(MARKET, 10)).bids)).toEqual([['100', '7']]);
      const tape = await store.recentFills(MARKET, 50);
      expect(tape.map((f) => formatAmount(f.price))).toEqual(['99', '100']);

      const head = await store.head();
      expect(head!.hash).toBe((await source.blockAt(2))!.hash);
    });

    it('restores the previous version of a level the new branch never mentions', async () => {
      source.append(block(level(MARKET, 'bid', '100', '5')));
      source.append(block(level(MARKET, 'bid', '100', '9')));
      source.append(block(level(MARKET, 'bid', '100', '12')));
      await indexer.sync();
      expect(levels((await store.book(MARKET, 10)).bids)).toEqual([['100', '12']]);

      source.reorg(1, [block(position(MARKET, BOB, '1', '100'))]);
      await indexer.sync();

      expect(levels((await store.book(MARKET, 10)).bids)).toEqual([['100', '9']]);
    });

    it('drops a level that only ever existed on the orphaned branch', async () => {
      source.append(block(level(MARKET, 'bid', '100', '5')));
      source.append(block(level(MARKET, 'bid', '250', '1')));
      await indexer.sync();
      expect(levels((await store.book(MARKET, 10)).bids)).toEqual([
        ['250', '1'],
        ['100', '5'],
      ]);

      source.reorg(0, [block()]);
      await indexer.sync();

      expect(levels((await store.book(MARKET, 10)).bids)).toEqual([['100', '5']]);
    });

    it('deletes fills and positions from the orphaned branch', async () => {
      source.append(block(fill(MARKET, '100', '1'), position(MARKET, ALICE, '1', '100')));
      source.append(block(fill(MARKET, '101', '5'), position(MARKET, ALICE, '6', '100.8')));
      await indexer.sync();
      expect(formatAmount((await store.position(MARKET, ALICE))!.size)).toBe('6');

      source.reorg(0, [block(fill(MARKET, '102', '2'))]);
      await indexer.sync();

      const tape = await store.recentFills(MARKET, 50);
      expect(tape.map((f) => formatAmount(f.price))).toEqual(['102', '100']);
      expect(formatAmount((await store.position(MARKET, ALICE))!.size)).toBe('1');
    });

    it('notices a reorg that REPLACES the tip without extending the chain', async () => {
      source.append(block(level(MARKET, 'bid', '100', '5')));
      source.append(block(level(MARKET, 'bid', '100', '9')));
      await indexer.sync();

      source.reorg(0, [block(level(MARKET, 'bid', '100', '3'))]);
      const result = await indexer.sync();

      expect(result.reorgs).toBe(1);
      expect(levels((await store.book(MARKET, 10)).bids)).toEqual([['100', '3']]);
      expect((await store.head())!.height).toBe(1);
    });

    it('follows the chain back to a branch it previously orphaned', async () => {
      source.append(block(level(MARKET, 'bid', '100', '5')));
      const original = source.append(block(level(MARKET, 'bid', '100', '9')));
      await indexer.sync();

      source.reorg(0, [block(level(MARKET, 'bid', '100', '3'))], 'branch-b');
      await indexer.sync();
      expect(levels((await store.book(MARKET, 10)).bids)).toEqual([['100', '3']]);

      source.reorg(0, [original.events], '');
      await indexer.sync();

      expect((await store.head())!.hash).toBe(original.hash);
      expect(levels((await store.book(MARKET, 10)).bids)).toEqual([['100', '9']]);
    });

    it('repairs a multi-block reorg in one pass', async () => {
      source.append(block(level(MARKET, 'bid', '100', '1')));
      for (const qty of ['2', '3', '4', '5']) source.append(block(level(MARKET, 'bid', '100', qty)));
      await indexer.sync();
      expect(levels((await store.book(MARKET, 10)).bids)).toEqual([['100', '5']]);

      source.reorg(1, [block(level(MARKET, 'bid', '100', '40')), block(), block(level(MARKET, 'bid', '100', '42'))]);
      const result = await indexer.sync();

      expect(result.reorgs).toBe(1);
      expect(result.blocksApplied).toBe(3);
      expect(levels((await store.book(MARKET, 10)).bids)).toEqual([['100', '42']]);
      expect((await store.head())!.height).toBe(4);
    });

    it('refuses, and halts, when the reorg is deeper than retained history', async () => {
      source.append(block(level(MARKET, 'bid', '100', '1')));
      for (let i = 0; i < 9; i++) source.append(block(level(MARKET, 'bid', '100', String(i + 2))));

      const shallow = newIndexer(2);
      await shallow.sync();
      expect((await store.head())!.height).toBe(9);

      source.reorg(1, [block(level(MARKET, 'bid', '100', '99'))]);

      await expect(shallow.sync()).rejects.toBeInstanceOf(ReorgTooDeepError);
      expect(shallow.halted).not.toBeNull();
      expect(shallow.lastError).not.toBeNull();
      expect((await shallow.sync()).idle).toBe('halted');
      expect(shallow.lastError).not.toBeNull();
      expect(shallow.halted).not.toBeNull();
    });

    it('resume after a deep halt clears the halt so a later pass can run', async () => {
      source.append(block(level(MARKET, 'bid', '100', '1')));
      for (let i = 0; i < 9; i++) source.append(block(level(MARKET, 'bid', '100', String(i + 2))));

      const shallow = newIndexer(2);
      await shallow.sync();
      source.reorg(1, [block(level(MARKET, 'bid', '100', '99'))]);
      await expect(shallow.sync()).rejects.toBeInstanceOf(ReorgTooDeepError);
      expect(shallow.halted).not.toBeNull();
      expect(shallow.lastError).not.toBeNull();

      shallow.resume();
      expect(shallow.halted).toBeNull();
      expect(shallow.lastError).toBeNull();
      await expect(shallow.sync()).rejects.toBeInstanceOf(ReorgTooDeepError);
      expect(shallow.halted).not.toBeNull();
    });

    it('prunes superseded versions without changing what is served', async () => {
      for (const qty of ['1', '2', '3', '4', '5', '6']) source.append(block(level(MARKET, 'bid', '100', qty)));
      await indexer.sync();

      const before = levels((await store.book(MARKET, 10)).bids);
      const removed = await store.prune(3);

      expect(removed).toBeGreaterThan(0);
      expect(levels((await store.book(MARKET, 10)).bids)).toEqual(before);
    });

    it('keeps enough history after a prune to still unwind above the horizon', async () => {
      for (const qty of ['1', '2', '3', '4', '5', '6']) source.append(block(level(MARKET, 'bid', '100', qty)));
      await indexer.sync();
      await store.prune(3);

      source.reorg(4, [block(position(MARKET, ALICE, '1', '100'))]);
      await indexer.sync();

      expect(levels((await store.book(MARKET, 10)).bids)).toEqual([['100', '5']]);
    });

    it('stops advancing when the ingest kill-switch is off, and keeps serving', async () => {
      source.append(block(level(MARKET, 'bid', '100', '5')));
      await indexer.sync();

      let enabled = false;
      const switched = new Indexer({ source, store, finalityDepth: 64, ingestEnabled: () => enabled, startHeight: 0 });
      source.append(block(level(MARKET, 'bid', '100', '9')));

      expect((await switched.sync()).idle).toBe('disabled');
      expect(levels((await store.book(MARKET, 10)).bids)).toEqual([['100', '5']]);

      enabled = true;
      expect((await switched.sync()).blocksApplied).toBe(1);
      expect(levels((await store.book(MARKET, 10)).bids)).toEqual([['100', '9']]);
    });

    it('reports no chain rather than failing when the source has none', async () => {
      const empty = new Indexer({
        source: new MemoryChainSource(CHAIN_ID),
        store,
        finalityDepth: 64,
        ingestEnabled: () => true,
      });
      expect((await empty.sync()).idle).toBe('no-chain');
    });

    it('finds an account tape from either side of a fill, case-insensitively', async () => {
      source.append(block(fill(MARKET, '100', '1'), fill(MARKET, '101', '2', 'sell')));
      await indexer.sync();

      expect(await store.fillsForAccount(ALICE.toLowerCase(), 10)).toHaveLength(2);
      expect(await store.fillsForAccount(BOB.toUpperCase(), 10)).toHaveLength(2);
      expect(await store.fillsForAccount('0x' + '9'.repeat(40), 10)).toHaveLength(0);
    });

    it('lists an account positions across markets, newest version only', async () => {
      source.append(block(position('A-USD', ALICE, '1', '10'), position('B-USD', ALICE, '2', '20')));
      source.append(block(position('A-USD', ALICE, '5', '11')));
      await indexer.sync();

      const rows = await store.positionsOf(ALICE, 10);
      expect(rows.map((p) => [p.market, formatAmount(p.size)])).toEqual([
        ['A-USD', '5'],
        ['B-USD', '2'],
      ]);
    });

    it('treats mixed-case address spellings as one account — newest size wins', async () => {
      const mixed = '0xAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAa';
      const lower = mixed.toLowerCase();
      const upper = ('0x' + mixed.slice(2).toUpperCase()) as string;

      source.append(block(position(MARKET, mixed, '1', '100')));
      source.append(block(position(MARKET, lower, '9', '101')));
      await indexer.sync();

      for (const query of [mixed, lower, upper]) {
        const pos = await store.position(MARKET, query);
        expect(pos, `position via ${query}`).not.toBeNull();
        expect(formatAmount(pos!.size)).toBe('9');
        expect(pos!.account).toBe(lower);
        expect(await store.positionsOf(query, 10)).toHaveLength(1);
      }
    });

    it('refuses applyBlock when block.chainId does not match the store', async () => {
      const foreign = {
        chainId: CHAIN_ID + 1,
        height: 0,
        hash: `0x${'a'.repeat(64)}`,
        parentHash: `0x${'b'.repeat(64)}`,
        timestamp: 1_700_000_000,
        events: [] as ChainEvent[],
      };
      await expect(store.applyBlock(foreign)).rejects.toThrow(/chainId|chain_id|wrong.?chain/i);
      expect(await store.head()).toBeNull();
    });
  });
}
