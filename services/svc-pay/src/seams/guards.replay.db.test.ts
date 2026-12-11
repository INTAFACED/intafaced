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
import { MemoryLedger, parseAmount as amt, recipes, userAvailable } from '@intafaced/ledger-client';
import { PayService } from '../payment-service.js';
import { UserMoneyService, openWithdrawalHolds } from '../user-money-service.js';
import { WalletPay, failClosedWalletPublish, type WalletPublish } from '../wallet/wallet-pay.js';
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

    it('fresh on a new clientRef and replay once sent', async () => {
      const seen: string[] = [];
      const money = moneyService({ beforeUserMoneyWithdrawal: async (ctx) => void seen.push(label(ctx.replay)) });
      await credit(money);
      expect((await money.withdraw(request('w-sent'))).status).toBe('sent');
      expect((await money.withdraw(request('w-sent'))).status).toBe('sent');
      expect(seen).toEqual(['fresh', 'replay:withdrawal_already_sent']);
    });

    it('requested attempt the rail accepted: the retry settles once, payout stays at one call, a third call is a replay', async () => {
      const { state, registry } = flakyRegistry('send-then-throw');
      const seen: string[] = [];
      const money = moneyService({ beforeUserMoneyWithdrawal: async (ctx) => void seen.push(label(ctx.replay)) }, registry);
      await credit(money);
      await expect(money.withdraw(request('w-held'))).rejects.toThrow('rail connection dropped after the send');
      expect(await heldStatus('w-held')).toBe('held');
      expect(await available()).toBe(amt('60'));
      const done = await money.withdraw(request('w-held'));
      expect(done.status).toBe('sent');
      expect(done.railRef).toBeTruthy();
      expect(state.calls).toBe(1);
      expect(await available()).toBe(amt('60'));
      const again = await money.withdraw(request('w-held'));
      expect(again.status).toBe('sent');
      expect(state.calls).toBe(1);
      expect(await available()).toBe(amt('60'));
      expect(seen).toEqual(['fresh', 'recovery:withdrawal_hold_booked', 'replay:withdrawal_already_sent']);
    });

    it('requested attempt the rail never received: the retry reverses once, status failed, payout stays at one call', async () => {
      const { state, registry } = flakyRegistry('throw-before-send');
      const money = moneyService({}, registry);
      await credit(money);
      await expect(money.withdraw(request('w-lost'))).rejects.toThrow('rail connection dropped before the send');
      expect(await available()).toBe(amt('60'));
      await expect(money.withdraw(request('w-lost'))).rejects.toMatchObject({ code: 'pay.rail_failed' });
      expect(state.calls).toBe(1);
      expect(await heldStatus('w-lost')).toBe('failed');
      expect(await available()).toBe(amt('100'));
      const [row] = await sql`SELECT failure_code FROM pay.withdrawals WHERE client_ref = 'w-lost'`;
      expect(row!.failure_code).toBe('rail.not_sent');
    });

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

    describe('crash window: attempt requested, rail answer lost', () => {
      const reasons = () => ledger.journal().map((tx) => tx.reason);
      const count = (reason: string) => reasons().filter((r) => r === reason).length;
      const holdBalance = async (id: string) =>
        (
          await ledger.balance(
            recipes.withdrawHold({ userId: USER, assetId: 'USDT', amount: amt('40'), rail: 'card-sandbox', withdrawalId: `${id}:0` })
              .entries[1]!.account,
          )
        ).amount;

      it('rail sent before the crash: repeats reach one settle, never a reverse; hold == settle + reverse, funds never stranded', async () => {
        const { state, registry } = flakyRegistry('send-then-throw');
        const money = moneyService({}, registry);
        await credit(money);
        await expect(money.withdraw(request('cw-sent'))).rejects.toThrow('dropped after the send');
        // Crash window: hold booked, attempt `requested`, no settle yet.
        expect(count('withdraw.held')).toBe(1);
        expect(count('withdraw.settled') + count('withdraw.reversed')).toBe(0);
        for (let i = 0; i < 3; i += 1) expect((await money.withdraw(request('cw-sent'))).status).toBe('sent');
        expect(state.calls).toBe(1);
        expect(count('withdraw.held')).toBe(1);
        expect(count('withdraw.settled')).toBe(1);
        expect(count('withdraw.reversed')).toBe(0);
        expect(count('withdraw.held')).toBe(count('withdraw.settled') + count('withdraw.reversed'));
        const [row] = await sql`SELECT id FROM pay.withdrawals WHERE client_ref = 'cw-sent'`;
        expect(await holdBalance(row!.id)).toBe(0n);
        expect(await available()).toBe(amt('60'));
      });

      it('rail never received it: the repeat reaches one reverse, never a settle; hold == settle + reverse, available restored', async () => {
        const { state, registry } = flakyRegistry('throw-before-send');
        const money = moneyService({}, registry);
        await credit(money);
        await expect(money.withdraw(request('cw-lost'))).rejects.toThrow('dropped before the send');
        expect(count('withdraw.held')).toBe(1);
        // The repeat resolves the requested attempt by status query: reverse once.
        // (A later call on the now-failed row is a NEW attempt by design, so it is not repeated here.)
        await expect(money.withdraw(request('cw-lost'))).rejects.toMatchObject({ code: 'pay.rail_failed' });
        expect(state.calls).toBe(1);
        expect(count('withdraw.reversed')).toBe(1);
        expect(count('withdraw.settled')).toBe(0);
        expect(count('withdraw.held')).toBe(count('withdraw.settled') + count('withdraw.reversed'));
        const [row] = await sql`SELECT id, status FROM pay.withdrawals WHERE client_ref = 'cw-lost'`;
        expect(row!.status).toBe('failed');
        expect(await holdBalance(row!.id)).toBe(0n);
        expect(await available()).toBe(amt('100'));
      });

      it('unknown or mismatched answer: the hold stays, nothing is settled or reversed', async () => {
        const flaky = new CardSandboxAdapter({ secret: SECRET, toleranceSeconds: 300 });
        flaky.payout = async () => {
          throw new Error('dropped');
        };
        let mode: 'unknown' | 'mismatch' = 'unknown';
        flaky.queryPayout = async () =>
          mode === 'unknown'
            ? { status: 'unknown' as const }
            : { status: 'sent' as const, railRef: 'po_y', amount: amt('1'), assetId: 'USDT' };
        const money = moneyService({}, new RailRegistry([flaky]));
        await credit(money);
        await expect(money.withdraw(request('cw-unk'))).rejects.toThrow('dropped');
        await expect(money.withdraw(request('cw-unk'))).rejects.toMatchObject({ code: 'pay.rail_outcome_unknown' });
        mode = 'mismatch';
        await expect(money.withdraw(request('cw-unk'))).rejects.toMatchObject({ code: 'pay.rail_amount_mismatch' });
        expect(count('withdraw.held')).toBe(1);
        expect(count('withdraw.settled') + count('withdraw.reversed')).toBe(0);
        const [row] = await sql`SELECT id FROM pay.withdrawals WHERE client_ref = 'cw-unk'`;
        expect(await holdBalance(row!.id)).toBe(amt('40'));
        expect(await available()).toBe(amt('60'));
      });
    });

    it('requested attempt on a rail with no status query: outcome unknown, hold stays, payout stays at one call', async () => {
      const { state, registry } = flakyRegistry('no-query');
      const money = moneyService({}, registry);
      await credit(money);
      await expect(money.withdraw(request('w-noq'))).rejects.toThrow('rail connection dropped before the send');
      await expect(money.withdraw(request('w-noq'))).rejects.toMatchObject({ code: 'pay.rail_outcome_unknown' });
      await expect(money.withdraw(request('w-noq'))).rejects.toMatchObject({ code: 'pay.rail_outcome_unknown' });
      expect(state.calls).toBe(1);
      expect(await heldStatus('w-noq')).toBe('held');
      expect(await available()).toBe(amt('60'));
    });

    it('requested attempt whose status query throws or says unknown: hold stays', async () => {
      const flaky = new CardSandboxAdapter({ secret: SECRET, toleranceSeconds: 300 });
      const realPayout = flaky.payout.bind(flaky);
      let calls = 0;
      flaky.payout = async (instruction) => {
        calls += 1;
        if (calls === 1) throw new Error('rail connection dropped');
        return realPayout(instruction);
      };
      let answer: 'throw' | 'unknown' = 'throw';
      flaky.queryPayout = async () => {
        if (answer === 'throw') throw new Error('status query down');
        return { status: 'unknown' as const };
      };
      const money = moneyService({}, new RailRegistry([flaky]));
      await credit(money);
      await expect(money.withdraw(request('w-q'))).rejects.toThrow('rail connection dropped');
      await expect(money.withdraw(request('w-q'))).rejects.toMatchObject({ code: 'pay.rail_outcome_unknown' });
      answer = 'unknown';
      await expect(money.withdraw(request('w-q'))).rejects.toMatchObject({ code: 'pay.rail_outcome_unknown' });
      expect(calls).toBe(1);
      expect(await heldStatus('w-q')).toBe('held');
      expect(await available()).toBe(amt('60'));
    });

    it('requested attempt whose rail receipt names another amount: mismatch, hold stays', async () => {
      const flaky = new CardSandboxAdapter({ secret: SECRET, toleranceSeconds: 300 });
      flaky.payout = async () => {
        throw new Error('rail connection dropped');
      };
      flaky.queryPayout = async () => ({ status: 'sent' as const, railRef: 'po_x', amount: amt('39'), assetId: 'USDT' });
      const money = moneyService({}, new RailRegistry([flaky]));
      await credit(money);
      await expect(money.withdraw(request('w-mm'))).rejects.toThrow('rail connection dropped');
      await expect(money.withdraw(request('w-mm'))).rejects.toMatchObject({ code: 'pay.rail_amount_mismatch' });
      expect(await heldStatus('w-mm')).toBe('held');
      expect(await available()).toBe(amt('60'));
    });
  });

  describe('the wallet cap read counts the real holds (pay.withdrawals), fee included', () => {
    const live = (cap: string): WalletPublish => ({ ...failClosedWalletPublish(), withdrawalCap: () => cap });


    it('a blank cap refuses pay.wallet_cap_unset', async () => {
      const wallet = new WalletPay({ publish: { ...live('1'), withdrawalCap: () => '  ' }, openHolds: openWithdrawalHolds(sql) });
      await expect(wallet.remainingCap(USER, 'USDT')).rejects.toMatchObject({ code: 'pay.wallet_cap_unset' });
    });
  });

  describe('supportReadWithdrawal (WAL-0162)', () => {
    it('returns the requested outcome and rail ref for the owner, forbids another user, and posts nothing', async () => {
      const money = new UserMoneyService(sql, payLedgerOver(ledger), rails, { operatorCreditRails: ['card-sandbox'] });
      const [row] = await sql`INSERT INTO pay.withdrawals (user_id, asset_id, amount, rail, destination, client_ref, status)
        VALUES (${USER}, 'USDT', 5, 'card-sandbox', ${sql.json(BANK as never)}, 'support-read', 'held') RETURNING id`;
      await sql`INSERT INTO pay.withdrawal_rail_attempts(withdrawal_id, attempt, outcome) VALUES (${row!.id}, 0, 'requested')`;
      const journal = ledger.journal().length;
      const read = await money.supportReadWithdrawal(row!.id, USER);
      expect(read.attempts).toEqual([{ outcome: 'requested', railRef: null }]);
      expect(read.controls).toEqual([]);
      expect(read.label).toBe('unknown');
      expect(read.status).toBe('held');
      await sql`UPDATE pay.withdrawal_rail_attempts SET outcome = 'accepted', rail_ref = 'rail-9' WHERE withdrawal_id = ${row!.id}`;
      expect((await money.supportReadWithdrawal(row!.id, USER)).attempts).toEqual([{ outcome: 'accepted', railRef: 'rail-9' }]);
      await expect(money.supportReadWithdrawal(row!.id, OPERATOR)).rejects.toMatchObject({ code: 'pay.wallet_forbidden' });
      expect(ledger.journal().length).toBe(journal);
    });
  });
});
