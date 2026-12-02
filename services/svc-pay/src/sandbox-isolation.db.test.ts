import { payLedgerOver } from './ledger-client.js';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import {
  MemoryLedger,
  formatAmount,
  houseFees,
  insuranceFund,
  merchantClearing,
  merchantProceeds,
  railBoundary,
  recipes,
  userAvailable,
  parseAmount as amt,
  type AccountRef,
  type MemoryLedgerBook,
} from '@intafaced/ledger-client';
import { PayService } from './payment-service.js';
import { createPayRouter } from './router.js';
import { UserMoneyService } from './user-money-service.js';
import { registerPublicPayRest } from './public-rest.js';
import { MemoryRestIdempotencyStore } from './rest-idempotency.js';
import { truncatePayForTest } from './payment-events-test-reset.js';
import { RailRegistry } from './rails/registry.js';
import { CardSandboxAdapter } from './rails/card-sandbox.js';
import { CryptoNativeAdapter } from './rails/crypto-native.js';
import { BankPayoutAbsentAdapter } from './rails/bank-payout.js';
import { MemoryChain } from './rails/chain-port.js';

/**
 * A sandbox key, a test card, and the card-sandbox dispute simulator must not
 * post a live settlement, a live payout, chargebackOpen, or any other recipe
 * against the live book.
 */
const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((name) => name.endsWith('.sql') && !name.endsWith('.down.sql'))
  .sort()
  .map((name) => readFileSync(join(drizzle, name), 'utf8'));

const SECRET = 'svc-pay-sandbox-isolation-secret-32chars';
const EDGE = 'svc-pay-sandbox-isolation-edge-secret-32';
const OWNER = '11111111-1111-4111-8111-111111111111';
const ASSET = 'USDT';

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) {
    const parsed = new URL(envUrl);
    const name = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
    // createTestDatabase refuses an admin connection whose database does not
    // end in _test. The shared lead Postgres is named "test"; intafaced_test
    // is already on that server.
    if (!name.endsWith('_test')) parsed.pathname = '/intafaced_test';
    return { url: parsed.toString(), stop: async () => undefined };
  }
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('intafaced_sandbox_isolation_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

describe('sandbox payments cannot reach the live book', { timeout: 30_000 }, () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];
  let ledger: MemoryLedger;
  let card: CardSandboxAdapter;
  let rails: RailRegistry;
  let pay: PayService;

  beforeAll(async () => {
    const admin = await openAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'pay', url: admin.url, migrations });
    sql = db.sql;
  }, 120_000);

  beforeEach(async () => {
    await truncatePayForTest(
      sql,
      'pay',
      `TRUNCATE pay.checkout_sessions, pay.payment_links, pay.settlements, pay.payment_events, pay.payments, pay.payment_profiles, pay.merchants, pay.withdrawals, pay.deposits RESTART IDENTITY CASCADE`,
    );
    ledger = new MemoryLedger();
    card = new CardSandboxAdapter({ secret: SECRET, toleranceSeconds: 300 });
    rails = new RailRegistry([
      card,
      new CryptoNativeAdapter({ chain: new MemoryChain(), secret: SECRET, minConfirmations: 6, toleranceSeconds: 300 }),
      new BankPayoutAbsentAdapter(),
    ]);
    pay = new PayService(sql, payLedgerOver(ledger as MemoryLedgerBook), rails, {});
  }, 30_000);

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  const read = async (account: AccountRef) => formatAmount((await ledger.balance(account)).amount);

  async function bookOf(id: string): Promise<Record<string, string>> {
    return {
      clearing: await read(merchantClearing(id, ASSET)),
      proceeds: await read(merchantProceeds(id, ASSET)),
      user: await read(userAvailable(OWNER, ASSET)),
      fees: await read(houseFees('pay', ASSET)),
      insurance: await read(insuranceFund(ASSET)),
      liveRail: await read(railBoundary('crypto-native', ASSET)),
      sandboxRail: await read(railBoundary('card-sandbox', ASSET)),
    };
  }

  async function book(): Promise<Record<string, string>> {
    return bookOf(merchantId);
  }

  async function paymentRows(id: string): Promise<number> {
    const [row] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM pay.payments WHERE merchant_id = ${id}`;
    return row?.n ?? 0;
  }

  let merchantId = '';

  it('refuses settlement, payout, chargebackOpen, and live balance movement', async () => {
    const merchant = await pay.createMerchant({ userId: OWNER, pricing: { feeBps: 0 } });
    merchantId = merchant.id;
    const bounds = { from: new Date(Date.now() - 24 * 3600_000), to: new Date(Date.now() + 24 * 3600_000) };

    await ledger.post(
      recipes.deposit({
        userId: OWNER,
        assetId: ASSET,
        amount: amt('40'),
        rail: 'crypto-native',
        railRef: 'live-seed',
      }),
    );

    const live = await pay.createPayment({
      merchantId: merchant.id,
      amount: amt('100'),
      assetId: ASSET,
      method: 'card',
      railAdapter: 'card-sandbox',
      instrument: { kind: 'card', token: 'tok_ok' },
    });
    await pay.authorize(live.id);
    await pay.capture(live.id);
    expect(await read(merchantClearing(merchant.id, ASSET))).toBe('100');

    await expect(
      pay.settleWindow({ merchantId: merchant.id, window: '2026-10-17', assetId: ASSET, ...bounds, keyEnv: 'sandbox' }),
    ).rejects.toMatchObject({ code: 'pay.sandbox_live_account_refused' });
    expect(await read(merchantProceeds(merchant.id, ASSET))).toBe('0');
    expect(await read(merchantClearing(merchant.id, ASSET))).toBe('100');

    const settled = await pay.settleWindow({ merchantId: merchant.id, window: '2026-10-17', assetId: ASSET, ...bounds });
    expect(settled.status).toBe('posted');
    expect(await read(merchantProceeds(merchant.id, ASSET))).toBe('100');

    const before = await book();

    const sandbox = await pay.createPayment({
      merchantId: merchant.id,
      amount: amt('25'),
      assetId: ASSET,
      method: 'card',
      railAdapter: 'card-sandbox',
      instrument: { kind: 'card', token: 'tok_ok' },
      keyEnv: 'sandbox',
    });
    const authorized = await pay.authorize(sandbox.id);
    await expect(pay.capture(sandbox.id)).rejects.toMatchObject({ code: 'pay.sandbox_live_account_refused' });
    await expect(pay.capture(sandbox.id, { keyEnv: 'sandbox' })).rejects.toMatchObject({
      code: 'pay.sandbox_live_account_refused',
    });
    expect(await ledger.getTxByKey(`payment.capture:${sandbox.id}`)).toBeNull();

    await expect(
      pay.handleWebhook(
        'card-sandbox',
        card.signWebhook({
          id: 'evt_sandbox_dispute',
          type: 'dispute.opened',
          ref: authorized.railRef,
          amount: '25',
          assetId: ASSET,
          disputeId: 'dp_sandbox_1',
          occurredAt: new Date().toISOString(),
        }),
      ),
    ).rejects.toMatchObject({ code: 'pay.sandbox_live_account_refused' });
    expect(await ledger.getTxByKey('pay.chargeback.open:dp_sandbox_1')).toBeNull();

    await expect(
      pay.openChargeback({
        disputeId: 'dp_live_from_sandbox_key',
        paymentId: live.id,
        merchantId: merchant.id,
        amount: '100',
        assetId: ASSET,
        keyEnv: 'sandbox',
      }),
    ).rejects.toMatchObject({ code: 'pay.sandbox_live_account_refused' });
    expect(await ledger.getTxByKey('pay.chargeback.open:dp_live_from_sandbox_key')).toBeNull();

    await expect(pay.refund(live.id, amt('10'), { refundId: 'sandbox-refund', keyEnv: 'sandbox' })).rejects.toMatchObject({
      code: 'pay.sandbox_live_account_refused',
    });
    await expect(pay.payoutSettlement({ settlementId: settled.id, railId: 'crypto-native', keyEnv: 'sandbox' })).rejects.toMatchObject({
      code: 'pay.sandbox_live_account_refused',
    });
    expect((await pay.getSettlement(settled.id)).status).toBe('posted');

    await expect(
      pay.settleWindow({ merchantId: merchant.id, window: '2026-10-18', assetId: ASSET, ...bounds, keyEnv: 'sandbox' }),
    ).rejects.toMatchObject({ code: 'pay.sandbox_live_account_refused' });

    expect(await book()).toEqual(before);

    const http = Fastify({ logger: false });
    await registerPublicPayRest(http, { edgeSecret: EDGE, serviceName: 'svc-pay', pay, idempotency: new MemoryRestIdempotencyStore() });
    const raw = encodePrincipal({
      userId: OWNER,
      sub: OWNER,
      sid: '55555555-5555-4555-8555-555555555555',
      kid: 'sandbox-key',
      key_env: 'sandbox',
      scopes: ['pay:read', 'pay:write', 'pay:refund', 'pay:payout'],
      tier: 'full',
      mfa: false,
      expiresAt: new Date(Date.now() + 60_000),
    } as Principal);
    const headers = {
      'x-intafaced-principal': raw,
      'x-intafaced-principal-sig': signPrincipalHeader(raw, EDGE, 'DE'),
      'x-intafaced-region': 'DE',
      'content-type': 'application/json',
    };
    const created = await http.inject({
      method: 'POST',
      url: '/v1/payments',
      headers: { ...headers, 'idempotency-key': 'sandbox-http-create' },
      payload: {
        merchantId: merchant.id,
        amount: '15',
        assetId: ASSET,
        method: 'card',
        railAdapter: 'crypto-native',
        instrument: { kind: 'card', token: 'tok_ok' },
      },
    });
    expect(created.statusCode, created.body).toBe(200);
    expect(created.json().railAdapter).toBe('card-sandbox');
    const httpId = created.json().id as string;
    const httpAuthorized = await http.inject({
      method: 'POST',
      url: `/v1/payments/${httpId}/authorize`,
      headers: { ...headers, 'idempotency-key': 'sandbox-http-authorize' },
      payload: {},
    });
    expect(httpAuthorized.statusCode, httpAuthorized.body).toBe(200);
    const httpCaptured = await http.inject({
      method: 'POST',
      url: `/v1/payments/${httpId}/capture`,
      headers: { ...headers, 'idempotency-key': 'sandbox-http-capture' },
      payload: {},
    });
    expect(httpCaptured.statusCode, httpCaptured.body).toBe(403);
    expect(httpCaptured.json().error.code).toBe('pay.sandbox_live_account_refused');
    expect(await ledger.getTxByKey(`payment.capture:${httpId}`)).toBeNull();
    expect(await book()).toEqual(before);
    await http.close();
  });

  it('refuses createPayment when a sandbox key names a live rail, before any payment row', async () => {
    const merchant = await pay.createMerchant({ userId: OWNER, pricing: { feeBps: 0 } });
    const before = await bookOf(merchant.id);
    await expect(
      pay.createPayment({
        merchantId: merchant.id,
        amount: amt('5'),
        assetId: ASSET,
        method: 'crypto',
        railAdapter: 'crypto-native',
        keyEnv: 'sandbox',
      }),
    ).rejects.toMatchObject({ code: 'pay.sandbox_live_account_refused' });
    expect(await paymentRows(merchant.id)).toBe(0);
    expect(await bookOf(merchant.id)).toEqual(before);
  });

  it('refuses tRPC payment.create when a sandbox principal names a live rail', async () => {
    const merchant = await pay.createMerchant({ userId: OWNER, pricing: { feeBps: 0 } });
    const before = await bookOf(merchant.id);
    const principal: Principal = {
      userId: OWNER,
      sub: OWNER,
      sid: '55555555-5555-4555-8555-555555555555',
      kid: 'k',
      key_env: 'sandbox',
      scopes: ['pay:write', 'pay:read'],
      tier: 'full',
      mfa: false,
      expiresAt: new Date(Date.now() + 60_000),
    };
    const api = createPayRouter(
      pay,
      rails,
      new UserMoneyService(sql, payLedgerOver(ledger as MemoryLedgerBook), rails, { operatorCreditRails: [] }),
    ).createCaller({
      principal,
      service: null,
      region: 'DE',
      requestId: 'sandbox-live-rail',
    });
    await expect(
      api.payment.create({
        merchantId: merchant.id,
        amount: '5',
        assetId: ASSET,
        method: 'crypto',
        railAdapter: 'crypto-native',
      }),
    ).rejects.toMatchObject({
      message: expect.stringContaining('pay.sandbox_live_account_refused'),
      cause: expect.objectContaining({ code: 'pay.sandbox_live_account_refused' }),
    });
    expect(await paymentRows(merchant.id)).toBe(0);
    expect(await bookOf(merchant.id)).toEqual(before);
  });

  it('refuses authorize of a sandbox-flagged payment on a live rail before the rail is called', async () => {
    const merchant = await pay.createMerchant({ userId: OWNER, pricing: { feeBps: 0 } });
    const before = await bookOf(merchant.id);
    const inserted = await sql<{ id: string }[]>`
      INSERT INTO pay.payments (merchant_id, amount, currency, method, rail_adapter, status)
      VALUES (${merchant.id}, '5', ${ASSET}, 'crypto', 'crypto-native', 'created')
      RETURNING id
    `;
    const id = inserted[0]!.id;
    await sql`
      INSERT INTO pay.payment_events (payment_id, event, payload)
      VALUES (
        ${id},
        'created',
        ${sql.json({ sandbox: true, amount: '5', assetId: ASSET, method: 'crypto', railAdapter: 'crypto-native' })}
      )
    `;
    await expect(pay.authorize(id)).rejects.toMatchObject({ code: 'pay.sandbox_live_account_refused' });
    const events = await sql<{ event: string }[]>`SELECT event FROM pay.payment_events WHERE payment_id = ${id} ORDER BY seq`;
    expect(events.map((event) => event.event)).toEqual(['created']);
    const [row] = await sql<{ status: string }[]>`SELECT status FROM pay.payments WHERE id = ${id}`;
    expect(row?.status).toBe('created');
    expect(await bookOf(merchant.id)).toEqual(before);
  });
});
