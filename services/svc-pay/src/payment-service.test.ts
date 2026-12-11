import { payLedgerOver } from './ledger-client.js';
import { truncatePayForTest } from './payment-events-test-reset.js';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { describe, expect, it, beforeAll, beforeEach, afterAll, afterEach, vi } from 'vitest';
import { InsufficientFundsError, stampPostAttempts, MemoryLedger, formatAmount, houseFees, insuranceFund, merchantClearing, merchantProceeds, parseAmount as amt, railBoundary, recipes, userAvailable } from '@intafaced/ledger-client';
import { PayService, type PaymentView } from './payment-service.js';
import { NOOP_GUARDS } from './seams/guards.js';
import { defaultDisputeCaseStore } from './fraud/dispute-case.js';
import { REFERENCE_RAIL_ROUTING_PROFILES, type RailRoutingProfile } from './routing/decide.js';
import { memoryPayoutDestinations } from './merchant-payout-destination.js';
import { installPayoutDestinationShim } from './payout-destination.testkit.js';
import { RailRegistry } from './rails/registry.js';
import { railFailure, type RailEvent, type RailWebhookRequest } from './rails/rail-adapter.js';
import { CardSandboxAdapter } from './rails/card-sandbox.js';
import { CryptoNativeAdapter } from './rails/crypto-native.js';
import { BankPayoutAbsentAdapter } from './rails/bank-payout.js';
import { MemoryChain } from './rails/chain-port.js';
import { signPayload } from './rails/webhook-signature.js';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import { type IdentityOperationDecisionPort, type Context } from '@intafaced/contracts';
import { createPayRouter } from './router.js';
import { stubApprovalConsumer } from './action-approval-consume.js';
import { UserMoneyService } from './user-money-service.js';
import { randomUUID } from 'node:crypto';
import { MerchantAccountControls } from './merchant-account-controls.js';
import { drainPendingPaymentIdentityIntents } from './payment-admission.js';
import { createLedgerClient } from './ledger-client.js';
import { fakeLedgerDoor, type DoorCall } from './ledger-door-fake.js';

function firstAttempt<E extends Error>(err: E): E {
  stampPostAttempts(err, 1);
  return err;
}


const here = dirname(fileURLToPath(import.meta.url));

const migrations = [
  '0000_pay_init.sql',
  '0002_pay_payment_links.sql',
  '0003_pay_checkout_sessions.sql',
  '0005_pay_merchant_kyb.sql',
  '0013_pay_merchant_kyb_history.sql',
  '0006_pay_merchant_status_history.sql',
  '0009_pay_submerchant_tree.sql',
  '0014_pay_merchant_payout_destinations.sql',
  '0090_pay_payout_destination_verified.sql',
  '20261030184034_pay_payout_destination_activates_at.sql',
  '0018_pay_founder_controls_admission.sql',
  '0050_pay_control_tiers.sql',
  '0051_pay_control_pricing.sql',
  '0071_pay_merchant_names.sql',
  '0082_pay_merchant_business_profile.sql',
  '0073_pay_settlement_read.sql',
  '0065_pay_merchant_dispute_responses.sql',
  '0083_pay_dispute_deadlines_evidence.sql',
  '0087_pay_payment_link_checkout.sql',
  '0132_pay_payment_link_share.sql',
  '20261024121606_pay_catalog_products.sql',
  '20261024132500_pay_catalog_prices.sql',
  '20261024210512_pay_payment_link_price.sql',
  '0089_pay_payout_dispatched_outcome.sql',
  '20261024084448_pay_business_categories.sql',
  '20261029051500_pay_business_category_standard.sql',
  '20261024233504_pay_checkout_methods.sql',
  '20261114093115_pay_merchant_own_wallet_acceptance.sql',
  '20261202102441_pay_affiliate_accruals.sql',
  '0084_pay_merchant_invoices.sql',
  '20261204021634_pay_link_overpayments.sql',
].map((f) => readFileSync(join(here, '..', 'drizzle', f), 'utf8'));

const SECRET = 'svc-pay-test-secret-at-least-32-characters';
const MERCHANT_USER = '11111111-1111-4111-8111-111111111111';

function withDeclaredRates(profiles: readonly RailRoutingProfile[], rates: Readonly<Record<string, string>>): RailRoutingProfile[] {
  return profiles.map((p) => {
    const successRate = rates[p.railId];
    return successRate === undefined ? { ...p } : { ...p, successRate };
  });
}

const TEST_CHECKOUT_PROFILES = withDeclaredRates(REFERENCE_RAIL_ROUTING_PROFILES, {
  'crypto-native': '0.90',
  'card-sandbox': '0.88',
});

const H8A_IMAGE = 'postgres:16-alpine';

async function openH8aAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) {
    return { url: envUrl, stop: async () => undefined };
  }

  try {
    const container = await testPostgres(H8A_IMAGE)
      .withDatabase('intafaced_h8a_test')
      .withUsername('intafaced')
      .withPassword('intafaced')
      .start();
    return {
      url: container.getConnectionUri(),
      stop: async () => {
        await container.stop();
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(
      `H8a: svc-pay money is PG-hard (no skip-green). ` + `TEST_DATABASE_URL unset and Testcontainers could not start ${H8A_IMAGE}: ${msg}`,
    );
  }
}


describe('svc-pay money PG-hard', { timeout: 30_000 }, () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];
  let ledger: MemoryLedger;
  let chain: MemoryChain;
  let card: CardSandboxAdapter;
  let crypto: CryptoNativeAdapter;
  let rails: RailRegistry;
  let pay: PayService;
  let dests: ReturnType<typeof memoryPayoutDestinations>;

  beforeAll(async () => {
    const admin = await openH8aAdmin();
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
    chain = new MemoryChain();
    card = new CardSandboxAdapter({ secret: SECRET, toleranceSeconds: 300 });
    crypto = new CryptoNativeAdapter({ chain, secret: SECRET, minConfirmations: 6, toleranceSeconds: 300 });
    rails = new RailRegistry([card, crypto, new BankPayoutAbsentAdapter()]);
    dests = memoryPayoutDestinations();
    pay = new PayService(sql, payLedgerOver(ledger), rails, {
      checkoutRiskBand: 'low',
      payoutDestinations: dests,
      routingProfiles: TEST_CHECKOUT_PROFILES,
      linkDefaultTtlDays: 30,
      linkMaxTtlDays: 365,
      checkoutSessionTtlSeconds: 900,
      maxOpenSessionsPerLink: 25,
    });
    restorePayoutShim = installPayoutDestinationShim(sql);
  }, 30_000);

  let restorePayoutShim: (() => void) | undefined;
  afterEach(() => {
    restorePayoutShim?.();
    restorePayoutShim = undefined;
  });

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  async function merchant(feeBps = 250, userId = MERCHANT_USER) {
    return pay.createMerchant({ userId, pricing: { feeBps } });
  }

  async function beginMerchantCutoff(merchantId: string, cutoff: 'rejected' | 'suspended') {
    let announceLocked!: () => void;
    let release!: () => void;
    const locked = new Promise<void>((resolve) => (announceLocked = resolve));
    const mayCommit = new Promise<void>((resolve) => (release = resolve));
    const done = sql.begin(async (tx) => {
      await tx`SELECT id FROM pay.merchants WHERE id = ${merchantId} FOR UPDATE`;
      if (cutoff === 'rejected') {
        await tx`UPDATE pay.merchants SET kyb_status = 'rejected' WHERE id = ${merchantId}`;
      } else {
        await tx`UPDATE pay.merchants SET status = 'suspended' WHERE id = ${merchantId}`;
      }
      announceLocked();
      await mayCommit;
    });
    await locked;
    return {
      async commit() {
        release();
        await done;
      },
    };
  }

  async function expectEligibilityReadWaiting(): Promise<void> {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const [row] = await sql<{ waiting: number }[]>`
        SELECT count(*)::int AS waiting
          FROM pg_stat_activity
         WHERE datname = current_database()
           AND wait_event_type = 'Lock'
           AND query ILIKE '%FROM pay.merchants%FOR SHARE%'
      `;
      if ((row?.waiting ?? 0) > 0) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('money door never waited on the concurrent merchant cutoff lock');
  }

  async function cardPayment(merchantId: string, amount = '100', assetId = 'USDT'): Promise<PaymentView> {
    const payment = await pay.createPayment({
      merchantId,
      amount: amt(amount),
      assetId,
      method: 'card',
      railAdapter: 'card-sandbox',
      instrument: { kind: 'card', token: 'tok_ok' },
    });
    return pay.authorize(payment.id);
  }

  async function cryptoPayment(merchantId: string, amount = '100', assetId = 'USDT'): Promise<PaymentView> {
    const payment = await pay.createPayment({
      merchantId,
      amount: amt(amount),
      assetId,
      method: 'crypto',
      railAdapter: 'crypto-native',
    });
    const address = await chain.acceptanceAddress(payment.id, assetId);
    chain.credit({ address, assetId, amount: amt(amount), from: '0xbuyer', confirmations: 12 });
    return pay.authorize(payment.id);
  }

  async function postLegacySettlement(merchantId: string, window: string, gross: string, assetId = 'USDT') {
    await ledger.post({
      idempotencyKey: `settlement:${merchantId}:${window}:${assetId}`,
      module: 'pay',
      reason: 'pay.settled',
      meta: { merchantId, window, assetId },
      entries: [
        { account: merchantClearing(merchantId, assetId), direction: 'credit', amount: amt(gross) },
        { account: userAvailable(MERCHANT_USER, assetId), direction: 'debit', amount: amt(gross) },
      ],
    });
  }

  async function settle(merchantId: string, window: string, assetId = 'USDT') {
    return pay.settleWindow({
      merchantId,
      window,
      assetId,
      from: new Date(Date.now() - 24 * 3600_000),
      to: new Date(Date.now() + 24 * 3600_000),
    });
  }

  const availableOf = async (userId: string, assetId = 'USDT') =>
    formatAmount((await ledger.balance(userAvailable(userId, assetId))).amount);
  const proceedsOf = async (merchantId: string, assetId = 'USDT') =>
    formatAmount((await ledger.balance(merchantProceeds(merchantId, assetId))).amount);
  const proceedsHeldOf = async (merchantId: string, assetId = 'USDT') => {
    const all = await ledger.balances('module', `pay:proceeds:${merchantId}`);
    return formatAmount(
      all.filter((b) => b.account.kind === 'hold' && b.account.assetId === assetId).reduce((acc, b) => acc + b.amount, 0n),
    );
  };
  const clearingOf = async (merchantId: string, assetId = 'USDT') =>
    formatAmount((await ledger.balance(merchantClearing(merchantId, assetId))).amount);
  const heldTotalOf = async (userId: string, assetId = 'USDT') => {
    const all = await ledger.balances('user', userId);
    return formatAmount(
      all.filter((b) => b.account.kind === 'hold' && b.account.assetId === assetId).reduce((acc, b) => acc + b.amount, 0n),
    );
  };
  const feesOf = async (assetId = 'USDT') => formatAmount((await ledger.balance(houseFees('pay', assetId))).amount);
  const boundaryOf = async (rail: string, assetId = 'USDT') => formatAmount((await ledger.balance(railBoundary(rail, assetId))).amount);

  const events = async (paymentId: string) => (await pay.history(paymentId, 50)).map((e) => e.event);

  function signed(rail: 'card-sandbox' | 'crypto-native', payload: Record<string, unknown>, at = new Date()) {
    const body = JSON.stringify(payload);
    const timestamp = Math.floor(at.getTime() / 1000).toString();
    const prefix = rail === 'card-sandbox' ? 'x-sandbox' : 'x-chain';
    return {
      headers: { [`${prefix}-signature`]: signPayload(SECRET, timestamp, body), [`${prefix}-timestamp`]: timestamp },
      body,
    };
  }

  describe('lifecycle — card-sandbox', () => {

    it('tells the affiliate book of the fee only after the settlement posted: accrue first, then payout, once each', async () => {
      const told: Array<{ port: string; feeEventId: string; proceedsAtCall: string }> = [];
      const affiliated = new PayService(sql, payLedgerOver(ledger), rails, {
        checkoutRiskBand: 'low',
        payoutDestinations: dests,
        routingProfiles: TEST_CHECKOUT_PROFILES,
        affiliateAccrue: {
          accruePayFee: async (leg) => {
            told.push({ port: 'accrue', feeEventId: leg.feeEventId, proceedsAtCall: await proceedsOf(m.id) });
          },
        },
        affiliatePayout: {
          payoutPayFee: async (feeEventId) => {
            told.push({ port: 'payout', feeEventId, proceedsAtCall: await proceedsOf(m.id) });
          },
        },
      });
      const m = await merchant(250);
      const payment = await affiliated.createPayment({
        merchantId: m.id,
        amount: amt('100'),
        assetId: 'USDT',
        method: 'card',
        railAdapter: 'card-sandbox',
        instrument: { kind: 'card', token: 'tok_ok' },
      });
      await affiliated.authorize(payment.id);
      await affiliated.capture(payment.id);
      expect(told).toEqual([]);

      const settlement = await affiliated.settleWindow({
        merchantId: m.id,
        window: '2026-07-27',
        assetId: 'USDT',
        from: new Date(Date.now() - 24 * 3600_000),
        to: new Date(Date.now() + 24 * 3600_000),
      });
      expect(settlement.status).toBe('posted');
      expect(told).toEqual([
        { port: 'accrue', feeEventId: `pay.settle:${settlement.id}`, proceedsAtCall: '97.5' },
        { port: 'payout', feeEventId: `pay.settle:${settlement.id}`, proceedsAtCall: '97.5' },
      ]);
    });

    it('a capture retried on a disputed payment returns it as it is: still disputed, nothing captured again', async () => {
      const m = await merchant();
      const payment = await cardPayment(m.id, '12');
      await pay.capture(payment.id);
      await pay.markDisputed(payment.id, { disputeId: 'dp-capture-retry' });
      const clearing = await clearingOf(m.id);
      const boundary = await boundaryOf('card-sandbox');
      const history = await events(payment.id);

      const again = await pay.capture(payment.id);

      expect(again.status).toBe('disputed');
      expect(formatAmount(again.capturedAmount)).toBe('12');
      expect(await events(payment.id)).toEqual(history);
      expect(await clearingOf(m.id)).toBe(clearing);
      expect(await boundaryOf('card-sandbox')).toBe(boundary);
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('a capture that finds the payment disputed inside its transaction books nothing and appends nothing', async () => {
      const m = await merchant();
      const payment = await cardPayment(m.id, '12');
      const racing = new PayService(sql, payLedgerOver(ledger), rails, {
        guards: {
          ...NOOP_GUARDS,
          beforePaymentAdmit: async (ctx) => {
            if (ctx.kind === 'payment.capture') await ctx.tx`UPDATE pay.payments SET status = 'disputed' WHERE id = ${ctx.paymentId}`;
          },
        },
      });
      const clearing = await clearingOf(m.id);
      const boundary = await boundaryOf('card-sandbox');

      const result = await racing.capture(payment.id);

      expect(result.status).toBe('disputed');
      expect((await events(payment.id)).filter((e) => e === 'captured')).toHaveLength(0);
      expect(await clearingOf(m.id)).toBe(clearing);
      expect(await boundaryOf('card-sandbox')).toBe(boundary);
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('refuses to capture a payment that was never authorized', async () => {
      const m = await merchant();
      const created = await pay.createPayment({
        merchantId: m.id,
        amount: amt('12'),
        assetId: 'USDT',
        method: 'card',
        railAdapter: 'card-sandbox',
        instrument: { kind: 'card', token: 'tok_ok' },
      });

      await expect(pay.capture(created.id)).rejects.toMatchObject({ code: 'pay.invalid_transition' });
      expect((await pay.getPayment(created.id)).status).toBe('created');
    });

  });




  describe('chargeback opening replay', () => {
    const open = (m: { id: string }, paymentId: string, disputeId: string, amount: string) =>
      pay.openChargeback({ disputeId, paymentId, merchantId: m.id, amount, assetId: 'USDT' });



    it('replays the stored split after the first opening has moved the balances it was computed from', async () => {
      const m = await merchant(0);
      const payment = await cardPayment(m.id, '100');
      await pay.capture(payment.id);
      expect(await clearingOf(m.id)).toBe('100');

      const first = await open(m, payment.id, 'dp-replay-1', '100');
      expect(await clearingOf(m.id)).toBe('0');

      const second = await open(m, payment.id, 'dp-replay-1', '100');
      expect(second.txId).toBe(first.txId);
      expect(await clearingOf(m.id)).toBe('0');
      expect(ledger.reconcile()).toEqual({ ok: true });
      expect((await events(payment.id)).filter((e) => e === 'chargeback.opening_planned')).toHaveLength(1);
    });

    it('refuses a redelivery that names a different amount than the dispute already planned', async () => {
      const m = await merchant(0);
      const payment = await cardPayment(m.id, '100');
      await pay.capture(payment.id);
      await open(m, payment.id, 'dp-replay-2', '60');
      await expect(open(m, payment.id, 'dp-replay-2', '100')).rejects.toMatchObject({ code: 'pay.chargeback_plan_conflict' });
      expect(await clearingOf(m.id)).toBe('40');
    });

    it('plans once when two deliveries race', async () => {
      const m = await merchant(0);
      const payment = await cardPayment(m.id, '100');
      await pay.capture(payment.id);
      const [a, b] = await Promise.all([open(m, payment.id, 'dp-replay-3', '100'), open(m, payment.id, 'dp-replay-3', '100')]);
      expect(a.txId).toBe(b.txId);
      expect((await events(payment.id)).filter((e) => e === 'chargeback.opening_planned')).toHaveLength(1);
      expect(await clearingOf(m.id)).toBe('0');
    });

    it('replays the booked opening when the other delivery has already posted before this one reads the pots', async () => {
      const m = await merchant(0);
      const payment = await cardPayment(m.id, '100');
      await pay.capture(payment.id);
      const args = { disputeId: 'dp-replay-posted', paymentId: payment.id, merchantId: m.id, amount: '100', assetId: 'USDT' };
      const realBalance = ledger.balance.bind(ledger);
      let nested = false;
      let booked: { txId: string } | undefined;
      ledger.balance = async (ref) => {
        if (!nested && ref.ownerType === 'module' && ref.ownerId.startsWith('pay:clearing:')) {
          nested = true;
          booked = await pay.openChargeback(args);
        }
        return realBalance(ref);
      };
      try {
        const outer = await pay.openChargeback(args);
        expect(booked?.txId).toBeTruthy();
        expect(outer.txId).toBe(booked!.txId);
      } finally {
        ledger.balance = realBalance;
      }
      expect((await events(payment.id)).filter((e) => e === 'chargeback.opening_planned')).toHaveLength(1);
      expect(ledger.journal().filter((tx) => tx.reason === 'pay.chargeback.opened')).toHaveLength(1);
      expect(await clearingOf(m.id)).toBe('0');
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('refuses an unfunded shortfall before planning, and plans nothing', async () => {
      const m = await merchant(0);
      card.setPartnerTerms(m.id, { shortfallCover: { known: true, who: 'house' } });
      const payment = await cardPayment(m.id, '100');
      await pay.capture(payment.id);
      await expect(open(m, payment.id, 'dp-replay-4', '500')).rejects.toMatchObject({ code: 'pay.chargeback_shortfall_unfunded' });
      expect((await events(payment.id)).filter((e) => e === 'chargeback.opening_planned')).toHaveLength(0);
    });

    const count = async (paymentId: string, event: string) => (await events(paymentId)).filter((e) => e === event).length;

    const inFlight: Array<Parameters<MemoryLedger['post']>[0]> = [];

    function flakyPay(
      mode: 'insufficient' | 'down' | 'lost-reply' | 'after-post' | 'retried-refusal',
      during?: () => Promise<void>,
      opts: { productionLookup?: boolean } = {},
    ) {
      let armed = true;
      const flaky = new Proxy(ledger, {
        get(target, prop, receiver) {
          if (prop === 'getTxByKey' && opts.productionLookup) {
            const read = target.getTxByKey.bind(target);
            return async (key: string) => {
              if (key.startsWith('settlement:')) return read(key);
              throw new Error('getTxByKey is not exposed over the internal ledger API — query svc-ledger directly');
            };
          }
          if (prop !== 'post') {
            const v = Reflect.get(target, prop, receiver);
            return typeof v === 'function' ? v.bind(target) : v;
          }
          return async (request: Parameters<MemoryLedger['post']>[0]) => {
            if (armed && request.reason === 'pay.chargeback.opened') {
              armed = false;
              if (mode === 'insufficient') {
                await during?.();
                throw firstAttempt(new InsufficientFundsError('acct', 'USDT', '100', '0'));
              }
              if (mode === 'down') throw new Error('svc-ledger /post failed (503): upstream unavailable');
              if (mode === 'retried-refusal') {
                inFlight.push(request);
                const refusal = new InsufficientFundsError('acct', 'USDT', '100', '0');
                stampPostAttempts(refusal, 2);
                throw refusal;
              }
              const posted = await target.post(request);
              if (mode === 'after-post') {
                await during?.();
                return posted;
              }
              throw new Error('svc-ledger /post failed (503): upstream timeout');
            }
            return target.post(request);
          };
        },
      });
      return new PayService(sql, payLedgerOver(flaky), rails, {
        checkoutRiskBand: 'low',
        payoutDestinations: dests,
        routingProfiles: TEST_CHECKOUT_PROFILES,
        linkDefaultTtlDays: 30,
        linkMaxTtlDays: 365,
        checkoutSessionTtlSeconds: 900,
        maxOpenSessionsPerLink: 25,
      });
    }

    const openedTxs = () => ledger.journal().filter((t) => t.reason === 'pay.chargeback.opened');
    const disputeWebhook = (payment: PaymentView, disputeId: string, id: string) =>
      signed('card-sandbox', {
        id,
        type: 'dispute.opened',
        ref: payment.railRef,
        amount: '100',
        assetId: 'USDT',
        disputeId,
      });

    it('re-plans from live balances after a post that ran out of funds, instead of replaying a split that can no longer be covered', async () => {
      const m = await merchant(0);
      const payment = await cardPayment(m.id, '100');
      await pay.capture(payment.id);
      const flaky = flakyPay('insufficient');
      const openVia = (svc: PayService) =>
        svc.openChargeback({ disputeId: 'dp-void-1', paymentId: payment.id, merchantId: m.id, amount: '100', assetId: 'USDT' });

      await expect(openVia(flaky)).rejects.toBeInstanceOf(InsufficientFundsError);
      expect(ledger.journal().map((t) => t.reason)).not.toContain('pay.chargeback.opened');

      await settle(m.id, 'w-void-1');
      expect(await clearingOf(m.id)).toBe('0');

      const posted = await openVia(flaky);
      expect(posted.txId).toBeTruthy();
      expect(ledger.journal().filter((t) => t.reason === 'pay.chargeback.opened')).toHaveLength(1);
      expect(await count(payment.id, 'chargeback.opening_planned')).toBe(2);
      expect(await count(payment.id, 'chargeback.opening_plan_voided')).toBe(1);
      expect((await openVia(flaky)).txId).toBe(posted.txId);
      expect(await count(payment.id, 'chargeback.opening_planned')).toBe(2);
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('turns an insufficient-funds post on the webhook door into the named uncovered refusal, and keeps one planned and one voided event', async () => {
      const m = await merchant(0);
      const payment = await cardPayment(m.id, '100');
      await pay.capture(payment.id);
      const flaky = flakyPay('insufficient');
      const disputeId = `dsp-void-wh-${payment.id}`;
      const outcome = await flaky.handleWebhook(
        'card-sandbox',
        signed('card-sandbox', {
          id: 'evt_void_wh',
          type: 'dispute.opened',
          ref: payment.railRef,
          amount: '100',
          assetId: 'USDT',
          disputeId,
        }),
      );
      expect(outcome.applied).toBe(true);
      const c = defaultDisputeCaseStore.get(disputeId);
      expect(c?.ledgerWire).toBe('refused');
      expect(c?.ledgerRefuse?.code).toBe('pay.chargeback_uncovered');
      expect(await count(payment.id, 'chargeback.opening_planned')).toBe(1);
      expect(await count(payment.id, 'chargeback.opening_plan_voided')).toBe(1);
    });

    it('webhook: a funds refusal of a retried post proves nothing: the plan stays, no case is recorded, and the earlier attempt that lands is replayed', async () => {
      const m = await merchant(0);
      const payment = await cardPayment(m.id, '100');
      await pay.capture(payment.id);
      const flaky = flakyPay('retried-refusal');
      const disputeId = `dsp-retried-${payment.id}`;
      const delivery = disputeWebhook(payment, disputeId, 'evt_retried');

      await expect(flaky.handleWebhook('card-sandbox', delivery)).rejects.toBeInstanceOf(InsufficientFundsError);
      expect(await count(payment.id, 'chargeback.opening_plan_voided')).toBe(0);
      expect(defaultDisputeCaseStore.get(disputeId)).toBeNull();

      await ledger.post(inFlight.pop()!);
      const outcome = await flaky.handleWebhook('card-sandbox', delivery);
      expect(outcome.applied).toBe(true);
      const c = defaultDisputeCaseStore.get(disputeId);
      expect(c?.ledgerWire).toBe('posted');
      expect(c?.ledgerTxId).toBe(openedTxs()[0]!.id);
      expect(openedTxs()).toHaveLength(1);
      expect(await count(payment.id, 'chargeback.opening_planned')).toBe(1);
      expect(await count(payment.id, 'chargeback.opening_plan_voided')).toBe(0);
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('does NOT void when the outcome is unknown: the post may have committed, so the redelivery replays the same plan', async () => {
      const m = await merchant(0);
      const payment = await cardPayment(m.id, '100');
      await pay.capture(payment.id);
      const flaky = flakyPay('lost-reply');
      const openVia = () =>
        flaky.openChargeback({ disputeId: 'dp-void-2', paymentId: payment.id, merchantId: m.id, amount: '100', assetId: 'USDT' });

      await expect(openVia()).rejects.toThrow(/upstream timeout/);
      expect(await clearingOf(m.id)).toBe('0');
      expect(await count(payment.id, 'chargeback.opening_plan_voided')).toBe(0);

      const replay = await openVia();
      const booked = ledger.journal().filter((t) => t.reason === 'pay.chargeback.opened');
      expect(booked).toHaveLength(1);
      expect(replay.txId).toBe(booked[0]!.id);
      expect(await count(payment.id, 'chargeback.opening_planned')).toBe(1);
      expect(await count(payment.id, 'chargeback.opening_plan_voided')).toBe(0);
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('webhook: a stored plan that went stale after a 5xx is re-planned from live balances and books, not refused as uncovered', async () => {
      const m = await merchant(0);
      const payment = await cardPayment(m.id, '100');
      await pay.capture(payment.id);
      const flaky = flakyPay('down');
      const disputeId = `dsp-stale-${payment.id}`;
      const delivery = disputeWebhook(payment, disputeId, 'evt_stale');

      await expect(flaky.handleWebhook('card-sandbox', delivery)).rejects.toThrow(/upstream unavailable/);
      expect(openedTxs()).toHaveLength(0);
      expect(defaultDisputeCaseStore.get(disputeId)).toBeNull();

      await settle(m.id, 'w-stale');
      expect(await clearingOf(m.id)).toBe('0');

      const outcome = await flaky.handleWebhook('card-sandbox', delivery);
      expect(outcome.applied).toBe(true);
      const c = defaultDisputeCaseStore.get(disputeId);
      expect(c?.ledgerWire).toBe('posted');
      expect(c?.ledgerTxId).toBe(openedTxs()[0]!.id);
      expect(openedTxs()).toHaveLength(1);
      expect(await count(payment.id, 'chargeback.opening_planned')).toBe(2);
      expect(await count(payment.id, 'chargeback.opening_plan_voided')).toBe(1);
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('webhook: when even the freshly computed plan is short, the redelivery records a refused dispute and posts nothing', async () => {
      const m = await merchant(0);
      const payment = await cardPayment(m.id, '100');
      await pay.capture(payment.id);
      const flaky = flakyPay('down');
      const disputeId = `dsp-stale-short-${payment.id}`;
      const delivery = disputeWebhook(payment, disputeId, 'evt_stale_short');

      await expect(flaky.handleWebhook('card-sandbox', delivery)).rejects.toThrow(/upstream unavailable/);
      const settlement = await settle(m.id, 'w-stale-short');
      await ledger.post(
        recipes.merchantProceedsPayoutHold({
          merchantId: m.id,
          assetId: 'USDT',
          amount: settlement.net,
          rail: 'crypto-native',
          withdrawalId: `${settlement.id}:short`,
        }),
      );

      const outcome = await flaky.handleWebhook('card-sandbox', delivery);
      expect(outcome.applied).toBe(true);
      const c = defaultDisputeCaseStore.get(disputeId);
      expect(c?.ledgerWire).toBe('refused');
      expect(c?.ledgerRefuse?.code).toBe('pay.chargeback_shortfall_unfunded');
      expect((await pay.getPayment(payment.id)).status).toBe('disputed');
      await expect(pay.refund(payment.id, amt('1'))).rejects.toMatchObject({ code: 'pay.nothing_captured' });
      expect(openedTxs()).toHaveLength(0);
      expect(ledger.journal().some((t) => t.reason.includes('shortfall'))).toBe(false);
      expect(ledger.reconcile()).toEqual({ ok: true });
      expect(await count(payment.id, 'chargeback.opening_planned')).toBe(1);
      expect(await count(payment.id, 'chargeback.opening_plan_voided')).toBe(1);
    });

    it('production client (getTxByKey throws): a stale stored plan is not voided when the lookup fails', async () => {
      const m = await merchant(0);
      const payment = await cardPayment(m.id, '100');
      await pay.capture(payment.id);
      const flaky = flakyPay('down', undefined, { productionLookup: true });
      const disputeId = `dsp-prod-stale-${payment.id}`;
      const delivery = disputeWebhook(payment, disputeId, 'evt_prod_stale');

      await expect(flaky.handleWebhook('card-sandbox', delivery)).rejects.toThrow(/upstream unavailable/);
      await settle(m.id, 'w-prod-stale');

      await expect(flaky.handleWebhook('card-sandbox', delivery)).rejects.toMatchObject({
        code: 'pay.chargeback_ledger_failed',
      });
      expect(defaultDisputeCaseStore.get(disputeId)).toBeNull();
      expect(openedTxs()).toHaveLength(0);
      expect(await count(payment.id, 'chargeback.opening_plan_voided')).toBe(0);
    });

    it('production client (getTxByKey throws): a fresh plan that is still short records a refused dispute and posts nothing', async () => {
      const m = await merchant(0);
      const payment = await cardPayment(m.id, '100');
      await pay.capture(payment.id);
      const flaky = flakyPay('down');
      const disputeId = `dsp-prod-short-${payment.id}`;
      const delivery = disputeWebhook(payment, disputeId, 'evt_prod_short');

      await expect(flaky.handleWebhook('card-sandbox', delivery)).rejects.toThrow(/upstream unavailable/);
      const settlement = await settle(m.id, 'w-prod-short');
      await ledger.post(
        recipes.merchantProceedsPayoutHold({
          merchantId: m.id,
          assetId: 'USDT',
          amount: settlement.net,
          rail: 'crypto-native',
          withdrawalId: `${settlement.id}:prod-short`,
        }),
      );

      const outcome = await flaky.handleWebhook('card-sandbox', delivery);
      expect(outcome.applied).toBe(true);
      const c = defaultDisputeCaseStore.get(disputeId);
      expect(c?.ledgerWire).toBe('refused');
      expect(c?.ledgerRefuse?.code).toBe('pay.chargeback_shortfall_unfunded');
      expect((await pay.getPayment(payment.id)).status).toBe('disputed');
      await expect(pay.refund(payment.id, amt('1'))).rejects.toMatchObject({ code: 'pay.nothing_captured' });
      expect(openedTxs()).toHaveLength(0);
      expect(ledger.journal().some((t) => t.reason.includes('shortfall'))).toBe(false);
      expect(ledger.reconcile()).toEqual({ ok: true });
      expect(await count(payment.id, 'chargeback.opening_plan_voided')).toBe(1);
    });

    it('unfunded-shortfall branch with a throwing lookup does not void the plan and rejects pay.chargeback_ledger_failed', async () => {
      const m = await merchant(0);
      const payment = await cardPayment(m.id, '100');
      await pay.capture(payment.id);
      const flaky = flakyPay('down');
      const disputeId = `dsp-lookup-short-${payment.id}`;
      const delivery = disputeWebhook(payment, disputeId, 'evt_lookup_short');

      await expect(flaky.handleWebhook('card-sandbox', delivery)).rejects.toThrow(/upstream unavailable/);
      const settlement = await settle(m.id, 'w-lookup-short');
      await ledger.post(
        recipes.merchantProceedsPayoutHold({
          merchantId: m.id,
          assetId: 'USDT',
          amount: settlement.net,
          rail: 'crypto-native',
          withdrawalId: `${settlement.id}:lookup-short`,
        }),
      );
      const real = ledger.getTxByKey.bind(ledger);
      ledger.getTxByKey = async (key: string) => {
        if (key.startsWith('pay.chargeback.')) throw new Error('ledger lookup down');
        return real(key);
      };
      try {
        await expect(flaky.handleWebhook('card-sandbox', delivery)).rejects.toMatchObject({
          code: 'pay.chargeback_ledger_failed',
        });
      } finally {
        ledger.getTxByKey = real;
      }
      expect(await count(payment.id, 'chargeback.opening_plan_voided')).toBe(0);
      expect(defaultDisputeCaseStore.get(disputeId)).toBeNull();
      expect(openedTxs()).toHaveLength(0);
    });

    it('production client (getTxByKey throws): a funds refusal does not treat the lookup failure as an empty book', async () => {
      const m = await merchant(0);
      const payment = await cardPayment(m.id, '100');
      await pay.capture(payment.id);
      const flaky = flakyPay('insufficient', undefined, { productionLookup: true });
      await expect(
        flaky.openChargeback({ disputeId: 'dp-prod-3', paymentId: payment.id, merchantId: m.id, amount: '100', assetId: 'USDT' }),
      ).rejects.toMatchObject({ code: 'pay.chargeback_ledger_failed' });
      expect(await count(payment.id, 'chargeback.opening_plan_voided')).toBe(0);
    });

    it('does not void a plan that another delivery booked while this one was being refused for funds', async () => {
      const m = await merchant(0);
      const payment = await cardPayment(m.id, '100');
      await pay.capture(payment.id);
      const args = { disputeId: 'dp-race-1', paymentId: payment.id, merchantId: m.id, amount: '100', assetId: 'USDT' };
      const a = flakyPay('insufficient', async () => {
        await pay.openChargeback(args);
      });

      const fromA = await a.openChargeback(args);
      expect(openedTxs()).toHaveLength(1);
      expect(fromA.txId).toBe(openedTxs()[0]!.id);
      expect(await count(payment.id, 'chargeback.opening_planned')).toBe(1);
      expect(await count(payment.id, 'chargeback.opening_plan_voided')).toBe(0);
      expect((await pay.openChargeback(args)).txId).toBe(fromA.txId);
    });

    it('restores the plan when a concurrent void lands between the ledger commit and the caller', async () => {
      const m = await merchant(0);
      const payment = await cardPayment(m.id, '100');
      await pay.capture(payment.id);
      const args = { disputeId: 'dp-race-2', paymentId: payment.id, merchantId: m.id, amount: '100', assetId: 'USDT' };
      const a = flakyPay('after-post', async () => {
        await sql`
          INSERT INTO pay.payment_events (payment_id, event, payload)
          VALUES (${payment.id}, 'chargeback.opening_plan_voided', ${sql.json({ disputeId: 'dp-race-2' } as never)})
        `;
      });

      const posted = await a.openChargeback(args);
      expect(await count(payment.id, 'chargeback.opening_plan_voided')).toBe(1);
      expect(await count(payment.id, 'chargeback.opening_planned')).toBe(2);
      expect((await pay.openChargeback(args)).txId).toBe(posted.txId);
      expect(await count(payment.id, 'chargeback.opening_planned')).toBe(2);
      expect(openedTxs()).toHaveLength(1);
    });

    it('answers a conflicting redelivery on the webhook door with a named refusal, so the rail stops redelivering', async () => {
      const m = await merchant(0);
      const payment = await cardPayment(m.id, '100');
      await pay.capture(payment.id);
      const disputeId = `dsp-conflict-${payment.id}`;
      await open(m, payment.id, disputeId, '60');

      const outcome = await pay.handleWebhook(
        'card-sandbox',
        signed('card-sandbox', {
          id: 'evt_conflict',
          type: 'dispute.opened',
          ref: payment.railRef,
          amount: '100',
          assetId: 'USDT',
          disputeId,
        }),
      );
      expect(outcome.applied).toBe(true);
      const c = defaultDisputeCaseStore.get(disputeId);
      expect(c?.ledgerWire).toBe('refused');
      expect(c?.ledgerRefuse?.code).toBe('pay.chargeback_plan_conflict');
      expect(await clearingOf(m.id)).toBe('40');
      expect(ledger.journal().filter((t) => t.reason === 'pay.chargeback.opened')).toHaveLength(1);
    });
  });

  describe('operator dispute on a legacy settlement', () => {
    const confirm = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const auth = {
      secret: 'a-test-signing-secret-that-is-long-enough',
      issuer: 'intafaced',
      audience: 'intafaced.api',
      accessTtlSeconds: 900,
    };

    async function openDisputeCaller() {
      const money = new UserMoneyService(sql, payLedgerOver(ledger), rails, { operatorCreditRails: ['card-sandbox'] });
      const router = createPayRouter(pay, rails, money, null, undefined, stubApprovalConsumer(confirm));
      const { token } = await issueAccessToken(
        {
          userId: MERCHANT_USER,
          sessionId: '77777777-7777-4777-8777-777777777777',
          scopes: ['admin:treasury'],
          tier: 'full',
          mfa: true,
        },
        auth,
      );
      const principal = await verifyAccessToken(token, auth);
      return router.createCaller({ principal, service: null, region: 'DE', requestId: 'req-legacy-dispute' });
    }

    async function legacySettled(window: string) {
      const m = await merchant(0);
      const payment = await cardPayment(m.id, '40');
      await pay.capture(payment.id);
      await postLegacySettlement(m.id, window, '40');
      await settle(m.id, window);
      return { m, payment };
    }



    async function operatorOpen(merchantId: string, paymentId: string, disputeId: string, amount: string) {
      const api = await openDisputeCaller();
      return api.fraud.openDispute({
        disputeId,
        paymentId,
        merchantId,
        amount,
        assetId: 'USDT',
        markPaymentDisputed: true,
        confirmOperatorId: confirm,
        approvalId: 'appr-1',
        operationId: 'op-1',
      });
    }

    it('records the dispute as refused when the house fund cannot cover the shortfall, as the webhook door does', async () => {
      const m = await merchant();
      card.setPartnerTerms(m.id, { shortfallCover: { known: true, who: 'house' } });
      const payment = await cardPayment(m.id, '100');
      await pay.capture(payment.id);
      await settle(m.id, 'w-operator-unfunded');
      const disputeId = `dsp-operator-unfunded-${payment.id}`;
      const opened = await operatorOpen(m.id, payment.id, disputeId, '100');
      expect(opened).toMatchObject({
        disputeId,
        ledgerWire: 'refused',
        ledgerTxId: null,
        ledgerRefuseCode: 'pay.chargeback_shortfall_unfunded',
        paymentMarkedDisputed: true,
      });
      expect(defaultDisputeCaseStore.get(disputeId)?.ledgerRefuse?.code).toBe('pay.chargeback_shortfall_unfunded');
      expect(ledger.journal().some((t) => t.reason === 'pay.chargeback.opened' || t.reason.includes('shortfall'))).toBe(false);
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('records the case with the opening tx when the opening posted and the shortfall was then refused', async () => {
      const m = await merchant(0);
      card.setPartnerTerms(m.id, { shortfallCover: { known: true, who: 'house' } });
      const payment = await cardPayment(m.id, '40');
      await pay.capture(payment.id);
      await ledger.post({
        idempotencyKey: `test.insurance:operator-race:${payment.id}`,
        module: 'pay',
        reason: 'test.insurance.funded',
        entries: [
          { account: railBoundary('test-seed', 'USDT'), direction: 'credit', amount: amt('100') },
          { account: insuranceFund('USDT'), direction: 'debit', amount: amt('100') },
        ],
      });
      const realPost = ledger.post.bind(ledger);
      ledger.post = async (request) => {
        const tx = await realPost(request);
        if (request.reason === 'pay.chargeback.opened') {
          await realPost({
            idempotencyKey: `test.insurance.drain:operator-race:${payment.id}`,
            module: 'pay',
            reason: 'test.insurance.spent',
            entries: [
              { account: insuranceFund('USDT'), direction: 'credit', amount: amt('100') },
              { account: railBoundary('test-spend', 'USDT'), direction: 'debit', amount: amt('100') },
            ],
          });
        }
        return tx;
      };
      const disputeId = `dsp-operator-race-${payment.id}`;
      let opened: Awaited<ReturnType<typeof operatorOpen>>;
      try {
        opened = await operatorOpen(m.id, payment.id, disputeId, '100');
      } finally {
        ledger.post = realPost;
      }
      const openings = ledger.journal().filter((tx) => tx.reason === 'pay.chargeback.opened');
      expect(openings).toHaveLength(1);
      expect(formatAmount((await ledger.balance(merchantClearing(m.id, 'USDT'))).amount)).toBe('0');
      expect(opened).toMatchObject({
        disputeId,
        ledgerWire: 'posted',
        ledgerTxId: openings[0]!.id,
        paymentMarkedDisputed: true,
      });
      expect(defaultDisputeCaseStore.get(disputeId)?.ledgerTxId).toBe(openings[0]!.id);
      await expect(operatorOpen(m.id, payment.id, disputeId, '100')).resolves.toMatchObject({ ledgerTxId: openings[0]!.id });
      expect(ledger.journal().filter((tx) => tx.reason === 'pay.chargeback.opened')).toHaveLength(1);
      expect(ledger.reconcile()).toEqual({ ok: true });
    });
  });


  describe('declines', () => {


    it('an adapter health refusal during authorize leaves the payment created', async () => {
      class AuthorizeHealthRefusalCard extends CardSandboxAdapter {
        override async authorize(intent: Parameters<CardSandboxAdapter['authorize']>[0]) {
          return railFailure({
            railRef: `ch_${intent.paymentId}`,
            amount: intent.amount,
            assetId: intent.assetId,
            failureCode: 'rail.health_stale',
            failureReason: 'rail.health_stale',
          });
        }
      }

      const refusalCard = new AuthorizeHealthRefusalCard({ secret: SECRET, toleranceSeconds: 300 });
      expect(refusalCard.health().healthy).toBe(true);
      const local = new PayService(sql, payLedgerOver(ledger), new RailRegistry([refusalCard, crypto, new BankPayoutAbsentAdapter()]), {
        checkoutRiskBand: 'low',
        payoutDestinations: dests,
        routingProfiles: TEST_CHECKOUT_PROFILES,
        linkDefaultTtlDays: 30,
        linkMaxTtlDays: 365,
        checkoutSessionTtlSeconds: 900,
        maxOpenSessionsPerLink: 25,
      });
      const m = await local.createMerchant({ userId: MERCHANT_USER, pricing: { feeBps: 250 } });
      const payment = await local.createPayment({
        merchantId: m.id,
        amount: amt('100'),
        assetId: 'USDT',
        method: 'card',
        railAdapter: 'card-sandbox',
        instrument: { kind: 'card', token: 'tok_ok' },
      });

      await expect(local.authorize(payment.id)).rejects.toMatchObject({
        code: 'pay.rail_failed',
        detail: { failureCode: 'rail.health_stale' },
      });
      expect((await local.getPayment(payment.id)).status).toBe('created');
      expect((await local.history(payment.id, 50)).map((event) => event.event)).toEqual(['created']);
    });

    it('a marked-down rail refuses authorize before the adapter is called', async () => {
      const m = await merchant();
      const payment = await pay.createPayment({
        merchantId: m.id,
        amount: amt('100'),
        assetId: 'USDT',
        method: 'card',
        railAdapter: 'card-sandbox',
        instrument: { kind: 'card', token: 'tok_ok' },
      });
      let authorizeCalls = 0;
      const realAuthorize = card.authorize.bind(card);
      card.authorize = async (intent) => {
        authorizeCalls += 1;
        return realAuthorize(intent);
      };
      card.setHealthy(false);

      await expect(pay.authorize(payment.id)).rejects.toMatchObject({
        code: 'pay.rail_failed',
        detail: { failureCode: 'rail.marked_down' },
      });
      expect(authorizeCalls).toBe(0);
      expect((await pay.getPayment(payment.id)).status).toBe('created');
      expect(await events(payment.id)).toEqual(['created']);
    });
  });

  describe('webhooks', () => {








    it('a voided event is refused by both v1 rails, and a rail that reports one moves nothing and changes no status', async () => {
      const m = await merchant();
      const payment = await cardPayment(m.id, '100');
      const voided = { id: 'evt_voided_ext', type: 'voided', ref: payment.railRef };
      expect(card.verifyWebhook(signed('card-sandbox', voided))).toBeNull();
      expect(crypto.verifyWebhook(signed('crypto-native', voided))).toBeNull();
      const posts = vi.spyOn(ledger, 'post');
      try {
        await expect(pay.handleWebhook('card-sandbox', signed('card-sandbox', voided))).rejects.toMatchObject({
          code: 'pay.webhook_invalid',
        });
        await expect(pay.handleWebhook('crypto-native', signed('crypto-native', voided))).rejects.toMatchObject({
          code: 'pay.webhook_invalid',
        });

        class VoidingCard extends CardSandboxAdapter {
          override verifyWebhook(req: RailWebhookRequest): RailEvent | null {
            const event = super.verifyWebhook(req);
            return event ? { ...event, type: 'voided' } : null;
          }
        }
        const voiding = new VoidingCard({ secret: SECRET, toleranceSeconds: 300 });
        const local = new PayService(sql, payLedgerOver(ledger), new RailRegistry([voiding, crypto, new BankPayoutAbsentAdapter()]), {
          checkoutRiskBand: 'low',
          payoutDestinations: dests,
          routingProfiles: TEST_CHECKOUT_PROFILES,
          linkDefaultTtlDays: 30,
          linkMaxTtlDays: 365,
          checkoutSessionTtlSeconds: 900,
          maxOpenSessionsPerLink: 25,
        });
        const before = (await pay.getPayment(payment.id)).status;
        const outcome = await local.handleWebhook(
          'card-sandbox',
          signed('card-sandbox', { id: 'evt_voided_reported', type: 'refunded', ref: payment.railRef }),
        );
        expect(outcome).toMatchObject({ type: 'voided', duplicate: false, applied: false, paymentId: payment.id });
        expect((await pay.getPayment(payment.id)).status).toBe(before);
        expect(await events(payment.id)).toContain('webhook.voided');
        expect(posts).not.toHaveBeenCalled();
      } finally {
        posts.mockRestore();
      }
      expect(await clearingOf(m.id)).toBe('0');
    });

    it('a capture queues no status email and sends no receipt: no queue table here, no outside call, and it still books', async () => {
      const queue = await sql<Array<{ reg: string | null }>>`SELECT to_regclass('pay.payment_status_email_queue')::text AS reg`;
      expect(queue[0]?.reg).toBeNull();
      const m = await merchant();
      const payment = await cardPayment(m.id, '100');
      const fetched = vi.spyOn(globalThis, 'fetch');
      try {
        await expect(pay.capture(payment.id)).resolves.toMatchObject({ status: 'captured' });
        expect(fetched).not.toHaveBeenCalled();
      } finally {
        fetched.mockRestore();
      }
      expect(await clearingOf(m.id)).toBe('100');
    });



    it('dispute.opened records an unfunded shortfall as a refused dispute and posts nothing', async () => {
      const m = await merchant();
      card.setPartnerTerms(m.id, { shortfallCover: { known: true, who: 'house' } });
      const payment = await cardPayment(m.id, '100');
      await pay.capture(payment.id);
      await settle(m.id, 'w-cb-uncovered');
      const disputeId = `dsp-uncovered-${payment.id}`;
      const outcome = await pay.handleWebhook(
        'card-sandbox',
        signed('card-sandbox', {
          id: 'evt_cb_uncovered',
          type: 'dispute.opened',
          ref: payment.railRef,
          amount: '100',
          assetId: 'USDT',
          disputeId,
        }),
      );
      expect(outcome.applied).toBe(true);
      const c = defaultDisputeCaseStore.get(disputeId);
      expect(c?.ledgerWire).toBe('refused');
      expect(c?.ledgerRefuse?.code).toBe('pay.chargeback_shortfall_unfunded');
      expect((await pay.getPayment(payment.id)).status).toBe('disputed');
      await expect(pay.refund(payment.id, amt('1'))).rejects.toMatchObject({ code: 'pay.nothing_captured' });
      expect(ledger.journal().some((t) => t.reason === 'pay.chargeback.opened' || t.reason.includes('shortfall'))).toBe(false);
      expect(ledger.reconcile()).toEqual({ ok: true });
      expect((await events(payment.id)).filter((event) => event === 'chargeback.opening_planned')).toHaveLength(0);
    });
  });

  describe('settlement', () => {
















    it('refuses a fee that consumes the whole window', async () => {
      const m = await merchant(9_999);
      const payment = await cardPayment(m.id, '0.000000000000000001');
      await pay.capture(payment.id);
      await expect(settle(m.id, 'w-allfee')).rejects.toMatchObject({ code: 'pay.fee_exceeds_gross' });
      expect(await clearingOf(m.id)).toBe('0.000000000000000001');
    });




  });

  describe('identity-owned fresh payment admission', () => {
    function admittedService(identity: IdentityOperationDecisionPort) {
      return new PayService(sql, payLedgerOver(ledger), rails, {
        payoutDestinations: dests,
        identityOperationAdmission: identity,
        checkoutRiskBand: 'low',
        routingProfiles: TEST_CHECKOUT_PROFILES,
        linkDefaultTtlDays: 30,
        linkMaxTtlDays: 365,
        checkoutSessionTtlSeconds: 900,
        maxOpenSessionsPerLink: 25,
      });
    }
    const paymentInput = (merchantId: string) => ({
      requestId: randomUUID(),
      merchantId,
      amount: amt('8'),
      assetId: 'USDT',
      method: 'card',
      railAdapter: 'card-sandbox',
      instrument: { kind: 'card', token: 'tok_ok' },
    });

    it('merchant cutoff cancels pending original payment.refund and prevents late grant retry or changed amount (#4538)', async () => {
      let refundAttempts = 0;
      const identity: IdentityOperationDecisionPort = {
        decide: async ({ mode, intent }) => {
          if (intent.operation.kind === 'payment.refund') {
            if (mode === 'grant') {
              refundAttempts++;
              return { status: 'unavailable', code: 'authority.unavailable' };
            }
            return { status: 'cancelled', intent, code: 'admission.cancelled', decidedAt: new Date().toISOString() };
          }
          return { status: 'granted', intent, grantId: randomUUID(), identityVersion: '0', decidedAt: new Date().toISOString() };
        },
      };
      const owner = admittedService(identity);
      const m = await merchant(0);
      const p = await owner.createPayment(paymentInput(m.id));
      await owner.authorize(p.id);
      await owner.capture(p.id);

      await expect(owner.refund(p.id, amt('4'), { refundId: 'rf-cutoff-1' })).rejects.toMatchObject({
        code: 'pay.identity_admission_unavailable',
      });
      expect(ledger.journal().filter((tx) => tx.reason === 'payment.refunded')).toHaveLength(0);

      const founder = randomUUID();
      const ctx: Context = {
        principal: {
          userId: founder,
          sub: founder,
          sid: randomUUID(),
          scopes: ['admin:write'],
          mfa: true,
          tier: 'full',
          expiresAt: new Date(Date.now() + 60000),
        },
        service: null,
        region: 'ID',
        requestId: randomUUID(),
      };
      const controls = new MerchantAccountControls(
        sql,
        async () => founder,
        (tx, id) => drainPendingPaymentIdentityIntents(tx, id, identity),
      );
      const cutoff = await controls.change(ctx, {
        requestId: randomUUID(),
        target: { area: 'merchant', merchantId: m.id },
        action: 'restrict',
        reason: 'Review merchant refunds',
        expectedVersion: '0',
      });
      expect(cutoff.outcome).toBe('changed');
      await expect(owner.refund(p.id, amt('4'), { refundId: 'rf-cutoff-1' })).rejects.toMatchObject({
        code: 'pay.identity_admission_denied',
      });
      await expect(owner.refund(p.id, amt('5'), { refundId: 'rf-cutoff-1' })).rejects.toMatchObject({
        code: 'pay.identity_admission_conflict',
      });
      expect(refundAttempts).toBe(1);
      expect(ledger.journal().filter((tx) => tx.reason === 'payment.refunded')).toHaveLength(0);
    });

    it('admitted refund on a suspended merchant still succeeds (payer return is exempt from merchant inactive cut-off)', async () => {
      const owner = admittedService({
        decide: async ({ intent }) => ({
          status: 'granted',
          intent,
          grantId: randomUUID(),
          identityVersion: '0',
          decidedAt: new Date().toISOString(),
        }),
      });
      const m = await merchant(0);
      const p = await owner.createPayment(paymentInput(m.id));
      await owner.authorize(p.id);
      await owner.capture(p.id);

      await sql`UPDATE pay.merchants SET status = 'suspended' WHERE id = ${m.id}`;

      const refunded = await owner.refund(p.id, amt('8'), { refundId: 'rf-suspended-1' });
      expect(refunded.status).toBe('refunded');
      expect(formatAmount(refunded.refundedAmount)).toBe('8');
      expect(ledger.journal().filter((tx) => tx.reason === 'payment.refunded')).toHaveLength(1);
      expect(ledger.reconcile()).toEqual({ ok: true });
    });
  });

  describe('payout', () => {
    it('a first payout runs over the HTTP ledger client, which used to throw on getTxByKey (#4694)', async () => {
      const m = await merchant(0),
        payment = await cryptoPayment(m.id, '9');
      await pay.capture(payment.id);
      const settlement = await settle(m.id, 'payout-over-http-ledger');
      const calls: DoorCall[] = [];
      const realFetch = globalThis.fetch;
      globalThis.fetch = fakeLedgerDoor(ledger, SECRET, calls);
      try {
        const overHttp = new PayService(sql, createLedgerClient('http://ledger.test', SECRET), rails, { payoutDestinations: dests });
        const paid = await overHttp.payoutSettlement({
          settlementId: settlement.id,
          railId: 'crypto-native',
          destination: { kind: 'crypto', ref: '0x0000000000000000000000000000000000000f01' },
        });
        expect(paid.status).toBe('paid_out');
      } finally {
        globalThis.fetch = realFetch;
      }
      const asked = calls.filter((c) => c.path === '/trpc/txByKey').map((c) => c.body.idempotencyKey);
      const legacy = `withdraw.hold:${settlement.id}:0`;
      const proceeds = `pay.proceeds.payout.hold:${settlement.id}:0`;
      const settlementKey = `settlement:${m.id}:payout-over-http-ledger:USDT`;
      expect(asked).toEqual([legacy, proceeds, settlementKey, legacy, proceeds]);
      expect(calls.every((c) => c.service === 'svc-pay')).toBe(true);
      expect(calls.some((c) => c.path === '/trpc/postRecipe')).toBe(true);
      expect(calls.some((c) => c.path === '/trpc/post')).toBe(false);
      expect(chain.outboundTransfers()).toHaveLength(1);
      expect(ledger.reconcile()).toEqual({ ok: true });
    });
    it('recovers an admitted payout over the HTTP ledger client after a crash before the hold (#4694)', async () => {
      const m = await merchant(0),
        payment = await cryptoPayment(m.id, '8');
      await pay.capture(payment.id);
      const settlement = await settle(m.id, 'recover-over-http-ledger');
      const calls: DoorCall[] = [];
      const realFetch = globalThis.fetch;
      globalThis.fetch = fakeLedgerDoor(ledger, SECRET, calls);
      try {
        const http = createLedgerClient('http://ledger.test', SECRET);
        const crashing = new PayService(sql, http, rails, {
          payoutDestinations: dests,
          afterPayoutAdmission: () => {
            throw new Error('test.admission_crash');
          },
        });
        const request = {
          settlementId: settlement.id,
          railId: 'crypto-native',
          destination: { kind: 'crypto', ref: '0x0000000000000000000000000000000000000f01' },
        };
        await expect(crashing.payoutSettlement(request)).rejects.toThrow('test.admission_crash');
        expect(await sql`SELECT id FROM pay.payout_admissions`).toHaveLength(1);
        const retried = await new PayService(sql, http, rails, { payoutDestinations: dests }).payoutSettlement(request);
        expect(retried.status).toBe('paid_out');
      } finally {
        globalThis.fetch = realFetch;
      }
      expect(calls.filter((c) => c.path === '/trpc/txByKey')).toHaveLength(7);
      expect(chain.outboundTransfers()).toHaveLength(1);
      expect(ledger.reconcile()).toEqual({ ok: true });
    });
    it('recovery binds the original rail/destination before any mutable destination store writes', async () => {
      const m = await merchant(0),
        payment = await cryptoPayment(m.id, '9');
      await pay.capture(payment.id);
      const settlement = await settle(m.id, 'recover-original');
      const originalPost = ledger.post.bind(ledger);
      let crash = true;
      ledger.post = async (request) => {
        const result = await originalPost(request);
        if (crash && request.reason === 'pay.proceeds.payout.held') {
          crash = false;
          throw new Error('test.hold_crash');
        }
        return result;
      };
      const request = {
        settlementId: settlement.id,
        railId: 'crypto-native',
        destination: { kind: 'crypto', ref: '0x0000000000000000000000000000000000000f01' },
      };
      await expect(pay.payoutSettlement(request)).rejects.toThrow('test.hold_crash');
      await sql`UPDATE pay.merchants SET status='suspended' WHERE id=${m.id}`;
      await expect(pay.payoutSettlement({ settlementId: settlement.id, railId: 'card-sandbox' })).rejects.toMatchObject({
        code: 'pay.payout_recovery_conflict',
      });
      expect((await dests.require({ merchantId: m.id, railId: 'crypto-native' })).ref).toBe(request.destination.ref);
      await dests.persist({ merchantId: m.id, railId: 'crypto-native', kind: 'crypto', ref: '0x0000000000000000000000000000000000000f03' });
      const recovered = await pay.payoutSettlement({ settlementId: settlement.id, railId: 'crypto-native' });
      expect(recovered.status).toBe('paid_out');
      expect(chain.outboundTransfers()[0]?.to).toBe(request.destination.ref);
      await expect(sql`UPDATE pay.payout_admissions SET destination_ref='another'`).rejects.toThrow('pay.control_record_immutable');
    });

    it('refuses to pay out a window that was released before it posted', async () => {
      const m = await merchant(0);
      const payment = await cryptoPayment(m.id, '10');
      await pay.capture(payment.id);
      const settlement = await settle(m.id, 'w-released-payout');
      await sql`UPDATE pay.settlements SET status='failed', failure_code='pay.settlement_released' WHERE id=${settlement.id}`;
      await expect(
        pay.payoutSettlement({
          settlementId: settlement.id,
          railId: 'crypto-native',
          destination: { kind: 'crypto', ref: '0x000000000000000000000000000000000000dEaD' },
        }),
      ).rejects.toMatchObject({ code: 'pay.settlement_released' });
      expect(chain.totalSent('USDT')).toBe('0');
      expect(await sql`SELECT id FROM pay.payout_admissions`).toHaveLength(0);
      expect(ledger.reconcile()).toEqual({ ok: true });
    });













    it('refuses a bank IBAN on crypto-native before any hold posts', async () => {
      const m = await merchant(0);
      const payment = await cryptoPayment(m.id, '12');
      await pay.capture(payment.id);
      const settlement = await settle(m.id, 'w-payout-iban');
      expect(await proceedsOf(m.id)).toBe('12');

      await expect(
        pay.payoutSettlement({
          settlementId: settlement.id,
          railId: 'crypto-native',
          destination: { kind: 'bank', ref: 'GB82WEST12345698765432' },
        }),
      ).rejects.toMatchObject({ code: 'pay.payout_destination_not_allowed' });

      expect(await proceedsOf(m.id)).toBe('12');
      expect(await heldTotalOf(MERCHANT_USER)).toBe('0');
      expect((await pay.getSettlement(settlement.id)).status).toBe('posted');
      expect(chain.totalSent('USDT')).toBe('0');
      expect(chain.outboundTransfers()).toHaveLength(0);
      expect(ledger.reconcile()).toEqual({ ok: true });
    });


  });





  describe('hosted checkout', () => {
    async function linked(options: { amount?: string; currency?: string; maxUses?: number } = {}) {
      const m = await merchant();
      const link = await pay.createPaymentLink({
        merchantId: m.id,
        label: 'Order 1001',
        amount: options.amount === undefined ? undefined : amt(options.amount),
        currency: options.currency,
        maxUses: options.maxUses,
      });
      return { merchant: m, link };
    }

    const geo = { geoCountry: 'DE' };

    const paymentIdFor = async (reference: string) => {
      const rows = await sql<Array<{ id: string }>>`SELECT id FROM pay.payments WHERE rail_ref = ${reference}`;
      return rows[0]!.id;
    };




















    it('counts confirmations while a payment waits for its transfer to be final, newest first (J-merchant-05 #4)', async () => {
      const { link } = await linked({ amount: '100', currency: 'USDT', maxUses: 3 });
      const { session } = await pay.openCheckoutSession({ linkToken: link.token, ...geo });
      const address = session.instruction!.reference;
      const [row] = await sql<Array<{ payment_id: string }>>`SELECT payment_id FROM pay.checkout_sessions WHERE id = ${session.id}`;
      const paymentId = row!.payment_id;
      const deliver = (id: string) =>
        pay.handleWebhook(
          'crypto-native',
          signed('crypto-native', { id, type: 'captured', ref: address, occurredAt: new Date().toISOString() }),
        );
      expect(await pay.paymentConfirmations(paymentId)).toBeNull();

      chain.creditAnother({ address, assetId: 'USDT', amount: amt('100'), from: '0xbuyer', confirmations: 2, txHash: '0xshallow' });
      await deliver('evt-shallow-1');
      expect(await pay.paymentConfirmations(paymentId)).toMatchObject({ seen: 2, required: 6 });
      chain.setConfirmations(address, 4, '0xshallow');
      await deliver('evt-shallow-2');
      const deeper = await pay.paymentConfirmations(paymentId);
      expect(deeper).toMatchObject({ seen: 4, required: 6 });
      expect(Number.isNaN(Date.parse(deeper!.asOf))).toBe(false);
      expect((await pay.getPayment(paymentId)).status).toBe('created');

      chain.setConfirmations(address, 6, '0xshallow');
      await deliver('evt-final');
      expect(['authorized', 'captured']).toContain((await pay.getPayment(paymentId)).status);
      expect(await pay.paymentConfirmations(paymentId)).toBeNull();
    });











  });

});
