import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertTestDatabase, postgresAvailable } from '@intafaced/db';
import { SqlSecurityCheckBook } from './book.js';
import { shownProtections } from './page.js';

/**
 * The Security page's check readings on the real table. The readings are append-only, so each run writes at its
 * own instants and keeps what it wrote.
 */

const URL = process.env.TEST_DATABASE_URL_NOTIFY ?? process.env.TEST_DATABASE_URL;
const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
const FOUNDER = '5ecur1ty-p4ge-1111-4111-8111-111111111111';
const available = URL ? await postgresAvailable(URL) : false;
const client: Sql | null = URL && available ? postgres(URL, { max: 2, onnotice: () => undefined }) : null;

beforeAll(async () => {
  if (!client) return;
  const name = await client<{ db: string }[]>`SELECT current_database() AS db`;
  if (name[0]?.db !== 'test') await assertTestDatabase(client, 'svc-notify security-page book.pg.test');
  for (const file of readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
    .sort()) {
    await client.unsafe(readFileSync(join(migrationsDir, file), 'utf8')).catch(() => undefined);
  }
});

afterAll(async () => {
  await client?.end({ timeout: 1 }).catch(() => undefined);
});

describe.skipIf(!URL || !available)('Security page check readings on the shared test database', () => {
  it('keeps one row per instant, refuses a different result there, answers the newest, and stays append-only', async () => {
    const book = new SqlSecurityCheckBook(client!);
    // Instants in the near past, unique to this run, so a rerun on the same database writes new rows.
    const now = new Date();
    const earlier = new Date(now.getTime() - 120_000);
    const later = new Date(now.getTime() - 60_000);
    const source = `TEST pg run ${now.toISOString()}`;

    await book.record({ check: 'tls-inbound', observedAt: earlier, result: 'pass', source }, FOUNDER, now);
    await expect(book.record({ check: 'tls-inbound', observedAt: earlier, result: 'pass', source }, FOUNDER, now)).resolves.toMatchObject({
      result: 'pass',
    });
    await expect(book.record({ check: 'tls-inbound', observedAt: earlier, result: 'fail', source }, FOUNDER, now)).rejects.toMatchObject({
      code: 'notify.security_reading_conflict',
    });
    const counted = await client!<{ n: number }[]>`
      SELECT count(*)::int AS n FROM notify.security_check_readings WHERE check_id = 'tls-inbound' AND observed_at = ${earlier}
    `;
    expect(counted[0]?.n).toBe(1);

    await book.record({ check: 'tls-inbound', observedAt: later, result: 'fail', source }, FOUNDER, now);
    const newest = (await book.latest()).find((r) => r.check === 'tls-inbound');
    expect(newest).toMatchObject({ result: 'fail', source });
    expect(newest?.observedAt.toISOString()).toBe(later.toISOString());
    expect(shownProtections(await book.latest(), now).protections.map((p) => p.id)).not.toContain('tls-inbound');

    await expect(client!`UPDATE notify.security_check_readings SET result = 'pass' WHERE observed_at = ${later}`).rejects.toThrow(
      /append-only/,
    );
    await expect(client!`DELETE FROM notify.security_check_readings WHERE observed_at = ${later}`).rejects.toThrow(/append-only/);
  });

  it('refuses a check id outside the shape, whatever the service sends', async () => {
    await expect(
      client!`INSERT INTO notify.security_check_readings (check_id, observed_at, result, source, recorded_by, recorded_at)
              VALUES ('Not A Check', now(), 'pass', 'x', ${FOUNDER}, now())`,
    ).rejects.toThrow();
    await expect(
      client!`INSERT INTO notify.security_check_readings (check_id, observed_at, result, source, recorded_by, recorded_at)
              VALUES ('tls-inbound', now(), 'green', 'x', ${FOUNDER}, now())`,
    ).rejects.toThrow();
  });
});
