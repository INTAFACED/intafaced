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
    const t0 = performance.now();
    const deployed = await deployDevVenue(clients);
    console.log(`MEASURE chain deploy ${performance.now() - t0}`);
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
    const t0 = performance.now();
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
    const t1 = performance.now();
    const receipt = await clients.publicClient.waitForTransactionReceipt({ hash });
    console.log(`MEASURE chain write ${t1 - t0} receipt ${performance.now() - t1}`);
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

  async function timedSync(indexer: Indexer): Promise<void> {
    const t = performance.now();
    await indexer.sync();
    console.log(`MEASURE chain sync ${performance.now() - t}`);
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
        await timedSync(indexer);
        const forkPoint = (await store.head())!;

        const snap = await snapshot(clients.publicClient);

        const branchABlock = await publishAll({ price: '3000.5', quantity: '2.25', fillQuantity: '0.5', size: '0.5' });
        await mine(clients.publicClient, 2);
        await timedSync(indexer);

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

        await timedSync(indexer);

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

      it('halts rather than guessing when the fork is deeper than retained history', async () => {
        await harness.reset();
        const store = harness.store();
        const indexer = await indexerOver(store, 1);

        await mine(clients.publicClient, 1);
        await timedSync(indexer);

        const snap = await snapshot(clients.publicClient);
        await publishAll({ price: '900', quantity: '1', fillQuantity: '1', size: '1' });
        await mine(clients.publicClient, 4);
        await timedSync(indexer);

        await revertTo(clients.publicClient, snap);
        await bumpNextTimestamp(clients.publicClient, 120);
        await publishAll({ price: '800', quantity: '1', fillQuantity: '1', size: '1' });
        await mine(clients.publicClient, 4);

        await expect(indexer.sync()).rejects.toBeInstanceOf(ReorgTooDeepError);
        expect(indexer.halted).not.toBeNull();
        expect(indexer.halted!.reason).toContain('Reorg deeper than retained history');

        const idle = await timedSync(indexer);
        expect(idle.idle).toBe('halted');
        expect(idle.blocksApplied).toBe(0);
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
      const t0 = performance.now();
      db = await createTestDb({
        service: 'indexer',
        url: admin.url,
        migrations: migrationFiles.map((f) => {
          const body = readFileSync(join(drizzleDir, f), 'utf8');
          return (schema: string) => rewriteSchemaSql(body, 'indexer', schema);
        }),
      });
      console.log(`MEASURE chain pg create ${performance.now() - t0}`);
    }, 120_000);

    afterAll(async () => {
      await db?.drop();
      await adminStop();
    });

    runLiveReorgSuite({
      label: 'PostgresProjectionStore',
      store: () => new PostgresProjectionStore(db.sql, DEV_CHAIN_ID),
      reset: async () => {
        const tr = performance.now();
        await db.sql`TRUNCATE positions, fills, book_levels, blocks RESTART IDENTITY CASCADE`;
        console.log(`MEASURE chain truncate ${performance.now() - tr}`);
      },
    });
  });
}
