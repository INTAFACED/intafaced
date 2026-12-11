import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Abi, Address } from 'viem';
import { formatAmount } from '@intafaced/ledger-client/money';
import { createTestDb, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { EvmChainSource } from './source.js';
import { Indexer } from '../../indexer.js';
import { MemoryProjectionStore } from '../../projection/memory-store.js';
import { PostgresProjectionStore } from '../../projection/postgres-store.js';
import type { BookLevel, ProjectionStore } from '../../projection/store.js';
import { createIndexerRouter } from '../../router.js';
import { DEV_CHAIN_ID, deployDevVenue, devChainClients, devChainReachable, devChainRequired, marketWord, mine, reorgRpcUrl, scaled, type DevChainClients } from '../../../scripts/dev-venue.js';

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
