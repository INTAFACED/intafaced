import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { WithdrawalQuoteService } from './service.js';

/** Withdrawal fee quotes against a real Postgres. TEST figures only. */
const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('intafaced_withdrawal_quotes_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

const USER = '11111111-1111-4111-8111-111111111111';
const FOUNDER = 'founder-a';
const T0 = new Date('2026-10-20T10:00:00.000Z');


describe('withdrawal quotes (real Postgres)', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db!: TestDatabase;
  let clock = T0;
  let quotes: WithdrawalQuoteService;

  beforeAll(async () => {
    const admin = await openAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'pay', url: admin.url, migrations });
  }, 120_000);

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  const rows = async (table: string): Promise<string | undefined> => {
    const [row] = await db.sql.unsafe<Array<{ n: string }>>(`SELECT count(*)::text AS n FROM ${table}`);
    return row?.n;
  };

  /** A registered network. `fee` null is a blank fee; `source` is the registry's fee source. */
  async function network(
    id: string,
    o: { fee?: string | null; source?: string | null; enabled?: boolean; assets?: string[] } = {},
  ): Promise<void> {
    const source = o.source === undefined ? (o.fee === null ? null : 'fixed') : o.source;
    const fee = o.fee === undefined ? '2.5' : o.fee;
    await db.sql`
      INSERT INTO pay.network_registry (network_id, display_name, asset_codes, enabled, fee_estimate_source, fee_estimate_amount, updated_by)
      VALUES (${id}, ${id}, ${db.sql.json(o.assets ?? ['USDT'])}, ${o.enabled ?? true}, ${source}, ${fee}, ${FOUNDER})
      ON CONFLICT (network_id) DO UPDATE SET asset_codes = EXCLUDED.asset_codes, enabled = EXCLUDED.enabled,
        fee_estimate_source = EXCLUDED.fee_estimate_source, fee_estimate_amount = EXCLUDED.fee_estimate_amount`;
  }

  /** The owner's rules for an asset on a network (W-withdraw-02). The default fits every amount these tests quote. */
  async function rules(
    o: { minimum?: string; maximum?: string; step?: string; assetId?: string; networkId?: string; tag?: 'none' | 'required' } = {},
  ) {
    await db.sql`
      INSERT INTO pay.withdrawal_network_rules (asset_id, network_id, minimum, maximum, step, tag, set_by)
      VALUES (${o.assetId ?? 'USDT'}, ${o.networkId ?? 'tron-test'}, ${o.minimum ?? '0.000000000000000001'},
              ${o.maximum ?? '1000000000'}, ${o.step ?? '0.000000000000000001'}, ${o.tag ?? 'none'}, ${FOUNDER})
      ON CONFLICT (asset_id, network_id) DO UPDATE SET minimum = EXCLUDED.minimum, maximum = EXCLUDED.maximum, step = EXCLUDED.step,
        tag = EXCLUDED.tag`;
  }

  beforeEach(async () => {
    // Append-only tables refuse DELETE; TRUNCATE is the test reset.
    await db.sql`TRUNCATE pay.withdrawal_quotes, pay.withdrawal_quote_acceptances, pay.withdrawal_quote_policy_events RESTART IDENTITY CASCADE`;
    await db.sql`TRUNCATE pay.withdrawal_network_rules`;
    clock = T0;
    quotes = new WithdrawalQuoteService({ sql: db.sql, now: () => clock });
    await network('tron-test', { fee: '2.5' });
    await rules();
  });


  it('refuses a quote on a network that needs a tag or memo, storing nothing (J-wallet-05 #1)', async () => {
    await quotes.setPolicy(FOUNDER, { feeMode: 'on_top', ttlSeconds: 300 });
    await rules({ tag: 'required' });
    await expect(quotes.quote(USER, ask('q1', '10'))).rejects.toMatchObject({
      code: 'withdrawal_quote.tag_required',
      message: expect.stringContaining('tron-test needs a tag or memo'),
    });
    expect(await rows('pay.withdrawal_quotes')).toBe('0');
    // The same pair with no tag rule quotes as before.
    await rules({ tag: 'none' });
    expect(await quotes.quote(USER, ask('q1', '10'))).toMatchObject({ amount: '10' });
  });

  const ask = (quoteRef: string, amount = '100', extra: Partial<{ assetId: string; networkId: string }> = {}) => ({
    quoteRef,
    assetId: 'USDT',
    networkId: 'tron-test',
    amount,
    ...extra,
  });

















});
