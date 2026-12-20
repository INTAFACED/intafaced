import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import type { ProviderTerms } from '@intafaced/contracts/pay-provider-terms-procedures';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ProviderTermsError } from './errors.js';
import { ProviderTermsService } from './service.js';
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

  it('records terms and reads them back in canonical form, fee lines sorted by asset', async () => {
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
    expect(await store.list()).toEqual([saved]);
    expect(await store.get('test-other')).toBeNull();
  });

  it('records a provider whose every part is blank, and a provider with no reserve', async () => {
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
    const [blank, none] = await store.list();
    expect(blank).toMatchObject({ providerId: 'test-blank', fees: null, rounding: null, reserve: null });
    expect(none).toMatchObject({ providerId: 'test-none', reserve: { kind: 'none' } });
  });

  it('an edit writes the new version’s lines and keeps the old ones; history holds before and after', async () => {
    await store.save({ terms: SIGNED, expectedVersion: null, actorId: 'founder-a', reason: 'TEST signed' });
    const edited = await store.save({
      terms: { ...SIGNED, fees: null, rounding: 'down' },
      expectedVersion: 1,
      actorId: 'founder-b',
      reason: 'TEST schedule withdrawn',
    });
    expect(edited).toMatchObject({ fees: null, rounding: 'down', version: 2, updatedBy: 'founder-b' });
    const [lines] = await db.sql<Array<{ n: string }>>`SELECT count(*)::text AS n FROM pay.provider_fee_lines WHERE version = 1`;
    expect(lines?.n).toBe('2');
    const history = await store.history('test-acquirer', 10);
    expect(history.map((e) => [e.version, e.actorId, e.reason])).toEqual([
      [2, 'founder-b', 'TEST schedule withdrawn'],
      [1, 'founder-a', 'TEST signed'],
    ]);
    expect(history[0]!.before?.fees).toHaveLength(2);
    expect(history[0]!.after.fees).toBeNull();
    expect(await store.history(undefined, 1)).toHaveLength(1);
  });

  it('refuses an existing record, a missing one, a stale version and a no-op', async () => {
    expect(await code(store.save({ terms: SIGNED, expectedVersion: 1, actorId: 'founder-a', reason: 'TEST' }))).toBe(
      'pay.provider_terms_not_found',
    );
    await store.save({ terms: SIGNED, expectedVersion: null, actorId: 'founder-a', reason: 'TEST signed' });
    expect(await code(store.save({ terms: SIGNED, expectedVersion: null, actorId: 'founder-a', reason: 'TEST' }))).toBe(
      'pay.provider_terms_exists',
    );
    expect(await code(store.save({ terms: { ...SIGNED, rounding: 'up' }, expectedVersion: 2, actorId: 'founder-a', reason: 'TEST' }))).toBe(
      'pay.provider_terms_version_conflict',
    );
    expect(await code(store.save({ terms: SIGNED, expectedVersion: 1, actorId: 'founder-a', reason: 'TEST same' }))).toBe(
      'pay.provider_terms_unchanged',
    );
  });

  it('two founders racing on the same version: one change lands, the other is refused, one event each that landed', async () => {
    const created = await Promise.all(
      ['founder-a', 'founder-b'].map((actorId) =>
        code(store.save({ terms: SIGNED, expectedVersion: null, actorId, reason: 'TEST create race' })).catch(() => 'landed'),
      ),
    );
    expect(created.filter((c) => c === 'pay.provider_terms_exists')).toHaveLength(1);
    const edits = await Promise.allSettled(
      (['up', 'down'] as const).map((rounding) =>
        store.save({ terms: { ...SIGNED, rounding }, expectedVersion: 1, actorId: 'founder-a', reason: 'TEST edit race' }),
      ),
    );
    expect(edits.filter((e) => e.status === 'fulfilled')).toHaveLength(1);
    const lost = edits.find((e) => e.status === 'rejected');
    expect(lost?.status === 'rejected' && (lost.reason as ProviderTermsError).code).toBe('pay.provider_terms_version_conflict');
    const [events] = await db.sql<Array<{ n: string }>>`SELECT count(*)::text AS n FROM pay.provider_terms_events`;
    expect(events?.n).toBe('2');
    expect((await store.get('test-acquirer'))?.version).toBe(2);
  });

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

  it('the service quotes from what Postgres holds', async () => {
    const service = new ProviderTermsService(store);
    await service.set('founder-a', { ...SIGNED, expectedVersion: null, reason: 'TEST signed' });
    expect(await service.quote({ providerId: 'test-acquirer', assetCode: 'JPY', amount: '1000' })).toEqual({
      providerId: 'test-acquirer',
      termsVersion: 1,
      assetCode: 'JPY',
      amount: '1000',
      fee: '76',
      net: '924',
      reserve: { kind: 'rolling', held: '69', holdDays: 120, basis: 'net' },
    });
  });
});
