import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getAddress } from 'viem';
import { applyMigrations, assertTestDatabase, postgresAvailable } from '@intafaced/db';
import { createDb } from '@intafaced/db/drizzle';
import { embeddedWalletKey } from '@intafaced/contracts/protocol-embedded-wallet';
import { PostgresEmbeddedWalletStore, postgresSecondWallets } from './embedded.pg.js';
import { EMBEDDED_WALLET_MISMATCH, EmbeddedWalletRefusedError, keptAlone, type EmbeddedWalletRow } from './embedded.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced:intafaced@127.0.0.1:5432/intafaced_test';
const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
if (!(await postgresAvailable(URL))) throw new Error('postgres unavailable');
const db = createDb({ url: URL, schema: 'protocol', max: 8 }, {});
const sql: Sql = db.sql;
const PERSON = '77777777-7777-4777-8777-777777777777';
const OTHER = '88888888-8888-4888-8888-888888888888';
const RACER = (n: number) => `99999999-9999-4999-8999-${String(n).padStart(12, '0')}`;
const ROUNDS = 40;
const T0 = new Date('2026-11-09T09:00:00.000Z');
const row = (userId: string, walletId: string, address: string): EmbeddedWalletRow => ({
  userId,
  idempotencyKey: embeddedWalletKey(userId),
  provider: 'test',
  providerWalletId: walletId,
  address: getAddress(address),
  test: true,
  createdAt: T0,
});

describe('embedded wallet store (Postgres)', () => {
  const cleanup = async () => {
    await sql`DELETE FROM protocol.second_wallets WHERE user_id IN (${PERSON}, ${OTHER}) OR user_id LIKE '99999999-9999-4999-8999-%'`;
    await sql`DELETE FROM protocol.embedded_wallets WHERE user_id IN (${PERSON}, ${OTHER}) OR user_id LIKE '99999999-9999-4999-8999-%'`;
  };
  beforeAll(async () => {
    await assertTestDatabase(sql, 'svc-protocol embedded.pg.test');
    await applyMigrations(sql, { schema: 'protocol', dir: drizzle, log: () => undefined });
    await cleanup();
  });
  afterAll(async () => {
    await cleanup();
    await db.close();
  });

  it('two first presses at once: every call gets the row that won, one is created, none raises (#8906)', async () => {
    const store = new PostgresEmbeddedWalletStore(sql);
    for (let n = 0; n < ROUNDS; n++) {
      const person = RACER(n);
      const wallet = row(person, `testw_race_${n}`, `0x${(0xb000 + n).toString(16).padStart(40, '0')}`);
      const calls = await Promise.allSettled(Array.from({ length: 8 }, () => store.insert(wallet)));
      expect(calls.filter((c) => c.status === 'rejected')).toEqual([]);
      const results = calls.map((c) => (c as PromiseFulfilledResult<{ row: EmbeddedWalletRow; created: boolean }>).value);
      expect(results.filter((r) => r.created)).toHaveLength(1);
      for (const r of results) expect(r.row).toEqual(wallet);
      const [count] = await sql<Array<{ n: number }>>`SELECT count(*)::int AS n FROM protocol.embedded_wallets WHERE user_id = ${person}`;
      expect(count?.n).toBe(1);
    }
  });

  it('keeps which passkey opens a wallet, for its owner alone, and knows of none for one made before that', async () => {
    const store = new PostgresEmbeddedWalletStore(sql);
    const [theirs, before] = [
      { ...row(PERSON, 'sub-org/its-passkey', '0x00000000000000000000000000000000000000e1'), credentialId: 'Y3JlZA' },
      row(OTHER, 'sub-org/before', '0x00000000000000000000000000000000000000e2'),
    ];
    await store.insert(theirs);
    await store.insert(before);
    expect(await store.find(PERSON)).toEqual(theirs);
    // A second press with another passkey changes nothing: the wallet still opens with the first.
    expect((await store.insert({ ...theirs, credentialId: 'b3RoZXI' })).row).toEqual(theirs);
    expect(await store.find(OTHER)).toEqual(before);
    await cleanup();
  });

  // Catches: a lost passkey that still counts as a way in, and an account closed over a wallet that then opens only through us.
  it('keeps every way into a wallet, one at a time, and says which of them works without us', async () => {
    const store = new PostgresEmbeddedWalletStore(sql);
    const first = { credentialId: 'Y3JlZA', synced: false };
    const wallet = row(PERSON, 'sub-org/its-ways', '0x00000000000000000000000000000000000000e3');
    await store.insert({ ...wallet, credentialId: first.credentialId, passkeys: [first] });
    const at = (ms: number) => new Date(T0.getTime() + ms);
    const more = Array.from({ length: 6 }, (_, n) => ({ credentialId: `bW9yZQ${n}`, synced: true }));
    await Promise.all(more.map((one) => store.markBackedUp(PERSON, at(1), { with: 'passkey', ...one })));
    const many = await store.find(PERSON);
    expect(many?.passkeys?.map((one) => one.credentialId).sort()).toEqual([first, ...more].map((one) => one.credentialId).sort());

    expect(many && [many.backedUpAt, keptAlone(many)], 'a second passkey opens it only through this app').toEqual([at(1), null]);

    const mail = await store.markBackedUp(PERSON, at(2), { with: 'mail', on: true });
    expect(mail && keptAlone(mail)).toBeNull();
    const fresh = { credentialId: 'bmV3', synced: null };
    const back = await store.markBackedUp(PERSON, at(3), { with: 'new passkey', ...fresh });
    expect(back).toMatchObject({ credentialId: fresh.credentialId, passkeys: [fresh], mailBackAt: at(2) });
    const bare = await store.markBackedUp(PERSON, at(4), { with: 'mail', on: false });
    expect(bare?.backedUpAt ?? null, 'nothing is left beside that one passkey').toBeNull();
    const key = await store.markBackedUp(PERSON, at(4), { with: 'key' });
    expect(key && keptAlone(key)).toEqual(at(4));
    expect((await store.markBackedUp(PERSON, at(5), { with: 'mail', on: false }))?.backedUpAt).toEqual(at(4));
    expect(await store.markBackedUp(OTHER, at(5), { with: 'key' })).toBeNull();
    await cleanup();
  });

  // Catches: somebody who took their key out before we asked what it was, and can’t close their account any more.
  it('counts what they had before we asked as it did then, until a new passkey took all of it away', async () => {
    const store = new PostgresEmbeddedWalletStore(sql);
    await store.insert({ ...row(PERSON, 'sub-org/unsaid', '0x00000000000000000000000000000000000000e4'), credentialId: 'Y3JlZA' });
    const before = await store.markBackedUp(PERSON, T0);
    expect(before && [before.backedUpAt, keptAlone(before)]).toEqual([T0, T0]);
    const back = await store.markBackedUp(PERSON, T0, { with: 'new passkey', credentialId: 'bmV3', synced: true });
    expect(back && [back.backedUpAt ?? null, keptAlone(back)]).toEqual([null, null]);
    await cleanup();
  });

  it('keeps one second wallet for two presses at once, and never touches the first', async () => {
    const firsts = new PostgresEmbeddedWalletStore(sql),
      seconds = postgresSecondWallets(sql);
    const first: EmbeddedWalletRow = {
      ...row(PERSON, 'sub-org/wallet', '0x00000000000000000000000000000000000000f1'),
      provider: 'turnkey',
      test: false,
    };
    await firsts.insert(first);
    const second = row(PERSON, 'testw_second', '0x00000000000000000000000000000000000000f2');
    const made = await Promise.all(Array.from({ length: 8 }, () => seconds.insert(second)));
    expect(made.filter((one) => one.created)).toHaveLength(1);
    for (const one of made) expect(one.row).toEqual(second);
    expect(await firsts.find(PERSON)).toEqual(first);
    expect(await seconds.find(OTHER)).toBeNull();

    for (let n = 0; n < ROUNDS; n++) {
      const person = RACER(n);
      const wallet = row(person, `testw_second_race_${n}`, `0x${(0xc000 + n).toString(16).padStart(40, '0')}`);
      const calls = await Promise.allSettled(Array.from({ length: 8 }, () => seconds.insert(wallet)));
      expect(calls.filter((c) => c.status === 'rejected')).toEqual([]);
      const results = calls.map((c) => (c as PromiseFulfilledResult<{ row: EmbeddedWalletRow; created: boolean }>).value);
      expect(results.filter((r) => r.created)).toHaveLength(1);
      for (const r of results) expect(r.row).toEqual(wallet);
      const [count] = await sql<Array<{ n: number }>>`SELECT count(*)::int AS n FROM protocol.second_wallets WHERE user_id = ${person}`;
      expect(count?.n).toBe(1);
    }

    let clash: unknown;
    try {
      await seconds.insert(row(OTHER, second.providerWalletId, '0x00000000000000000000000000000000000000f3'));
    } catch (err) {
      clash = err;
    }
    expect(clash).toBeInstanceOf(EmbeddedWalletRefusedError);
    expect((clash as EmbeddedWalletRefusedError).code).toBe(EMBEDDED_WALLET_MISMATCH);
    expect(await seconds.find(OTHER)).toBeNull();
    await expect(seconds.insert({ ...first, userId: OTHER })).rejects.toThrow('only a TEST wallet');
  });
});
