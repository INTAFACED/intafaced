/**
 * Durable deposit address assignment journal.
 *
 * Proves against real Postgres:
 * - New assignments journal (chain_id, payment_id, asset_id, address, derivation_index, derivation_path).
 * - Restarts (including reverse request order) preserve original addresses even after collision resolution.
 * - Concurrent Postgres connections converge for the same payment and never assign one address to two payments.
 * - Process-only collision walks are never guessed from a hash: verified imports require source proof,
 *   unverifiable assignments remain unavailable while reserving their recorded address, and open payment identity
 *   is preserved on watch restore.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Address } from 'viem';
import { mnemonicToAccount } from 'viem/accounts';
import { parseAmount } from '@intafaced/ledger-client';
import { MemoryBroadcastStore } from './broadcast-store.js';
import { CryptoNativeAdapter } from './crypto-native.js';
import {
  DepositAddressCollisionError,
  DepositAddressImportError,
  DepositAddressUnavailableError,
  PostgresDepositAddressStore,
} from './deposit-address-store.js';
import { TestnetDepositAddresses, type DepositAddressSource, type DerivedDepositAddress } from './deposit-source.js';
import { parseEvmAssets } from './evm-assets.js';
import { EvmLiveChain } from './evm-chain.js';
import { TestnetSigner } from './evm-signer.js';
import { restoreOpenDepositWatches } from './watch-restore.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrationFiles = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort();
const migrations = migrationFiles.map((f) => readFileSync(join(drizzle, f), 'utf8'));
const depositDownSql = readFileSync(join(drizzle, '20261203055152_pay_crypto_deposit_addresses.down.sql'), 'utf8');

const H8A_IMAGE = 'postgres:16-alpine';
const MNEMONIC = 'test test test test test test test test test test test junk';
const HOT_KEY = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d' as const;
const CHAIN_ID = 31337;

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const container = await testPostgres(H8A_IMAGE)
    .withDatabase('intafaced_deposit_addr_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return {
    url: container.getConnectionUri(),
    stop: async () => {
      await container.stop();
    },
  };
}

/**
 * Deterministic source whose primary slot (offset 0) deliberately collides for every payment,
 * so collision resolution, restart ordering, and concurrency can be exercised deterministically.
 */
class CollidingIndexedSource implements DepositAddressSource {
  readonly kind = 'colliding-test';
  supportsChain(chainId: number): boolean {
    return chainId === CHAIN_ID;
  }
  deriveAddress(_paymentId: string, _assetId: string, collisionOffset = 0): DerivedDepositAddress {
    const index = BigInt(collisionOffset);
    const path = `m/44'/60'/0'/0/${collisionOffset}` as const;
    const address = mnemonicToAccount(MNEMONIC, { path }).address;
    return { address, index, path };
  }
  addressFor(paymentId: string, assetId: string): Address {
    return this.deriveAddress(paymentId, assetId, 0).address;
  }
  verifyAssignment(assignment: DerivedDepositAddress): boolean {
    const expectedPath = `m/44'/60'/0'/0/${assignment.index.toString()}` as const;
    if (assignment.path !== expectedPath) return false;
    const derived = mnemonicToAccount(MNEMONIC, { path: expectedPath }).address;
    return derived.toLowerCase() === assignment.address.toLowerCase();
  }
}

/** Minimal source with no indexed fallback — must refuse collisions rather than reuse an address. */
class NonIndexedCollidingSource implements DepositAddressSource {
  readonly kind = 'non-indexed-colliding';
  private readonly fixed = mnemonicToAccount(MNEMONIC, { path: "m/44'/60'/0'/0/99" }).address;
  supportsChain(chainId: number): boolean {
    return chainId === CHAIN_ID;
  }
  addressFor(): Address {
    return this.fixed;
  }
}

function makeChain(
  store: PostgresDepositAddressStore,
  deposits: DepositAddressSource = TestnetDepositAddresses.fromFixturePhrase(MNEMONIC),
) {
  return new EvmLiveChain({
    rpcUrl: 'http://127.0.0.1:9',
    chainId: CHAIN_ID,
    deposits,
    depositAddresses: store,
    signer: TestnetSigner.fromFixtureKey(HOT_KEY),
    assets: parseEvmAssets('ETH:native'),
    broadcasts: new MemoryBroadcastStore(),
    minConfirmations: 1,
  });
}

describe('PostgresDepositAddressStore — durable deposit address identity & recovery', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sqlA!: TestDatabase['sql'];
  let sqlB: ReturnType<typeof postgres> | undefined;

  beforeAll(async () => {
    const admin = await openAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'pay', url: admin.url, migrations });
    sqlA = db.sql;
    sqlB = postgres(db.url, {
      max: 4,
      connection: { search_path: 'pay,public', application_name: `${db.database}-b` },
      onnotice: () => undefined,
    });
  }, 120_000);

  beforeEach(async () => {
    await sqlA`TRUNCATE pay.crypto_deposit_addresses RESTART IDENTITY CASCADE`;
  });

  afterAll(async () => {
    await sqlB?.end({ timeout: 0 }).catch(() => undefined);
    await db?.drop();
    await adminStop();
  }, 30_000);

  it('journals original payment/asset/index identity and preserves colliding assignments across reversed-order restarts', async () => {
    const storeA = new PostgresDepositAddressStore(sqlA);
    const source = new CollidingIndexedSource();
    const first = makeChain(storeA, source);

    const addrA = await first.acceptanceAddress('pay-collide-a', 'ETH');
    const addrB = await first.acceptanceAddress('pay-collide-b', 'ETH');
    expect(addrA.toLowerCase()).not.toBe(addrB.toLowerCase());

    const recA = await storeA.get(CHAIN_ID, 'pay-collide-a', 'ETH');
    const recB = await storeA.get(CHAIN_ID, 'pay-collide-b', 'ETH');
    expect(recA).toMatchObject({
      status: 'assigned',
      origin: 'derived',
      address: addrA,
      derivationIndex: 0n,
      derivationPath: "m/44'/60'/0'/0/0",
    });
    expect(recB).toMatchObject({
      status: 'assigned',
      origin: 'derived',
      address: addrB,
      derivationIndex: 1n,
      derivationPath: "m/44'/60'/0'/0/1",
    });

    // Restart requesting B first, then A: both must retain their original journalled addresses.
    const restarted = makeChain(new PostgresDepositAddressStore(sqlB!), source);
    expect(await restarted.acceptanceAddress('pay-collide-b', 'ETH')).toBe(addrB);
    expect(await restarted.acceptanceAddress('pay-collide-a', 'ETH')).toBe(addrA);
  });

  it('serializes concurrent replicas on two connections for the same payment and for colliding payments', async () => {
    const source = new CollidingIndexedSource();
    const chainA = makeChain(new PostgresDepositAddressStore(sqlA), source);
    const chainB = makeChain(new PostgresDepositAddressStore(sqlB!), source);

    // Same payment concurrently across two replicas -> exact same address & single row.
    const [sameA, sameB] = await Promise.all([
      chainA.acceptanceAddress('pay-race-same', 'ETH'),
      chainB.acceptanceAddress('pay-race-same', 'ETH'),
    ]);
    expect(sameA).toBe(sameB);

    // Two distinct colliding payments concurrently across two replicas -> two distinct addresses, zero collisions.
    const [otherA, otherB] = await Promise.all([
      chainA.acceptanceAddress('pay-race-1', 'ETH'),
      chainB.acceptanceAddress('pay-race-2', 'ETH'),
    ]);
    expect(new Set([sameA.toLowerCase(), otherA.toLowerCase(), otherB.toLowerCase()]).size).toBe(3);

    const rows = await sqlA<Array<{ payment_id: string; address: string }>>`
      SELECT payment_id, address FROM pay.crypto_deposit_addresses ORDER BY derivation_index ASC
    `;
    expect(rows).toHaveLength(3);
  });

  it('refuses collision when source has no indexed fallback instead of handing one address to two payments', async () => {
    const source = new NonIndexedCollidingSource();
    const chainA = makeChain(new PostgresDepositAddressStore(sqlA), source);
    const chainB = makeChain(new PostgresDepositAddressStore(sqlB!), source);

    const firstAddr = await chainA.acceptanceAddress('pay-no-fallback-1', 'ETH');
    expect(firstAddr).toMatch(/^0x[0-9a-fA-F]{40}$/);
    await expect(chainB.acceptanceAddress('pay-no-fallback-2', 'ETH')).rejects.toThrow(DepositAddressCollisionError);
  });

  it('restores a pre-journal open payment whose rail_ref matches primary derivation and authorizes through CryptoNativeAdapter', async () => {
    const source = TestnetDepositAddresses.fromFixturePhrase(MNEMONIC);
    const store = new PostgresDepositAddressStore(sqlA);
    const chain = makeChain(store, source);

    const primary = source.deriveAddress('pay-prejournal-open', 'ETH', 0);
    expect(await store.get(CHAIN_ID, 'pay-prejournal-open', 'ETH')).toBeNull();

    const log = vi.fn();
    const restored = await restoreOpenDepositWatches(
      chain,
      async () => [{ paymentId: 'pay-prejournal-open', assetId: 'ETH', recordedAddress: primary.address }],
      log,
    );
    expect(restored).toBe(1);
    expect(log).not.toHaveBeenCalled();

    expect(await store.get(CHAIN_ID, 'pay-prejournal-open', 'ETH')).toEqual({
      status: 'assigned',
      origin: 'imported',
      chainId: CHAIN_ID,
      paymentId: 'pay-prejournal-open',
      assetId: 'ETH',
      address: primary.address,
      derivationIndex: primary.index,
      derivationPath: primary.path,
    });

    const txHash = `0x${'ef'.repeat(32)}` as const;
    Reflect.set(chain, 'public', {
      getBlockNumber: async () => 5n,
      getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({
        number: blockNumber,
        transactions:
          blockNumber === 1n
            ? [
                {
                  to: primary.address,
                  from: '0x0000000000000000000000000000000000000001',
                  value: 10n ** 18n,
                  hash: txHash,
                  transactionIndex: 0,
                },
              ]
            : [],
      }),
      getLogs: async () => [],
      getTransactionReceipt: async () => ({ status: 'success', transactionHash: txHash, blockNumber: 1n, logs: [] }),
    });

    const rail = new CryptoNativeAdapter({
      chain,
      secret: 'svc-pay-deposit-restore-authorize-secret-32chars',
      minConfirmations: 1,
      toleranceSeconds: 300,
    });
    const auth = await rail.authorize({
      paymentId: 'pay-prejournal-open',
      merchantId: 'm-1',
      amount: parseAmount('1'),
      assetId: 'ETH',
      method: 'crypto',
    });
    expect(auth).toMatchObject({ ok: true, status: 'authorized', railRef: primary.address });
  });

  it('marks only real mismatches unavailable without guessing, and authorizes after verified import', async () => {
    const source = TestnetDepositAddresses.fromFixturePhrase(MNEMONIC);
    const store = new PostgresDepositAddressStore(sqlA);
    const chain = makeChain(store, source);

    // Simulate a legacy open payment whose recorded address came from an old walk at index 42 (not the hash index).
    const legacyIndex = 42n;
    const legacyPath = "m/44'/60'/0'/0/42" as const;
    const legacyAddress = mnemonicToAccount(MNEMONIC, { path: legacyPath }).address;
    const hashDerivedAddress = source.addressFor('pay-legacy-open', 'ETH');
    expect(legacyAddress.toLowerCase()).not.toBe(hashDerivedAddress.toLowerCase());

    // Restore open watch with recordedAddress (payments.rail_ref): real mismatch marks unavailable without guessing index.
    const log = vi.fn();
    const restored = await restoreOpenDepositWatches(
      chain,
      async () => [{ paymentId: 'pay-legacy-open', assetId: 'ETH', recordedAddress: legacyAddress }],
      log,
    );
    expect(restored).toBe(1);
    expect(log).not.toHaveBeenCalled();

    // Journal records unavailable with NULL derivation_index / derivation_path and reserves legacyAddress.
    const stored = await store.get(CHAIN_ID, 'pay-legacy-open', 'ETH');
    expect(stored).toEqual({
      status: 'unavailable',
      origin: 'unverifiable',
      chainId: CHAIN_ID,
      paymentId: 'pay-legacy-open',
      assetId: 'ETH',
      address: legacyAddress,
      derivationIndex: null,
      derivationPath: null,
    });

    // Calling acceptanceAddress refuses instead of guessing from a hash.
    await expect(chain.acceptanceAddress('pay-legacy-open', 'ETH')).rejects.toThrow(DepositAddressUnavailableError);

    // Open payment watch is kept alive: an inbound transfer to legacyAddress is observed!
    const txHash = `0x${'cd'.repeat(32)}` as const;
    Reflect.set(chain, 'public', {
      getBlockNumber: async () => 3n,
      getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({
        number: blockNumber,
        transactions:
          blockNumber === 1n
            ? [
                {
                  to: legacyAddress,
                  from: '0x0000000000000000000000000000000000000001',
                  value: 10n ** 18n,
                  hash: txHash,
                  transactionIndex: 0,
                },
              ]
            : [],
      }),
      getLogs: async () => [],
      getTransactionReceipt: async () => ({ status: 'success', transactionHash: txHash, blockNumber: 1n, logs: [] }),
    });
    await chain.refresh();
    expect(await chain.inboundTransfer(legacyAddress)).toMatchObject({ assetId: 'ETH', txHash });

    // A new payment colliding with legacyAddress cannot steal it.
    const collidingSource: DepositAddressSource = {
      kind: 'steal-attempt',
      supportsChain: () => true,
      addressFor: () => legacyAddress,
    };
    const otherChain = makeChain(new PostgresDepositAddressStore(sqlB!), collidingSource);
    await expect(otherChain.acceptanceAddress('pay-new-other', 'ETH')).rejects.toThrow(DepositAddressCollisionError);

    // Unverified import (wrong index/address) refuses without mutating the unavailable row.
    await expect(
      chain.importVerifiedDepositAddress({
        paymentId: 'pay-legacy-open',
        assetId: 'ETH',
        address: legacyAddress,
        derivationIndex: 43n,
        derivationPath: "m/44'/60'/0'/0/43",
      }),
    ).rejects.toThrow(DepositAddressImportError);

    // Verified import upgrades the unavailable reservation to assigned (origin = 'imported') preserving address.
    const imported = await chain.importVerifiedDepositAddress({
      paymentId: 'pay-legacy-open',
      assetId: 'ETH',
      address: legacyAddress,
      derivationIndex: legacyIndex,
      derivationPath: legacyPath,
    });
    expect(imported).toMatchObject({
      status: 'assigned',
      origin: 'imported',
      address: legacyAddress,
      derivationIndex: legacyIndex,
      derivationPath: legacyPath,
    });

    // After verified import, CryptoNativeAdapter.authorize succeeds on the verified original address across restarts.
    const afterImport = makeChain(new PostgresDepositAddressStore(sqlB!), source);
    Reflect.set(afterImport, 'public', {
      getBlockNumber: async () => 5n,
      getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({
        number: blockNumber,
        transactions:
          blockNumber === 1n
            ? [
                {
                  to: legacyAddress,
                  from: '0x0000000000000000000000000000000000000001',
                  value: 10n ** 18n,
                  hash: txHash,
                  transactionIndex: 0,
                },
              ]
            : [],
      }),
      getLogs: async () => [],
      getTransactionReceipt: async () => ({ status: 'success', transactionHash: txHash, blockNumber: 1n, logs: [] }),
    });
    const rail = new CryptoNativeAdapter({
      chain: afterImport,
      secret: 'svc-pay-deposit-restore-authorize-secret-32chars',
      minConfirmations: 1,
      toleranceSeconds: 300,
    });
    const auth = await rail.authorize({
      paymentId: 'pay-legacy-open',
      merchantId: 'm-1',
      amount: parseAmount('1'),
      assetId: 'ETH',
      method: 'crypto',
    });
    expect(auth).toMatchObject({ ok: true, status: 'authorized', railRef: legacyAddress });

    // Immutability: assigned row cannot be deleted or modified, and populated downgrade refuses.
    await expect(sqlA`DELETE FROM pay.crypto_deposit_addresses WHERE payment_id = 'pay-legacy-open'`).rejects.toMatchObject({
      code: '23001',
    });
    await expect(sqlA.unsafe(depositDownSql)).rejects.toThrow(/history prevents downgrade/);
  });
});
