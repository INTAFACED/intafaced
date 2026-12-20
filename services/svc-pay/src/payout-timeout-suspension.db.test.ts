// PH-merchant-13: a merchant payout under a rail that does not answer, under concurrent calls, and with
// a suspension that lands at the final checkpoint (the identity grant). Real Postgres, MemoryLedger,
// the crypto rail on the in-memory chain. rail.bank stays the outside payout call: nothing here talks
// to a bank.
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import type { AccountControlInput, Context, IdentityOperationDecisionPort } from '@intafaced/contracts';
import { SESSION_SCOPES } from '@intafaced/auth';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { formatAmount, MemoryLedger, merchantProceeds, parseAmount as amt, type MemoryLedgerBook } from '@intafaced/ledger-client';
import { PayService, type PayServiceOptions, type PaymentView } from './payment-service.js';
import { installPayoutDestinationShim } from './payout-destination.testkit.js';
import { truncatePayForTest } from './payment-events-test-reset.js';
import { memoryPayoutDestinations } from './merchant-payout-destination.js';
import { RailRegistry } from './rails/registry.js';
import { CardSandboxAdapter } from './rails/card-sandbox.js';
import { CryptoNativeAdapter } from './rails/crypto-native.js';
import { BankPayoutAbsentAdapter } from './rails/bank-payout.js';
import { MemoryChain } from './rails/chain-port.js';
import type { RailResult, SettlementInstruction } from './rails/rail-adapter.js';
import { REFERENCE_RAIL_ROUTING_PROFILES } from './routing/decide.js';
import { payLedgerOver } from './ledger-client.js';
import { MerchantAccountControls } from './merchant-account-controls.js';
import { drainPendingPayoutIdentityIntents } from './payout-admission.js';
import { boundedRailWait, RailWaitElapsed } from './payment-service/payouts.js';
import { settlementLedgerPlan } from './settlement-ledger.js';
import { postPayRecipe } from './ledger-receipt.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const SECRET = 'svc-pay-payout-timeout-secret-at-least-32';
const DEST = { kind: 'crypto', ref: '0x0000000000000000000000000000000000000f13' };
const FOUNDER = '13131313-1313-4131-8131-131313131313';
const WAIT_MS = 40;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('intafaced_payout_timeout_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

function founderContext(): Context {
  return {
    principal: {
      userId: FOUNDER,
      sub: FOUNDER,
      sid: randomUUID(),
      scopes: [...SESSION_SCOPES],
      mfa: true,
      tier: 'full',
      expiresAt: new Date(Date.now() + 600_000),
    },
    service: null,
    region: 'ID',
    requestId: randomUUID(),
  } as Context;
}

function accountCommand(merchantId: string, action: 'restrict' | 'restore', expectedVersion: string): AccountControlInput {
  return {
    requestId: randomUUID(),
    target: { area: 'merchant', merchantId },
    action,
    reason: 'Founder reviewed account policy',
    expectedVersion,
  };
}

/** Identity: grants what is asked at the final checkpoint; a suspension's drain cancels what is still pending. `asked` lists payouts only. */
function identityPort(options: { refuseGrant?: () => boolean } = {}): IdentityOperationDecisionPort & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    decide: async (input) => {
      const decidedAt = new Date().toISOString();
      const payout = input.intent.operation.kind === 'payout';
      if (payout) asked.push(`${input.mode}:${input.intent.businessId}`);
      if (input.mode === 'resolve_or_cancel' || (payout && options.refuseGrant?.())) {
        return { status: 'cancelled', intent: input.intent, code: 'admission.cancelled', decidedAt };
      }
      return { status: 'granted', intent: input.intent, grantId: randomUUID(), identityVersion: '1', decidedAt };
    },
  };
}

describe('PH-merchant-13 payout timeout, concurrency and suspension at the final checkpoint', { timeout: 60_000 }, () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];
  let ledger: MemoryLedger;
  let chain: MemoryChain;
  let crypto: CryptoNativeAdapter;
  let rails: RailRegistry;
  let pay: PayService;
  let restorePayoutShim: (() => void) | undefined;

  beforeAll(async () => {
    const admin = await openAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'pay', url: admin.url, migrations });
    sql = db.sql;
  }, 120_000);

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  afterEach(() => {
    restorePayoutShim?.();
    restorePayoutShim = undefined;
  });

  function service(options: Partial<PayServiceOptions> = {}): PayService {
    return new PayService(sql, payLedgerOver(ledger as MemoryLedgerBook), rails, {
      payoutDestinations: memoryPayoutDestinations(),
      checkoutRiskBand: 'low',
      routingProfiles: REFERENCE_RAIL_ROUTING_PROFILES.map((p) =>
        p.railId === 'crypto-native'
          ? { ...p, successRate: '0.90' }
          : p.railId === 'card-sandbox'
            ? { ...p, successRate: '0.88' }
            : { ...p },
      ),
      linkDefaultTtlDays: 30,
      linkMaxTtlDays: 365,
      checkoutSessionTtlSeconds: 900,
      maxOpenSessionsPerLink: 25,
      ...options,
    });
  }

  beforeEach(async () => {
    restorePayoutShim = installPayoutDestinationShim(sql);
    await truncatePayForTest(
      sql,
      'pay',
      `TRUNCATE pay.checkout_sessions, pay.payment_links, pay.settlements, pay.payment_events, pay.payments, pay.payment_profiles, pay.merchants, pay.withdrawals, pay.deposits, pay.account_control_audit, pay.account_control_requests RESTART IDENTITY CASCADE`,
    );
    ledger = new MemoryLedger();
    chain = new MemoryChain();
    crypto = new CryptoNativeAdapter({ chain, secret: SECRET, minConfirmations: 6, toleranceSeconds: 300 });
    rails = new RailRegistry([new CardSandboxAdapter({ secret: SECRET, toleranceSeconds: 300 }), crypto, new BankPayoutAbsentAdapter()]);
    pay = service({ payoutRailWaitMs: WAIT_MS });
  }, 30_000);

  async function readySettlement(window: string, amount = '10', merchantUserId: string = randomUUID()) {
    const merchant = await pay.createMerchant({ userId: merchantUserId, pricing: { feeBps: 0 } });
    return { merchant, settlement: await settleFor(merchant.id, window, amount) };
  }

  async function settleFor(merchantId: string, window: string, amount: string) {
    const payment = await pay.createPayment({
      merchantId,
      amount: amt(amount),
      assetId: 'USDT',
      method: 'crypto',
      railAdapter: 'crypto-native',
    });
    const address = await chain.acceptanceAddress(payment.id, 'USDT');
    chain.credit({ address, assetId: 'USDT', amount: amt(amount), from: '0xbuyer', confirmations: 12 });
    const authorized: PaymentView = await pay.authorize(payment.id);
    await pay.capture(authorized.id);
    return pay.settleWindow({ merchantId, window, assetId: 'USDT', from: new Date(0), to: new Date('2099-01-01T00:00:00Z') });
  }

  const request = (settlementId: string) => ({ settlementId, railId: 'crypto-native' as const, destination: DEST });

  async function proceedsHeld(merchantId: string): Promise<string> {
    const all = await ledger.balances('module', `pay:proceeds:${merchantId}`);
    return formatAmount(
      all.filter((b) => b.account.kind === 'hold' && b.account.assetId === 'USDT').reduce((acc, b) => acc + b.amount, 0n),
    );
  }

  async function proceeds(merchantId: string): Promise<string> {
    return formatAmount((await ledger.balance(merchantProceeds(merchantId, 'USDT'))).amount);
  }

  const sentTotal = () => formatAmount(chain.outboundTransfers().reduce((acc, t) => acc + t.amount, 0n));
  const journal = (reason: string) => ledger.journal().filter((tx) => tx.reason === reason);

  /** The crypto rail answers only after `ms`; `send` false means it never reaches the chain at all. */
  function slowRail(ms: number, send = true): { settled: () => Promise<void> } {
    const original = crypto.payout.bind(crypto);
    const pending: Promise<unknown>[] = [];
    crypto.payout = (s: SettlementInstruction): Promise<RailResult> => {
      const answer = (async () => {
        await sleep(ms);
        if (!send) return new Promise<RailResult>(() => undefined);
        return original(s);
      })();
      pending.push(answer.catch(() => undefined));
      return answer;
    };
    return { settled: async () => void (await Promise.all(pending)) };
  }

  describe('the wait on the rail', () => {
    it('a rail that has not answered within the wait keeps the hold and the dispatched key, and refuses typed', async () => {
      const { merchant, settlement } = await readySettlement('timeout-keeps-hold');
      slowRail(60_000, false);
      const started = Date.now();
      await expect(pay.payoutSettlement(request(settlement.id))).rejects.toMatchObject({
        code: 'pay.rail_outcome_unknown',
        detail: { settlementId: settlement.id, idempotencyKey: `pay.payout:${settlement.id}`, state: 'dispatched', waitedMs: WAIT_MS },
      });
      expect(Date.now() - started).toBeLessThan(10_000);
      const row = await pay.getSettlement(settlement.id);
      expect(row.status).toBe('posted');
      expect(row.payoutAttempts).toBe(0);
      expect(await proceedsHeld(merchant.id)).toBe(formatAmount(settlement.net));
      expect(await proceeds(merchant.id)).toBe('0');
      const kinds = (await sql<{ kind: string }[]>`SELECT kind FROM pay.payout_outcomes ORDER BY occurred_at`).map((r) => r.kind);
      expect(kinds).toContain('dispatched');
      expect(kinds.filter((k) => ['rail_accepted', 'rail_refused', 'reversed', 'settled'].includes(k))).toEqual([]);
      expect(journal('pay.proceeds.payout.reversed')).toHaveLength(0);
      expect(chain.outboundTransfers()).toHaveLength(0);
    });

    it('the payout lock is free after a timeout: the next call is bounded too and never re-holds', async () => {
      const { merchant, settlement } = await readySettlement('timeout-lock-free');
      slowRail(60_000, false);
      await expect(pay.payoutSettlement(request(settlement.id))).rejects.toMatchObject({ code: 'pay.rail_outcome_unknown' });
      await expect(pay.payoutSettlement(request(settlement.id))).rejects.toMatchObject({
        code: 'pay.rail_outcome_unknown',
        detail: { state: 'dispatched', idempotencyKey: `pay.payout:${settlement.id}` },
      });
      expect(journal('pay.proceeds.payout.held')).toHaveLength(1);
      expect(await proceedsHeld(merchant.id)).toBe(formatAmount(settlement.net));
      expect(await sql`SELECT id FROM pay.payout_admissions`).toHaveLength(1);
    });

    it('a late answer books nothing by itself; the reconciler finds the send and settles it once', async () => {
      const { merchant, settlement } = await readySettlement('timeout-late-send');
      const late = slowRail(WAIT_MS * 4);
      await expect(pay.payoutSettlement(request(settlement.id))).rejects.toMatchObject({ code: 'pay.rail_outcome_unknown' });
      await late.settled();
      expect(chain.outboundTransfers()).toHaveLength(1);
      expect(await sql`SELECT kind FROM pay.payout_outcomes WHERE kind IN ('rail_accepted','settled')`).toHaveLength(0);
      expect(journal('pay.proceeds.payout.settled')).toHaveLength(0);
      expect((await pay.getSettlement(settlement.id)).status).toBe('posted');

      const paid = await pay.reconcileDispatchedPayout(settlement.id);
      expect(paid.status).toBe('paid_out');
      expect(paid.payoutRef).toBe(chain.outboundTransfers()[0]?.txHash);
      expect((await pay.reconcileDispatchedPayout(settlement.id)).status).toBe('paid_out');
      expect(journal('pay.proceeds.payout.settled')).toHaveLength(1);
      expect(chain.outboundTransfers()).toHaveLength(1);
      expect(await proceedsHeld(merchant.id)).toBe('0');
      expect(sentTotal()).toBe(formatAmount(settlement.net));
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('a rail that never sent: the reconciler reverses once and a send after that is refused by the closed key', async () => {
      const { merchant, settlement } = await readySettlement('timeout-never-sent');
      const late = slowRail(WAIT_MS * 6);
      await expect(pay.payoutSettlement(request(settlement.id))).rejects.toMatchObject({ code: 'pay.rail_outcome_unknown' });
      const failed = await pay.reconcileDispatchedPayout(settlement.id);
      expect(failed.status).toBe('failed');
      expect(failed.payoutAttempts).toBe(1);
      await late.settled();
      expect(chain.outboundTransfers()).toHaveLength(0);
      expect(journal('pay.proceeds.payout.reversed')).toHaveLength(1);
      expect(await proceeds(merchant.id)).toBe(formatAmount(settlement.net));
      expect(await proceedsHeld(merchant.id)).toBe('0');
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('a rail that answers inside the wait pays out as before', async () => {
      const { merchant, settlement } = await readySettlement('timeout-inside');
      slowRail(1);
      const paid = await pay.payoutSettlement(request(settlement.id));
      expect(paid.status).toBe('paid_out');
      expect(chain.outboundTransfers()).toHaveLength(1);
      expect(await proceedsHeld(merchant.id)).toBe('0');
    });

    it('with no wait published the payout waits as long as the rail takes (the behaviour before)', async () => {
      pay = service();
      const { settlement } = await readySettlement('timeout-unset');
      slowRail(WAIT_MS * 3);
      const paid = await pay.payoutSettlement(request(settlement.id));
      expect(paid.status).toBe('paid_out');
      expect(chain.outboundTransfers()).toHaveLength(1);
    });

    it('a wait that is not a positive whole number of milliseconds is refused by name', () => {
      for (const bad of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
        expect(() => service({ payoutRailWaitMs: bad })).toThrow('pay.payout_rail_wait_invalid');
      }
      expect(() => service({ payoutRailWaitMs: null })).not.toThrow();
    });

    it('boundedRailWait: passes an answer and a rail error through, and names the wait it gave up on', async () => {
      await expect(boundedRailWait(Promise.resolve('answer'), 50)).resolves.toBe('answer');
      await expect(boundedRailWait(Promise.reject(new Error('rail threw')), 50)).rejects.toThrow('rail threw');
      const never = new Promise<string>(() => undefined);
      const elapsed = await boundedRailWait(never, 5).catch((error: unknown) => error);
      expect(elapsed).toBeInstanceOf(RailWaitElapsed);
      expect((elapsed as RailWaitElapsed).waitedMs).toBe(5);
      const lateReject = (async () => {
        await sleep(20);
        throw new Error('late rail error');
      })();
      await expect(boundedRailWait(lateReject, 5)).rejects.toBeInstanceOf(RailWaitElapsed);
      await sleep(30);
    });
  });

  describe('concurrency', () => {
    it('two calls on one settlement while the rail is slow: one admission, one hold, one send, one settle', async () => {
      const { merchant, settlement } = await readySettlement('concurrent-slow');
      slowRail(WAIT_MS / 4);
      const results = await Promise.all([pay.payoutSettlement(request(settlement.id)), pay.payoutSettlement(request(settlement.id))]);
      expect(results.map((r) => r.status)).toEqual(['paid_out', 'paid_out']);
      expect(chain.outboundTransfers()).toHaveLength(1);
      expect(await sql`SELECT id FROM pay.payout_admissions`).toHaveLength(1);
      expect(journal('pay.proceeds.payout.held')).toHaveLength(1);
      expect(journal('pay.proceeds.payout.settled')).toHaveLength(1);
      expect(await proceedsHeld(merchant.id)).toBe('0');
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('a resume racing a timed-out call that is still in flight sends once', async () => {
      const { merchant, settlement } = await readySettlement('concurrent-inflight');
      const late = slowRail(WAIT_MS * 3);
      await expect(pay.payoutSettlement(request(settlement.id))).rejects.toMatchObject({ code: 'pay.rail_outcome_unknown' });
      const resumed = await Promise.allSettled([
        pay.payoutSettlement(request(settlement.id)),
        pay.payoutSettlement(request(settlement.id)),
      ]);
      await late.settled();
      for (const result of resumed) {
        if (result.status === 'rejected') expect(result.reason).toMatchObject({ code: 'pay.rail_outcome_unknown' });
      }
      expect(chain.outboundTransfers()).toHaveLength(1);
      expect((await pay.reconcileDispatchedPayout(settlement.id)).status).toBe('paid_out');
      expect(journal('pay.proceeds.payout.held')).toHaveLength(1);
      expect(journal('pay.proceeds.payout.settled')).toHaveLength(1);
      expect(await proceedsHeld(merchant.id)).toBe('0');
      expect(sentTotal()).toBe(formatAmount(settlement.net));
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it("two settlements of one merchant paid out at once each leave once and nothing stays in the merchant's proceeds", async () => {
      const merchantUser = randomUUID();
      const { merchant, settlement: first } = await readySettlement('concurrent-a', '7', merchantUser);
      const second = await settleFor(merchant.id, 'concurrent-b', '5');
      slowRail(WAIT_MS / 4);
      const results = await Promise.all([pay.payoutSettlement(request(first.id)), pay.payoutSettlement(request(second.id))]);
      expect(results.map((r) => r.status)).toEqual(['paid_out', 'paid_out']);
      expect(chain.outboundTransfers()).toHaveLength(2);
      expect(sentTotal()).toBe(formatAmount(first.net + second.net));
      expect(await proceeds(merchant.id)).toBe('0');
      expect(await proceedsHeld(merchant.id)).toBe('0');
      expect(ledger.reconcile()).toEqual({ ok: true });
    });
  });

  describe('suspension at the final checkpoint (the identity grant)', () => {
    function controls(port: IdentityOperationDecisionPort) {
      return new MerchantAccountControls(
        sql,
        async () => FOUNDER,
        (tx, merchantId) => drainPendingPayoutIdentityIntents(tx, merchantId, port),
      );
    }

    it('a suspension that lands before the grant stops the payout with nothing held, and the settlement pays once after restore', async () => {
      const port = identityPort();
      const account = controls(port);
      let suspendNow: (() => Promise<void>) | null = null;
      pay = service({ payoutRailWaitMs: WAIT_MS, identityOperationAdmission: port, afterPayoutAdmission: async () => suspendNow?.() });
      const { merchant, settlement } = await readySettlement('suspend-before-grant');
      suspendNow = async () => {
        suspendNow = null;
        expect((await account.change(founderContext(), accountCommand(merchant.id, 'restrict', '0'))).outcome).toBe('changed');
      };

      await expect(pay.payoutSettlement(request(settlement.id))).rejects.toMatchObject({
        code: 'pay.identity_admission_denied',
        detail: { settlementId: settlement.id, attemptClosed: 0 },
      });
      let row = await pay.getSettlement(settlement.id);
      expect(row.status).toBe('posted');
      expect(row.payoutAttempts).toBe(1);
      expect(await proceeds(merchant.id)).toBe(formatAmount(settlement.net));
      expect(await proceedsHeld(merchant.id)).toBe('0');
      expect(journal('pay.proceeds.payout.held')).toHaveLength(0);
      expect(chain.outboundTransfers()).toHaveLength(0);
      expect((await sql<{ kind: string }[]>`SELECT kind FROM pay.payout_outcomes ORDER BY occurred_at`).map((r) => r.kind)).toEqual([
        'identity_requested',
        'identity_cancelled',
      ]);

      await expect(pay.payoutSettlement(request(settlement.id))).rejects.toMatchObject({ code: 'pay.merchant_inactive' });
      expect(await sql`SELECT id FROM pay.payout_admissions`).toHaveLength(1);
      expect((await pay.getSettlement(settlement.id)).payoutAttempts).toBe(1);

      expect((await account.change(founderContext(), accountCommand(merchant.id, 'restore', '1'))).outcome).toBe('changed');
      const paid = await pay.payoutSettlement(request(settlement.id));
      expect(paid.status).toBe('paid_out');
      row = await pay.getSettlement(settlement.id);
      expect(row.payoutAttempts).toBe(1);
      expect(await sql`SELECT attempt, business_id FROM pay.payout_admissions ORDER BY attempt`).toEqual([
        { attempt: 0, business_id: settlement.id },
        { attempt: 1, business_id: `${settlement.id}:1` },
      ]);
      expect(chain.outboundTransfers()).toHaveLength(1);
      expect(chain.outboundTransfers()[0]?.idempotencyKey).toBe(`pay.payout:${settlement.id}:1`);
      expect(sentTotal()).toBe(formatAmount(settlement.net));
      expect(await proceeds(merchant.id)).toBe('0');
      expect(await proceedsHeld(merchant.id)).toBe('0');
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('a suspension that lands after the grant does not half-stop the payout: it leaves once', async () => {
      const port = identityPort();
      const account = controls(port);
      pay = service({ payoutRailWaitMs: WAIT_MS, identityOperationAdmission: port });
      const { merchant, settlement } = await readySettlement('suspend-after-grant');
      const original = crypto.payout.bind(crypto);
      crypto.payout = async (s) => {
        expect((await account.change(founderContext(), accountCommand(merchant.id, 'restrict', '0'))).outcome).toBe('changed');
        return original(s);
      };
      const paid = await pay.payoutSettlement(request(settlement.id));
      expect(paid.status).toBe('paid_out');
      expect(port.asked.filter((a) => a.startsWith('resolve_or_cancel'))).toEqual([]);
      expect((await sql<{ status: string }[]>`SELECT status::text FROM pay.merchants WHERE id=${merchant.id}`)[0]?.status).toBe(
        'suspended',
      );
      expect(chain.outboundTransfers()).toHaveLength(1);
      expect(await proceedsHeld(merchant.id)).toBe('0');
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('identity refusing at the final checkpoint closes the attempt, and identity is asked afresh next time', async () => {
      let refuse = true;
      const port = identityPort({ refuseGrant: () => refuse });
      pay = service({ payoutRailWaitMs: WAIT_MS, identityOperationAdmission: port });
      const { settlement } = await readySettlement('identity-refuses');
      await expect(pay.payoutSettlement(request(settlement.id))).rejects.toMatchObject({
        code: 'pay.identity_admission_denied',
        detail: { attemptClosed: 0 },
      });
      expect((await pay.getSettlement(settlement.id)).payoutAttempts).toBe(1);
      refuse = false;
      expect((await pay.payoutSettlement(request(settlement.id))).status).toBe('paid_out');
      expect(port.asked).toEqual([`grant:${settlement.id}`, `grant:${settlement.id}:1`]);
      expect(chain.outboundTransfers()).toHaveLength(1);
      expect(ledger.reconcile()).toEqual({ ok: true });
    });

    it('a crash after the cancellation is recorded but before the attempt closes: the next call closes it, once', async () => {
      const port = identityPort({ refuseGrant: () => true });
      pay = service({ payoutRailWaitMs: WAIT_MS, identityOperationAdmission: port });
      const { settlement } = await readySettlement('cancel-then-crash');
      await sql.unsafe(`CREATE FUNCTION pay.test_fail_attempt_close() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN IF NEW.payout_attempts <> OLD.payout_attempts THEN RAISE EXCEPTION 'test.crash_before_attempt_close'; END IF; RETURN NEW; END; $$;
        CREATE TRIGGER test_fail_attempt_close BEFORE UPDATE ON pay.settlements FOR EACH ROW EXECUTE FUNCTION pay.test_fail_attempt_close();`);
      try {
        await expect(pay.payoutSettlement(request(settlement.id))).rejects.toThrow('test.crash_before_attempt_close');
      } finally {
        await sql.unsafe(`DROP TRIGGER test_fail_attempt_close ON pay.settlements; DROP FUNCTION pay.test_fail_attempt_close();`);
      }
      expect((await pay.getSettlement(settlement.id)).payoutAttempts).toBe(0);
      expect(await sql`SELECT kind FROM pay.payout_outcomes WHERE kind='identity_cancelled'`).toHaveLength(1);

      await expect(pay.payoutSettlement(request(settlement.id))).rejects.toMatchObject({
        code: 'pay.identity_admission_denied',
        detail: { attemptClosed: 0 },
      });
      expect((await pay.getSettlement(settlement.id)).payoutAttempts).toBe(1);
      expect(port.asked).toEqual([`grant:${settlement.id}`]);
      expect(journal('pay.proceeds.payout.held')).toHaveLength(0);
      expect(chain.outboundTransfers()).toHaveLength(0);
    });

    it('a cancelled attempt whose hold was somehow booked is never closed: the hold is not abandoned', async () => {
      const port = identityPort({ refuseGrant: () => true });
      let plantHold: (() => Promise<void>) | null = null;
      pay = service({ payoutRailWaitMs: WAIT_MS, identityOperationAdmission: port, afterPayoutAdmission: async () => plantHold?.() });
      const { merchant, settlement } = await readySettlement('cancel-with-hold');
      // A hold booked between admission and the grant, as an old crash could leave it.
      plantHold = async () => {
        plantHold = null;
        const plan = settlementLedgerPlan({
          settlementId: settlement.id,
          payoutAttempt: 0,
          merchantId: merchant.id,
          assetId: 'USDT',
          amount: settlement.net,
          railId: 'crypto-native',
          destinationKind: DEST.kind,
        });
        await postPayRecipe(payLedgerOver(ledger as MemoryLedgerBook), plan.hold);
      };
      const refused = await pay.payoutSettlement(request(settlement.id)).catch((error: unknown) => error);
      expect(refused).toMatchObject({ code: 'pay.identity_admission_denied' });
      expect((refused as { detail?: unknown }).detail).toBeUndefined();
      expect((await pay.getSettlement(settlement.id)).payoutAttempts).toBe(0);
      expect(await proceedsHeld(merchant.id)).toBe(formatAmount(settlement.net));
      expect(chain.outboundTransfers()).toHaveLength(0);
    });
  });

  describe('invariant', () => {
    // Seeded walk over rail behaviour (answers, slow past the wait then sends, never sends, refuses)
    // and cancellations at the final checkpoint, driven until every settlement is paid out. Whatever
    // the order, money that left equals what was paid out, nothing stays held, and the book balances.
    function lcg(seed: number) {
      let state = seed >>> 0;
      return () => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return state / 2 ** 32;
      };
    }

    for (const seed of [7, 13, 101]) {
      it(`seed ${seed}: sent equals paid out, nothing held, book balances`, async () => {
        const random = lcg(seed);
        let refuseGrant = false;
        const port = identityPort({ refuseGrant: () => refuseGrant });
        pay = service({ payoutRailWaitMs: WAIT_MS, identityOperationAdmission: port });
        const merchantUser = randomUUID();
        const { merchant, settlement: first } = await readySettlement(`walk-${seed}-0`, '3', merchantUser);
        const settlements = [
          first,
          await settleFor(merchant.id, `walk-${seed}-1`, '4'),
          await settleFor(merchant.id, `walk-${seed}-2`, '5'),
        ];
        const original = crypto.payout.bind(crypto);
        const inFlight: Promise<unknown>[] = [];
        for (let step = 0; step < 40; step++) {
          const target = settlements[Math.floor(random() * settlements.length)]!;
          const behaviour = Math.floor(random() * 5);
          refuseGrant = behaviour === 4;
          crypto.payout = (s) => {
            if (behaviour === 1) {
              const late = sleep(WAIT_MS * 2).then(() => original(s));
              inFlight.push(late.catch(() => undefined));
              return late;
            }
            if (behaviour === 2) return new Promise<RailResult>(() => undefined);
            if (behaviour === 3)
              return Promise.resolve({
                ok: false,
                railRef: '',
                status: 'failed',
                amount: s.amount,
                assetId: s.assetId,
                at: new Date(),
                failureCode: 'rail.failed',
                failureReason: 'TEST refusal',
              } satisfies RailResult);
            return original(s);
          };
          const action = random() < 0.25 ? pay.reconcileDispatchedPayout(target.id) : pay.payoutSettlement(request(target.id));
          await action.catch(() => undefined);
        }
        await Promise.all(inFlight);
        crypto.payout = original;
        refuseGrant = false;
        for (let round = 0; round < 6; round++) {
          for (const s of settlements) {
            const current = await pay.getSettlement(s.id);
            if (current.status === 'paid_out') continue;
            await pay.reconcileDispatchedPayout(s.id).catch(() => undefined);
            if ((await pay.getSettlement(s.id)).status !== 'paid_out') await pay.payoutSettlement(request(s.id)).catch(() => undefined);
          }
        }
        const paidOut = settlements.reduce((acc, s) => acc + s.net, 0n);
        for (const s of settlements) expect((await pay.getSettlement(s.id)).status).toBe('paid_out');
        expect(sentTotal()).toBe(formatAmount(paidOut));
        expect(new Set(chain.outboundTransfers().map((t) => t.idempotencyKey)).size).toBe(chain.outboundTransfers().length);
        expect(await proceeds(merchant.id)).toBe('0');
        expect(await proceedsHeld(merchant.id)).toBe('0');
        expect(journal('pay.proceeds.payout.settled')).toHaveLength(settlements.length);
        expect(ledger.reconcile()).toEqual({ ok: true });
      });
    }
  });
});
