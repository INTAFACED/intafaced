import { payLedgerOver } from '../ledger-client.js';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryLedger, parseAmount as amt } from '@intafaced/ledger-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { truncatePayForTest } from '../payment-events-test-reset.js';
import { RailRegistry } from '../rails/registry.js';
import { CardSandboxAdapter } from '../rails/card-sandbox.js';
import { BankPayoutAbsentAdapter } from '../rails/bank-payout.js';
import { PayGuardRefusal, composeGuards } from '../seams/guards.js';
import { UserMoneyService } from '../user-money-service.js';
import { createWithdrawalLimitGuards, type KycTierOf } from './guards.js';
import { createIdentityLimitOverrideClient, type LimitOverride, type LimitOverrideOf } from './identity-override.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

const SECRET = 'svc-pay-withdrawal-limit-test-secret-at-least-32-chars';
const USER = '11111111-1111-4111-8111-111111111111';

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

// TEST figures, illustrative only. The guard has no defaults of its own.
const LIMITS = JSON.stringify({ basic: { USDT: { perTx: '10', rolling24h: '15' } } });
const REQUIRED = { PAY_WITHDRAWAL_LIMITS: 'required', PAY_WITHDRAWAL_LIMITS_BY_TIER: LIMITS };
const basic: KycTierOf = async () => 'basic';
const noOverride: LimitOverrideOf = async () => null;

describe('D-148 per-customer withdrawal limits (real Postgres)', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase;
  let sql!: TestDatabase['sql'];
  let ledger: MemoryLedger;
  let rails: RailRegistry;

  beforeAll(async () => {
    const admin = await openAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'pay', url: admin.url, migrations });
    sql = db.sql;
  }, 120_000);

  beforeEach(async () => {
    await truncatePayForTest(sql, 'pay', `TRUNCATE pay.withdrawals, pay.deposits RESTART IDENTITY CASCADE`);
    ledger = new MemoryLedger();
    rails = new RailRegistry([new CardSandboxAdapter({ secret: SECRET, toleranceSeconds: 300 }), new BankPayoutAbsentAdapter()]);
  }, 30_000);

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  /** `null` leaves the override read unwired. */
  const money = (env: Record<string, string>, tierOf?: KycTierOf, overrideOf: LimitOverrideOf | null = noOverride) =>
    new UserMoneyService(sql, payLedgerOver(ledger), rails, {
      operatorCreditRails: ['card-sandbox'],
      guards: composeGuards(createWithdrawalLimitGuards({ sql, env, tierOf, overrideOf: overrideOf ?? undefined })),
    });

  async function fund(service: UserMoneyService, userId = USER) {
    await service.credit({
      userId,
      assetId: 'USDT',
      amount: amt('500'),
      rail: 'card-sandbox',
      railRef: `seed-${userId}`,
      creditedBy: '99999999-9999-4999-8999-999999999999',
    });
  }
  const request = (amount: string, clientRef: string, userId = USER) => ({
    userId,
    assetId: 'USDT',
    amount: amt(amount),
    rail: 'card-sandbox',
    destination: { kind: 'bank', ref: 'DE89370400440532013000' },
    clientRef,
  });
  const refusal = async (p: Promise<unknown>): Promise<PayGuardRefusal> => {
    const error = await p.then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(PayGuardRefusal);
    return error as PayGuardRefusal;
  };

  describe('a founder override (J-ops-console-04 #12)', () => {
    const inAnHour = () => new Date(Date.now() + 3_600_000);
    const fixed =
      (o: Omit<LimitOverride, 'expiresAt'> | null): LimitOverrideOf =>
      async () =>
        o && { ...o, expiresAt: inAnHour() };

    it('a raise lets a withdrawal through above the base; a null figure keeps the base figure', async () => {
      const service = money(REQUIRED, basic, fixed({ perTx: amt('12'), rolling24h: null }));
      await fund(service);
      expect((await service.withdraw(request('12', 'raised'))).status).toBe('sent');
      const hit = await refusal(service.withdraw(request('4', 'rolling')));
      expect(hit.code).toBe('pay.guard_withdrawal_limit_exceeded');
      expect(hit.remaining).toEqual({ perTx: '12', rolling24h: '3' });
    });

    it('a lowered limit refuses with the override as the allowance, and the base returns once identity stops answering it', async () => {
      let override: Omit<LimitOverride, 'expiresAt'> | null = { perTx: amt('4'), rolling24h: amt('6') };
      const service = money(REQUIRED, basic, async () => override && { ...override, expiresAt: inAnHour() });
      await fund(service);
      const low = await refusal(service.withdraw(request('5', 'low')));
      expect(low.code).toBe('pay.guard_withdrawal_limit_exceeded');
      expect(low.remaining).toEqual({ perTx: '4', rolling24h: '6' });
      expect(await sql`SELECT 1 FROM pay.withdrawals`).toHaveLength(0);
      override = null;
      expect((await service.withdraw(request('5', 'low'))).status).toBe('sent');
    });

    it('no override read wired refuses, since a lowered limit must never be skipped; a failed read refuses with no claim', async () => {
      const unwired = money(REQUIRED, basic, null);
      await fund(unwired);
      expect((await refusal(unwired.withdraw(request('1', 'unwired')))).code).toBe('pay.guard_withdrawal_override_unwired');
      const dark = money(REQUIRED, basic, async () => {
        throw new Error('identity unreachable: limit override not read');
      });
      expect((await refusal(dark.withdraw(request('1', 'dark')))).code).toBe('pay.guard_unavailable');
      expect(await sql`SELECT 1 FROM pay.withdrawals`).toHaveLength(0);
    });

    it('an override never stands in for an unset base figure', async () => {
      const service = money({ PAY_WITHDRAWAL_LIMITS: 'required' }, basic, fixed({ perTx: amt('100'), rolling24h: amt('100') }));
      await fund(service);
      expect((await refusal(service.withdraw(request('1', 'nobase')))).code).toBe('pay.guard_withdrawal_limit_unset');
    });

    it('with the identity override client wired: applied until its end time by our own clock too, then the base', async () => {
      let clock = new Date();
      const expiresAt = new Date(clock.getTime() + 60_000).toISOString();
      const fetchImpl = (async (input: string | URL | Request) => {
        const url = new URL(String(input));
        const userId = decodeURIComponent(url.pathname.split('/').pop() ?? '');
        return new Response(
          JSON.stringify({
            userId,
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
        fetchImpl,
        now: () => clock,
      });
      const service = money(REQUIRED, basic, overrideOf);
      await fund(service);
      expect((await service.withdraw(request('20', 'wired'))).status).toBe('sent');
      await sql`UPDATE pay.withdrawals SET updated_at = now() - interval '25 hours' WHERE client_ref = 'wired'`;
      clock = new Date(clock.getTime() + 61_000);
      const back = await refusal(service.withdraw(request('11', 'after')));
      expect(back.remaining).toEqual({ perTx: '10', rolling24h: '15' });
    });
  });
});
