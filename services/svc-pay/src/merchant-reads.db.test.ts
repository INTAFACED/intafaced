import { payLedgerOver } from './ledger-client.js';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryLedger, formatAmount, parseAmount } from '@intafaced/ledger-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createFounderAuthority } from './founder-authority.js';
import { loadHaltAutoTripConfig } from './halts/config.js';
import { PayHaltStore } from './halts/store.js';
import { teamReadFromSql } from './merchant-team-read.js';
import { createPayHaltsRouter } from './namespaces/pay-halts.js';
import { PayService } from './payment-service.js';
import { truncatePayForTest } from './payment-events-test-reset.js';
import { ExportService } from './merchant-ops/exports.js';
import { CardSandboxAdapter } from './rails/card-sandbox.js';
import { RailRegistry } from './rails/registry.js';
import { createPayRouter } from './router.js';
import { UserMoneyService } from './user-money-service.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((name) => name.endsWith('.sql') && !name.endsWith('.down.sql'))
  .sort()
  .map((name) => readFileSync(join(drizzleDir, name), 'utf8'));

const authConfig = {
  secret: 'a-test-signing-secret-that-is-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};

const OWNER = '11111111-1111-4111-8111-111111111111';

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('intafaced_merchant_reads_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

async function ctx(scopes: string[], userId: string): Promise<Context> {
  const { token } = await issueAccessToken({ userId, sessionId: randomUUID(), scopes, tier: 'full', mfa: true }, authConfig);
  return { principal: await verifyAccessToken(token, authConfig), service: null, region: 'DE', requestId: randomUUID() };
}

describe('merchant team reads, list pages, and stored detail', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];
  let pay!: PayService;
  let router!: ReturnType<typeof createPayRouter>;
  let halts!: ReturnType<typeof createPayHaltsRouter>;

  beforeAll(async () => {
    const admin = await openAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'pay', url: admin.url, migrations });
    sql = db.sql;
  }, 180_000);

  beforeEach(async () => {
    await truncatePayForTest(sql, 'pay', 'TRUNCATE pay.merchants RESTART IDENTITY CASCADE');
    const ledger = new MemoryLedger();
    const rails = new RailRegistry([
      new CardSandboxAdapter({ secret: 'svc-pay-test-secret-at-least-32-characters', toleranceSeconds: 300 }),
    ]);
    pay = new PayService(sql, payLedgerOver(ledger), rails, {
      checkoutRiskBand: 'low',
      linkDefaultTtlDays: 30,
      linkMaxTtlDays: 365,
      checkoutSessionTtlSeconds: 900,
      maxOpenSessionsPerLink: 25,
    });
    router = createPayRouter(
      pay,
      rails,
      new UserMoneyService(sql, payLedgerOver(ledger), rails, { operatorCreditRails: [] }),
      null,
      undefined,
      undefined,
      teamReadFromSql(sql),
    );
    halts = createPayHaltsRouter(
      createFounderAuthority({
        identityUrl: 'https://identity.invalid',
        serviceSecret: 's'.repeat(32),
        fetcher: async () => new Response('{}', { status: 403 }),
      }),
      {
        store: new PayHaltStore(sql, loadHaltAutoTripConfig({})),
        merchants: pay,
        team: teamReadFromSql(sql),
      },
    );
  }, 30_000);

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  async function merchant(userId: string) {
    return pay.createMerchant({ userId, pricing: { feeBps: 250 } });
  }

  async function member(merchantId: string, userId: string, role: string, status: 'active' | 'invited' | 'removed') {
    await sql`
      INSERT INTO pay.merchant_team_members (merchant_id, user_id, role, status, invited_by, activated_at, removed_at)
      VALUES (
        ${merchantId}, ${userId}, ${role}, ${status}, ${OWNER},
        ${status === 'active' ? sql`now()` : null},
        ${status === 'removed' ? sql`now()` : null}
      )`;
  }

  async function payment(merchantId: string, assetId = 'USDT', customerRef?: string) {
    return pay.createPayment({
      merchantId,
      amount: parseAmount('10'),
      assetId,
      method: 'card',
      railAdapter: 'card-sandbox',
      instrument: { kind: 'card', token: 'tok_ok' },
      ...(customerRef ? { customerRef } : {}),
    });
  }

  it('counts the filter, searches the merchant reference only, and lists each rail try', async () => {
    const mine = await merchant(OWNER);
    const named = await pay.createPayment({
      merchantId: mine.id,
      amount: parseAmount('10'),
      assetId: 'USDT',
      method: 'card',
      railAdapter: 'card-sandbox',
      instrument: { kind: 'card', token: 'tok_ok' },
      metadata: { reference: 'ord-77', name: 'Alice', email: 'alice@example.com' },
    });
    const other = await pay.createPayment({
      merchantId: mine.id,
      amount: parseAmount('25'),
      assetId: 'USDT',
      method: 'card',
      railAdapter: 'card-sandbox',
      instrument: { kind: 'card', token: 'tok_ok' },
      customerRef: 'cust-beta',
    });
    const failed = await payment(mine.id, 'USDT');
    await pay.authorize(named.id);
    await pay.authorize(other.id);
    await sql`UPDATE pay.payments SET status = 'captured'::pay.payment_status WHERE id IN (${named.id}, ${other.id})`;
    await sql`UPDATE pay.payments SET status = 'failed'::pay.payment_status WHERE id = ${failed.id}`;

    const owner = router.createCaller(await ctx(['pay:read', 'pay:write'], OWNER));
    const page = await owner.payment.list({ merchantId: mine.id, limit: 1 });
    expect(page.items).toHaveLength(1);
    expect(page.summary).toEqual({
      matchedCount: '3',
      succeededCount: '2',
      failedCount: '1',
      finishedCount: '3',
      successRate: '67',
    });
    expect(JSON.stringify(page)).not.toContain('alice@example.com');
    expect(JSON.stringify(page)).not.toContain('Alice');

    expect((await owner.payment.list({ merchantId: mine.id, limit: 10, search: 'ord-77' })).items.map((item) => item.id)).toEqual([
      named.id,
    ]);
    expect((await owner.payment.list({ merchantId: mine.id, limit: 10, search: 'Alice' })).items).toHaveLength(0);
    expect((await owner.payment.list({ merchantId: mine.id, limit: 10, search: 'alice@example.com' })).items).toHaveLength(0);
    expect(
      (await owner.payment.list({ merchantId: mine.id, limit: 10, amountMin: '20', amountMax: '30' })).items.map((item) => item.id),
    ).toEqual([other.id]);
    await expect(owner.payment.list({ merchantId: mine.id, limit: 10, amountMin: '' })).rejects.toMatchObject({
      message: expect.stringContaining('pay.list_amount_invalid'),
    });
    await expect(owner.payment.list({ merchantId: mine.id, limit: 10, amountMin: '30', amountMax: '20' })).rejects.toMatchObject({
      message: expect.stringContaining('pay.list_amount_range_invalid'),
    });
    await expect(pay.listPayments({ merchantId: mine.id, limit: 10, amountMin: ' 10' })).rejects.toMatchObject({
      code: 'pay.list_amount_invalid',
    });

    // The reference the merchant typed comes back on both reads; a payment created without one reads null.
    const listed = (await owner.payment.list({ merchantId: mine.id, limit: 10 })).items;
    expect(listed.find((item) => item.id === other.id)?.customerRef).toBe('cust-beta');
    expect(listed.find((item) => item.id === named.id)?.customerRef).toBeNull();
    expect((await owner.payment.get({ paymentId: other.id })).customerRef).toBe('cust-beta');

    const detail = await owner.payment.get({ paymentId: named.id });
    expect(detail.customerRef).toBeNull();
    expect(detail.railRef).toEqual(expect.any(String));
    expect(detail.attempts).toHaveLength(1);
    expect(detail.attempts[0]).toMatchObject({ status: 'authorized', mapsTo: 'authorized' });
    await sql`
      INSERT INTO pay.payment_events (payment_id, event, payload)
      VALUES (
        ${named.id},
        'rail.authorize',
        ${sql.json({
          ok: false,
          status: 'failed',
          railRef: 'rail-try-2',
          amount: '10',
          assetId: 'USDT',
          at: '2026-04-02T00:00:00.000Z',
          failureCode: 'card.declined',
          failureReason: null,
        })}
      )`;
    const both = await owner.payment.get({ paymentId: named.id });
    expect(both.attempts.map((attempt) => attempt.status)).toEqual(['authorized', 'failed']);
    expect(both.attempts[1]).toMatchObject({ railRef: 'rail-try-2', mapsTo: 'failed' });
    expect(both.status).toBe('captured');

    const exports = new ExportService(sql);
    const caller = {
      userId: OWNER,
      merchantId: mine.id,
      role: 'owner' as const,
      viaApiKey: false,
      interactive: true,
    };
    await expect(
      exports.create(caller, { requestId: randomUUID(), kind: 'payments', filters: { amountMin: '' }, columns: ['payment_id', 'amount'] }),
    ).rejects.toMatchObject({ code: 'pay.export_filter_invalid' });
    const job = await exports.create(caller, {
      requestId: randomUUID(),
      kind: 'payments',
      filters: { status: 'failed', amountMin: '5', amountMax: '15' },
      columns: ['payment_id', 'amount'],
    });
    expect(await exports.process(job.job.jobId)).toBe(true);
    const file = await exports.download(caller, job.job.jobId);
    expect(file.rowCount).toBe(1);
    expect(file.fileName).toMatch(/\.csv$/);
    const lines = file.content.split('\r\n').filter((line) => line.length > 0);
    expect(lines[0]).toBe('payment_id,amount');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain(failed.id);
    expect(lines[1]).toContain(formatAmount(parseAmount('10')));
    expect(file.content).not.toContain(named.id);
    expect(file.content).not.toContain('alice@example.com');
  });

  async function bindSession(merchantId: string, linkId: string, paymentId: string) {
    await sql`
      INSERT INTO pay.checkout_sessions (
        link_id, merchant_id, payment_id, token_hash, token_prefix, amount, currency, rail_adapter, expires_at
      ) VALUES (
        ${linkId}, ${merchantId}, ${paymentId}, ${randomUUID()}, 'cs_test', 10, 'USDT', 'card-sandbox', now() + interval '15 minutes'
      )`;
  }
});
