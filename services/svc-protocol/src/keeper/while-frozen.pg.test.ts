import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { getAddress, type Address } from 'viem';
import { applyMigrations, assertTestDatabase, postgresAvailable } from '@intafaced/db';
import { createDb } from '@intafaced/db/drizzle';
import { PostgresEmbeddedWalletStore, postgresSecondWallets } from '../embedded-wallet/embedded.pg.js';
import { PostgresVenueConnectionStore } from '../venue-wallet/connection.pg.js';
import { postgresOwnAccounts } from './own-account.js';
import { postgresFollowStore } from './warnings.pg.js';
import { postgresIsMade, postgresPeopleOf } from './while-frozen.pg.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced:intafaced@127.0.0.1:5432/intafaced_test';
const drizzle = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
if (!(await postgresAvailable(URL))) throw new Error('postgres unavailable');
const db = createDb({ url: URL, schema: 'protocol', max: 2 }, {});
const [ANNA, BEN, CLEO, DORA] = ['a1', 'b2', 'c3', 'd4'].map((one) => `78787878-7878-4787-8787-7878787878${one}`) as [
  string,
  string,
  string,
  string,
];
const CHAIN = 84_532;
const at = (n: number): Address => getAddress(`0x${n.toString(16).padStart(40, 'c')}`);
const people = postgresPeopleOf(db.sql);
const of = async (signer: Address, account: { at: Address; owner: Address } | null = null, chainId = CHAIN) =>
  (await people({ chainId, signer, account })).toSorted();
const cleanup = async () => {
  const all = [ANNA, BEN, CLEO, DORA];
  await db.sql`DELETE FROM protocol.embedded_wallets WHERE user_id = ANY (${all})`;
  await db.sql`DELETE FROM protocol.second_wallets WHERE user_id::text = ANY (${all})`;
  await db.sql`DELETE FROM protocol.venue_wallet_connections WHERE user_id = ANY (${all})`;
  await db.sql`DELETE FROM protocol.venue_wallet_nonces WHERE user_id = ANY (${all})`;
  await db.sql`DELETE FROM protocol.followed_accounts WHERE user_id::text = ANY (${all})`;
};
beforeAll(async () => {
  await assertTestDatabase(db.sql, 'svc-protocol while-frozen.pg.test');
  await applyMigrations(db.sql, { schema: 'protocol', dir: drizzle, log: () => undefined });
  await cleanup();
});
afterAll(async () => {
  await cleanup();
  await db.close();
});

// Catches: a stolen key whose owner froze everything, handed in from an account that nobody froze, because nobody knew whose key it is.
it('knows whose wallet a key is, whichever way they have it', async () => {
  const now = new Date();
  const wallet = (userId: string, n: number) => ({
    userId,
    idempotencyKey: `wallet:embedded:${userId}`,
    provider: 'test' as const,
    providerWalletId: `testw_freeze_${n}`,
    address: at(n),
    test: true,
    createdAt: now,
  });
  await new PostgresEmbeddedWalletStore(db.sql).insert(wallet(ANNA, 1));
  await postgresSecondWallets(db.sql).insert(wallet(BEN, 2));
  // Only these two did the app make. The next one somebody brings.
  const isMade = postgresIsMade(db.sql);
  expect([await isMade(at(1)), await isMade(at(2)), await isMade(at(3))]).toEqual([true, true, false]);
  const connected = new PostgresVenueConnectionStore(db.sql);
  for (const [userId, nonce] of [
    [CLEO, 'freeze-1'],
    [ANNA, 'freeze-2'],
  ] as const)
    await connected.open({ userId, chainId: 1, address: at(3), nonce, connectedAt: now, expiresAt: new Date(now.getTime() + 1_000) });
  expect([await of(at(1)), await of(at(2)), await of(at(3)), await of(at(4))]).toEqual([[ANNA], [BEN], [ANNA, CLEO], []]);
  await connected.revoke(CLEO, 1, at(3), now);
  expect(await of(at(3))).toEqual([ANNA]);
});

// Catches: somebody who shows a stolen everyday key, freezes an account of their own, and keeps the owner from their money with it.
it('knows the owner of an account by the key that owns it now, and nobody by another key of it', async () => {
  const store = postgresFollowStore(db.sql);
  const follow = (userId: string, key: Address | null) =>
    store.add({ userId, chainId: CHAIN, account: at(50), seenBlock: 1n, sinceBlock: 1n, key }, 9);
  await follow(ANNA, at(51));
  await follow(BEN, at(52));
  await follow(DORA, null);
  expect(await of(at(4), { at: at(50), owner: at(51) })).toEqual([ANNA]);
  expect(await of(at(4), { at: at(50), owner: at(53) })).toEqual([]);
  expect(await of(at(4), { at: at(50), owner: at(51) }, 1)).toEqual([]);
  expect(await of(at(4), { at: at(60), owner: at(51) })).toEqual([]);
});

// Catches: what somebody takes out of their own protected account, taken for a payment by somebody else.
it('knows whose an account itself is once they showed its key, and not by who follows it', async () => {
  const store = postgresFollowStore(db.sql);
  for (const userId of [ANNA, BEN])
    await store.add({ userId, chainId: CHAIN, account: at(70), seenBlock: 1n, sinceBlock: 1n, key: null }, 9);
  expect(await of(at(70))).toEqual([]);
  await postgresOwnAccounts(db.sql).note({ userId: ANNA, chainId: CHAIN, account: at(70) }, at(71));
  expect(await of(at(70))).toEqual([ANNA]);
  expect(await of(at(70), null, 1)).toEqual([]);
});
