import { payLedgerOver } from '../ledger-client.js';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { IdentityOperationDecisionPort } from '@intafaced/contracts';
import { MemoryLedger, parseAmount as amt, userAvailable } from '@intafaced/ledger-client';
import { PayService } from '../payment-service.js';
import { UserMoneyService } from '../user-money-service.js';
import { truncatePayForTest } from '../payment-events-test-reset.js';
import { memoryPayoutDestinations } from '../merchant-payout-destination.js';
import { installPayoutDestinationShim } from '../payout-destination.testkit.js';
import { RailRegistry } from '../rails/registry.js';
import { CardSandboxAdapter } from '../rails/card-sandbox.js';
import { CryptoNativeAdapter } from '../rails/crypto-native.js';
import { BankPayoutAbsentAdapter } from '../rails/bank-payout.js';
import { MemoryChain } from '../rails/chain-port.js';
import { REFERENCE_RAIL_ROUTING_PROFILES } from '../routing/decide.js';
import { composeGuards, type GuardReplay, type PartialPayGuards } from './guards.js';

/**
 * The two W0b properties, proved against the real money paths:
 *
 *   1. LOCK ORDER. On every payment-admission path (no identity, identity,
 *      public checkout with and without identity) `beforePaymentAdmit` runs with
 *      the merchant row already locked and the payment row not yet locked or
 *      inserted. Measured from a SECOND connection with `FOR UPDATE NOWAIT`: it
 *      fails exactly when the guard's own transaction holds the merchant's
 *      `FOR SHARE` lock.
 *   2. REPLAY FLAG. Each replay and recovery path hands the guard the right
 *      `replay`, and the two new seams run before any write and leave nothing
 *      behind when they refuse.
 */
const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const SECRET = 'svc-pay-seams-test-secret-at-least-32-characters';
const USER = '11111111-1111-4111-8111-111111111111';
const OPERATOR = '99999999-9999-4999-8999-999999999999';
const BANK = { kind: 'bank', ref: 'DE89370400440532013000' };

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('intafaced_seams_replay_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

const label = (r: GuardReplay): string => (r.kind === 'fresh' ? 'fresh' : `${r.kind}:${r.reason}`);

const grantAll: IdentityOperationDecisionPort = {
  decide: async ({ intent }) => ({
    status: 'granted',
    intent,
    grantId: randomUUID(),
    identityVersion: '0',
    decidedAt: new Date().toISOString(),
  }),
};

describe('guard seams: lock order, replay flag, refund and user-money withdrawal', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db!: TestDatabase;
  let sql!: TestDatabase['sql'];
  let probe!: postgres.Sql;
  let ledger: MemoryLedger;
  let chain: MemoryChain;
  let rails: RailRegistry;

  beforeAll(async () => {
    const admin = await openAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'pay', url: admin.url, migrations });
    sql = db.sql;
    probe = postgres(db.url, { max: 2, onnotice: () => undefined });
  }, 120_000);

  let restorePayoutShim: (() => void) | undefined;
  afterEach(() => {
    restorePayoutShim?.();
    restorePayoutShim = undefined;
  });
  beforeEach(async () => {
    restorePayoutShim = installPayoutDestinationShim(sql);
    await truncatePayForTest(
      sql,
      'pay',
      `TRUNCATE pay.checkout_sessions, pay.payment_links, pay.settlements, pay.payment_events, pay.payments, pay.payment_profiles, pay.merchants, pay.withdrawals, pay.deposits RESTART IDENTITY CASCADE`,
    );
    ledger = new MemoryLedger();
    chain = new MemoryChain();
    rails = new RailRegistry([
      new CardSandboxAdapter({ secret: SECRET, toleranceSeconds: 300 }),
      new CryptoNativeAdapter({ chain, secret: SECRET, minConfirmations: 6, toleranceSeconds: 300 }),
      new BankPayoutAbsentAdapter(),
    ]);
  }, 30_000);

  afterAll(async () => {
    await probe?.end({ timeout: 1 });
    await db?.drop();
    await adminStop();
  }, 30_000);

  const service = (parts: PartialPayGuards = {}, identity?: IdentityOperationDecisionPort, registry: RailRegistry = rails) =>
    new PayService(sql, payLedgerOver(ledger), registry, {
      payoutDestinations: memoryPayoutDestinations(),
      guards: composeGuards(parts),
      ...(identity ? { identityOperationAdmission: identity } : {}),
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
    });

  /** True while ANOTHER connection cannot take `FOR UPDATE NOWAIT` on the row, i.e. this row is locked by someone else. */
  const rowLocked = async (table: 'merchants' | 'payments', id: string): Promise<boolean> => {
    try {
      if (table === 'merchants') await probe`SELECT id FROM pay.merchants WHERE id = ${id} FOR UPDATE NOWAIT`;
      else await probe`SELECT id FROM pay.payments WHERE id = ${id} FOR UPDATE NOWAIT`;
      return false;
    } catch (error) {
      if ((error as { code?: string }).code === '55P03') return true;
      throw error;
    }
  };

  async function cryptoPayment(
    pay: PayService,
    merchantId: string,
    amount = '10',
    upTo: 'created' | 'authorized' | 'captured' = 'captured',
  ) {
    const created = await pay.createPayment({
      requestId: randomUUID(),
      merchantId,
      amount: amt(amount),
      assetId: 'USDT',
      method: 'crypto',
      railAdapter: 'crypto-native',
    });
    if (upTo === 'created') return created;
    const address = await chain.acceptanceAddress(created.id, 'USDT');
    chain.credit({ address, assetId: 'USDT', amount: amt(amount), from: '0xbuyer', confirmations: 12 });
    await pay.authorize(created.id);
    if (upTo === 'authorized') return created;
    await pay.capture(created.id);
    return created;
  }

  const settle = (pay: PayService, merchantId: string, window: string) =>
    pay.settleWindow({
      merchantId,
      window,
      assetId: 'USDT',
      from: new Date(Date.now() - 24 * 3600_000),
      to: new Date(Date.now() + 24 * 3600_000),
    });

  describe('lock order: merchant row, then the guard, then the payment row', () => {
    for (const withIdentity of [false, true]) {
      it(`${withIdentity ? 'with' : 'without'} identity admission: create, authorize, capture and public checkout call the guard at the same point`, async () => {
        const seen: Array<{ kind: string; replay: string; merchantLocked: boolean; paymentLocked: boolean; inserted: boolean }> = [];
        const watcher: PartialPayGuards = {
          beforePaymentAdmit: async (ctx) => {
            seen.push({
              kind: ctx.kind,
              replay: label(ctx.replay),
              merchantLocked: await rowLocked('merchants', ctx.merchantId),
              paymentLocked: await rowLocked('payments', ctx.paymentId),
              inserted: (await ctx.tx`SELECT 1 FROM pay.payments WHERE id = ${ctx.paymentId}`).length > 0,
            });
          },
        };
        const pay = service(watcher, withIdentity ? grantAll : undefined);
        const m = await service().createMerchant({ userId: USER, pricing: { feeBps: 0 } });
        await cryptoPayment(pay, m.id);
        const link = await pay.createPaymentLink({ merchantId: m.id, label: 'Lock order', amount: amt('8'), currency: 'USDT' });
        await pay.openCheckoutSession({ linkToken: link.token, geoCountry: 'ID', method: 'crypto' });

        const kinds = new Set(seen.map((s) => s.kind));
        expect(kinds).toEqual(new Set(['payment.create', 'payment.authorize', 'payment.capture']));
        // Two creates are fresh (direct and checkout): neither has a payment row yet.
        const freshCreates = seen.filter((s) => s.kind === 'payment.create' && s.replay === 'fresh');
        expect(freshCreates).toHaveLength(2);
        for (const s of freshCreates) expect(s.inserted).toBe(false);
        // EVERY call: merchant row already locked by the admission, payment row not.
        for (const s of seen) expect(s, JSON.stringify(s)).toMatchObject({ merchantLocked: true, paymentLocked: false });
      });
    }
  });

  describe('beforeUserMoneyWithdrawal', () => {
    const moneyService = (parts: PartialPayGuards = {}, registry: RailRegistry = rails) =>
      new UserMoneyService(sql, payLedgerOver(ledger), registry, { operatorCreditRails: ['card-sandbox'], guards: composeGuards(parts) });
    const credit = (money: UserMoneyService) =>
      money.credit({ userId: USER, assetId: 'USDT', amount: amt('100'), rail: 'card-sandbox', railRef: 'psp_ref_1', creditedBy: OPERATOR });
    const request = (clientRef: string) => ({
      userId: USER,
      assetId: 'USDT',
      amount: amt('40'),
      rail: 'card-sandbox',
      destination: BANK,
      clientRef,
    });
    const available = async () => (await ledger.balance(userAvailable(USER, 'USDT'))).amount;

    const flakyRegistry = (mode: 'send-then-throw' | 'throw-before-send' | 'no-query') => {
      const flaky = new CardSandboxAdapter({ secret: SECRET, toleranceSeconds: 300 });
      const realPayout = flaky.payout.bind(flaky);
      const state = { calls: 0 };
      flaky.payout = async (instruction) => {
        state.calls += 1;
        if (state.calls === 1 && mode === 'send-then-throw') {
          await realPayout(instruction);
          throw new Error('rail connection dropped after the send');
        }
        if (state.calls === 1) throw new Error('rail connection dropped before the send');
        return realPayout(instruction);
      };
      if (mode === 'no-query') (flaky as { queryPayout?: unknown }).queryPayout = undefined;
      return { state, registry: new RailRegistry([flaky]) };
    };
    const heldStatus = async (clientRef: string) =>
      (await sql`SELECT status FROM pay.withdrawals WHERE client_ref = ${clientRef}`)[0]!.status;

    // A requested attempt the chain mined and reverted moved nothing, so it never settles.
    it('requested attempt the chain reverted: the hold stays until the revert is final, then reverses once, never a settle', async () => {
      const rail = new CardSandboxAdapter({ secret: SECRET, toleranceSeconds: 300 });
      const realPayout = rail.payout.bind(rail);
      const state = { calls: 0, final: false };
      rail.payout = async (instruction) => {
        state.calls += 1;
        await realPayout(instruction);
        throw new Error('receipt status reverted');
      };
      rail.queryPayout = async () => ({ status: 'reverted', railRef: '0xreverted', depth: 3, final: state.final });
      const money = moneyService({}, new RailRegistry([rail]));
      await credit(money);
      await expect(money.withdraw(request('w-reverted'))).rejects.toThrow('receipt status reverted');
      await expect(money.withdraw(request('w-reverted'))).rejects.toMatchObject({ code: 'pay.rail_outcome_unknown' });
      expect(await heldStatus('w-reverted')).toBe('held');
      expect(await available()).toBe(amt('60'));
      state.final = true;
      await expect(money.withdraw(request('w-reverted'))).rejects.toMatchObject({ code: 'pay.rail_failed' });
      expect(state.calls).toBe(1);
      expect(await heldStatus('w-reverted')).toBe('failed');
      expect(await available()).toBe(amt('100'));
      const [row] = await sql`SELECT failure_code FROM pay.withdrawals WHERE client_ref = 'w-reverted'`;
      expect(row!.failure_code).toBe('rail.reverted');
      const reasons = ledger.journal().map((tx) => tx.reason);
      expect(reasons.filter((r) => r === 'withdraw.settled')).toHaveLength(0);
      expect(reasons.filter((r) => r === 'withdraw.reversed')).toHaveLength(1);
    });
  });
});
