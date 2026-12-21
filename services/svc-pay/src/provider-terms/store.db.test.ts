import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import type { ProviderTerms } from '@intafaced/contracts/pay-provider-terms-procedures';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ProviderTermsError } from './errors.js';
import { PostgresProviderTermsStore } from './store.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('intafaced_provider_terms_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

const SIGNED: ProviderTerms = {
  providerId: 'test-acquirer',
  fees: [
    { assetCode: 'USD', decimals: 2, percent: '2.90', fixed: '0.30' },
    { assetCode: 'JPY', decimals: 0, percent: '3.6', fixed: '40' },
  ],
  rounding: 'half_even',
  reserve: { kind: 'rolling', percent: '7.50', holdDays: 120, basis: 'net' },
};

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    if (err instanceof ProviderTermsError) return err.code;
    const pg = err as { code?: string };
    if (typeof pg.code === 'string') return `pg:${pg.code}`;
    throw err;
  }
  throw new Error('expected the call to be refused');
}

describe('PostgresProviderTermsStore', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db!: TestDatabase;
  let store!: PostgresProviderTermsStore;

  beforeAll(async () => {
    const admin = await openAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'pay', url: admin.url, migrations });
    store = new PostgresProviderTermsStore(db.sql);
  });

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  });

  beforeEach(async () => {
    await db.sql`TRUNCATE pay.provider_terms_events, pay.provider_fee_lines, pay.provider_terms`;
  });

  // Catches: Postgres numeric text ("2.9000", "0.300000000000000000") leaking into the terms, which makes every
  // re-save look changed and every fee line compare unequal, or a blank or "none" reserve read back as something else;
  // the column types are right, so only a round trip through Postgres shows it.
  it('reads back exactly what was recorded: canonical figures, lines sorted by asset, blanks and "none" kept apart', async () => {
    const saved = await store.save({ terms: SIGNED, expectedVersion: null, actorId: 'founder-a', reason: 'TEST signed' });
    expect(saved).toMatchObject({
      providerId: 'test-acquirer',
      fees: [
        { assetCode: 'JPY', decimals: 0, percent: '3.6', fixed: '40' },
        { assetCode: 'USD', decimals: 2, percent: '2.9', fixed: '0.3' },
      ],
      rounding: 'half_even',
      reserve: { kind: 'rolling', percent: '7.5', holdDays: 120, basis: 'net' },
      version: 1,
      updatedBy: 'founder-a',
    });
    expect(await store.get('test-acquirer')).toEqual(saved);
    expect(await code(store.save({ terms: SIGNED, expectedVersion: 1, actorId: 'founder-a', reason: 'TEST same' }))).toBe(
      'pay.provider_terms_unchanged',
    );
    await store.save({
      terms: { providerId: 'test-blank', fees: null, rounding: null, reserve: null },
      expectedVersion: null,
      actorId: 'founder-a',
      reason: 'TEST named only',
    });
    await store.save({
      terms: { ...SIGNED, providerId: 'test-none', reserve: { kind: 'none' } },
      expectedVersion: null,
      actorId: 'founder-a',
      reason: 'TEST none',
    });
    const [, blank, none] = await store.list();
    expect(blank).toMatchObject({ providerId: 'test-blank', fees: null, rounding: null, reserve: null });
    expect(none).toMatchObject({ providerId: 'test-none', reserve: { kind: 'none' } });
  });

  // Catches: an edit that rewrites the old version's fee lines or shows them as current, or an event that loses the
  // before; a settlement checked against an earlier version must still find the terms it was priced on.
  it('an edit writes the new version’s lines and keeps the old ones; history holds before and after', async () => {
    await store.save({ terms: SIGNED, expectedVersion: null, actorId: 'founder-a', reason: 'TEST signed' });
    const edited = await store.save({
      terms: { ...SIGNED, fees: null, rounding: 'down' },
      expectedVersion: 1,
      actorId: 'founder-b',
      reason: 'TEST schedule withdrawn',
    });
    expect(edited).toMatchObject({ fees: null, rounding: 'down', version: 2, updatedBy: 'founder-b' });
    const [lines] = await db.sql`SELECT count(*)::text AS n FROM pay.provider_fee_lines WHERE version = 1`;
    expect(lines?.n).toBe('2');
    const history = await store.history('test-acquirer', 10);
    expect(history.map((e) => [e.version, e.actorId, e.reason, e.before?.fees?.length ?? null, e.after.fees])).toEqual([
      [2, 'founder-b', 'TEST schedule withdrawn', 2, null],
      [1, 'founder-a', 'TEST signed', null, expect.any(Array)],
    ]);
  });

  // Catches: two founders both landing a change on the same version (a lost update to a contract term) or two creates
  // both succeeding; only real concurrent transactions on Postgres exercise the row lock and ON CONFLICT path.
  it('two founders racing on the same version: one change lands, the other is refused', async () => {
    const created = await Promise.allSettled(
      ['founder-a', 'founder-b'].map((actorId) =>
        store.save({ terms: SIGNED, expectedVersion: null, actorId, reason: 'TEST create race' }),
      ),
    );
    expect(created.filter((c) => c.status === 'fulfilled')).toHaveLength(1);
    const lostCreate = created.find((c) => c.status === 'rejected');
    expect(lostCreate?.status === 'rejected' && (lostCreate.reason as ProviderTermsError).code).toBe('pay.provider_terms_exists');
    const edits = await Promise.allSettled(
      (['up', 'down'] as const).map((rounding) =>
        store.save({ terms: { ...SIGNED, rounding }, expectedVersion: 1, actorId: 'founder-a', reason: 'TEST edit race' }),
      ),
    );
    expect(edits.filter((e) => e.status === 'fulfilled')).toHaveLength(1);
    const lostEdit = edits.find((e) => e.status === 'rejected');
    expect(lostEdit?.status === 'rejected' && (lostEdit.reason as ProviderTermsError).code).toBe('pay.provider_terms_version_conflict');
    const [events] = await db.sql`SELECT count(*)::text AS n FROM pay.provider_terms_events`;
    expect(events?.n).toBe('2');
    expect((await store.get('test-acquirer'))?.version).toBe(2);
  });

  // Catches: a migration that lets history be rewritten, a provider deleted, a version skipped, a fixed fee finer than
  // its minor unit or a half-recorded reserve; only the database's own triggers and checks can refuse a write that
  // bypasses the service.
  it('the database itself keeps history append-only, rows undeleted and terms whole', async () => {
    await store.save({ terms: SIGNED, expectedVersion: null, actorId: 'founder-a', reason: 'TEST signed' });
    expect(await code(db.sql`UPDATE pay.provider_terms_events SET reason = 'rewritten'`)).toBe('pg:23001');
    expect(await code(db.sql`DELETE FROM pay.provider_terms_events`)).toBe('pg:23001');
    expect(await code(db.sql`UPDATE pay.provider_fee_lines SET percent = 0`)).toBe('pg:23001');
    expect(await code(db.sql`DELETE FROM pay.provider_terms`)).toBe('pg:23001');
    expect(await code(db.sql`UPDATE pay.provider_terms SET rounding = 'up'`)).toBe('pg:23001');
    expect(
      await code(db.sql`
        INSERT INTO pay.provider_fee_lines (provider_id, version, asset_code, decimals, percent, fixed)
        VALUES ('test-acquirer', 1, 'EUR', 2, 1, 0.001)
      `),
    ).toBe('pg:23514');
    expect(
      await code(db.sql`
        INSERT INTO pay.provider_terms (provider_id, reserve_kind, reserve_percent, version, updated_by)
        VALUES ('test-half', 'rolling', 5, 1, 'founder-a')
      `),
    ).toBe('pg:23514');
    expect(
      await code(db.sql`
        INSERT INTO pay.provider_terms (provider_id, reserve_kind, reserve_percent, reserve_hold_days, reserve_basis, version, updated_by)
        VALUES ('test-none', 'none', 5, 30, 'net', 1, 'founder-a')
      `),
    ).toBe('pg:23514');
  });
});
