import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { formatAmount } from '@intafaced/ledger-client/money';
import { PostgresProjectionStore } from './postgres-store.js';
import { CHAIN_ID, runProjectionConformance } from '../testing/conformance.js';
import type { ChainBlock, ChainTx } from '../chain/source.js';
import { createEdgeContext } from '@intafaced/contracts/edge';
import { NullChainSource } from '../chain/memory-source.js';
import { Indexer } from '../indexer.js';
import { createIndexerRouter } from '../router.js';

let truncMs = 0;
let truncs = 0;
const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', '..', 'drizzle');

const migrationFiles = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort();

if (migrationFiles.length === 0) throw new Error(`No migrations found in ${drizzleDir}`);

const migrations = migrationFiles.map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

const H8A_IMAGE = 'postgres:16-alpine';

async function openH8aAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) {
    return { url: envUrl, stop: async () => undefined };
  }

  try {
    const container = await testPostgres(H8A_IMAGE)
      .withDatabase('intafaced_h8a_test')
      .withUsername('intafaced')
      .withPassword('intafaced')
      .start();
    return {
      url: container.getConnectionUri(),
      stop: async () => {
        await container.stop();
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(
      `H8a: svc-indexer postgres-store is PG-hard (no skip-green). ` +
        `TEST_DATABASE_URL unset and Testcontainers could not start ${H8A_IMAGE}: ${msg}`,
    );
  }
}

describe('svc-indexer · PostgresProjectionStore PG-hard', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db!: TestDb;

  beforeAll(async () => {
    const t0 = performance.now();
    const admin = await openH8aAdmin();
    adminStop = admin.stop;
    db = await createTestDb({
      service: 'indexer',
      url: admin.url,
      migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'indexer', schema)),
    });
    console.log(`MEASURE pg create ${performance.now() - t0}`);
  }, 120_000);

  afterAll(async () => {
    console.log(`MEASURE pg truncate ${truncMs} over ${truncs}`);
    const t1 = performance.now();
    await db?.drop();
    console.log(`MEASURE pg drop ${performance.now() - t1}`);
    await adminStop();
  });

  runProjectionConformance('PostgresProjectionStore', async () => {
    const store = new PostgresProjectionStore(db.sql, CHAIN_ID);
    return {
      store,
      reset: async () => {
        const tr = performance.now();
        await db.sql`TRUNCATE positions, fills, book_levels, blocks RESTART IDENTITY CASCADE`;
        truncMs += performance.now() - tr;
        truncs += 1;
      },
    };
  });

  describe('svc-indexer · database-level guarantees', () => {
    it('serializes competing first writes of one hash before checking its identity', async () => {
      const tr = performance.now();
      await db.sql`TRUNCATE positions, fills, book_levels, blocks RESTART IDENTITY CASCADE`;
      truncMs += performance.now() - tr;
      truncs += 1;
      const first = new PostgresProjectionStore(db.sql, CHAIN_ID);
      const second = new PostgresProjectionStore(db.sql, CHAIN_ID);
      const hash = `0x${'77'.repeat(32)}`;
      const block = { chainId: CHAIN_ID, hash, parentHash: `0x${'00'.repeat(32)}`, height: 0, timestamp: 1_700_000_000, events: [] };
      const results = await Promise.allSettled([first.applyBlock(block), second.applyBlock({ ...block, height: 1 })]);
      expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      const rejected = results.find((result) => result.status === 'rejected');
      if (rejected?.status === 'rejected') expect(String(rejected.reason)).toMatch(/block_hash_relocated/);
      const winningHeight = results[0]?.status === 'fulfilled' ? 0 : 1;
      expect(await first.head()).toMatchObject({ hash, height: winningHeight });
      expect(await first.blockAt(1 - winningHeight)).toBeNull();
    });

    it('D-explorer-02: a re-included hash moves onto the winning block and a different hash stays orphaned', async () => {
      const tr = performance.now();
      await db.sql`TRUNCATE positions, fills, book_levels, blocks, explorer_tx_seen RESTART IDENTITY CASCADE`;
      truncMs += performance.now() - tr;
      truncs += 1;
      const store = new PostgresProjectionStore(db.sql, CHAIN_ID);
      const zero = `0x${'00'.repeat(32)}`;
      const h0 = `0x${'51'.repeat(32)}`;
      const h1 = `0x${'52'.repeat(32)}`;
      const h1b = `0x${'53'.repeat(32)}`;
      const txA = `0x${'a1'.repeat(32)}`;
      const txStay = `0x${'c3'.repeat(32)}`;
      const txB = `0x${'b2'.repeat(32)}`;
      const from = `0x${'ab'.repeat(20)}`;
      const to = `0x${'cd'.repeat(20)}`;
      const topic = `0x${'ee'.repeat(32)}`;
      const chainTx = (hash: string, index: number, nonce: number, data: string, status: 'success' | 'failed'): ChainTx => ({
        hash,
        index,
        from,
        to,
        valueWei: status === 'success' ? 9n : 0n,
        nonce,
        gasLimit: 21_000n,
        gasPriceWei: null,
        gasConsumed: 21_000n,
        status,
        revertReason: status === 'failed' ? 'Error(string)' : null,
        input: '0xa9059cbb',
        createdContract: null,
        logs: [{ logIndex: 2, address: to, topics: [topic], data }],
      });
      const block = (height: number, hash: string, parentHash: string, transactions: ChainTx[]): ChainBlock => ({
        chainId: CHAIN_ID,
        height,
        hash,
        parentHash,
        timestamp: 1_700_000_000 + height,
        events: [],
        transactions,
      });

      await store.applyBlock(block(0, h0, zero, []));
      await store.applyBlock(block(1, h1, h0, [chainTx(txA, 0, 7, '0x01', 'failed'), chainTx(txStay, 1, 8, '0x02', 'failed')]));
      await store.unwindTo(1);
      expect(await store.explorerAddressTxs({ address: from, limit: 10 })).toEqual([]);

      await store.applyBlock(block(1, h1b, h0, [chainTx(txA, 0, 7, '0x03', 'success'), chainTx(txB, 1, 8, '0x04', 'success')]));

      const addressTxs = await store.explorerAddressTxs({ address: from, limit: 10 });
      expect(addressTxs.map((row) => [row.hash, row.blockHash, row.status])).toEqual([
        [txB, h1b, 'success'],
        [txA, h1b, 'success'],
      ]);
      expect((await store.head())?.hash).toBe(h1b);

      const rows = await db.sql<Array<{ hash: string; block_hash: string }>>`
        SELECT hash, block_hash FROM explorer_txs WHERE chain_id = ${CHAIN_ID} ORDER BY hash
      `;
      expect(rows.map((row) => ({ hash: row.hash, block_hash: row.block_hash }))).toEqual([
        { hash: txA, block_hash: h1b },
        { hash: txB, block_hash: h1b },
        { hash: txStay, block_hash: h1 },
      ]);
      const logs = await db.sql<Array<{ tx_hash: string; data: string }>>`
        SELECT tx_hash, data FROM explorer_tx_logs WHERE chain_id = ${CHAIN_ID} ORDER BY tx_hash
      `;
      expect(logs.map((row) => ({ tx_hash: row.tx_hash, data: row.data }))).toEqual([
        { tx_hash: txA, data: '0x03' },
        { tx_hash: txB, data: '0x04' },
        { tx_hash: txStay, data: '0x02' },
      ]);
      const [orphan] = await db.sql<Array<{ status: string }>>`
        SELECT status FROM blocks WHERE chain_id = ${CHAIN_ID} AND hash = ${h1}
      `;
      expect(orphan?.status).toBe('orphaned');
    });

    // Catches: ETH that arrived or left with no line in Activity (#16783), and one that a failed transaction gave back shown as
    // sent. The rows are valid either way.
    it('an address lists the coin a transaction carried and what a contract moved, never what a failed one gave back', async () => {
      const tr = performance.now();
      await db.sql`TRUNCATE positions, fills, book_levels, blocks, explorer_tx_seen, explorer_tokens RESTART IDENTITY CASCADE`;
      truncMs += performance.now() - tr;
      truncs += 1;
      const store = new PostgresProjectionStore(db.sql, CHAIN_ID);
      const h = (n: number) => `0x${n.toString(16).padStart(2, '0').repeat(32)}`;
      const [me, other, fwd, made] = ['ab', 'cd', 'fe', 'ad'].map((b) => `0x${b.repeat(20)}`) as [string, string, string, string];
      const [arrived, sent, failed, forwarded, created, empty, toSelf] = [1, 2, 3, 4, 5, 6, 7].map((n) => h(0xa0 + n)) as [
        string,
        string,
        string,
        string,
        string,
        string,
        string,
      ];
      const carry = (
        index: number,
        hash: string,
        from: string,
        to: string | null,
        valueWei: bigint,
        extra: Partial<ChainTx> = {},
      ): ChainTx => ({
        hash,
        index,
        from,
        to,
        valueWei,
        nonce: index,
        gasLimit: 21_000n,
        gasPriceWei: null,
        gasConsumed: 21_000n,
        status: 'success',
        revertReason: null,
        input: '0x',
        createdContract: null,
        logs: [],
        ...extra,
      });
      const block = (height: number, hash: string, parentHash: string, extra: Partial<ChainBlock> = {}): ChainBlock => ({
        chainId: CHAIN_ID,
        height,
        hash,
        parentHash,
        timestamp: 1_700_000_000 + height,
        events: [],
        ...extra,
      });
      const HUGE = 2n ** 90n + 1n;
      await store.applyBlock(block(0, h(1), h(0)));
      await store.applyBlock(
        block(1, h(2), h(1), {
          transactions: [
            carry(0, arrived, other, me, HUGE),
            carry(1, sent, me, other, 5n, { feeWei: HUGE }),
            carry(2, failed, me, other, 7n, { status: 'failed', feeWei: 3n }),
            carry(3, forwarded, other, fwd, 9n),
            carry(4, created, me, null, 11n, { createdContract: made }),
            carry(5, empty, me, other, 0n),
            carry(6, toSelf, me, me, 13n),
          ],
          internal: {
            read: true,
            calls: [
              { txHash: forwarded, path: '0', kind: 'call', from: fwd, to: me, valueWei: 6n },
              { txHash: forwarded, path: '1', kind: 'call', from: fwd, to: other, valueWei: 3n },
            ],
          },
        }),
      );

      const indexer = new Indexer({ source: new NullChainSource(CHAIN_ID), store, finalityDepth: 64, ingestEnabled: () => false });
      const read = createIndexerRouter({
        store,
        indexer,
        chainId: CHAIN_ID,
        chainSource: 'evm',
        explorer: { listLimit: { ok: true, limit: 50 } },
        address: {
          txs: (q) => store.explorerAddressTxs(q),
          traced: () => store.explorerTraced(),
        },
      }).createCaller(
        createEdgeContext({ secret: 'an-indexer-store-test-edge-secret-len', serviceName: 'svc-indexer' })({
          headers: { 'x-intafaced-region': 'DE' },
          id: 'req-native',
        }),
      );
      const page = await read.explorer.address.txs({ chainId: CHAIN_ID, address: me });
      // A fee is told to whoever paid it (#18148): nothing for the one it was sent to, and left out where it was never written down.
      expect(page.rows.map((row) => [row.hash, row.native, row.fee])).toEqual([
        [toSelf, [{ from: me, to: me, amount: '13', direction: 'self' }], undefined],
        [empty, [], undefined],
        [created, [{ from: me, to: made, amount: '11', direction: 'out' }], undefined],
        [forwarded, [{ from: fwd, to: me, amount: '6', direction: 'in' }], '0'],
        [failed, [], '3'],
        [sent, [{ from: me, to: other, amount: '5', direction: 'out' }], HUGE.toString()],
        [arrived, [{ from: other, to: me, amount: HUGE.toString(), direction: 'in' }], '0'],
      ]);
      expect(page.traced).toBe(true);

      await store.applyBlock(
        block(2, h(3), h(2), {
          transactions: [carry(0, h(0xb1), other, fwd, 1n)],
          internal: { read: false, reason: 'indexer.trace_unavailable' },
        }),
      );
      expect((await read.explorer.address.txs({ chainId: CHAIN_ID, address: me })).traced).toBe(false);
    });

    it('refuses parent mismatch and height gaps without moving head', async () => {
      const tr = performance.now();
      await db.sql`TRUNCATE positions, fills, book_levels, blocks RESTART IDENTITY CASCADE`;
      truncMs += performance.now() - tr;
      truncs += 1;
      const store = new PostgresProjectionStore(db.sql, CHAIN_ID);
      const H0 = `0x${'11'.repeat(32)}`;
      const H1 = `0x${'22'.repeat(32)}`;
      const H2 = `0x${'33'.repeat(32)}`;
      const BAD = `0x${'44'.repeat(32)}`;
      const blk = (height: number, hash: string, parentHash: string) => ({
        chainId: CHAIN_ID,
        height,
        hash,
        parentHash,
        timestamp: 1_700_000_000 + height,
        events: [] as const,
      });

      await store.applyBlock(blk(0, H0, `0x${'00'.repeat(32)}`));
      await store.applyBlock(blk(1, H1, H0));

      await expect(store.applyBlock(blk(2, H2, BAD))).rejects.toThrow(/parent_mismatch|parent_missing/);
      expect((await store.head())?.hash).toBe(H1);

      await expect(store.applyBlock(blk(3, H2, H1))).rejects.toThrow(/height_gap/);
      expect((await store.head())?.height).toBe(1);

      await store.applyBlock(blk(2, H2, H1));
      expect((await store.head())?.hash).toBe(H2);
    });

    it('refuses planting a height below the current tip', async () => {
      const tr = performance.now();
      await db.sql`TRUNCATE positions, fills, book_levels, blocks RESTART IDENTITY CASCADE`;
      truncMs += performance.now() - tr;
      truncs += 1;
      const store = new PostgresProjectionStore(db.sql, CHAIN_ID);
      const H0 = `0x${'11'.repeat(32)}`;
      const H1 = `0x${'22'.repeat(32)}`;
      const H2 = `0x${'33'.repeat(32)}`;
      const blk = (height: number, hash: string, parentHash: string) => ({
        chainId: CHAIN_ID,
        height,
        hash,
        parentHash,
        timestamp: 1_700_000_000 + height,
        events: [] as const,
      });

      await store.applyBlock(blk(5, H0, `0x${'00'.repeat(32)}`));
      await store.applyBlock(blk(6, H1, H0));

      await expect(store.applyBlock(blk(0, H2, `0x${'00'.repeat(32)}`))).rejects.toThrow(/height_below_tip/);
      expect((await store.head())?.hash).toBe(H1);
      expect(await store.blockAt(0)).toBeNull();
    });

    it('refuses a known hash at another height and writes nothing at the caller height', async () => {
      const tr = performance.now();
      await db.sql`TRUNCATE positions, fills, book_levels, blocks RESTART IDENTITY CASCADE`;
      truncMs += performance.now() - tr;
      truncs += 1;
      const store = new PostgresProjectionStore(db.sql, CHAIN_ID);
      const MARKET = 'IFC-USD';
      const ALICE = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
      const BOB = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
      const GENESIS = `0x${'00'.repeat(32)}`;
      const H0 = `0x${'11'.repeat(32)}`;
      const H1 = `0x${'22'.repeat(32)}`;
      const PRICE = '100';

      const stored: ChainBlock = {
        chainId: CHAIN_ID,
        height: 0,
        hash: H0,
        parentHash: GENESIS,
        timestamp: 1_700_000_000,
        events: [
          { kind: 'book_level', logIndex: 0, market: MARKET, side: 'bid', price: PRICE, quantity: '5' },
          {
            kind: 'fill',
            logIndex: 1,
            market: MARKET,
            price: PRICE,
            quantity: '1',
            takerSide: 'buy',
            maker: ALICE,
            taker: BOB,
          },
          { kind: 'position', logIndex: 2, market: MARKET, account: ALICE, size: '2', entryPrice: PRICE },
        ],
      };
      await store.applyBlock(stored);
      await store.applyBlock({
        chainId: CHAIN_ID,
        height: 1,
        hash: H1,
        parentHash: H0,
        timestamp: 1_700_000_001,
        events: [{ kind: 'book_level', logIndex: 0, market: MARKET, side: 'bid', price: PRICE, quantity: '7' }],
      });

      const heightsFor = async (table: 'book_levels' | 'fills' | 'positions') => {
        const rows = await db.sql<Array<{ block_height: string }>>`
          SELECT block_height FROM ${db.sql(table)}
          WHERE chain_id = ${CHAIN_ID} AND block_hash = ${H0}
          ORDER BY block_height
        `;
        return rows.map((row) => Number(row.block_height));
      };

      await expect(
        store.applyBlock({
          chainId: CHAIN_ID,
          height: 1,
          hash: H0,
          parentHash: GENESIS,
          timestamp: 1_700_000_001,
          events: [
            { kind: 'book_level', logIndex: 0, market: MARKET, side: 'bid', price: PRICE, quantity: '1' },
            {
              kind: 'fill',
              logIndex: 3,
              market: MARKET,
              price: PRICE,
              quantity: '1',
              takerSide: 'buy',
              maker: ALICE,
              taker: BOB,
            },
            { kind: 'position', logIndex: 4, market: MARKET, account: ALICE, size: '2', entryPrice: PRICE },
          ],
        }),
      ).rejects.toThrow(/block_hash_relocated/);

      await expect(
        store.applyBlock({
          chainId: CHAIN_ID,
          height: 2,
          hash: H0,
          parentHash: H1,
          timestamp: 1_700_000_002,
          events: [
            { kind: 'book_level', logIndex: 0, market: MARKET, side: 'bid', price: PRICE, quantity: '1' },
            {
              kind: 'fill',
              logIndex: 3,
              market: MARKET,
              price: PRICE,
              quantity: '1',
              takerSide: 'buy',
              maker: ALICE,
              taker: BOB,
            },
            { kind: 'position', logIndex: 4, market: MARKET, account: ALICE, size: '2', entryPrice: PRICE },
          ],
        }),
      ).rejects.toThrow(/block_hash_relocated/);

      expect((await store.head())?.hash).toBe(H1);
      expect((await store.head())?.height).toBe(1);
      expect(await store.blockAt(2)).toBeNull();

      const atZero = await store.blockAt(0);
      expect(atZero?.hash).toBe(H0);
      expect(atZero?.height).toBe(0);
      expect(atZero?.parentHash).toBe(GENESIS);
      expect(atZero?.eventCount).toBe(3);

      const book = await store.book(MARKET, 10);
      expect(book.asOfHeight).toBe(1);
      expect(book.asOfHash).toBe(H1);
      expect(book.bids.map((level) => [formatAmount(level.price), formatAmount(level.quantity)])).toEqual([[PRICE, '7']]);

      const position = await store.position(MARKET, ALICE);
      expect(formatAmount(position!.size)).toBe('2');
      expect(formatAmount(position!.entryPrice)).toBe(PRICE);
      expect(position!.blockHeight).toBe(0);
      expect(position!.blockHash).toBe(H0);

      const fills = await store.recentFills(MARKET, 50);
      expect(fills.map((fill) => [fill.blockHash, fill.blockHeight, fill.logIndex, formatAmount(fill.price)])).toEqual([[H0, 0, 1, PRICE]]);

      expect(await heightsFor('book_levels')).toEqual([0]);
      expect(await heightsFor('fills')).toEqual([0]);
      expect(await heightsFor('positions')).toEqual([0]);

      const [tip] = await db.sql<Array<{ block_hash: string }>>`
        SELECT block_hash FROM book_levels
        WHERE chain_id = ${CHAIN_ID} AND block_height = 1 AND side = 'bid'
      `;
      expect(tip?.block_hash).toBe(H1);

      const replay = await store.applyBlock(stored);
      expect(replay.duplicate).toBe(true);
      expect(formatAmount((await store.book(MARKET, 10)).bids[0]!.quantity)).toBe('7');
      expect(formatAmount((await store.position(MARKET, ALICE))!.size)).toBe('2');
      expect((await store.position(MARKET, ALICE))!.blockHeight).toBe(0);
      expect(await store.recentFills(MARKET, 50)).toHaveLength(1);
      expect((await store.blockAt(0))?.parentHash).toBe(GENESIS);
      expect((await store.blockAt(0))?.eventCount).toBe(3);
      expect(await heightsFor('book_levels')).toEqual([0]);
      expect(await heightsFor('fills')).toEqual([0]);
      expect(await heightsFor('positions')).toEqual([0]);
    });
  });
});
