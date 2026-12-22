import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryLedger, formatAmount, merchantClearing, parseAmount as amt } from '@intafaced/ledger-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { memoryPayoutDestinations } from './merchant-payout-destination.js';
import { PayService, type PaymentView, type WebhookOutcome } from './payment-service.js';
import { truncatePayForTest } from './payment-events-test-reset.js';
import { WEBHOOK_CAPTURE_AFTER_FAILURE_KIND, WEBHOOK_EVENT_CONFLICT_KIND } from './payment-service/webhook-replay.js';
import { CardSandboxAdapter } from './rails/card-sandbox.js';
import { RailRegistry } from './rails/registry.js';
import { signPayload } from './rails/webhook-signature.js';
import { payLedgerOver } from './ledger-client.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

const SECRET = 'svc-pay-test-secret-at-least-32-characters';
const merchantUser = (n: number) => `11111111-1111-4111-8111-${n.toString().padStart(12, '0')}`;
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
    .withDatabase('intafaced_webhook_replay_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('PH-merchant-10: incoming provider callbacks replayed or reordered give one effect', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];
  let ledger: MemoryLedger;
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
      `TRUNCATE pay.control_audit, pay.checkout_sessions, pay.payment_links, pay.settlements, pay.payment_events, pay.payments, pay.payment_profiles, pay.merchants RESTART IDENTITY CASCADE`,
    );
    ledger = new MemoryLedger();
    const card = new CardSandboxAdapter({ secret: SECRET, toleranceSeconds: 300, now: () => NOW });
    pay = new PayService(sql, payLedgerOver(ledger), new RailRegistry([card]), {
      now: () => NOW,
      payoutDestinations: memoryPayoutDestinations(),
      linkDefaultTtlDays: 30,
      linkMaxTtlDays: 365,
      checkoutSessionTtlSeconds: 900,
      maxOpenSessionsPerLink: 25,
    });
  });

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  });

  function signed(payload: Record<string, unknown>) {
    const body = JSON.stringify(payload);
    const timestamp = Math.floor(NOW.getTime() / 1000).toString();
    return {
      headers: { 'x-sandbox-signature': signPayload(SECRET, timestamp, body), 'x-sandbox-timestamp': timestamp },
      body,
    };
  }

  const deliver = (payload: Record<string, unknown>) => pay.handleWebhook('card-sandbox', signed(payload));

  async function merchantId(n = 1): Promise<string> {
    return (await pay.createMerchant({ userId: merchantUser(n), pricing: { feeBps: 0 } })).id;
  }

  async function authorized(merchant: string, amount = '100'): Promise<PaymentView> {
    const created = await pay.createPayment({
      merchantId: merchant,
      amount: amt(amount),
      assetId: 'USDT',
      method: 'card',
      railAdapter: 'card-sandbox',
      instrument: { kind: 'card', token: 'tok_ok' },
    });
    const payment = await pay.authorize(created.id);
    if (!payment.railRef) throw new Error('authorized card payment has no rail ref');
    return payment;
  }

  const clearingOf = async (merchant: string) => formatAmount((await ledger.balance(merchantClearing(merchant, 'USDT'))).amount);
  const statusOf = async (paymentId: string) => (await pay.getPayment(paymentId)).status;
  const audits = (kind: string) =>
    sql<Array<{ after: Record<string, unknown>; before: Record<string, unknown> }>>`
      SELECT before, after FROM pay.control_audit WHERE kind = ${kind} ORDER BY seq
    `;
  const markers = (eventId: string) =>
    sql<Array<{ payment_id: string; event: string }>>`
      SELECT payment_id, event FROM pay.payment_events WHERE rail_event_id = ${`card-sandbox:${eventId}`}
    `;
  const captures = (paymentId: string) =>
    sql<Array<{ id: string }>>`SELECT id FROM pay.payment_events WHERE payment_id = ${paymentId} AND event = 'captured'`;

  describe('replayed', () => {
    // Catches: the reused-id check comparing arrival time, so a rail that omits occurredAt has its own retries refused and flagged; the existing replay tests always send the same parsed time.
    it('a retry that leaves out when it happened is the same delivery: answered duplicate, nothing flagged', async () => {
      const m = await merchantId();
      const p = await authorized(m);
      const payload = { id: 'evt_no_time', type: 'captured', ref: p.railRef, amount: '100', assetId: 'USDT' };

      expect(await deliver(payload)).toMatchObject({ applied: true, duplicate: false });
      const journal = ledger.journal().length;
      for (let i = 0; i < 3; i++) expect(await deliver(payload)).toMatchObject({ applied: false, duplicate: true });

      expect(ledger.journal()).toHaveLength(journal);
      expect(await clearingOf(m)).toBe('100');
      expect(await captures(p.id)).toHaveLength(1);
      expect(await audits(WEBHOOK_EVENT_CONFLICT_KIND)).toHaveLength(0);
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    // Catches: an event id recorded for payment A and reused for payment B answered as a duplicate, so B's capture is dropped unseen; the existing replay tests resend one identical body.
    it('an event id reused for another payment is refused, applies nothing, and is flagged once however often it comes', async () => {
      const m = await merchantId();
      const a = await authorized(m, '100');
      const b = await authorized(m, '40');
      await deliver({ id: 'evt_reused', type: 'captured', ref: a.railRef, amount: '100', assetId: 'USDT' });
      const journal = ledger.journal().length;

      for (let i = 0; i < 3; i++) {
        await expect(deliver({ id: 'evt_reused', type: 'captured', ref: b.railRef, amount: '40', assetId: 'USDT' })).rejects.toMatchObject({
          code: 'pay.webhook_event_conflict',
        });
      }

      expect(await statusOf(b.id)).toBe('authorized');
      expect(ledger.journal()).toHaveLength(journal);
      expect(await clearingOf(m)).toBe('100');
      expect(await markers('evt_reused')).toEqual([{ payment_id: a.id, event: 'webhook.captured' }]);
      const flagged = await audits(WEBHOOK_EVENT_CONFLICT_KIND);
      expect(flagged).toHaveLength(1);
      expect(flagged[0]!.before).toMatchObject({ paymentId: a.id, railRef: a.railRef, amount: '100' });
      expect(flagged[0]!.after).toMatchObject({
        paymentId: b.id,
        railRef: b.railRef,
        amount: '40',
        railEventId: 'card-sandbox:evt_reused',
      });
    });

    // Catches: the loser of a race under one reused id passing as a plain duplicate with no operator record; only the marker insert's ON CONFLICT sees it, which the sequential tests never reach.
    it('two different deliveries racing under one id: each payment is captured once, one marker, and the clash is flagged', async () => {
      const m = await merchantId();
      const a = await authorized(m, '100');
      const b = await authorized(m, '40');

      const realCapture = pay.capture.bind(pay);
      let rival: WebhookOutcome | undefined;
      pay.capture = async (...args: Parameters<PayService['capture']>) => {
        pay.capture = realCapture;
        const view = await realCapture(...args);
        rival = await deliver({ id: 'evt_race_reused', type: 'captured', ref: b.railRef, amount: '40', assetId: 'USDT' });
        return view;
      };

      const first = await deliver({ id: 'evt_race_reused', type: 'captured', ref: a.railRef, amount: '100', assetId: 'USDT' });
      expect(rival).toMatchObject({ applied: true, duplicate: false, paymentId: b.id });
      expect(first).toMatchObject({ applied: true, duplicate: true, paymentId: a.id });

      expect(await captures(a.id)).toHaveLength(1);
      expect(await captures(b.id)).toHaveLength(1);
      expect(await clearingOf(m)).toBe('140');
      expect(await markers('evt_race_reused')).toEqual([{ payment_id: b.id, event: 'webhook.captured' }]);
      expect(await audits(WEBHOOK_EVENT_CONFLICT_KIND)).toHaveLength(1);
      expect(ledger.reconcile()).toEqual({ ok: true });
    });
  });

  describe('reordered', () => {
    // Catches: a capture reported after the payment failed being dropped with nobody told while the payer's money sits at the rail; no existing test delivers the two out of order.
    it('a capture that arrives after the failure: the failure stands, nothing is booked, an operator is told once', async () => {
      const m = await merchantId();
      const p = await authorized(m);
      await deliver({ id: 'evt_fail_first', type: 'failed', ref: p.railRef, failureCode: 'card.declined' });
      const capture = { id: 'evt_capture_late', type: 'captured', ref: p.railRef, amount: '100', assetId: 'USDT' };

      expect(await deliver(capture)).toMatchObject({ applied: false, duplicate: false });
      expect(await deliver(capture)).toMatchObject({ applied: false, duplicate: true });

      expect(await statusOf(p.id)).toBe('failed');
      expect(await clearingOf(m)).toBe('0');
      expect(ledger.journal()).toHaveLength(0);
      const told = await audits(WEBHOOK_CAPTURE_AFTER_FAILURE_KIND);
      expect(told).toHaveLength(1);
      expect(told[0]!.before).toEqual({ status: 'failed' });
      expect(told[0]!.after).toMatchObject({ paymentId: p.id, amount: '100', railEventId: 'card-sandbox:evt_capture_late' });
    });

    // Catches: a failure landing between the unlocked status read and the capture throwing invalid_transition, a 500 the rail retries forever; only an interleaving inside the capture reaches it.
    it('a failure that lands while the capture is on its way: the capture loses cleanly, nothing is booked, an operator is told', async () => {
      const m = await merchantId();
      const p = await authorized(m);
      const realCapture = pay.capture.bind(pay);
      pay.capture = async (...args: Parameters<PayService['capture']>) => {
        pay.capture = realCapture;
        await deliver({ id: 'evt_fail_mid', type: 'failed', ref: p.railRef, failureCode: 'card.declined' });
        return realCapture(...args);
      };

      const outcome = await deliver({ id: 'evt_capture_mid', type: 'captured', ref: p.railRef, amount: '100', assetId: 'USDT' });

      expect(outcome).toMatchObject({ applied: false, duplicate: false, paymentId: p.id });
      expect(await statusOf(p.id)).toBe('failed');
      expect(await clearingOf(m)).toBe('0');
      expect(await audits(WEBHOOK_CAPTURE_AFTER_FAILURE_KIND)).toHaveLength(1);
      expect(await markers('evt_capture_mid')).toHaveLength(1);
    });
  });

  describe('invariant: any order and any number of copies', () => {
    // Catches: an ordering of capture, authorize and failure deliveries, or a redelivered copy, that books a capture twice, books one for a failed payment, or leaves a marker per copy; the single-path tests above fix one order each and cannot reach the interleavings.
    it('booked clearing equals the captured payments, each payment is captured at most once, and the ledger reconciles', async () => {
      const next = rng(0xc0ffee10);
      for (let round = 0; round < 5; round++) {
        const m = await merchantId(100 + round);
        const payments: Array<{ p: PaymentView; amount: string; withFailure: boolean }> = [];
        for (let i = 0; i < 3; i++) {
          const amount = `${1 + Math.floor(next() * 500)}.${Math.floor(next() * 100)
            .toString()
            .padStart(2, '0')}`;
          payments.push({ p: await authorized(m, amount), amount, withFailure: next() < 0.5 });
        }
        const deliveries: Array<Record<string, unknown>> = [];
        for (const { p, amount, withFailure } of payments) {
          const events: Array<Record<string, unknown>> = [
            { id: `r${round}:${p.id}:cap`, type: 'captured', ref: p.railRef, amount, assetId: 'USDT' },
            { id: `r${round}:${p.id}:auth`, type: 'authorized', ref: p.railRef },
          ];
          if (withFailure) events.push({ id: `r${round}:${p.id}:fail`, type: 'failed', ref: p.railRef, failureCode: 'card.declined' });
          for (const e of events) {
            const copies = 1 + Math.floor(next() * 3);
            for (let c = 0; c < copies; c++) deliveries.push(e);
          }
        }
        for (let i = deliveries.length - 1; i > 0; i--) {
          const j = Math.floor(next() * (i + 1));
          [deliveries[i], deliveries[j]] = [deliveries[j]!, deliveries[i]!];
        }

        for (const d of deliveries) await deliver(d);

        let expected = 0n;
        for (const { p, amount, withFailure } of payments) {
          const status = await statusOf(p.id);
          const booked = await captures(p.id);
          expect(booked.length).toBeLessThanOrEqual(1);
          if (!withFailure) expect(status).toBe('captured');
          expect(['captured', 'failed']).toContain(status);
          if (status === 'captured') {
            expect(booked).toHaveLength(1);
            expected += amt(amount);
          } else {
            expect(booked).toHaveLength(0);
          }
        }
        expect(await clearingOf(m)).toBe(formatAmount(expected));
        const distinct = new Set(deliveries.map((d) => d.id)).size;
        const marked = await sql<Array<{ n: string }>>`
          SELECT count(*)::text AS n FROM pay.payment_events WHERE rail_event_id LIKE ${`card-sandbox:r${round}:%`}
        `;
        expect(Number(marked[0]!.n)).toBe(distinct);
        expect(await audits(WEBHOOK_EVENT_CONFLICT_KIND)).toHaveLength(0);
        expect(ledger.reconcile()).toEqual({ ok: true });
      }
    });
  });
});
