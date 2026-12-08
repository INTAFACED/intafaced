import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSqlScreeningCaseStore, screeningSubjectKey } from './store.js';

const drizzleDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

describe('screening case row', () => {
  let db: TestDatabase;

  beforeAll(async () => {
    db = await createTestDatabase({ service: 'pay', migrations });
  }, 60_000);

  afterAll(async () => {
    await db?.drop();
  }, 30_000);

  it('stores one unavailable case for a repeated payout key', async () => {
    const store = createSqlScreeningCaseStore(db.sql);
    const key = screeningSubjectKey('payout', ['11111111-1111-4111-8111-111111111111', '0']);
    const record = {
      subjectKind: 'payout' as const,
      subjectKey: key,
      status: 'unavailable' as const,
      factors: [{ code: 'no_result' }],
    };
    await store.save(record);
    await store.save(record);
    expect(await store.read('payout', key)).toEqual(record);
    const rows = await db.sql<Array<{ n: number }>>`SELECT count(*)::int AS n FROM pay.screening_cases`;
    expect(Number(rows[0]?.n)).toBe(1);
  });
});
