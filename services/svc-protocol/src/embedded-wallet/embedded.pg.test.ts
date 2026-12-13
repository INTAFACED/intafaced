import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getAddress } from 'viem';
import { assertTestDatabase, createDb, postgresAvailable } from '@intafaced/db';
import { embeddedWalletKey } from '@intafaced/contracts/protocol-embedded-wallet';
import { PostgresEmbeddedWalletStore } from './embedded.pg.js';
import type { EmbeddedWalletRow } from './embedded.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced:intafaced@127.0.0.1:5432/intafaced_test';
const here = dirname(fileURLToPath(import.meta.url));
const migrations = ['20261109084145_protocol_embedded_wallets.sql', '20261213031000_protocol_embedded_wallet_backed_up.sql'].map((name) =>
  join(here, '..', '..', 'drizzle', name),
);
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
  backedUpAt: null,
});

describe('embedded wallet store (Postgres)', () => {
  const cleanup = () =>
    sql`DELETE FROM protocol.embedded_wallets WHERE user_id IN (${PERSON}, ${OTHER}) OR user_id LIKE '99999999-9999-4999-8999-%'`;
  beforeAll(async () => {
    await assertTestDatabase(sql, 'svc-protocol embedded.pg.test');
    await sql`CREATE SCHEMA IF NOT EXISTS protocol`;
    for (const migration of migrations) await sql.unsafe(readFileSync(migration, 'utf8'));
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

  // Catches: the wallet backup time moving on each later backup, or a backup marked for a person with no wallet (#15392); only a real database shows the conditional update.
  it('marks the wallet backed up once, keeps the first time, and marks nothing for a person without one (#15392)', async () => {
    const store = new PostgresEmbeddedWalletStore(sql);
    await store.insert(row(PERSON, 'testw_backup', '0x00000000000000000000000000000000000000a1'));
    const first = new Date('2026-12-13T01:00:00.000Z');
    expect(await store.markBackedUp(PERSON, first)).toEqual(first);
    expect(await store.markBackedUp(PERSON, new Date('2026-12-14T01:00:00.000Z'))).toEqual(first);
    expect(await store.markBackedUp(OTHER, first)).toBeNull();
  });
});
