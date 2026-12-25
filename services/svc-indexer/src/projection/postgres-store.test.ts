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
import { listTxPage } from '../explorer/tx.js';
import { createEdgeContext } from '@intafaced/contracts/edge';
import { NullChainSource } from '../chain/memory-source.js';
import { Indexer } from '../indexer.js';
import { createIndexerRouter } from '../router.js';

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
    const admin = await openH8aAdmin();
    adminStop = admin.stop;
    db = await createTestDb({
      service: 'indexer',
      url: admin.url,
      migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'indexer', schema)),
    });
  }, 120_000);

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  });

  runProjectionConformance('PostgresProjectionStore', async () => {
    const store = new PostgresProjectionStore(db.sql, CHAIN_ID);
    return {
      store,
      reset: async () => {
        await db.sql`TRUNCATE positions, fills, book_levels, blocks RESTART IDENTITY CASCADE`;
      },
    };
  });

  describe('svc-indexer · database-level guarantees', () => {
    it('serializes competing first writes of one hash before checking its identity', async () => {
      await db.sql`TRUNCATE positions, fills, book_levels, blocks RESTART IDENTITY CASCADE`;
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
      await db.sql`TRUNCATE positions, fills, book_levels, blocks, explorer_tx_seen RESTART IDENTITY CASCADE`;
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
      expect((await store.explorerTx(txA))?.blockStatus).toBe('orphaned');

      await store.applyBlock(block(1, h1b, h0, [chainTx(txA, 0, 7, '0x03', 'success'), chainTx(txB, 1, 8, '0x04', 'success')]));

      const moved = await store.explorerTx(txA);
      expect(moved?.blockStatus).toBe('canonical');
      expect(moved?.replacementHash).toBeNull();
      expect(moved?.orphaned).toBeNull();
      expect(moved?.tx.status).toBe('success');
      expect(moved?.tx.revertReason).toBeNull();
      expect(moved?.tx.valueWei).toBe(9n);
      expect(moved?.tx.logs).toEqual([{ logIndex: 2, address: to, topics: [topic], data: '0x03' }]);

      const stayed = await store.explorerTx(txStay);
      expect(stayed?.blockStatus).toBe('orphaned');
      expect(stayed?.replacementHash).toBe(txB);
      expect(stayed?.tx.logs).toEqual([{ logIndex: 2, address: to, topics: [topic], data: '0x02' }]);
      expect((await store.explorerTx(txB))?.blockStatus).toBe('canonical');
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

      const all = await store.explorerTxList({ limit: 10 });
      expect(all.map((t) => [t.hash, t.blockHash, t.orphaned !== null])).toEqual([
        [txStay, h1, true],
        [txB, h1b, false],
        [txA, h1b, false],
      ]);
      expect(all[1]).toEqual({
        hash: txB,
        blockHeight: 1,
        blockHash: h1b,
        index: 1,
        from,
        to,
        valueWei: 9n,
        status: 'success',
        timestamp: 1_700_000_001,
        orphaned: null,
      });
      const seen: string[] = [];
      let cursor: { height: number; index: number; hash: string } | undefined;
      for (let i = 0; i < 5; i++) {
        const page = await listTxPage((q) => store.explorerTxList(q), { cursor, limit: 1 });
        seen.push(...page.rows.map((t) => t.hash));
        if (!page.nextCursor) break;
        cursor = page.nextCursor;
      }
      expect(seen).toEqual([txStay, txB, txA]);
      expect((await store.explorerTxList({ blockHash: h1, limit: 10 })).map((t) => t.hash)).toEqual([txStay]);
      expect(await store.explorerTxList({ blockHash: zero, limit: 10 })).toEqual([]);
    });

    it('D-explorer-05: pools from the owner factory only, with canonical swaps, reserves, volume and candles', async () => {
      await db.sql`TRUNCATE positions, fills, book_levels, blocks, explorer_tx_seen, explorer_tokens RESTART IDENTITY CASCADE`;
      const store = new PostgresProjectionStore(db.sql, CHAIN_ID);
      const zero = `0x${'00'.repeat(32)}`;
      const [h0, h1, h2, h3, h3b] = ['51', '52', '53', '54', '55'].map((b) => `0x${b.repeat(32)}`) as [
        string,
        string,
        string,
        string,
        string,
      ];
      const factory = `0x${'f1'.repeat(20)}`;
      const decoyFactory = `0x${'f2'.repeat(20)}`;
      const pool = `0x${'90'.repeat(20)}`;
      const decoyPool = `0x${'91'.repeat(20)}`;
      const token0 = `0x${'0c'.repeat(20)}`;
      const token1 = `0x${'0d'.repeat(20)}`;
      const trader = `0x${'ee'.repeat(20)}`;
      const word = (value: bigint | string) =>
        typeof value === 'string' ? `${'00'.repeat(12)}${value.slice(2)}` : value.toString(16).padStart(64, '0');
      const created = (logIndex: number, from: string, made: string) => ({
        logIndex,
        address: from,
        topics: ['0xa7fe820b1195583db141064eed24e76a61598a82b80a95d2915d14bb12758172', `0x${word(token0)}`, `0x${word(token1)}`],
        data: `0x${word(30n)}${word(made)}${word(0n)}`,
      });
      const swap = (logIndex: number, a0In: bigint, a1In: bigint, a0Out: bigint, a1Out: bigint) => ({
        logIndex,
        address: pool,
        topics: ['0xd78ad95fa46c994b6551d0da85fc275fe613ce37657fb8d5e3d130840159d822', `0x${word(trader)}`, `0x${word(trader)}`],
        data: `0x${word(a0In)}${word(a1In)}${word(a0Out)}${word(a1Out)}`,
      });
      const sync = (logIndex: number, r0: bigint, r1: bigint) => ({
        logIndex,
        address: pool,
        topics: ['0x1c411e9a96e071241c2f21f7726b17ae89e3cab4c78be50e062b03a9fffbbad1'],
        data: `0x${word(r0)}${word(r1)}`,
      });
      const chainTx = (hash: string, index: number, logs: ChainTx['logs']): ChainTx => ({
        hash,
        index,
        from: trader,
        to: pool,
        valueWei: 0n,
        nonce: index,
        gasLimit: 21_000n,
        gasPriceWei: null,
        gasConsumed: 21_000n,
        status: 'success',
        revertReason: null,
        input: '0x',
        createdContract: null,
        logs,
      });
      const make = `0x${'b1'.repeat(32)}`;
      const buy = `0x${'b2'.repeat(32)}`;
      const sell = `0x${'b3'.repeat(32)}`;
      const orphanSwap = `0x${'b4'.repeat(32)}`;
      const ONE = 10n ** 18n;
      await store.applyBlock({ chainId: CHAIN_ID, height: 0, hash: h0, parentHash: zero, timestamp: 1_700_000_000, events: [] });
      await store.applyBlock({
        chainId: CHAIN_ID,
        height: 1,
        hash: h1,
        parentHash: h0,
        timestamp: 1_700_000_001,
        events: [],
        transactions: [chainTx(make, 0, [created(0, factory, pool), created(1, decoyFactory, decoyPool), sync(2, 10n * ONE, 20_000_000n)])],
        tokens: [
          { address: token0, symbol: 'TA', name: 'TEST A', decimals: 18 },
          { address: token1, symbol: 'TB', name: 'TEST B', decimals: 6 },
        ],
      });
      await store.applyBlock({
        chainId: CHAIN_ID,
        height: 2,
        hash: h2,
        parentHash: h1,
        timestamp: 1_700_000_002,
        events: [],
        transactions: [
          chainTx(buy, 0, [sync(0, 9n * ONE, 22_000_000n), swap(1, 0n, 2_000_000n, ONE, 0n)]),
          chainTx(sell, 1, [sync(0, 10n * ONE, 21_000_000n), swap(1, ONE, 0n, 0n, 1_000_000n)]),
        ],
      });
      await store.applyBlock({
        chainId: CHAIN_ID,
        height: 3,
        hash: h3,
        parentHash: h2,
        timestamp: 1_700_000_003,
        events: [],
        transactions: [chainTx(orphanSwap, 0, [sync(0, ONE, ONE), swap(1, 0n, 99n, 99n, 0n)])],
      });
      await store.unwindTo(3);
      await store.applyBlock({
        chainId: CHAIN_ID,
        height: 3,
        hash: h3b,
        parentHash: h2,
        timestamp: 1_700_000_004,
        events: [],
        transactions: [],
      });

      const listed = await store.explorerPools({ factory: factory.toUpperCase().replace('0X', '0x'), limit: 10 });
      expect(listed).toEqual([
        {
          pool,
          factory,
          token0: { address: token0, symbol: 'TA', name: 'TEST A', decimals: 18 },
          token1: { address: token1, symbol: 'TB', name: 'TEST B', decimals: 6 },
          feeBps: 30,
          createdHeight: 1,
          createdTx: make,
          cursor: { height: 1, index: 0, logIndex: 0 },
          reserves: { reserve0: 10n * ONE, reserve1: 21_000_000n, height: 2 },
        },
      ]);
      expect(await store.explorerPools({ factory, limit: 10, cursor: { height: 1, index: 0, logIndex: 0 } })).toEqual([]);
      expect(await store.explorerPool({ factory, pool: decoyPool })).toBeNull();
      expect((await store.explorerPool({ factory: decoyFactory, pool: decoyPool }))?.pool).toBe(decoyPool);
      expect(await store.explorerPool({ factory, pool: token0 })).toBeNull();

      const swaps = await store.explorerPoolSwaps({ pool, limit: 10 });
      expect(swaps.map((row) => row.hash)).toEqual([sell, buy]);
      expect(swaps[1]).toMatchObject({ blockHeight: 2, index: 0, logIndex: 1, amount1In: 2_000_000n, amount0Out: ONE });
      const page = await store.explorerPoolSwaps({ pool, limit: 1 });
      expect(page.map((row) => row.hash)).toEqual([sell, buy]);
      expect((await store.explorerPoolSwaps({ pool, limit: 1, cursor: { height: 2, index: 1, logIndex: 1 } })).map((r) => r.hash)).toEqual([
        buy,
      ]);

      const since = new Date(0);
      expect(await store.explorerPoolVolume({ pool, since })).toEqual({ volume1: 3_000_000n, swaps: 2 });
      expect(await store.explorerPoolVolume({ pool, since: new Date(1_700_000_003_000) })).toEqual({ volume1: 0n, swaps: 0 });
      const candles = await store.explorerPoolCandles({ pool, since, seconds: 3600, scale: '1000000000000' });
      expect(candles).toHaveLength(1);
      expect(candles[0]).toMatchObject({ start: 1_699_999_200, open: '2', low: '2', close: '2.1', volume1: 3_000_000n, swaps: 2 });
      expect(candles[0]?.high).toMatch(/^2\.4444444444444444\d*$/);
      const tiny = await store.explorerPoolCandles({ pool, since, seconds: 3600, scale: '0.000000000000000000000001' });
      expect(tiny[0]?.close).toBe('0.0000000000000000000000000000000000021');
    });

    // Catches: ETH that arrived or left with no line in Activity (#16783), and one that a failed transaction gave back shown as
    // sent. The rows are valid either way.
    it('an address lists the coin a transaction carried and what a contract moved, never what a failed one gave back', async () => {
      await db.sql`TRUNCATE positions, fills, book_levels, blocks, explorer_tx_seen, explorer_tokens RESTART IDENTITY CASCADE`;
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
        finalityDepth: 64,
        ingestEnabled: () => false,
        chainSource: 'evm',
        explorer: { listLimit: { ok: true, limit: 50 }, blocks: async () => [], atHeight: async () => [], block: async () => null },
        address: {
          txs: (q) => store.explorerAddressTxs(q),
          traced: () => store.explorerTraced(),
          tokensBySymbol: async () => [],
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
      await db.sql`TRUNCATE positions, fills, book_levels, blocks RESTART IDENTITY CASCADE`;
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
      await db.sql`TRUNCATE positions, fills, book_levels, blocks RESTART IDENTITY CASCADE`;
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
      await db.sql`TRUNCATE positions, fills, book_levels, blocks RESTART IDENTITY CASCADE`;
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
