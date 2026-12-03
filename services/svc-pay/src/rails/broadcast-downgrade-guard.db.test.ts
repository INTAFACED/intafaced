/**
 * Locked downgrade protection for outbound crypto broadcast history.
 *
 * Proves against real Postgres:
 * - Populated `pay.crypto_broadcasts` (including `signed_raw` bytes) refuses both
 *   `0012_pay_crypto_broadcast_signed_raw.down.sql` and `0004_pay_crypto_broadcasts.down.sql`.
 * - Refusal through the actual `scripts/migrate.ts --down` runner leaves signed bytes,
 *   rows, and `pay.__migrations` tracking completely unchanged.
 * - Downgrade holds `ACCESS EXCLUSIVE` lock on `pay.crypto_broadcasts` through DDL and
 *   migration tracking (`pg_blocking_pids` blocks a concurrent writer until commit/rollback).
 * - Empty `pay.crypto_broadcasts` still reverses cleanly for CI reversibility proof.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import postgres from 'postgres';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const upThrough0012 = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql') && f <= '0012_pay_crypto_broadcast_signed_raw.sql')
  .sort();
const down0012Sql = readFileSync(join(drizzle, '0012_pay_crypto_broadcast_signed_raw.down.sql'), 'utf8');
const down0004Sql = readFileSync(join(drizzle, '0004_pay_crypto_broadcasts.down.sql'), 'utf8');

const H8A_IMAGE = 'postgres:16-alpine';

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const container = await testPostgres(H8A_IMAGE)
    .withDatabase('intafaced_broadcast_down_test')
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

async function runMigrate(url: string, down = false) {
  return new Promise<{ code: number | null; output: string }>((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', 'scripts/migrate.ts', ...(down ? ['--down'] : [])], {
      cwd: join(here, '..', '..'),
      env: { ...process.env, DATABASE_URL: url },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout?.on('data', (chunk) => (output += chunk));
    child.stderr?.on('data', (chunk) => (output += chunk));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, output }));
  });
}

describe('outbound broadcast history downgrade protection', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;

  beforeAll(async () => {
    const admin = await openAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({
      service: 'pay',
      url: admin.url,
      migrations: upThrough0012.map((f) => readFileSync(join(drizzle, f), 'utf8')),
    });
    await db.sql`CREATE TABLE pay.__migrations(name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`;
    for (const f of upThrough0012) {
      await db.sql`INSERT INTO pay.__migrations(name) VALUES (${f})`;
    }
  }, 120_000);

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  it('refuses populated downgrade through the real migration runner and leaves bytes and tracking unchanged', async () => {
    const sql = db!.sql;
    const rawSigned = '0x02f870827a6980843b9aca00843b9aca00825208940000000000000000000000000000000000000001872386f26fc1000080c0';
    await sql`
      INSERT INTO pay.crypto_broadcasts (idempotency_key, tx_hash, signed_raw)
      VALUES ('payout:down-guard:1', '__pending__', ${rawSigned})
    `;

    const beforeTracking = await sql<Array<{ name: string }>>`SELECT name FROM pay.__migrations ORDER BY name`;
    const down = await runMigrate(db!.url, true);
    expect(down.code).not.toBe(0);
    expect(down.output).toContain('pay.crypto_broadcasts signed_raw history prevents downgrade');

    // Tracking and signed bytes remain completely unchanged.
    const afterTracking = await sql<Array<{ name: string }>>`SELECT name FROM pay.__migrations ORDER BY name`;
    expect(afterTracking).toEqual(beforeTracking);

    const rows = await sql<Array<{ idempotency_key: string; tx_hash: string; signed_raw: string | null }>>`
      SELECT idempotency_key, tx_hash, signed_raw FROM pay.crypto_broadcasts
    `;
    expect(rows).toEqual([{ idempotency_key: 'payout:down-guard:1', tx_hash: '__pending__', signed_raw: rawSigned }]);

    // Direct 0004 down also refuses while populated and leaves rows intact.
    await expect(sql.unsafe(down0004Sql)).rejects.toThrow(/pay\.crypto_broadcasts history prevents downgrade/);
    const stillPresent = await sql<Array<{ idempotency_key: string; signed_raw: string | null }>>`
      SELECT idempotency_key, signed_raw FROM pay.crypto_broadcasts
    `;
    expect(stillPresent).toEqual([{ idempotency_key: 'payout:down-guard:1', signed_raw: rawSigned }]);
  }, 30_000);

  it('holds ACCESS EXCLUSIVE lock through DDL and migration tracking, blocking concurrent writers until commit', async () => {
    const sql = db!.sql;
    await sql`TRUNCATE pay.crypto_broadcasts`;

    const one = postgres(db!.url, { max: 1, onnotice: () => undefined });
    const two = postgres(db!.url, { max: 1, onnotice: () => undefined });
    try {
      const [backend] = await two<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`;
      await one`BEGIN`;
      // Execute 0012 down DDL + tracking delete inside one transaction; lock must stay held until COMMIT.
      await one.unsafe(down0012Sql);
      await one`DELETE FROM pay.__migrations WHERE name = '0012_pay_crypto_broadcast_signed_raw.sql'`;

      const competing = two`
        INSERT INTO pay.crypto_broadcasts (idempotency_key, tx_hash)
        VALUES ('payout:during-down:1', '0xabc')
      `.then(
        () => ({ ok: true as const }),
        (error: unknown) => ({ ok: false as const, error }),
      );

      let blocked = false;
      for (let i = 0; i < 200; i++) {
        const [state] = await sql<Array<{ count: number }>>`SELECT cardinality(pg_blocking_pids(${backend!.pid})) AS count`;
        if (Number(state?.count) > 0) {
          blocked = true;
          break;
        }
        await sql`SELECT pg_sleep(0.01)`;
      }
      expect(blocked).toBe(true);

      // Roll back so the table/column remains clean and verify the competing write unblocks afterwards.
      await one`ROLLBACK`;
      const result = await competing;
      expect(result.ok).toBe(true);
    } finally {
      await one.end({ timeout: 0 }).catch(() => undefined);
      await two.end({ timeout: 0 }).catch(() => undefined);
    }

    // Empty table reverses both 0012 and 0004 cleanly.
    await sql`TRUNCATE pay.crypto_broadcasts`;
    await sql.begin(async (tx) => {
      await tx.unsafe(down0012Sql);
      await tx.unsafe(down0004Sql);
    });
    const [reg] = await sql<Array<{ name: string | null }>>`SELECT to_regclass('pay.crypto_broadcasts')::text AS name`;
    expect(reg!.name).toBeNull();
  }, 30_000);
});
