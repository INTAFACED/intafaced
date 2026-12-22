import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryLedger, formatAmount, merchantClearing, merchantProceeds, parseAmount as amt } from '@intafaced/ledger-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PostgresDisputeCaseStore } from './fraud/dispute-case-store.js';
import { payLedgerOver } from './ledger-client.js';
import { memoryPayoutDestinations } from './merchant-payout-destination.js';
import { truncatePayForTest } from './payment-events-test-reset.js';
import { PayService, type PaymentView } from './payment-service.js';
import { REFUND_RETURNED_INTO_DISPUTE_KIND } from './payment-service/refund-dispute-gate.js';
import { CardSandboxAdapter } from './rails/card-sandbox.js';
import { railFailure } from './rails/rail-adapter.js';
import { RailRegistry } from './rails/registry.js';
import { signPayload } from './rails/webhook-signature.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

const SECRET = 'svc-pay-test-secret-at-least-32-characters';
const MERCHANT_USER = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-06-01T00:00:00.000Z');

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) {
    const parsed = new URL(envUrl);
    const name = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
    if (!name.endsWith('_test')) parsed.pathname = '/intafaced_test';
    return { url: parsed.toString(), stop: async () => undefined };
  }
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('intafaced_refund_dispute_race_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

describe('a dispute racing a refund never pays the payer twice', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];
  let ledger: MemoryLedger;
  let card: CardSandboxAdapter;
  let pay: PayService;

  beforeAll(async () => {
    const admin = await openAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'pay', url: admin.url, migrations });
    sql = db.sql;
  });

  beforeEach(async () => {
    await truncatePayForTest(
      sql,
      'pay',
      `TRUNCATE pay.checkout_sessions, pay.payment_links, pay.settlements, pay.payment_events, pay.payments, pay.payment_profiles, pay.merchants, pay.control_audit RESTART IDENTITY CASCADE`,
    );
    ledger = new MemoryLedger();
    card = new CardSandboxAdapter({ secret: SECRET, toleranceSeconds: 300, now: () => NOW });
    pay = new PayService(sql, payLedgerOver(ledger), new RailRegistry([card]), {
      now: () => NOW,
      payoutDestinations: memoryPayoutDestinations(),
      linkDefaultTtlDays: 30,
      linkMaxTtlDays: 365,
      checkoutSessionTtlSeconds: 900,
      maxOpenSessionsPerLink: 25,
      disputeCases: new PostgresDisputeCaseStore(sql),
    });
  });

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  });

  function deliver(payment: PaymentView, type: string, disputeId: string, id: string, amount: string) {
    const body = JSON.stringify({ id, type, ref: payment.railRef, assetId: 'USDT', disputeId, amount });
    const timestamp = Math.floor(NOW.getTime() / 1000).toString();
    return pay.handleWebhook('card-sandbox', {
      headers: { 'x-sandbox-signature': signPayload(SECRET, timestamp, body), 'x-sandbox-timestamp': timestamp },
      body,
    });
  }

  const clearingOf = async (merchantId: string) => formatAmount((await ledger.balance(merchantClearing(merchantId, 'USDT'))).amount);
  const proceedsOf = async (merchantId: string) => formatAmount((await ledger.balance(merchantProceeds(merchantId, 'USDT'))).amount);
  const refundPosts = () => ledger.journal().filter((tx) => tx.reason === 'payment.refunded');

  async function captureCard(merchantId: string, amount: string): Promise<PaymentView> {
    const created = await pay.createPayment({
      merchantId,
      amount: amt(amount),
      assetId: 'USDT',
      method: 'card',
      railAdapter: 'card-sandbox',
      instrument: { kind: 'card', token: 'tok_ok' },
    });
    const authorized = await pay.authorize(created.id);
    await pay.capture(authorized.id);
    const payment = await pay.getPayment(authorized.id);
    if (!payment.railRef) throw new Error('captured card payment has no rail ref');
    return payment;
  }

  // Catches: the gate not wired into the refund path, or reading plans outside the payment lock, so a refund in the webhook's gap drains another payment's clearing; only a real Postgres run shows the lock order.
  it('refuses a refund after the chargeback opening booked but before the payment is marked disputed, keeping the other payment’s clearing', async () => {
    const merchant = await pay.createMerchant({ userId: MERCHANT_USER, pricing: { feeBps: 0 } });
    const p1 = await captureCard(merchant.id, '100');
    await captureCard(merchant.id, '50');

    await pay.openChargeback({ disputeId: 'dp-gap-1', paymentId: p1.id, merchantId: merchant.id, amount: '100', assetId: 'USDT' });
    expect((await pay.getPayment(p1.id)).status).toBe('captured');
    expect(await clearingOf(merchant.id)).toBe('50');

    await expect(pay.refund(p1.id, amt('50'), { refundId: 'rf-gap-1' })).rejects.toMatchObject({
      code: 'pay.refund_disputed',
      detail: { paymentId: p1.id, disputeId: 'dp-gap-1' },
    });
    expect(refundPosts()).toHaveLength(0);
    expect(await clearingOf(merchant.id)).toBe('50');
    const [posted] = await sql<Array<{ n: number }>>`
      SELECT count(*)::int AS n FROM pay.payment_events WHERE payment_id = ${p1.id} AND event = 'refund.posted'
    `;
    expect(posted?.n).toBe(0);
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  // Catches: a won dispute leaving the payment unrefundable because its plan or case is still read as live; the real webhook path writes the won effect the unit fake only imitates.
  it('lets the refund through again once the dispute is won and the chargeback reversed', async () => {
    const merchant = await pay.createMerchant({ userId: MERCHANT_USER, pricing: { feeBps: 0 } });
    const p1 = await captureCard(merchant.id, '100');

    await deliver(p1, 'dispute.opened', 'dp-won-1', 'evt-won-open', '100');
    await expect(pay.refund(p1.id, amt('40'), { refundId: 'rf-won-1' })).rejects.toMatchObject({ code: 'pay.nothing_captured' });
    expect(refundPosts()).toHaveLength(0);

    await deliver(p1, 'dispute.won', 'dp-won-1', 'evt-won-won', '100');
    expect((await pay.getPayment(p1.id)).status).toBe('captured');
    expect(await clearingOf(merchant.id)).toBe('100');

    const refunded = await pay.refund(p1.id, amt('40'), { refundId: 'rf-won-1' });
    expect(refunded.refundedAmount).toBe(amt('40'));
    expect(await clearingOf(merchant.id)).toBe('60');
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  // Catches: the gate refusing a refund whose ledger post already happened, stranding its money between clearing and the rail; resumes and in-flight refunds run past the gate only by its placement.
  it('keeps finishing a refund that was already in flight when the dispute arrived', async () => {
    const merchant = await pay.createMerchant({ userId: MERCHANT_USER, pricing: { feeBps: 0 } });
    const p1 = await captureCard(merchant.id, '100');
    const realRefund = card.refund.bind(card);
    card.refund = async (...args) => {
      await deliver(p1, 'dispute.opened', 'dp-inflight-1', 'evt-inflight-1', '60');
      return realRefund(...args);
    };
    await pay.refund(p1.id, amt('40'), { refundId: 'rf-inflight-1' });
    card.refund = realRefund;

    const [done] = await sql<Array<{ n: number }>>`
      SELECT count(*)::int AS n FROM pay.payment_events WHERE payment_id = ${p1.id} AND event = 'refunded'
    `;
    expect(done?.n).toBe(1);
    expect(await clearingOf(merchant.id)).toBe('0');
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  // Catches: a refund returned after a dispute was paid from proceeds leaving money stranded in clearing with no break, or a correction posted without a person; the ledger reconciles either way.
  it('records a break, and moves nothing, when a refund comes back after a dispute was paid from the merchant balance around it', async () => {
    const merchant = await pay.createMerchant({ userId: MERCHANT_USER, pricing: { feeBps: 0 } });
    const p0 = await captureCard(merchant.id, '100');
    await pay.settleWindow({
      merchantId: merchant.id,
      window: 'w-p0',
      assetId: 'USDT',
      from: new Date(0),
      to: new Date('2099-01-01T00:00:00Z'),
    });
    expect((await pay.getPayment(p0.id)).status).toBe('settled');
    expect(await proceedsOf(merchant.id)).toBe('100');

    const p1 = await captureCard(merchant.id, '100');
    card.refund = async (ref, amount, opts) => {
      await deliver(p1, 'dispute.opened', 'dp-back-1', 'evt-back-1', '100');
      return railFailure({
        railRef: ref,
        amount,
        assetId: opts?.assetId ?? 'USDT',
        failureCode: 'refund.declined',
        failureReason: 'declined by the test rail',
        at: NOW,
      });
    };
    await expect(pay.refund(p1.id, amt('100'), { refundId: 'rf-back-1' })).rejects.toMatchObject({ code: 'pay.rail_failed' });

    expect(await proceedsOf(merchant.id)).toBe('0');
    expect(await clearingOf(merchant.id)).toBe('100');
    const breaks = await sql<Array<{ outcome: string; after: Record<string, string>; before: Record<string, string> }>>`
      SELECT outcome, after, before FROM pay.control_audit WHERE kind = ${REFUND_RETURNED_INTO_DISPUTE_KIND}
    `;
    expect(breaks).toHaveLength(1);
    expect(breaks[0]!.outcome).toBe('break');
    expect(breaks[0]!.after).toMatchObject({
      paymentId: p1.id,
      disputeId: 'dp-back-1',
      refundId: 'rf-back-1',
      returned: '100',
      owedBack: '100',
    });
    expect(breaks[0]!.before).toMatchObject({ fromClearing: '0', fromMerchantBalance: '100', shortfall: '0' });
    expect(ledger.journal().filter((tx) => tx.reason.startsWith('pay.chargeback'))).toHaveLength(1);
    expect(ledger.reconcile()).toEqual({ ok: true });
  });
});
