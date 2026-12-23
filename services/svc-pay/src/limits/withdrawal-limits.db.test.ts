import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { parseAmount as amt } from '@intafaced/ledger-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { truncatePayForTest } from '../payment-events-test-reset.js';
import { PayGuardRefusal } from '../seams/guards.js';
import { loadWithdrawalLimitMode, type WithdrawalLimitMode } from './config.js';
import type { KycTierOf } from './guards.js';
import { createIdentityLimitOverrideClient, type LimitOverride, type LimitOverrideOf } from './identity-override.js';
import { createIdentityKycTierClient } from './identity-tier.js';
import { createWithdrawalLimitReader } from './reader.js';
import { createSqlLimitSource } from './source.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const basic: KycTierOf = async () => 'basic';
const noOverride: LimitOverrideOf = async () => null;

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('intafaced_withdrawal_limit_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

describe('what a person is told about their withdrawal limits (real Postgres)', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase;
  let sql!: TestDatabase['sql'];

  beforeAll(async () => {
    const admin = await openAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'pay', url: admin.url, migrations });
    sql = db.sql;
  }, 120_000);

  beforeEach(async () => {
    await truncatePayForTest(sql, 'pay', `TRUNCATE pay.withdrawals RESTART IDENTITY CASCADE`);
    await sql`DELETE FROM pay.withdrawal_limits`;
    await sql`INSERT INTO pay.withdrawal_limits (tier, asset_id, per_tx, rolling_24h) VALUES ('basic', 'USDT', '10', '15')`;
  }, 30_000);

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  const reader = (
    tierOf: KycTierOf | undefined = basic,
    overrideOf: LimitOverrideOf | undefined = noOverride,
    mode: WithdrawalLimitMode = 'required',
  ) => createWithdrawalLimitReader({ sql, source: createSqlLimitSource(), mode, tierOf, overrideOf });
  const sent = (amount: string, clientRef: string, userId = USER, status = 'pending', hoursAgo = 0) => sql`
    INSERT INTO pay.withdrawals (user_id, asset_id, amount, rail, destination, client_ref, status, updated_at)
    VALUES (${userId}, 'USDT', ${amount}, 'crypto-native', ${sql.json({ kind: 'crypto', ref: 'test' })}, ${clientRef},
            ${status}::pay.withdrawal_status, now() - make_interval(hours => ${hoursAgo}))`;
  const refusal = async (p: Promise<unknown>): Promise<string> => {
    const error = await p.then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(PayGuardRefusal);
    return (error as PayGuardRefusal).code;
  };

  it('is off by default and refuses boot on a mode that is not off or required', () => {
    expect(loadWithdrawalLimitMode({})).toBe('off');
    expect(loadWithdrawalLimitMode({ PAY_WITHDRAWAL_LIMITS: 'required' })).toBe('required');
    expect(() => loadWithdrawalLimitMode({ PAY_WITHDRAWAL_LIMITS: '' })).toThrow(/off.*required/);
    expect(() => loadWithdrawalLimitMode({ PAY_WITHDRAWAL_LIMITS: 'on' })).toThrow(/off.*required/);
  });

  it('counts the last 24 hours only, leaves out failed sends, and keeps one person apart from another', async () => {
    await sent('4', 'counted');
    await sent('9', 'failed', USER, 'failed');
    await sent('9', 'old', USER, 'pending', 25);
    await sent('9', 'someone-else', OTHER);
    expect(await reader().allowance(USER, 'USDT')).toMatchObject({
      tier: 'basic',
      perTx: '10',
      rolling24h: '15',
      used24h: '4',
      remaining: { perTx: '10', rolling24h: '11' },
      maxNow: '10',
    });
  });

  it('a limit nobody set is a typed refusal, never a made-up figure, and an override never stands in for it', async () => {
    await sql`DELETE FROM pay.withdrawal_limits`;
    const raised: LimitOverrideOf = async () => ({
      perTx: amt('100'),
      rolling24h: amt('100'),
      expiresAt: new Date('2099-01-01T00:00:00Z'),
    });
    expect(await refusal(reader().allowance(USER, 'USDT'))).toBe('pay.guard_withdrawal_limit_unset');
    expect(await refusal(reader(basic, raised).allowance(USER, 'USDT'))).toBe('pay.guard_withdrawal_limit_unset');
  });

  it('off, no tier read, no override read, or a failed read each refuse', async () => {
    const unwired = (deps: { tierOf?: KycTierOf; overrideOf?: LimitOverrideOf }) =>
      createWithdrawalLimitReader({ sql, source: createSqlLimitSource(), mode: 'required', ...deps }).allowance(USER, 'USDT');
    expect(await refusal(reader(basic, noOverride, 'off').allowance(USER, 'USDT'))).toBe('pay.guard_withdrawal_limits_off');
    expect(await refusal(unwired({ overrideOf: noOverride }))).toBe('pay.guard_withdrawal_tier_unwired');
    expect(await refusal(unwired({ tierOf: basic }))).toBe('pay.guard_withdrawal_override_unwired');
    const dark = createIdentityKycTierClient({
      s2s: undefined,
      baseUrl: 'http://identity.test',
      internalSecret: 'x'.repeat(32),
      fetchImpl: (async () => new Response('down', { status: 503 })) as typeof fetch,
    });
    expect(await refusal(reader(dark).allowance(USER, 'USDT'))).toBe('pay.guard_unavailable');
  });

  it('a founder override moves only the figure it names, up or down', async () => {
    const fixed =
      (o: Omit<LimitOverride, 'expiresAt'>): LimitOverrideOf =>
      async () => ({ ...o, expiresAt: new Date('2099-01-01T00:00:00Z') });
    expect(await reader(basic, fixed({ perTx: amt('12'), rolling24h: null })).allowance(USER, 'USDT')).toMatchObject({
      base: { perTx: '10', rolling24h: '15' },
      perTx: '12',
      rolling24h: '15',
    });
    expect(await reader(basic, fixed({ perTx: amt('4'), rolling24h: amt('6') })).allowance(USER, 'USDT')).toMatchObject({
      perTx: '4',
      rolling24h: '6',
      maxNow: '4',
    });
  });

  it('an override from identity counts until its end time by our own clock, then the base returns', async () => {
    let clock = new Date('2040-01-01T00:00:00.000Z');
    const expiresAt = new Date(clock.getTime() + 60_000).toISOString();
    const fetchImpl = (async (input: string | URL | Request) => {
      const url = new URL(String(input));
      return new Response(
        JSON.stringify({
          userId: decodeURIComponent(url.pathname.split('/').pop() ?? ''),
          rail: url.searchParams.get('rail'),
          assetId: url.searchParams.get('assetId'),
          override: { version: '1', perTx: '20', rolling24h: '20', expiresAt },
        }),
        { status: 200 },
      );
    }) as typeof fetch;
    const overrideOf = createIdentityLimitOverrideClient({
      baseUrl: 'http://identity.test',
      internalSecret: 'x'.repeat(32),
      s2s: undefined,
      fetchImpl,
      now: () => clock,
    });
    expect((await reader(basic, overrideOf).allowance(USER, 'USDT')).perTx).toBe('20');
    clock = new Date(clock.getTime() + 61_000);
    expect((await reader(basic, overrideOf).allowance(USER, 'USDT')).perTx).toBe('10');
  });
});
