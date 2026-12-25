import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getAddress } from 'viem';
import { applyMigrations, assertTestDatabase, postgresAvailable } from '@intafaced/db';
import { createDb } from '@intafaced/db/drizzle';
import { embeddedWalletKey } from '@intafaced/contracts/protocol-embedded-wallet';
import { PostgresEmbeddedWalletStore } from '../embedded-wallet/embedded.pg.js';
import {
  VENUE_CONNECTION_EXPIRED,
  VENUE_CONNECTION_NONE,
  VenueConnectionRefusedError,
  WALLET_SANCTIONED,
  WALLET_SANCTIONS_UNSET,
  checkVenueWalletLive,
  walletSanctionsFromSetting,
  type VenueConnectionDeps,
  type WalletSanctionsList,
} from './connection.js';
import { PostgresVenueConnectionStore } from './connection.pg.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced:intafaced@127.0.0.1:5432/intafaced_test';
const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
if (!(await postgresAvailable(URL))) throw new Error('postgres unavailable');
const db = createDb({ url: URL, schema: 'protocol', max: 8 }, {});
const sql: Sql = db.sql;

const CHAIN_ID = 84532;
const OTHER_CHAIN_ID = 421614;
const ALICE = '55555555-5555-4555-8555-555555555555';
const BOB = '44444444-4444-4444-8444-444444444444';
const EXTERNAL = getAddress('0xa1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1');
const EMBEDDED = getAddress('0xb2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2');
const LISTED = getAddress('0xc3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3');
const UNKNOWN = getAddress('0xd4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4');
const T0 = new Date('2026-11-10T10:00:00.000Z');
const EXPIRES = new Date('2026-11-10T11:00:00.000Z');

async function refusal(work: () => unknown): Promise<string> {
  try {
    await work();
  } catch (err) {
    if (err instanceof VenueConnectionRefusedError) return err.code;
    throw err;
  }
  throw new Error('expected a refusal');
}

describe('venue wallet connection single-SQL lookup (Postgres)', () => {
  const cleanup = async () => {
    await sql`DELETE FROM protocol.venue_wallet_connections WHERE user_id IN (${ALICE}, ${BOB})`;
    await sql`DELETE FROM protocol.venue_wallet_nonces WHERE user_id IN (${ALICE}, ${BOB})`;
    await sql`DELETE FROM protocol.embedded_wallets WHERE user_id IN (${ALICE}, ${BOB})`;
  };

  beforeAll(async () => {
    await assertTestDatabase(sql, 'svc-protocol connection.pg.test');
    await applyMigrations(sql, { schema: 'protocol', dir: drizzle, log: () => undefined });
    await cleanup();
  });

  afterAll(async () => {
    await cleanup();
    await db.close();
  });

  it('resolves external connection and embedded wallet in 1 single SQL query and preserves precedence, expiry, revocation, and sanctions', async () => {
    let queryCount = 0;
    const countedSql = new Proxy(sql, {
      apply(target, thisArg, args) {
        queryCount++;
        return Reflect.apply(target, thisArg, args);
      },
    }) as Sql;

    const store = new PostgresVenueConnectionStore(countedSql);
    const embedded = new PostgresEmbeddedWalletStore(countedSql);
    let sanctions: WalletSanctionsList | null = walletSanctionsFromSetting(LISTED, 'test');
    let chainId = CHAIN_ID;
    const deps: VenueConnectionDeps & { embedded: PostgresEmbeddedWalletStore } = {
      chainId: () => chainId,
      store,
      session: () => null,
      ttlSeconds: () => 3600,
      sanctions: () => sanctions,
      embedded,
    };

    await store.open({
      userId: ALICE,
      chainId: CHAIN_ID,
      address: EXTERNAL,
      nonce: 'pg-nonce-ext-1',
      connectedAt: T0,
      expiresAt: EXPIRES,
    });
    await embedded.insert({
      userId: ALICE,
      idempotencyKey: embeddedWalletKey(ALICE),
      provider: 'turnkey',
      providerWalletId: 'pg-wallet-alice-1',
      address: EMBEDDED,
      test: false,
      createdAt: T0,
    });

    // External live connection resolves in 1 SQL query with checksum normalization and ISO expiresAt.
    queryCount = 0;
    expect(await checkVenueWalletLive(deps, { userId: ALICE, address: EXTERNAL.toLowerCase() }, T0)).toEqual({
      address: EXTERNAL,
      live: true,
      expiresAt: EXPIRES.toISOString(),
    });
    expect(queryCount).toBe(1);

    // Embedded wallet resolves in 1 SQL query with checksum normalization and expiresAt: null.
    queryCount = 0;
    expect(await checkVenueWalletLive(deps, { userId: ALICE, address: EMBEDDED.toLowerCase() }, T0)).toEqual({
      address: EMBEDDED,
      live: true,
      expiresAt: null,
    });
    expect(queryCount).toBe(1);

    // Wrong user, unknown address, and wrong chainId refuse in 1 SQL query.
    queryCount = 0;
    expect(await refusal(() => checkVenueWalletLive(deps, { userId: BOB, address: EMBEDDED }, T0))).toBe(VENUE_CONNECTION_NONE);
    expect(queryCount).toBe(1);

    queryCount = 0;
    expect(await refusal(() => checkVenueWalletLive(deps, { userId: ALICE, address: UNKNOWN }, T0))).toBe(VENUE_CONNECTION_NONE);
    expect(queryCount).toBe(1);

    chainId = OTHER_CHAIN_ID;
    queryCount = 0;
    expect(await refusal(() => checkVenueWalletLive(deps, { userId: ALICE, address: EXTERNAL }, T0))).toBe(VENUE_CONNECTION_NONE);
    expect(queryCount).toBe(1);
    chainId = CHAIN_ID;

    // Without embedded store wired, embedded wallet is NOT admitted (1 SQL query).
    queryCount = 0;
    const { embedded: _ignored, ...withoutEmbedded } = deps;
    expect(await refusal(() => checkVenueWalletLive(withoutEmbedded, { userId: ALICE, address: EMBEDDED }, T0))).toBe(
      VENUE_CONNECTION_NONE,
    );
    expect(queryCount).toBe(1);

    // Embedded wallet that has an explicit connection row obeys that row's expiry and revocation (never falls back to embedded_wallets).
    await store.open({
      userId: ALICE,
      chainId: CHAIN_ID,
      address: EMBEDDED,
      nonce: 'pg-nonce-emb-1',
      connectedAt: T0,
      expiresAt: EXPIRES,
    });
    queryCount = 0;
    expect(await checkVenueWalletLive(deps, { userId: ALICE, address: EMBEDDED }, T0)).toEqual({
      address: EMBEDDED,
      live: true,
      expiresAt: EXPIRES.toISOString(),
    });
    expect(queryCount).toBe(1);

    queryCount = 0;
    expect(await refusal(() => checkVenueWalletLive(deps, { userId: ALICE, address: EMBEDDED }, EXPIRES))).toBe(VENUE_CONNECTION_EXPIRED);
    expect(queryCount).toBe(1);

    await store.revoke(ALICE, CHAIN_ID, EMBEDDED, T0);
    queryCount = 0;
    expect(await refusal(() => checkVenueWalletLive(deps, { userId: ALICE, address: EMBEDDED }, T0))).toBe(VENUE_CONNECTION_NONE);
    expect(queryCount).toBe(1);

    // Sanctions fail closed before querying Postgres (0 SQL queries).
    queryCount = 0;
    expect(await refusal(() => checkVenueWalletLive(deps, { userId: ALICE, address: LISTED }, T0))).toBe(WALLET_SANCTIONED);
    expect(queryCount).toBe(0);

    sanctions = null;
    queryCount = 0;
    expect(await refusal(() => checkVenueWalletLive(deps, { userId: ALICE, address: EXTERNAL }, T0))).toBe(WALLET_SANCTIONS_UNSET);
    expect(queryCount).toBe(0);
  });
});
