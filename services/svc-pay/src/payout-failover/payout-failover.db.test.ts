import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { formatAmount, MemoryLedger, merchantProceeds, parseAmount as amt, type MemoryLedgerBook } from '@intafaced/ledger-client';
import { PayService, type PaymentView } from '../payment-service.js';
import { installPayoutDestinationShim } from '../payout-destination.testkit.js';
import { truncatePayForTest } from '../payment-events-test-reset.js';
import { memoryPayoutDestinations } from '../merchant-payout-destination.js';
import { RailRegistry } from '../rails/registry.js';
import { CardSandboxAdapter } from '../rails/card-sandbox.js';
import { CryptoNativeAdapter } from '../rails/crypto-native.js';
import { BankPayoutAbsentAdapter } from '../rails/bank-payout.js';
import { MemoryChain } from '../rails/chain-port.js';
import { railFailure, type PayoutRailStatus } from '../rails/rail-adapter.js';
import { REFERENCE_RAIL_ROUTING_PROFILES } from '../routing/decide.js';
import { payLedgerOver } from '../ledger-client.js';
import { composeGuards } from '../seams/guards.js';
import { createPhPay01FailoverGuards } from '../seams/slots/ph-pay-01-failover.js';
import type { PayoutStatusRails } from './prior-attempts.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const SECRET = 'svc-pay-payout-failover-secret-at-least-32';
const MERCHANT_USER = '11111111-1111-4111-8111-111111111111';
const DEST = { kind: 'crypto', ref: '0x0000000000000000000000000000000000000f01' };

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('intafaced_payout_failover_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return {
    url: container.getConnectionUri(),
    stop: async () => {
      await container.stop();
    },
  };
}

// Stuck money under provider failover, outage and replay (PH-pay-01). A payout attempt reversed because the rail's
// status query said "not sent" must never be followed by a second attempt while the first key could still be (or has
// been) sent: the next attempt carries a new rail key, so the provider's own idempotency cannot stop a double payment.
describe('payout failover after a "not sent" reversal', { timeout: 30_000 }, () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];
  let ledger: MemoryLedger;
  let chain: MemoryChain;
  let crypto: CryptoNativeAdapter;
  let pay: PayService;
  let gone: Set<string>;
  let sendsAsked: string[];

  beforeAll(async () => {
    const admin = await openAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'pay', url: admin.url, migrations });
    sql = db.sql;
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
    crypto = new CryptoNativeAdapter({ chain, secret: SECRET, minConfirmations: 6, toleranceSeconds: 300 });
    const rails = new RailRegistry([
      new CardSandboxAdapter({ secret: SECRET, toleranceSeconds: 300 }),
      crypto,
      new BankPayoutAbsentAdapter(),
    ]);
    gone = new Set();
    sendsAsked = [];
    const original = crypto.payout.bind(crypto);
    crypto.payout = async (s) => {
      sendsAsked.push(s.settlementId);
      return original(s);
    };
    const statusRails: PayoutStatusRails = {
      has: (id) => !gone.has(id) && rails.has(id),
      get: (id) => rails.get(id),
    };
    pay = new PayService(sql, payLedgerOver(ledger as MemoryLedgerBook), rails, {
      payoutDestinations: memoryPayoutDestinations(),
      guards: composeGuards(createPhPay01FailoverGuards({ sql, rails: statusRails })),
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
  }, 30_000);

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  async function readySettlement(window: string) {
    const merchant = await pay.createMerchant({ userId: MERCHANT_USER, pricing: { feeBps: 0 } });
    const payment = await pay.createPayment({
      merchantId: merchant.id,
      amount: amt('10'),
      assetId: 'USDT',
      method: 'crypto',
      railAdapter: 'crypto-native',
    });
    const address = await chain.acceptanceAddress(payment.id, 'USDT');
    chain.credit({ address, assetId: 'USDT', amount: amt('10'), from: '0xbuyer', confirmations: 12 });
    const authorized: PaymentView = await pay.authorize(payment.id);
    await pay.capture(authorized.id);
    const settlement = await pay.settleWindow({
      merchantId: merchant.id,
      window,
      assetId: 'USDT',
      from: new Date(0),
      to: new Date('2099-01-01T00:00:00Z'),
    });
    return { merchant, settlement };
  }

  function request(settlementId: string) {
    return { settlementId, railId: 'crypto-native' as const, destination: DEST };
  }

  async function proceedsHeld(merchantId: string): Promise<bigint> {
    const all = await ledger.balances('module', `pay:proceeds:${merchantId}`);
    return all.filter((b) => b.account.kind === 'hold' && b.account.assetId === 'USDT').reduce((acc, b) => acc + b.amount, 0n);
  }

  async function proceeds(merchantId: string): Promise<bigint> {
    return (await ledger.balance(merchantProceeds(merchantId, 'USDT'))).amount;
  }

  const journalled = (reason: string) => ledger.journal().filter((tx) => tx.reason === reason).length;

  // The money invariant for one settlement: its net is in exactly one place on the ledger (still the merchant's,
  // held for a payout, or settled out) and the rail was asked to move it at most once.
  async function expectOnePlace(merchantId: string, net: bigint) {
    const settledOut = BigInt(journalled('pay.proceeds.payout.settled')) * net;
    expect((await proceeds(merchantId)) + (await proceedsHeld(merchantId)) + settledOut).toBe(net);
    expect(chain.outboundTransfers().length).toBeLessThanOrEqual(1);
    expect(ledger.reconcile()).toEqual({ ok: true });
  }

  function firstAttemptDiesBeforeBroadcast(settlementId: string) {
    const original = crypto.payout.bind(crypto);
    crypto.payout = async (s) => {
      if (s.settlementId === settlementId) {
        sendsAsked.push(s.settlementId);
        throw new Error('provider unreachable before broadcast');
      }
      return original(s);
    };
  }

  function answerStatus(answer: (key: string) => Promise<PayoutRailStatus>): string[] {
    const seen: string[] = [];
    crypto.queryPayout = async (key) => {
      seen.push(key);
      return answer(key);
    };
    return seen;
  }

  async function reverseOnNotSent(settlementId: string) {
    await expect(pay.payoutSettlement(request(settlementId))).rejects.toThrow('provider unreachable before broadcast');
    const failed = await pay.reconcileDispatchedPayout(settlementId);
    expect(failed).toMatchObject({ status: 'failed', payoutAttempts: 1 });
    expect(journalled('pay.proceeds.payout.reversed')).toBe(1);
  }

  async function admittedAttempts(settlementId: string): Promise<number[]> {
    const rows = await sql<
      Array<{ attempt: number }>
    >`SELECT attempt FROM pay.payout_admissions WHERE settlement_id=${settlementId} ORDER BY attempt`;
    return rows.map((r) => Number(r.attempt));
  }

  // Catches: the guard's query losing the reconciler's "not sent" reversal (a renamed failure code, a join that misses
  // the dispatched key) so the retry is admitted unchecked; only a run through reconcile then retry shows the link.
  it('outage, then a retry: the earlier key is asked about again, still not sent, and the payout goes out once', async () => {
    const { merchant, settlement } = await readySettlement('failover-outage-clean');
    firstAttemptDiesBeforeBroadcast(settlement.id);
    const original = crypto.queryPayout.bind(crypto);
    const seen = answerStatus((key) => original(key));
    await reverseOnNotSent(settlement.id);

    const paid = await pay.payoutSettlement(request(settlement.id));
    expect(paid.status).toBe('paid_out');
    expect(seen).toEqual([`pay.payout:${settlement.id}`, `pay.payout:${settlement.id}`]);
    expect(sendsAsked).toEqual([settlement.id, `${settlement.id}:1`]);
    expect(chain.outboundTransfers()).toHaveLength(1);
    expect(await admittedAttempts(settlement.id)).toEqual([0, 1]);
    expect(journalled('pay.proceeds.payout.settled')).toBe(1);
    expect(await sql`SELECT 1 FROM pay.payout_late_sends`).toHaveLength(0);
    await expectOnePlace(merchant.id, settlement.net);
  });

  // Catches: a provider that sends the first key after saying it had not (a replayed request, a queue drained after an
  // outage) paid a second time by the retry's new key, or the evidence lost with the rolled-back admission (#PH-pay-01).
  it('replay: the provider sends the earlier key after saying it had not; the retry is refused, the evidence kept, nothing sent again', async () => {
    const { merchant, settlement } = await readySettlement('failover-late-send');
    firstAttemptDiesBeforeBroadcast(settlement.id);
    let late = false;
    const seen = answerStatus(async () =>
      late ? { status: 'sent', railRef: '0xlate', amount: settlement.net, assetId: 'USDT' } : { status: 'not_sent' },
    );
    await reverseOnNotSent(settlement.id);
    late = true;

    await expect(pay.payoutSettlement(request(settlement.id))).rejects.toMatchObject({
      code: 'pay.guard_payout_prior_attempt_sent',
      kind: 'refused',
      remaining: { settlementId: settlement.id, priorAttempt: '0', priorRailId: 'crypto-native', blocker: 'sent_after_reversal' },
    });
    expect(sendsAsked).toEqual([settlement.id]);
    expect(await admittedAttempts(settlement.id)).toEqual([0]);
    const evidence = await sql<
      Array<{
        attempt: number;
        rail_id: string;
        idempotency_key: string;
        rail_ref: string;
        amount: string;
        asset_id: string;
        found_by: string;
      }>
    >`SELECT attempt, rail_id, idempotency_key, rail_ref, amount::text AS amount, asset_id, found_by FROM pay.payout_late_sends WHERE settlement_id=${settlement.id}`;
    expect(evidence).toHaveLength(1);
    expect(evidence[0]).toMatchObject({
      attempt: 0,
      rail_id: 'crypto-native',
      idempotency_key: `pay.payout:${settlement.id}`,
      rail_ref: '0xlate',
      asset_id: 'USDT',
      found_by: 'failover_guard',
    });
    expect(amt(evidence[0]!.amount)).toBe(settlement.net);
    expect(await proceeds(merchant.id)).toBe(settlement.net);
    expect(await proceedsHeld(merchant.id)).toBe(0n);

    const asked = seen.length;
    await expect(pay.payoutSettlement(request(settlement.id))).rejects.toMatchObject({
      code: 'pay.guard_payout_prior_attempt_sent',
      remaining: { blocker: 'late_send_recorded' },
    });
    expect(seen).toHaveLength(asked);
    expect(sendsAsked).toEqual([settlement.id]);
    expect(await sql`SELECT 1 FROM pay.payout_late_sends`).toHaveLength(1);
    expect((await pay.getSettlement(settlement.id)).status).toBe('failed');
    await expectOnePlace(merchant.id, settlement.net);
  });

  // Catches: a retry admitted while the first provider is down, removed by a failover, or unsure (unknown, revert not
  // final), so a key it later sends doubles the payout; the reconciler tests stop at the reversal and never retry.
  it('the earlier provider cannot answer (down, removed, unsure): refused as unavailable, no new attempt, then paid once it answers', async () => {
    const { merchant, settlement } = await readySettlement('failover-provider-down');
    firstAttemptDiesBeforeBroadcast(settlement.id);
    let answer: PayoutRailStatus | 'down' = { status: 'not_sent' };
    answerStatus(async () => {
      if (answer === 'down') throw new Error('503 from provider');
      return answer;
    });
    await reverseOnNotSent(settlement.id);

    const cases: Array<[PayoutRailStatus | 'down', boolean, string]> = [
      ['down', false, 'status_query_failed'],
      [{ status: 'not_sent' }, true, 'rail_unregistered'],
      [{ status: 'unknown' }, false, 'status_unknown'],
      [{ status: 'reverted', railRef: '0xr', depth: 1, final: false }, false, 'reverted_not_final'],
    ];
    for (const [status, removed, blocker] of cases) {
      answer = status;
      if (removed) gone.add('crypto-native');
      else gone.delete('crypto-native');
      await expect(pay.payoutSettlement(request(settlement.id))).rejects.toMatchObject({
        code: 'pay.guard_payout_prior_attempt_unconfirmed',
        kind: 'unavailable',
        remaining: { settlementId: settlement.id, priorAttempt: '0', priorRailId: 'crypto-native', blocker },
      });
      expect(await admittedAttempts(settlement.id)).toEqual([0]);
      expect(sendsAsked).toEqual([settlement.id]);
      expect(await proceeds(merchant.id)).toBe(settlement.net);
      await expectOnePlace(merchant.id, settlement.net);
    }

    gone.delete('crypto-native');
    answer = { status: 'not_sent' };
    const paid = await pay.payoutSettlement(request(settlement.id));
    expect(paid.status).toBe('paid_out');
    expect(chain.outboundTransfers()).toHaveLength(1);
    expect(sendsAsked).toEqual([settlement.id, `${settlement.id}:1`]);
    await expectOnePlace(merchant.id, settlement.net);
  });

  // Catches: the guard over-reaching to a refusal the rail gave to the send itself and blocking the ordinary retry after
  // a failed payout (J-merchant-07, J-merchant-08 recovery); no other test retries a payout with this guard wired.
  it('a refusal the rail gave to the send itself is trusted: the retry asks no status and pays once', async () => {
    const { merchant, settlement } = await readySettlement('failover-sync-refusal');
    const original = crypto.payout.bind(crypto);
    crypto.payout = async (s) => {
      if (s.settlementId === settlement.id) {
        sendsAsked.push(s.settlementId);
        return railFailure({
          railRef: '',
          amount: s.amount,
          assetId: s.assetId,
          failureCode: 'chain.not_configured',
          failureReason: 'NO CHAIN IS CONFIGURED',
        });
      }
      return original(s);
    };
    await expect(pay.payoutSettlement(request(settlement.id))).rejects.toMatchObject({ code: 'pay.rail_failed' });
    const seen = answerStatus(async () => ({ status: 'unknown' }));

    const paid = await pay.payoutSettlement(request(settlement.id));
    expect(paid.status).toBe('paid_out');
    expect(seen).toEqual([]);
    expect(sendsAsked).toEqual([settlement.id, `${settlement.id}:1`]);
    expect(formatAmount(await proceeds(merchant.id))).toBe('0');
    await expectOnePlace(merchant.id, settlement.net);
  });
});
