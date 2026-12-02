import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import {
  MemoryLedger,
  formatAmount,
  insuranceFund,
  merchantClearing,
  merchantProceeds,
  parseAmount as amt,
  recipes,
  type MemoryLedgerBook,
  type PostRequest,
} from '@intafaced/ledger-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PostgresDisputeCaseStore } from './fraud/dispute-case-store.js';
import { payLedgerOver } from './ledger-client.js';
import { memoryPayoutDestinations } from './merchant-payout-destination.js';
import { truncatePayForTest } from './payment-events-test-reset.js';
import { PayService, type PaymentView } from './payment-service.js';
import { CardSandboxAdapter } from './rails/card-sandbox.js';
import { RailRegistry } from './rails/registry.js';
import { signPayload } from './rails/webhook-signature.js';

/**
 * Clearing is pooled per merchant. A chargeback's `fromClearing` leg must never
 * take more than what is still in clearing for the disputed payment itself (0 once
 * settled), or it debits other unsettled payments' clearing and breaks their
 * settlement posts.
 */

const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

const SECRET = 'svc-pay-test-secret-at-least-32-characters';
const MERCHANT_USER = '11111111-1111-4111-8111-111111111111';

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) {
    const parsed = new URL(envUrl);
    const name = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
    if (!name.endsWith('_test')) parsed.pathname = '/intafaced_test';
    return { url: parsed.toString(), stop: async () => undefined };
  }
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('intafaced_chargeback_settled_clearing_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

describe('chargeback fromClearing is capped at what the disputed payment still holds in clearing', { timeout: 30_000 }, () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];
  let ledger: MemoryLedger;
  let card: CardSandboxAdapter;
  let store: PostgresDisputeCaseStore;
  let pay: PayService;
  let lostSettlementReply: boolean;
  let beforeOpeningPost: (() => Promise<void>) | undefined;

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
      `TRUNCATE pay.checkout_sessions, pay.payment_links, pay.settlements, pay.payment_events, pay.payments, pay.payment_profiles, pay.merchants RESTART IDENTITY CASCADE`,
    );
    ledger = new MemoryLedger();
    lostSettlementReply = false;
    beforeOpeningPost = undefined;
    const wrappedLedger: MemoryLedgerBook = {
      post: async (request: PostRequest) => {
        if (request.reason === 'pay.chargeback.opened' && beforeOpeningPost) {
          const hook = beforeOpeningPost;
          beforeOpeningPost = undefined;
          await hook();
        }
        if (lostSettlementReply && request.reason === 'pay.settled') {
          await ledger.post(request);
          throw new Error('simulated lost reply after settlement booked');
        }
        return ledger.post(request);
      },
      balance: (ref) => ledger.balance(ref),
      balances: (ownerType, ownerId) => ledger.balances(ownerType, ownerId),
      getTx: (txId) => ledger.getTx(txId),
      getTxByKey: (key) => ledger.getTxByKey(key),
    };
    store = new PostgresDisputeCaseStore(sql);
    card = new CardSandboxAdapter({ secret: SECRET, toleranceSeconds: 300 });
    pay = new PayService(sql, payLedgerOver(wrappedLedger), new RailRegistry([card]), {
      payoutDestinations: memoryPayoutDestinations(),
      linkDefaultTtlDays: 30,
      linkMaxTtlDays: 365,
      checkoutSessionTtlSeconds: 900,
      maxOpenSessionsPerLink: 25,
      disputeCases: store,
    });
  }, 30_000);

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  function signed(payload: Record<string, unknown>) {
    const body = JSON.stringify(payload);
    const timestamp = Math.floor(Date.now() / 1000).toString();
    return {
      headers: { 'x-sandbox-signature': signPayload(SECRET, timestamp, body), 'x-sandbox-timestamp': timestamp },
      body,
    };
  }

  function deliver(payment: PaymentView, type: string, disputeId: string, id: string, amount: string) {
    return pay.handleWebhook('card-sandbox', signed({ id, type, ref: payment.railRef, assetId: 'USDT', disputeId, amount }));
  }

  async function clearingOf(merchantId: string): Promise<string> {
    return formatAmount((await ledger.balance(merchantClearing(merchantId, 'USDT'))).amount);
  }

  async function proceedsOf(merchantId: string): Promise<string> {
    return formatAmount((await ledger.balance(merchantProceeds(merchantId, 'USDT'))).amount);
  }

  async function createMerchant() {
    return pay.createMerchant({ userId: MERCHANT_USER, pricing: { feeBps: 0 } });
  }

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

  const wideWindow = (window: string, merchantId: string) => ({
    merchantId,
    window,
    assetId: 'USDT',
    from: new Date(Date.now() - 24 * 3600_000),
    to: new Date(Date.now() + 24 * 3600_000),
  });

  it('a chargeback on settled P1 (100) leaves captured P2 (50) in clearing so P2 settles cleanly', async () => {
    const merchant = await createMerchant();
    const p1 = await captureCard(merchant.id, '100');
    expect(await clearingOf(merchant.id)).toBe('100');

    const s1 = await pay.settleWindow(wideWindow('w-p1', merchant.id));
    expect(s1.status).toBe('posted');
    expect(await clearingOf(merchant.id)).toBe('0');
    expect(await proceedsOf(merchant.id)).toBe('100');

    const p2 = await captureCard(merchant.id, '50');
    expect(await clearingOf(merchant.id)).toBe('50');

    await deliver(p1, 'dispute.opened', 'dp-settled-1', 'evt-settled-1', '100');

    // P1 is settled, so its clearing share is 0: clearing must still hold P2's full 50.
    expect(await clearingOf(merchant.id)).toBe('50');
    expect(await proceedsOf(merchant.id)).toBe('0');

    const s2 = await pay.settleWindow(wideWindow('w-p2', merchant.id));
    expect(s2.status).toBe('posted');
    expect((await pay.getPayment(p2.id)).status).toBe('settled');
    expect(await clearingOf(merchant.id)).toBe('0');
    expect(await proceedsOf(merchant.id)).toBe('50');
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('when settled P1 proceeds are drained, a chargeback takes shortfall/refusal instead of P2 clearing', async () => {
    const merchant = await createMerchant();
    const p1 = await captureCard(merchant.id, '100');
    await pay.settleWindow(wideWindow('w-drain-p1', merchant.id));
    await pay.refund(p1.id, amt('70'), { refundId: 'rf-drain-70' });
    await ledger.post(
      recipes.chargebackShortfallRecovered({
        disputeId: 'seed-insurance-70',
        paymentId: p1.id,
        merchantId: merchant.id,
        assetId: 'USDT',
        rail: 'card-sandbox',
        amount: amt('70'),
      }),
    );
    card.setPartnerTerms(merchant.id, { shortfallCover: { known: true, who: 'house' } });

    const p2 = await captureCard(merchant.id, '50');
    expect(await clearingOf(merchant.id)).toBe('50');
    expect(await proceedsOf(merchant.id)).toBe('30');

    await deliver(p1, 'dispute.opened', 'dp-drain-1', 'evt-drain-1', '100');

    expect(await clearingOf(merchant.id)).toBe('50');
    expect(await proceedsOf(merchant.id)).toBe('0');
    expect(formatAmount((await ledger.balance(insuranceFund('USDT'))).amount)).toBe('0');

    const s2 = await pay.settleWindow(wideWindow('w-drain-p2', merchant.id));
    expect(s2.status).toBe('posted');
    expect((await pay.getPayment(p2.id)).status).toBe('settled');
    expect(await clearingOf(merchant.id)).toBe('0');
    expect(await proceedsOf(merchant.id)).toBe('50');
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('a settled payment already marked disputed still has 0 clearing share when openChargeback runs', async () => {
    const merchant = await createMerchant();
    const p1 = await captureCard(merchant.id, '100');
    await pay.settleWindow(wideWindow('w-op-p1', merchant.id));
    const p2 = await captureCard(merchant.id, '50');

    // Operator route marks disputed before calling openChargeback.
    await pay.markDisputed(p1.id, { disputeId: 'dp-op-1' });
    expect((await pay.getPayment(p1.id)).status).toBe('disputed');

    await pay.openChargeback({
      disputeId: 'dp-op-1',
      paymentId: p1.id,
      merchantId: merchant.id,
      amount: '100',
      assetId: 'USDT',
    });

    expect(await clearingOf(merchant.id)).toBe('50');
    expect(await proceedsOf(merchant.id)).toBe('0');

    const s2 = await pay.settleWindow(wideWindow('w-op-p2', merchant.id));
    expect(s2.status).toBe('posted');
    expect((await pay.getPayment(p2.id)).status).toBe('settled');
    expect(await clearingOf(merchant.id)).toBe('0');
    expect(await proceedsOf(merchant.id)).toBe('50');
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('caps fromClearing on an unsettled payment at captured minus refunded, protecting other payments', async () => {
    const merchant = await createMerchant();
    await captureCard(merchant.id, '100');
    await pay.settleWindow(wideWindow('w-ref-p0', merchant.id));

    const p1 = await captureCard(merchant.id, '100');
    await pay.refund(p1.id, amt('60'), { refundId: 'rf-p1-60' });
    const p2 = await captureCard(merchant.id, '50');
    expect(await clearingOf(merchant.id)).toBe('90');
    expect(await proceedsOf(merchant.id)).toBe('100');

    await deliver(p1, 'dispute.opened', 'dp-ref-1', 'evt-ref-1', '100');

    // P1 only had 40 left in clearing; the remaining 60 comes from proceeds, leaving P2's 50 intact.
    expect(await clearingOf(merchant.id)).toBe('50');
    expect(await proceedsOf(merchant.id)).toBe('40');

    const s2 = await pay.settleWindow(wideWindow('w-ref-p2', merchant.id));
    expect(s2.status).toBe('posted');
    expect((await pay.getPayment(p2.id)).status).toBe('settled');
    expect(await clearingOf(merchant.id)).toBe('0');
    expect(await proceedsOf(merchant.id)).toBe('90');
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('caps fromClearing on a second dispute at what prior open disputes left of the payment in clearing', async () => {
    const merchant = await createMerchant();
    await captureCard(merchant.id, '100');
    await pay.settleWindow(wideWindow('w-multi-p0', merchant.id));

    const p1 = await captureCard(merchant.id, '100');
    const p2 = await captureCard(merchant.id, '50');
    expect(await clearingOf(merchant.id)).toBe('150');

    await deliver(p1, 'dispute.opened', 'dp-multi-1', 'evt-multi-1', '60');
    expect(await clearingOf(merchant.id)).toBe('90');

    await deliver(p1, 'dispute.opened', 'dp-multi-2', 'evt-multi-2', '60');
    // P1 only had 40 left in clearing; the other 20 comes from proceeds, leaving P2's 50 untouched.
    expect(await clearingOf(merchant.id)).toBe('50');
    expect(await proceedsOf(merchant.id)).toBe('80');

    const s2 = await pay.settleWindow(wideWindow('w-multi-p2', merchant.id));
    expect(s2.status).toBe('posted');
    expect((await pay.getPayment(p2.id)).status).toBe('settled');
    expect(await clearingOf(merchant.id)).toBe('0');
    expect(await proceedsOf(merchant.id)).toBe('130');
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('a pending settlement whose ledger post already booked leaves 0 clearing share for P1 even before SQL catches up', async () => {
    const merchant = await createMerchant();
    const p1 = await captureCard(merchant.id, '100');

    lostSettlementReply = true;
    await expect(pay.settleWindow(wideWindow('w-lost-p1', merchant.id))).rejects.toThrow(/lost reply/);
    lostSettlementReply = false;
    // P1's settlement already moved 100 from clearing to proceeds on the ledger, though no `settled` event committed yet.
    expect(await clearingOf(merchant.id)).toBe('0');
    expect(await proceedsOf(merchant.id)).toBe('100');

    const p2 = await captureCard(merchant.id, '50');
    expect(await clearingOf(merchant.id)).toBe('50');

    await deliver(p1, 'dispute.opened', 'dp-lost-1', 'evt-lost-1', '100');
    expect(await clearingOf(merchant.id)).toBe('50');
    expect(await proceedsOf(merchant.id)).toBe('0');

    const s1 = await pay.settleWindow(wideWindow('w-lost-p1', merchant.id));
    expect(s1.status).toBe('posted');
    const s2 = await pay.settleWindow(wideWindow('w-lost-p2', merchant.id));
    expect(s2.status).toBe('posted');
    expect((await pay.getPayment(p2.id)).status).toBe('settled');
    expect(await clearingOf(merchant.id)).toBe('0');
    expect(await proceedsOf(merchant.id)).toBe('50');
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('refuses a chargeback on settled P1 when proceeds are empty and shortfall cover is not known, leaving P2 clearing untouched', async () => {
    const merchant = await createMerchant();
    const p1 = await captureCard(merchant.id, '100');
    await pay.settleWindow(wideWindow('w-unfunded-p1', merchant.id));
    await pay.refund(p1.id, amt('100'), { refundId: 'rf-drain-100' });
    const p2 = await captureCard(merchant.id, '50');

    await deliver(p1, 'dispute.opened', 'dp-unfunded-1', 'evt-unfunded-1', '100');
    const row = await store.get('dp-unfunded-1');
    expect(row?.ledgerWire).toBe('refused');
    expect(row?.ledgerRefuse?.code).toBe('pay.chargeback_shortfall_unfunded');
    expect(await clearingOf(merchant.id)).toBe('50');
    expect(ledger.journal().filter((tx) => tx.reason.startsWith('pay.chargeback'))).toHaveLength(0);

    const s2 = await pay.settleWindow(wideWindow('w-unfunded-p2', merchant.id));
    expect(s2.status).toBe('posted');
    expect((await pay.getPayment(p2.id)).status).toBe('settled');
    expect(await clearingOf(merchant.id)).toBe('0');
    expect(await proceedsOf(merchant.id)).toBe('50');
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('a won dispute returns its fromClearing share to the payment cap for a later dispute', async () => {
    const merchant = await createMerchant();
    const p1 = await captureCard(merchant.id, '100');
    const p2 = await captureCard(merchant.id, '50');
    expect(await clearingOf(merchant.id)).toBe('150');

    await deliver(p1, 'dispute.opened', 'dp-win-1', 'evt-win-open-1', '60');
    expect(await clearingOf(merchant.id)).toBe('90');
    await deliver(p1, 'dispute.won', 'dp-win-1', 'evt-win-1', '60');
    expect(await clearingOf(merchant.id)).toBe('150');

    await deliver(p1, 'dispute.opened', 'dp-win-2', 'evt-win-open-2', '100');
    expect(await clearingOf(merchant.id)).toBe('50');
    expect(await proceedsOf(merchant.id)).toBe('0');

    const s2 = await pay.settleWindow(wideWindow('w-win-p2', merchant.id));
    expect(s2.status).toBe('posted');
    expect((await pay.getPayment(p2.id)).status).toBe('settled');
    expect(await clearingOf(merchant.id)).toBe('0');
    expect(await proceedsOf(merchant.id)).toBe('50');
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('a slow clearing chargeback opening exceeding deadlock_timeout does not deadlock with concurrent settlement on an undisputed payment', async () => {
    const merchant = await createMerchant();
    const p1 = await captureCard(merchant.id, '100');
    const p2 = await captureCard(merchant.id, '100');
    expect(await clearingOf(merchant.id)).toBe('200');

    // Operator-route openChargeback leaves P1 in `captured` while its ledger post takes >1s (default Postgres deadlock_timeout)
    // and settlement concurrently runs for the merchant (P1 + undisputed P2).
    let settlePromise: ReturnType<PayService['settleWindow']> | undefined;
    beforeOpeningPost = async () => {
      settlePromise = pay.settleWindow(wideWindow('w-race-slow', merchant.id));
      for (let i = 0; i < 40; i += 1) {
        const waiting = await sql`
          SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND NOT granted
        `;
        if (Number(waiting[0]?.n ?? 0) > 0) break;
        await sql`SELECT pg_sleep(0.05)`;
      }
      await sql`SELECT pg_sleep(1.2)`;
    };

    const opened = await pay.openChargeback({
      disputeId: 'dp-race-slow',
      paymentId: p1.id,
      merchantId: merchant.id,
      amount: '100',
      assetId: 'USDT',
    });
    expect(opened.openingTxId).toBeTruthy();

    const s = await settlePromise!;
    expect(s.status).toBe('posted');
    expect(formatAmount(s.gross)).toBe('100');

    expect((await pay.getPayment(p2.id)).status).toBe('settled');
    expect((await pay.getPayment(p1.id)).status).toBe('captured');
    expect(await clearingOf(merchant.id)).toBe('0');
    expect(await proceedsOf(merchant.id)).toBe('100');
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('settlement checks the ledger by dispute opening key when a clearing debit booked without a DB effect row', async () => {
    const merchant = await createMerchant();
    const p1 = await captureCard(merchant.id, '100');
    const p2 = await captureCard(merchant.id, '50');
    expect(await clearingOf(merchant.id)).toBe('150');

    // Simulate a crash after the opening debit booked on the ledger but before `chargeback.ledger_effect` committed.
    const disputeId = 'dp-booked-no-effect';
    await sql`
      INSERT INTO pay.payment_events (payment_id, event, payload)
      VALUES (
        ${p1.id},
        'chargeback.opening_planned',
        ${sql.json({
          disputeId,
          amount: '100',
          fromClearing: '100',
          fromMerchantBalance: '0',
          shortfall: '0',
          settledPot: 'proceeds',
        } as never)}
      )
    `;
    await ledger.post(
      recipes.chargebackOpen({
        disputeId,
        paymentId: p1.id,
        merchantId: merchant.id,
        merchantUserId: MERCHANT_USER,
        assetId: 'USDT',
        rail: 'card-sandbox',
        fromClearing: amt('100'),
        fromMerchantBalance: 0n,
      }),
    );
    expect(await clearingOf(merchant.id)).toBe('50');

    const s = await pay.settleWindow(wideWindow('w-booked-no-effect', merchant.id));
    expect(s.status).toBe('posted');
    expect(formatAmount(s.gross)).toBe('50');
    expect((await pay.getPayment(p2.id)).status).toBe('settled');
    expect((await pay.getPayment(p1.id)).status).toBe('captured');
    expect(await clearingOf(merchant.id)).toBe('0');
    expect(await proceedsOf(merchant.id)).toBe('50');
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('concurrent distinct disputes on unsettled P1 serialize their clearing cap so P2 keeps its full 50', async () => {
    const merchant = await createMerchant();
    await captureCard(merchant.id, '100');
    await pay.settleWindow(wideWindow('w-conc-p0', merchant.id));

    const p1 = await captureCard(merchant.id, '100');
    const p2 = await captureCard(merchant.id, '50');
    expect(await clearingOf(merchant.id)).toBe('150');
    expect(await proceedsOf(merchant.id)).toBe('100');

    await Promise.all([
      deliver(p1, 'dispute.opened', 'dp-conc-1', 'evt-conc-1', '60'),
      deliver(p1, 'dispute.opened', 'dp-conc-2', 'evt-conc-2', '60'),
    ]);

    expect(await clearingOf(merchant.id)).toBe('50');
    expect(await proceedsOf(merchant.id)).toBe('80');

    const s2 = await pay.settleWindow(wideWindow('w-conc-p2', merchant.id));
    expect(s2.status).toBe('posted');
    expect((await pay.getPayment(p2.id)).status).toBe('settled');
    expect(await clearingOf(merchant.id)).toBe('0');
    expect(await proceedsOf(merchant.id)).toBe('130');
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('revalidates an unbooked stored plan after P1 settles so replay draws from proceeds instead of P2 clearing', async () => {
    const merchant = await createMerchant();
    const p1 = await captureCard(merchant.id, '100');
    await pay.settleWindow(wideWindow('w-stale-p1', merchant.id));
    const p2 = await captureCard(merchant.id, '50');

    // Simulate a pre-existing unbooked plan whose fromClearing was planned before P1 settled.
    await sql`
      INSERT INTO pay.payment_events (payment_id, event, payload)
      VALUES (
        ${p1.id},
        'chargeback.opening_planned',
        ${sql.json({
          disputeId: 'dp-stale-replay',
          amount: '100',
          fromClearing: '100',
          fromMerchantBalance: '0',
          shortfall: '0',
          settledPot: 'proceeds',
        } as never)}
      )
    `;

    await deliver(p1, 'dispute.opened', 'dp-stale-replay', 'evt-stale-replay', '100');

    expect(await clearingOf(merchant.id)).toBe('50');
    expect(await proceedsOf(merchant.id)).toBe('0');

    const s2 = await pay.settleWindow(wideWindow('w-stale-p2', merchant.id));
    expect(s2.status).toBe('posted');
    expect((await pay.getPayment(p2.id)).status).toBe('settled');
    expect(await clearingOf(merchant.id)).toBe('0');
    expect(await proceedsOf(merchant.id)).toBe('50');
    expect(ledger.reconcile()).toEqual({ ok: true });
  });
});
