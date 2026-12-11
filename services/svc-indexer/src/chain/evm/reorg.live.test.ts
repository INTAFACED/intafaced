import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Abi, Address } from 'viem';
import { formatAmount } from '@intafaced/ledger-client/money';
import { createTestDb, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { EvmChainSource } from './source.js';
import { Indexer, ReorgTooDeepError } from '../../indexer.js';
import { MemoryProjectionStore } from '../../projection/memory-store.js';
import { PostgresProjectionStore } from '../../projection/postgres-store.js';
import type { BookLevel, ProjectionStore } from '../../projection/store.js';
import { createIndexerRouter } from '../../router.js';
import {
  DEV_CHAIN_ID,
  deployDevVenue,
  devChainClients,
  devChainReachable,
  devChainRequired,
  bumpNextTimestamp,
  marketWord,
  mine,
  reorgRpcUrl,
  revertTo,
  scaled,
  snapshot,
  type DevChainClients,
} from '../../../scripts/dev-venue.js';

const rpcUrl = reorgRpcUrl();
const reachable = await devChainReachable(rpcUrl);

if (!reachable && devChainRequired()) {
  throw new Error(
    `REQUIRE_EVM_CHAIN=1 but no EVM RPC answered at ${rpcUrl}. This suite needs its OWN chain because it reorgs — ` +
      `start it with: docker compose up -d evm-reorg`,
  );
}

const MARKET = 'ETH-USD';

const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', '..', '..', 'drizzle');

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
      `H8a: svc-indexer live reorg Postgres half is PG-hard (no skip-green). ` +
        `TEST_DATABASE_URL unset and Testcontainers could not start ${H8A_IMAGE}: ${msg}`,
    );
  }
}

if (!reachable) {
  describe.skip(`svc-indexer · live reorg (no chain at ${rpcUrl} — docker compose up -d evm-reorg)`, () => {
    it('skipped', () => undefined);
  });
} else {
  const clients: DevChainClients = devChainClients(rpcUrl, DEV_CHAIN_ID, 7);
  const account = clients.walletClient.account!;
  const trader = clients.deployer.toLowerCase();

  let venue: Address;
  let abi: Abi;
  let source: EvmChainSource;

  beforeAll(async () => {
    const deployed = await deployDevVenue(clients);
    venue = deployed.address;
    abi = deployed.abi;
    source = new EvmChainSource({ chainId: DEV_CHAIN_ID, rpcUrl, venue });
  }, 60_000);

  interface Branch {
    readonly price: string;
    readonly quantity: string;
    readonly fillQuantity: string;
    readonly size: string;
    readonly side?: number;
    readonly takerSide?: number;
  }

  async function publishAll(branch: Branch): Promise<number> {
    const hash = await clients.walletClient.writeContract({
      address: venue,
      abi,
      functionName: 'publishAll',
      args: [
        {
          market: marketWord(MARKET),
          side: branch.side ?? 0,
          levelPrice: scaled(branch.price),
          levelQuantity: scaled(branch.quantity),
          maker: clients.deployer,
          taker: clients.deployer,
          fillPrice: scaled(branch.price),
          fillQuantity: scaled(branch.fillQuantity),
          takerSide: branch.takerSide ?? 0,
          account: clients.deployer,
          size: scaled(branch.size),
          entryPrice: scaled(branch.price),
        },
      ],
      account,
      chain: clients.walletClient.chain,
    });
    const receipt = await clients.publicClient.waitForTransactionReceipt({ hash });
    return Number(receipt.blockNumber);
  }

  function ladder(rows: readonly BookLevel[]): string[][] {
    return rows.map((l) => [formatAmount(l.price), formatAmount(l.quantity)]);
  }

  async function chainHeight(): Promise<number> {
    return Number(await clients.publicClient.getBlockNumber({ cacheTime: 0 }));
  }

  async function indexerOver(store: ProjectionStore, finalityDepth = 64): Promise<Indexer> {
    await mine(clients.publicClient, 1);
    return new Indexer({
      source,
      store,
      finalityDepth,
      batchSize: 500,
      startHeight: await chainHeight(),
      ingestEnabled: () => true,
    });
  }

  interface Harness {
    readonly label: string;
    store(): ProjectionStore;
    reset(): Promise<void>;
  }

  function runLiveReorgSuite(harness: Harness) {
    describe(`svc-indexer · live reorg · ${harness.label}`, () => {
      it('deletes every row an orphaned block wrote, and re-projects the winner', async () => {
        await harness.reset();
        const store = harness.store();
        const indexer = await indexerOver(store);

        await mine(clients.publicClient, 1);
        await indexer.sync();
        const forkPoint = (await store.head())!;

        const snap = await snapshot(clients.publicClient);

        const branchABlock = await publishAll({ price: '3000.5', quantity: '2.25', fillQuantity: '0.5', size: '0.5' });
        await mine(clients.publicClient, 2);
        await indexer.sync();

        const headA = (await store.head())!;
        expect(headA.height).toBeGreaterThan(forkPoint.height);
        expect(ladder((await store.book(MARKET, 10)).bids)).toEqual([['3000.5', '2.25']]);

        const fillsA = await store.recentFills(MARKET, 10);
        expect(fillsA).toHaveLength(1);
        expect(formatAmount(fillsA[0]!.quantity)).toBe('0.5');
        const orphanedBlockHash = fillsA[0]!.blockHash;
        expect(formatAmount((await store.position(MARKET, trader))!.size)).toBe('0.5');

        const bookA = await store.book(MARKET, 10);
        expect(bookA.asOfHeight).toBe(headA.height);
        expect(bookA.asOfHash).toBe(headA.hash);

        expect(await revertTo(clients.publicClient, snap)).toBe(true);
        await bumpNextTimestamp(clients.publicClient, 120);

        const branchBBlock = await publishAll({ price: '4000', quantity: '1', fillQuantity: '0.25', size: '-0.25', takerSide: 1 });
        await mine(clients.publicClient, 2);
        expect(branchBBlock).toBe(branchABlock);

        await indexer.sync();

        const bookB = await store.book(MARKET, 10);
        expect(ladder(bookB.bids)).toEqual([['4000', '1']]);

        const fillsB = await store.recentFills(MARKET, 10);
        expect(fillsB).toHaveLength(1);
        expect(formatAmount(fillsB[0]!.quantity)).toBe('0.25');
        expect(fillsB[0]!.takerSide).toBe('sell');
        expect(fillsB[0]!.blockHash).not.toBe(orphanedBlockHash);

        expect(formatAmount((await store.position(MARKET, trader))!.size)).toBe('-0.25');

        const accountTape = await store.fillsForAccount(trader, 10);
        expect(accountTape).toHaveLength(1);
        expect(accountTape[0]!.blockHash).not.toBe(orphanedBlockHash);

        const rewritten = await store.blockAt(branchABlock);
        expect(rewritten!.hash).not.toBe(orphanedBlockHash);
        expect(rewritten!.status).toBe('canonical');

        const finalHead = (await store.head())!;
        expect(finalHead.hash).toBe((await source.head())!.hash);
      }, 120_000);

      it('notices a fork that replaces the tip without extending it', async () => {
        await harness.reset();
        const store = harness.store();
        const indexer = await indexerOver(store);

        await mine(clients.publicClient, 1);
        await indexer.sync();

        const snap = await snapshot(clients.publicClient);
        await publishAll({ price: '111', quantity: '1', fillQuantity: '1', size: '1' });
        await indexer.sync();
        const headA = (await store.head())!;

        await revertTo(clients.publicClient, snap);
        await bumpNextTimestamp(clients.publicClient, 120);
        await publishAll({ price: '222', quantity: '2', fillQuantity: '2', size: '2' });

        expect(await chainHeight()).toBe(headA.height);

        const result = await indexer.sync();
        expect(result.reorgs).toBeGreaterThan(0);
        expect(result.blocksOrphaned).toBeGreaterThan(0);

        const headB = (await store.head())!;
        expect(headB.height).toBe(headA.height);
        expect(headB.hash).not.toBe(headA.hash);
        expect(ladder((await store.book(MARKET, 10)).bids)).toEqual([['222', '2']]);
      }, 120_000);

      it('re-indexes the same real blocks to a byte-identical read model', async () => {
        await harness.reset();
        const store = harness.store();
        const indexer = await indexerOver(store);

        await mine(clients.publicClient, 1);
        await indexer.sync();
        const from = (await store.head())!.height;

        await publishAll({ price: '1234.5', quantity: '3', fillQuantity: '1.5', size: '1.5' });
        await publishAll({ price: '1234.5', quantity: '0', fillQuantity: '0.25', size: '1.75', side: 1 });
        await indexer.sync();

        const snapshotOf = async () => ({
          head: (await store.head())!.hash,
          bids: ladder((await store.book(MARKET, 20)).bids),
          asks: ladder((await store.book(MARKET, 20)).asks),
          fills: (await store.recentFills(MARKET, 50)).map((f) => `${f.blockHash}:${f.logIndex}:${formatAmount(f.quantity)}`),
          position: formatAmount((await store.position(MARKET, trader))!.size),
        });

        const before = await snapshotOf();
        expect(before.fills).toHaveLength(2);

        const restarted = new Indexer({
          source,
          store,
          finalityDepth: 64,
          batchSize: 500,
          startHeight: from,
          ingestEnabled: () => true,
        });
        const result = await restarted.sync();
        expect(result.blocksApplied).toBe(0);
        expect(result.reorgs).toBe(0);
        expect(await snapshotOf()).toEqual(before);

        const head = (await store.head())!.height;
        for (let height = from; height <= head; height += 1) {
          const block = await source.blockAt(height);
          const outcome = await store.applyBlock(block!);
          expect(outcome.duplicate).toBe(true);
        }
        expect(await snapshotOf()).toEqual(before);
      }, 120_000);

      it('halts rather than guessing when the fork is deeper than retained history', async () => {
        await harness.reset();
        const store = harness.store();
        const indexer = await indexerOver(store, 1);

        await mine(clients.publicClient, 1);
        await indexer.sync();

        const snap = await snapshot(clients.publicClient);
        await publishAll({ price: '900', quantity: '1', fillQuantity: '1', size: '1' });
        await mine(clients.publicClient, 4);
        await indexer.sync();

        await revertTo(clients.publicClient, snap);
        await bumpNextTimestamp(clients.publicClient, 120);
        await publishAll({ price: '800', quantity: '1', fillQuantity: '1', size: '1' });
        await mine(clients.publicClient, 4);

        await expect(indexer.sync()).rejects.toBeInstanceOf(ReorgTooDeepError);
        expect(indexer.halted).not.toBeNull();
        expect(indexer.halted!.reason).toContain('Reorg deeper than retained history');

        const idle = await indexer.sync();
        expect(idle.idle).toBe('halted');
        expect(idle.blocksApplied).toBe(0);
      }, 120_000);

      it('states how stale it is, through the API a caller actually sees', async () => {
        await harness.reset();
        const store = harness.store();
        const finalityDepth = 2;
        const indexer = await indexerOver(store, finalityDepth);
        const router = createIndexerRouter({
          store,
          indexer,
          chainId: DEV_CHAIN_ID,
          finalityDepth,
          ingestEnabled: () => true,
          chainSource: 'evm',
          chainProbe: () => source.probe(),
        });
        const caller = router.createCaller({ requestId: 'live', region: 'DE', principal: null } as never);

        await publishAll({ price: '77', quantity: '1', fillQuantity: '1', size: '1' });
        await mine(clients.publicClient, finalityDepth);
        await indexer.sync();

        const current = await caller.status();
        expect(current.chainSource).toBe('evm');
        expect(current.chain).toMatchObject({ kind: 'evm', reachable: true, venueDeployed: true, observedChainId: DEV_CHAIN_ID });
        expect(current.behindBy).toBe(0);
        expect(current.lastError).toBeNull();
        expect(current.halted).toBeNull();

        // Fall behind on purpose. Nothing else about the response changes — which
        // is precisely why the cursor alone cannot be the staleness signal.
        await mine(clients.publicClient, 5);
        const behind = await caller.status();
        expect(behind.indexedHeight).toBe(current.indexedHeight);
        expect(behind.behindBy).toBe(5);
        expect(behind.chain!.chainHeight).toBe(behind.indexedHeight! + 5);

        const book = await caller.book({ market: MARKET, depth: 5 });
        expect(behind.finalizedHeight).toBe(behind.indexedHeight! - finalityDepth);
        expect(book.asOfHeight).toBe(behind.finalizedHeight);
      }, 120_000);

      it('records WHY a pass could not advance, instead of freezing quietly', async () => {
        await harness.reset();
        const store = harness.store();
        await mine(clients.publicClient, 1);

        const live = await indexerOver(store);
        await live.sync();
        expect(live.lastError).toBeNull();

        const dead = new Indexer({
          source: new EvmChainSource({ chainId: DEV_CHAIN_ID, rpcUrl: 'http://127.0.0.1:1', venue, requestTimeoutMs: 2_000 }),
          store,
          finalityDepth: 64,
          batchSize: 10,
          startHeight: 0,
          ingestEnabled: () => true,
        });
        await expect(dead.sync()).rejects.toMatchObject({ code: 'indexer.chain_unreachable' });
        expect(dead.lastError).toMatchObject({ code: 'indexer.chain_unreachable' });
        expect(dead.lastError!.message).toContain('127.0.0.1:1');

        await live.sync();
        expect(live.lastError).toBeNull();
      }, 120_000);
    });
  }

  runLiveReorgSuite({
    label: 'MemoryProjectionStore',
    store: () => memoryStore,
    reset: async () => {
      memoryStore = new MemoryProjectionStore(DEV_CHAIN_ID);
    },
  });
  let memoryStore = new MemoryProjectionStore(DEV_CHAIN_ID);

  describe('svc-indexer · live reorg · PostgresProjectionStore PG-hard', () => {
    let adminStop: () => Promise<void> = async () => undefined;
    let db!: TestDb;

    beforeAll(async () => {
      const migrationFiles = readdirSync(drizzleDir)
        .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
        .sort();
      if (migrationFiles.length === 0) throw new Error(`No migrations found in ${drizzleDir}`);

      const admin = await openH8aAdmin();
      adminStop = admin.stop;
      db = await createTestDb({
        service: 'indexer',
        url: admin.url,
        migrations: migrationFiles.map((f) => {
          const body = readFileSync(join(drizzleDir, f), 'utf8');
          return (schema: string) => rewriteSchemaSql(body, 'indexer', schema);
        }),
      });
    }, 120_000);

    afterAll(async () => {
      await db?.drop();
      await adminStop();
    });

    runLiveReorgSuite({
      label: 'PostgresProjectionStore',
      store: () => new PostgresProjectionStore(db.sql, DEV_CHAIN_ID),
      reset: async () => {
        await db.sql`TRUNCATE positions, fills, book_levels, blocks RESTART IDENTITY CASCADE`;
      },
    });
  });
}
