import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryLedger, parseAmount as amt } from '@intafaced/ledger-client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { payLedgerOver } from './ledger-client.js';
import { memoryPayoutDestinations } from './merchant-payout-destination.js';
import { PayService } from './payment-service.js';
import { truncatePayForTest } from './payment-events-test-reset.js';
import { linkOverpaymentReason, setLinkOverpaymentSink, type LinkOverpaymentAlert } from './payment-service/link-overpayment.js';
import { MemoryChain } from './rails/chain-port.js';
import { CryptoNativeAdapter } from './rails/crypto-native.js';
import { RailRegistry } from './rails/registry.js';
import { REFERENCE_RAIL_ROUTING_PROFILES } from './routing/decide.js';

/**
 * A single-use link (an invoice's) is paid once (intafaced#12768; M-bill-07, N7): a second checkout is refused while an
 * earlier session's payment can still be paid, and a payment captured on a link with nothing left to take is recorded
 * in `pay.link_overpayments` with an alert, never silently kept.
 */

const here = dirname(fileURLToPath(import.meta.url));
const migrations = readdirSync(join(here, '..', 'drizzle'))
  .filter((name) => name.endsWith('.sql') && !name.endsWith('.down.sql'))
  .sort()
  .map((name) => readFileSync(join(here, '..', 'drizzle', name), 'utf8'));
const SECRET = 'svc-pay-link-overpayment-test-secret-32-chars';

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('intafaced_pay_link_overpayment_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

describe('linkOverpaymentReason', () => {
  const base = { usesBefore: 0, maxUses: 1, active: true, invoiceStatus: 'sent', invoicePaymentId: null };
  it('owes the payer the link was opened for', () => {
    expect(linkOverpaymentReason(base, 'p1')).toBeNull();
    expect(linkOverpaymentReason({ ...base, maxUses: null, active: false, invoiceStatus: null }, 'p1')).toBeNull();
  });
  it('names each way a link has nothing left to take', () => {
    expect(linkOverpaymentReason({ ...base, invoiceStatus: 'void', active: false }, 'p1')).toBe('invoice_void');
    expect(linkOverpaymentReason({ ...base, invoiceStatus: 'paid', invoicePaymentId: 'p0' }, 'p1')).toBe('invoice_paid');
    expect(linkOverpaymentReason({ ...base, invoiceStatus: 'paid', invoicePaymentId: 'p1' }, 'p1')).toBeNull();
    expect(linkOverpaymentReason({ ...base, usesBefore: 1 }, 'p1')).toBe('link_used_up');
    expect(linkOverpaymentReason({ ...base, active: false, invoiceStatus: null }, 'p1')).toBe('link_inactive');
  });
});

describe('a single-use link is paid once', { timeout: 30_000 }, () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];
  let chain: MemoryChain;
  let pay: PayService;
  let alerts: LinkOverpaymentAlert[];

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
      `TRUNCATE pay.link_overpayments, pay.checkout_sessions, pay.payment_links, pay.payment_events, pay.payments,
         pay.merchants RESTART IDENTITY CASCADE`,
    );
    chain = new MemoryChain();
    pay = new PayService(
      sql,
      payLedgerOver(new MemoryLedger()),
      new RailRegistry([new CryptoNativeAdapter({ chain, secret: SECRET, minConfirmations: 6, toleranceSeconds: 300 })]),
      {
        checkoutRiskBand: 'low',
        payoutDestinations: memoryPayoutDestinations(),
        routingProfiles: REFERENCE_RAIL_ROUTING_PROFILES.map((p) =>
          p.railId === 'crypto-native' ? { ...p, successRate: '0.90' } : { ...p },
        ),
        linkDefaultTtlDays: 30,
        linkMaxTtlDays: 365,
        checkoutSessionTtlSeconds: 900,
        maxOpenSessionsPerLink: 25,
      },
    );
    alerts = [];
    setLinkOverpaymentSink((alert) => alerts.push(alert));
  }, 30_000);

  afterEach(() => setLinkOverpaymentSink(null));

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  async function capturedLink(maxUses: number) {
    const merchant = await pay.createMerchant({ userId: randomUUID(), pricing: { feeBps: 100 }, status: 'active', kybStatus: 'approved' });
    const link = await pay.createPaymentLink({
      merchantId: merchant.id,
      label: 'TEST invoice',
      amount: amt('10'),
      currency: 'USDT',
      maxUses,
    });
    return { merchant, link };
  }
  async function openPayment(token: string): Promise<string> {
    const { session } = await pay.openCheckoutSession({ linkToken: token, geoCountry: 'DE', method: 'crypto' });
    const [row] = await sql<Array<{ payment_id: string }>>`
      SELECT payment_id FROM pay.checkout_sessions WHERE id = ${session.id}`;
    return row!.payment_id;
  }
  async function payAndCapture(paymentId: string) {
    const address = await chain.acceptanceAddress(paymentId, 'USDT');
    chain.credit({ address, assetId: 'USDT', amount: amt('10'), from: '0xbuyer', confirmations: 12 });
    await pay.authorize(paymentId);
    await pay.capture(paymentId);
  }
  const overpayments = () =>
    sql<Array<{ payment_id: string; reason: string; uses_before: number; max_uses: number | null; amount: string; currency: string }>>`
      SELECT payment_id, reason, uses_before, max_uses, amount::text AS amount, currency FROM pay.link_overpayments ORDER BY recorded_at`;

  it('refuses a second checkout on a maxUses: 1 link while the first payment can still be paid, and writes nothing', async () => {
    const { link } = await capturedLink(1);
    await openPayment(link.token);
    // The first session expiring does not expire its payment: it still holds the single use.
    await sql`UPDATE pay.checkout_sessions SET status = 'expired', expires_at = now() - interval '1 minute'`;
    const before = await sql<Array<{ n: number }>>`SELECT count(*)::int AS n FROM pay.payments`;
    await expect(pay.openCheckoutSession({ linkToken: link.token, geoCountry: 'DE', method: 'crypto' })).rejects.toMatchObject({
      code: 'pay.link_exhausted',
      detail: { waiting: 1 },
    });
    const after = await sql<Array<{ n: number }>>`SELECT count(*)::int AS n FROM pay.payments`;
    expect(after[0]!.n).toBe(before[0]!.n);
    const sessions = await sql<Array<{ n: number }>>`SELECT count(*)::int AS n FROM pay.checkout_sessions`;
    expect(sessions[0]!.n).toBe(1);
  });

  it('lets a capped link open as many payments as it has uses left, and no more', async () => {
    const { link } = await capturedLink(2);
    await openPayment(link.token);
    await openPayment(link.token);
    await expect(pay.openCheckoutSession({ linkToken: link.token, geoCountry: 'DE', method: 'crypto' })).rejects.toMatchObject({
      code: 'pay.link_exhausted',
    });
  });

  it('captures a payment past the link’s last use and records it for review with an alert', async () => {
    // Two payments opened while the link allowed two, then the cap became one: what a link opened before this fix holds.
    const { merchant, link } = await capturedLink(2);
    const first = await openPayment(link.token);
    const second = await openPayment(link.token);
    await sql`UPDATE pay.payment_links SET max_uses = 1 WHERE id = ${link.id}`;

    await payAndCapture(second);
    expect(await overpayments()).toEqual([]);
    expect(alerts).toEqual([]);

    await payAndCapture(first);
    const [view] = await sql<Array<{ status: string }>>`SELECT status::text FROM pay.payments WHERE id = ${first}`;
    expect(view!.status).toBe('captured');
    expect(await overpayments()).toEqual([
      { payment_id: first, reason: 'link_used_up', uses_before: 1, max_uses: 1, amount: '10.000000000000000000', currency: 'USDT' },
    ]);
    expect(alerts).toEqual([
      {
        paymentId: first,
        linkId: link.id,
        merchantId: merchant.id,
        reason: 'link_used_up',
        usesBefore: 1,
        maxUses: 1,
        amount: '10',
        currency: 'USDT',
      },
    ]);
  });

  it('records a payment captured on a single-use link switched off after it was opened (void, reissue)', async () => {
    const { link } = await capturedLink(1);
    const paymentId = await openPayment(link.token);
    await sql`UPDATE pay.payment_links SET active = false WHERE id = ${link.id}`;
    await payAndCapture(paymentId);
    expect((await overpayments()).map((r) => [r.payment_id, r.reason, r.uses_before])).toEqual([[paymentId, 'link_inactive', 0]]);
    expect(alerts.map((a) => a.reason)).toEqual(['link_inactive']);
  });

  it('records nothing for the one payment a single-use link was opened for', async () => {
    const { link } = await capturedLink(1);
    await payAndCapture(await openPayment(link.token));
    expect(await overpayments()).toEqual([]);
    expect(alerts).toEqual([]);
    await expect(pay.openCheckoutSession({ linkToken: link.token, geoCountry: 'DE', method: 'crypto' })).rejects.toMatchObject({
      code: 'pay.link_exhausted',
    });
  });
});
