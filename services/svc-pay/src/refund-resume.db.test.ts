import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Hex } from 'viem';
import { formatAmount, MemoryLedger, merchantClearing, parseAmount as amt, type MemoryLedgerBook } from '@intafaced/ledger-client';
import { PayService, type PaymentView } from './payment-service.js';
import { installPayoutDestinationShim } from './payout-destination.testkit.js';
import { truncatePayForTest } from './payment-events-test-reset.js';
import { memoryPayoutDestinations } from './merchant-payout-destination.js';
import { RailRegistry } from './rails/registry.js';
import { CardSandboxAdapter } from './rails/card-sandbox.js';
import { CryptoNativeAdapter, RailOutcomeUnknownError } from './rails/crypto-native.js';
import { BankPayoutAbsentAdapter } from './rails/bank-payout.js';
import { MemoryChain } from './rails/chain-port.js';
import { BroadcastClosedError, MemoryBroadcastStore } from './rails/broadcast-store.js';
import { TestnetDepositAddresses } from './rails/deposit-source.js';
import { parseEvmAssets } from './rails/evm-assets.js';
import { EvmLiveChain } from './rails/evm-chain.js';
import { TestnetSigner } from './rails/evm-signer.js';
import { railFailure } from './rails/rail-adapter.js';
import { REFERENCE_RAIL_ROUTING_PROFILES } from './routing/decide.js';
import { payLedgerOver } from './ledger-client.js';

/**
 * A refund whose rail reply was lost is finished by the same refund id, and by nothing else.
 */
const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const SECRET = 'svc-pay-payout-dispatch-secret-at-least-32';
const MERCHANT_USER = '11111111-1111-4111-8111-111111111111';
const DEST = { kind: 'crypto', ref: '0x0000000000000000000000000000000000000f01' };

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('intafaced_payout_dispatch_test')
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

describe('refund resumed after a lost rail reply', { timeout: 30_000 }, () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];
  let ledger: MemoryLedger;
  let chain: MemoryChain;
  let card: CardSandboxAdapter;
  let crypto: CryptoNativeAdapter;
  let pay: PayService;

  beforeAll(async () => {
    const admin = await openAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'pay', url: admin.url, migrations });
    sql = db.sql;
  }, 120_000);

  let restorePayoutShim: (() => void) | undefined;
  afterEach(() => {
    vi.useRealTimers();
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
    card = new CardSandboxAdapter({ secret: SECRET, toleranceSeconds: 300 });
    crypto = new CryptoNativeAdapter({ chain, secret: SECRET, minConfirmations: 6, toleranceSeconds: 300 });
    const rails = new RailRegistry([card, crypto, new BankPayoutAbsentAdapter()]);
    pay = new PayService(sql, payLedgerOver(ledger as MemoryLedgerBook), rails, {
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
    });
  }, 30_000);

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  async function capturedPayment() {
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
    return { merchant, payment };
  }

  /** The rail sends, then the reply is lost before the core records it. */
  function loseNextReply(): void {
    const real = crypto.refund.bind(crypto);
    let lose = true;
    crypto.refund = async (ref, amount, opts) => {
      const result = await real(ref, amount, opts);
      if (lose) {
        lose = false;
        throw new Error('reply lost after the rail sent');
      }
      return result;
    };
  }

  it('the same refundId finishes the refund with one chain send and one ledger move', async () => {
    const { merchant, payment } = await capturedPayment();
    loseNextReply();
    await expect(pay.refund(payment.id, amt('10'), { refundId: 'r-2' })).rejects.toThrow('reply lost');
    expect(chain.outboundTransfers()).toHaveLength(1);

    const view = await pay.refund(payment.id, amt('10'), { refundId: 'r-2' });
    expect(view.status).toBe('refunded');
    expect(chain.outboundTransfers()).toHaveLength(1);
    expect(ledger.journal().filter((tx) => tx.reason === 'payment.refunded')).toHaveLength(1);
    expect(formatAmount((await ledger.balance(merchantClearing(merchant.id, 'USDT'))).amount)).toBe('0');
    expect((await pay.history(payment.id, 50)).filter((e) => e.event === 'refunded')).toHaveLength(1);
  });

  it('two concurrent retries of the same refundId record one outcome', async () => {
    const { payment } = await capturedPayment();
    loseNextReply();
    await expect(pay.refund(payment.id, amt('10'), { refundId: 'r-3' })).rejects.toThrow('reply lost');
    const both = await Promise.allSettled([
      pay.refund(payment.id, amt('10'), { refundId: 'r-3' }),
      pay.refund(payment.id, amt('10'), { refundId: 'r-3' }),
    ]);
    expect(both.every((r) => r.status === 'fulfilled')).toBe(true);
    expect(chain.outboundTransfers()).toHaveLength(1);
    expect((await pay.history(payment.id, 50)).filter((e) => e.event === 'refunded')).toHaveLength(1);
  });

  it('a different refundId, or none, stays refused while one is in flight', async () => {
    const { payment } = await capturedPayment();
    loseNextReply();
    await expect(pay.refund(payment.id, amt('10'), { refundId: 'r-4' })).rejects.toThrow('reply lost');
    await expect(pay.refund(payment.id, amt('10'), { refundId: 'r-other' })).rejects.toMatchObject({ code: 'pay.refund_in_flight' });
    await expect(pay.refund(payment.id, amt('10'))).rejects.toMatchObject({ code: 'pay.refund_in_flight' });
    expect(chain.outboundTransfers()).toHaveLength(1);
  });

  it('the same refundId with a different amount is a conflict, not a resume', async () => {
    const { payment } = await capturedPayment();
    loseNextReply();
    await expect(pay.refund(payment.id, amt('10'), { refundId: 'r-5' })).rejects.toThrow('reply lost');
    await expect(pay.refund(payment.id, amt('4'), { refundId: 'r-5' })).rejects.toMatchObject({ code: 'pay.refund_id_conflict' });
    expect(chain.outboundTransfers()).toHaveLength(1);
  });

  it('a rail that does not answer a repeated id with its first result is never asked again', async () => {
    const { payment } = await capturedPayment();
    loseNextReply();
    (crypto as { refundIsIdempotentByRefundId?: boolean }).refundIsIdempotentByRefundId = false;
    await expect(pay.refund(payment.id, amt('10'), { refundId: 'r-6' })).rejects.toThrow('reply lost');
    await expect(pay.refund(payment.id, amt('10'), { refundId: 'r-6' })).rejects.toMatchObject({ code: 'pay.refund_in_flight' });
    expect(chain.outboundTransfers()).toHaveLength(1);
  });

  it('a retry of a completed full refund replays it, even after the payment shows refunded', async () => {
    const { payment } = await capturedPayment();
    loseNextReply();
    await expect(pay.refund(payment.id, amt('10'), { refundId: 'r-7' })).rejects.toThrow('reply lost');
    const winner = await pay.refund(payment.id, amt('10'), { refundId: 'r-7' });
    expect(winner.status).toBe('refunded');
    // A later retry of the same id (a second lost reply) finds the payment already refunded: it gets the refund, not a refusal.
    const again = await pay.refund(payment.id, amt('10'), { refundId: 'r-7' });
    expect(again.status).toBe('refunded');
    expect(chain.outboundTransfers()).toHaveLength(1);
    expect(ledger.journal().filter((tx) => tx.reason === 'payment.refunded')).toHaveLength(1);
    expect((await pay.history(payment.id, 50)).filter((e) => e.event === 'refunded')).toHaveLength(1);
  });

  it('a completed full refund retried with another amount is a conflict, and a new id is still refused', async () => {
    const { payment } = await capturedPayment();
    expect((await pay.refund(payment.id, amt('10'), { refundId: 'r-8' })).status).toBe('refunded');
    await expect(pay.refund(payment.id, amt('4'), { refundId: 'r-8' })).rejects.toMatchObject({ code: 'pay.refund_id_conflict' });
    await expect(pay.refund(payment.id, amt('10'), { refundId: 'r-9' })).rejects.toMatchObject({ code: 'pay.nothing_captured' });
    expect(chain.outboundTransfers()).toHaveLength(1);
    expect((await pay.history(payment.id, 50)).filter((e) => e.event === 'refunded')).toHaveLength(1);
  });

  it('shows a refund reversal inside the statement window', async () => {
    const { merchant, payment } = await capturedPayment();
    const options = { refundId: 'statement-late-reversal' };

    crypto.refund = async () => {
      throw new Error('before send');
    };
    await expect(pay.refund(payment.id, amt('4'), options)).rejects.toThrow('before send');
    // The refund posted before the window opens; only its reversal posts inside it.
    // The window is [from, to) at millisecond grain, so a `from` read off the wall clock can share the refund's
    // millisecond and take it in. The clock is set past the refund's own ledger stamp before the window opens.
    const forward = await ledger.getTxByKey(`payment.refund:${payment.id}:${options.refundId}`);
    expect(forward).not.toBeNull();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(forward!.postedAt.getTime() + 1_000);
    const from = new Date();
    expect(from.getTime()).toBeGreaterThan(forward!.postedAt.getTime());

    crypto.refund = async (railRef, amount) =>
      railFailure({
        railRef,
        amount,
        assetId: 'USDT',
        failureCode: 'refund.refused',
        failureReason: 'Refund refused',
      });
    await expect(pay.refund(payment.id, amt('4'), options)).rejects.toMatchObject({ code: 'pay.rail_failed' });
    const post = await ledger.getTxByKey(`payment.refund.reverse:${payment.id}:${options.refundId}`);
    expect(post).not.toBeNull();

    const page = await pay.listStatement({
      merchantId: merchant.id,
      limit: 20,
      from: from.toISOString(),
      to: new Date(post!.postedAt.getTime() + 1).toISOString(),
    });
    expect(page.items).toContainEqual(
      expect.objectContaining({
        kind: 'refund',
        account: 'clearing',
        windowNet: '4',
        ledgerTxId: post!.id,
      }),
    );
  });

  function makePay(adapter: CryptoNativeAdapter): PayService {
    const rails = new RailRegistry([
      new CardSandboxAdapter({ secret: SECRET, toleranceSeconds: 300 }),
      adapter,
      new BankPayoutAbsentAdapter(),
    ]);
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
    });
  }

  function makeEvmChain(broadcasts: MemoryBroadcastStore): EvmLiveChain {
    const MNEMONIC = 'test test test test test test test test test test test junk';
    const HOT_KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80' as const;
    return new EvmLiveChain({
      rpcUrl: 'http://127.0.0.1:9',
      chainId: 31337,
      deposits: TestnetDepositAddresses.fromFixturePhrase(MNEMONIC),
      signer: TestnetSigner.fromFixtureKey(HOT_KEY),
      assets: parseEvmAssets('ETH:native'),
      broadcasts,
      minConfirmations: 4,
      requestTimeoutMs: 500,
    });
  }

  async function settleRefund(
    svc: PayService,
    paymentId: string,
    amount: bigint,
    refundId: string,
  ): Promise<{ ok: true; view: PaymentView } | { ok: false; error: unknown }> {
    return svc.refund(paymentId, amount, { refundId }).then(
      (view) => ({ ok: true as const, view }),
      (error: unknown) => ({ ok: false as const, error }),
    );
  }

  /** Broadcasts the send on `MemoryChain`, then fails as a lost reply so `refund()` throws `RailOutcomeUnknownError`. */
  function broadcastThenTimeout(): void {
    const realSend = chain.send.bind(chain);
    let fail = true;
    chain.send = async (req) => {
      const res = await realSend(req);
      if (fail) {
        fail = false;
        throw new Error('rpc timed out after sendRawTransaction');
      }
      return res;
    };
  }

  it('never reverses a broadcast refund resumed after a restart with a fresh EvmLiveChain and adapter (#12416)', async () => {
    const broadcasts = new MemoryBroadcastStore();
    const IN_TX = `0x${'11'.repeat(32)}` as Hex;
    const OUT_TX = `0x${'22'.repeat(32)}` as Hex;
    const PAYER = '0x0000000000000000000000000000000000000001';

    const chain1 = makeEvmChain(broadcasts);
    const crypto1 = new CryptoNativeAdapter({ chain: chain1, secret: SECRET, minConfirmations: 4, toleranceSeconds: 300 });
    const pay1 = makePay(crypto1);

    const merchant = await pay1.createMerchant({ userId: MERCHANT_USER, pricing: { feeBps: 0 } });
    const payment = await pay1.createPayment({
      merchantId: merchant.id,
      amount: amt('10'),
      assetId: 'ETH',
      method: 'crypto',
      railAdapter: 'crypto-native',
    });
    const address = await chain1.acceptanceAddress(payment.id, 'ETH');

    // Inbound 10 ETH mined at block 5, tip 10 (6 confirmations >= 4).
    const pub1 = Reflect.get(chain1, 'public') as Record<string, unknown>;
    const wal1 = Reflect.get(chain1, 'wallet') as Record<string, unknown>;
    pub1.getBlockNumber = async () => 10n;
    pub1.getBlock = async ({ blockNumber }: { blockNumber: bigint }) => ({
      number: blockNumber,
      transactions: blockNumber === 5n ? [{ to: address, from: PAYER, value: 10n * 10n ** 18n, hash: IN_TX, transactionIndex: 0 }] : [],
    });
    pub1.getLogs = async () => [];
    pub1.getTransactionReceipt = async ({ hash }: { hash: Hex }) =>
      hash === IN_TX ? { status: 'success', transactionHash: IN_TX, blockNumber: 5n, to: address, logs: [] } : null;
    wal1.prepareTransactionRequest = async () => ({});
    wal1.signTransaction = async () => '0x02' as Hex;
    pub1.sendRawTransaction = async () => OUT_TX;
    pub1.waitForTransactionReceipt = async () => {
      throw new Error('rpc timed out waiting for receipt');
    };

    const authorized = await pay1.authorize(payment.id);
    await pay1.capture(authorized.id);

    const refundId = 'r-restart-1';
    const first = await settleRefund(pay1, payment.id, amt('10'), refundId);
    expect(first.ok).toBe(false);
    if (!first.ok) expect(first.error).toBeInstanceOf(RailOutcomeUnknownError);
    expect(await broadcasts.get(`pay.refund:${address}:${refundId}`)).toBe(OUT_TX);

    // Restart: fresh EvmLiveChain (empty watch set / observed map) and fresh adapter sharing only the durable BroadcastStore.
    const chain2 = makeEvmChain(broadcasts);
    const pub2 = Reflect.get(chain2, 'public') as Record<string, unknown>;
    pub2.getBlockNumber = async () => 20n;
    pub2.getBlock = async ({ blockNumber }: { blockNumber: bigint }) => ({ number: blockNumber, transactions: [] });
    pub2.getLogs = async () => [];
    pub2.getTransactionReceipt = async ({ hash }: { hash: Hex }) =>
      hash === OUT_TX ? { status: 'success', transactionHash: OUT_TX, blockNumber: 12n, logs: [] } : null;

    const crypto2 = new CryptoNativeAdapter({ chain: chain2, secret: SECRET, minConfirmations: 4, toleranceSeconds: 300 });
    const pay2 = makePay(crypto2);

    const resumed = await settleRefund(pay2, payment.id, amt('10'), refundId);
    expect(await ledger.getTxByKey(`payment.refund.reverse:${payment.id}:${refundId}`)).toBeNull();
    expect((await pay2.history(payment.id, 50)).filter((e) => e.event === 'refund.reversed')).toHaveLength(0);
    expect(formatAmount((await ledger.balance(merchantClearing(merchant.id, 'ETH'))).amount)).toBe('0');
    expect(resumed.ok).toBe(true);
    if (resumed.ok) expect(resumed.view.status).toBe('refunded');
  });

  it('keeps an unconfirmed or signed-only broadcast refund in flight after restart without reversing (#12416)', async () => {
    const broadcasts = new MemoryBroadcastStore();
    const IN_TX = `0x${'33'.repeat(32)}` as Hex;
    const OUT_TX = `0x${'44'.repeat(32)}` as Hex;
    const PAYER = '0x0000000000000000000000000000000000000002';

    const chain1 = makeEvmChain(broadcasts);
    const crypto1 = new CryptoNativeAdapter({ chain: chain1, secret: SECRET, minConfirmations: 4, toleranceSeconds: 300 });
    const pay1 = makePay(crypto1);

    const merchant = await pay1.createMerchant({ userId: MERCHANT_USER, pricing: { feeBps: 0 } });
    const payment = await pay1.createPayment({
      merchantId: merchant.id,
      amount: amt('10'),
      assetId: 'ETH',
      method: 'crypto',
      railAdapter: 'crypto-native',
    });
    const address = await chain1.acceptanceAddress(payment.id, 'ETH');

    const pub1 = Reflect.get(chain1, 'public') as Record<string, unknown>;
    const wal1 = Reflect.get(chain1, 'wallet') as Record<string, unknown>;
    pub1.getBlockNumber = async () => 10n;
    pub1.getBlock = async ({ blockNumber }: { blockNumber: bigint }) => ({
      number: blockNumber,
      transactions: blockNumber === 5n ? [{ to: address, from: PAYER, value: 10n * 10n ** 18n, hash: IN_TX, transactionIndex: 0 }] : [],
    });
    pub1.getLogs = async () => [];
    pub1.getTransactionReceipt = async ({ hash }: { hash: Hex }) =>
      hash === IN_TX ? { status: 'success', transactionHash: IN_TX, blockNumber: 5n, to: address, logs: [] } : null;
    wal1.prepareTransactionRequest = async () => ({});
    wal1.signTransaction = async () => '0x02' as Hex;
    // Crash between putSigned and put(txHash): sendRawTransaction throws after signed bytes are journalled.
    pub1.sendRawTransaction = async () => {
      throw new Error('connection reset during sendRawTransaction');
    };

    const authorized = await pay1.authorize(payment.id);
    await pay1.capture(authorized.id);

    const refundId = 'r-restart-signed';
    const first = await settleRefund(pay1, payment.id, amt('10'), refundId);
    expect(first.ok).toBe(false);
    expect(await broadcasts.hasSigned(`pay.refund:${address}:${refundId}`)).toBe(true);

    // Restart: empty watch set / observed map. Must stay in flight (unknown), never reverse.
    const chain2 = makeEvmChain(broadcasts);
    const pub2 = Reflect.get(chain2, 'public') as Record<string, unknown>;
    pub2.getBlockNumber = async () => 20n;
    pub2.getBlock = async ({ blockNumber }: { blockNumber: bigint }) => ({ number: blockNumber, transactions: [] });
    pub2.getLogs = async () => [];
    pub2.getTransactionReceipt = async () => null;
    const crypto2 = new CryptoNativeAdapter({ chain: chain2, secret: SECRET, minConfirmations: 4, toleranceSeconds: 300 });
    const pay2 = makePay(crypto2);

    const resumedSigned = await settleRefund(pay2, payment.id, amt('10'), refundId);
    expect(await ledger.getTxByKey(`payment.refund.reverse:${payment.id}:${refundId}`)).toBeNull();
    expect((await pay2.history(payment.id, 50)).filter((e) => e.event === 'refund.reversed')).toHaveLength(0);
    expect(resumedSigned.ok).toBe(false);
    if (!resumedSigned.ok) expect(resumedSigned.error).toBeInstanceOf(RailOutcomeUnknownError);

    // Now the tx hash lands in BroadcastStore, but receipt is still pending (null): still unknown, never reversed.
    await broadcasts.put(`pay.refund:${address}:${refundId}`, OUT_TX);
    const resumedPending = await settleRefund(pay2, payment.id, amt('10'), refundId);
    expect(await ledger.getTxByKey(`payment.refund.reverse:${payment.id}:${refundId}`)).toBeNull();
    expect((await pay2.history(payment.id, 50)).filter((e) => e.event === 'refund.reversed')).toHaveLength(0);
    expect(resumedPending.ok).toBe(false);
    if (!resumedPending.ok) expect(resumedPending.error).toBeInstanceOf(RailOutcomeUnknownError);
  });

  it('never reverses a broadcast refund resumed while the rail is marked down (#12416)', async () => {
    const { merchant, payment } = await capturedPayment();
    broadcastThenTimeout();

    const refundId = 'r-down-1';
    const first = await settleRefund(pay, payment.id, amt('10'), refundId);
    expect(first.ok).toBe(false);
    if (!first.ok) expect(first.error).toBeInstanceOf(RailOutcomeUnknownError);
    expect(chain.outboundTransfers()).toHaveLength(1);

    crypto.setHealthy(false);

    const resumed = await settleRefund(pay, payment.id, amt('10'), refundId);
    expect(await ledger.getTxByKey(`payment.refund.reverse:${payment.id}:${refundId}`)).toBeNull();
    expect((await pay.history(payment.id, 50)).filter((e) => e.event === 'refund.reversed')).toHaveLength(0);
    expect(formatAmount((await ledger.balance(merchantClearing(merchant.id, 'USDT'))).amount)).toBe('0');
    expect(chain.outboundTransfers()).toHaveLength(1);
    expect(resumed.ok).toBe(true);
    if (resumed.ok) expect(resumed.view.status).toBe('refunded');
  });

  it('never reverses a broadcast refund resumed after a second sender sends to the address (#12416)', async () => {
    const { merchant, payment } = await capturedPayment();
    const address = await chain.acceptanceAddress(payment.id, 'USDT');
    broadcastThenTimeout();

    const refundId = 'r-second-sender-1';
    const first = await settleRefund(pay, payment.id, amt('10'), refundId);
    expect(first.ok).toBe(false);
    if (!first.ok) expect(first.error).toBeInstanceOf(RailOutcomeUnknownError);
    expect(chain.outboundTransfers()).toHaveLength(1);

    // A second address sends a final transfer to the payment's acceptance address before the resume.
    chain.creditAnother({ address, assetId: 'USDT', amount: amt('0.000001'), from: '0xstranger', confirmations: 12, txHash: '0xdust-1' });

    const resumed = await settleRefund(pay, payment.id, amt('10'), refundId);
    expect(await ledger.getTxByKey(`payment.refund.reverse:${payment.id}:${refundId}`)).toBeNull();
    expect((await pay.history(payment.id, 50)).filter((e) => e.event === 'refund.reversed')).toHaveLength(0);
    expect(formatAmount((await ledger.balance(merchantClearing(merchant.id, 'USDT'))).amount)).toBe('0');
    expect(chain.outboundTransfers()).toHaveLength(1);
    expect(resumed.ok).toBe(true);
    if (resumed.ok) expect(resumed.view.status).toBe('refunded');
  });

  it('only reverses a resumed refund on a not-ok answer when the rail proves nothing was sent (#12416)', async () => {
    // Part 1: broadcast went out, then rail returns not-ok on resume — core must NOT reverse.
    const { merchant, payment } = await capturedPayment();
    broadcastThenTimeout();
    const sentId = 'r-not-ok-but-sent';
    const first = await settleRefund(pay, payment.id, amt('10'), sentId);
    expect(first.ok).toBe(false);
    expect(chain.outboundTransfers()).toHaveLength(1);

    crypto.refund = async (railRef, amount) =>
      railFailure({
        railRef,
        amount,
        assetId: 'USDT',
        failureCode: 'rail.marked_down',
        failureReason: 'rail.marked_down',
      });

    const resumedSent = await settleRefund(pay, payment.id, amt('10'), sentId);
    expect(await ledger.getTxByKey(`payment.refund.reverse:${payment.id}:${sentId}`)).toBeNull();
    expect((await pay.history(payment.id, 50)).filter((e) => e.event === 'refund.reversed')).toHaveLength(0);
    expect(formatAmount((await ledger.balance(merchantClearing(merchant.id, 'USDT'))).amount)).toBe('0');
    expect(resumedSent.ok).toBe(false);
    if (!resumedSent.ok) expect(resumedSent.error).toMatchObject({ code: 'pay.rail_outcome_unknown' });
  });

  it('reverses a resumed refund and closes the broadcast key when the rail proves nothing was sent (#12416)', async () => {
    const { merchant, payment } = await capturedPayment();
    const address = await chain.acceptanceAddress(payment.id, 'USDT');
    chain.failNextBroadcast(new Error('rpc unavailable before send'));

    const unsentId = 'r-never-sent';
    const first = await settleRefund(pay, payment.id, amt('10'), unsentId);
    expect(first.ok).toBe(false);
    expect(chain.outboundTransfers()).toHaveLength(0);

    // Rail is now down, so resume returns not-ok; nothing was sent, so lookupSend closes the key and Phase 3 reverses.
    crypto.setHealthy(false);
    const resumed = await settleRefund(pay, payment.id, amt('10'), unsentId);
    expect(resumed.ok).toBe(false);
    if (!resumed.ok) expect(resumed.error).toMatchObject({ code: 'pay.rail_failed' });
    expect(await ledger.getTxByKey(`payment.refund.reverse:${payment.id}:${unsentId}`)).not.toBeNull();
    expect((await pay.history(payment.id, 50)).filter((e) => e.event === 'refund.reversed')).toHaveLength(1);
    expect(formatAmount((await ledger.balance(merchantClearing(merchant.id, 'USDT'))).amount)).toBe('10');

    // The closed key refuses any late send so nothing can ever broadcast after reversal.
    await expect(
      chain.send({
        to: '0xbuyer',
        assetId: 'USDT',
        amount: amt('10'),
        idempotencyKey: `pay.refund:${address}:${unsentId}`,
      }),
    ).rejects.toBeInstanceOf(BroadcastClosedError);
  });

  it('allows a first-time refund when a stranger sends dust after the single payer funded the payment (#12416)', async () => {
    const { merchant, payment } = await capturedPayment();
    const address = await chain.acceptanceAddress(payment.id, 'USDT');

    // Anyone can send dust to a public acceptance address after the payment was funded.
    chain.creditAnother({
      address,
      assetId: 'USDT',
      amount: amt('0.000001'),
      from: '0xstranger',
      confirmations: 12,
      txHash: '0xdust-after',
    });

    const refunded = await settleRefund(pay, payment.id, amt('10'), 'r-dust-first');
    expect(await ledger.getTxByKey(`payment.refund.reverse:${payment.id}:r-dust-first`)).toBeNull();
    expect(refunded.ok).toBe(true);
    if (refunded.ok) expect(refunded.view.status).toBe('refunded');
    expect(chain.outboundTransfers()).toHaveLength(1);
    expect(chain.outboundTransfers()[0]).toMatchObject({ to: '0xbuyer', assetId: 'USDT', amount: amt('10') });
    expect(formatAmount((await ledger.balance(merchantClearing(merchant.id, 'USDT'))).amount)).toBe('0');
  });

  it('does not double-count refunded total on concurrent broadcast recoveries, so the remainder still refunds', async () => {
    const { merchant, payment } = await capturedPayment();
    broadcastThenTimeout();

    const first = await settleRefund(pay, payment.id, amt('6'), 'r-conc-part');
    expect(first.ok).toBe(false);
    expect(chain.outboundTransfers()).toHaveLength(1);

    // Hold both concurrent sendDepth calls at a barrier so both miss completedRefundKeys before either writes.
    const realDepth = chain.sendDepth.bind(chain);
    let arrived = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    chain.sendDepth = async (key) => {
      arrived += 1;
      if (arrived === 2) release();
      await gate;
      return realDepth(key);
    };

    const [a, b] = await Promise.all([
      settleRefund(pay, payment.id, amt('6'), 'r-conc-part'),
      settleRefund(pay, payment.id, amt('6'), 'r-conc-part'),
    ]);
    expect(a.ok).toBe(true);
    expect(b.ok).toBe(true);
    expect(chain.outboundTransfers()).toHaveLength(1);

    chain.sendDepth = realDepth;
    const rest = await settleRefund(pay, payment.id, amt('4'), 'r-conc-rest');
    expect(rest.ok).toBe(true);
    if (rest.ok) expect(rest.view.status).toBe('refunded');
    expect(chain.outboundTransfers()).toHaveLength(2);
    expect(chain.totalSent('USDT')).toBe('10');
    expect(formatAmount((await ledger.balance(merchantClearing(merchant.id, 'USDT'))).amount)).toBe('0');
  });

  it('does not send a refund to an older unrelated transfer that becomes visible after capture', async () => {
    const { payment } = await capturedPayment();
    const address = await chain.acceptanceAddress(payment.id, 'USDT');
    const captured = await chain.inboundTransfers(address);
    const buyerTx = captured[0]!;

    // Simulate an older unrelated transfer from a stranger appearing ahead of the buyer's captured transfer.
    const realInbound = chain.inboundTransfers.bind(chain);
    chain.inboundTransfers = async (addr) => {
      const list = await realInbound(addr);
      if (addr !== address) return list;
      return [{ txHash: '0xold-unrelated', from: '0xstranger', assetId: 'USDT', amount: amt('10'), confirmations: 20 }, ...list];
    };

    const refunded = await settleRefund(pay, payment.id, amt('10'), 'r-older-unrelated');
    expect(refunded.ok).toBe(true);
    expect(chain.outboundTransfers()).toHaveLength(1);
    expect(chain.outboundTransfers()[0]).toMatchObject({ to: buyerTx.from, assetId: 'USDT', amount: amt('10') });
  });

  it('keeps distinct refundIds differing only by whitespace separate on the rail key', async () => {
    const { merchant, payment } = await capturedPayment();
    const first = await settleRefund(pay, payment.id, amt('4'), 'r-space');
    expect(first.ok).toBe(true);
    expect(chain.outboundTransfers()).toHaveLength(1);

    // Fresh adapter simulates restart so the second call checks the broadcast journal.
    const crypto2 = new CryptoNativeAdapter({ chain, secret: SECRET, minConfirmations: 6, toleranceSeconds: 300 });
    const pay2 = makePay(crypto2);

    const second = await settleRefund(pay2, payment.id, amt('4'), 'r-space ');
    expect(second.ok).toBe(true);
    expect(chain.outboundTransfers()).toHaveLength(2);
    expect(chain.totalSent('USDT')).toBe('8');
    expect(formatAmount((await ledger.balance(merchantClearing(merchant.id, 'USDT'))).amount)).toBe('2');
  });

  async function capturedCardPayment() {
    const merchant = await pay.createMerchant({ userId: MERCHANT_USER, pricing: { feeBps: 0 } });
    const payment = await pay.createPayment({
      merchantId: merchant.id,
      amount: amt('10'),
      assetId: 'USDT',
      method: 'card',
      railAdapter: 'card-sandbox',
      instrument: { kind: 'card', token: 'tok_ok' },
    });
    await pay.authorize(payment.id);
    await pay.capture(payment.id);
    return { merchant, payment };
  }

  function loseNextCardReply(): void {
    const real = card.refund.bind(card);
    let lose = true;
    card.refund = async (ref, amount, opts) => {
      const result = await real(ref, amount, opts);
      if (lose) {
        lose = false;
        throw new Error('card provider reply lost after refund succeeded');
      }
      return result;
    };
  }

  it('recovers a card-sandbox full refund after a lost provider reply without a second effect (#4538)', async () => {
    const { merchant, payment } = await capturedCardPayment();
    loseNextCardReply();
    await expect(pay.refund(payment.id, amt('10'), { refundId: 'card-full-1' })).rejects.toThrow('card provider reply lost');

    // Changed amount on the in-flight key conflicts before touching the provider.
    await expect(pay.refund(payment.id, amt('4'), { refundId: 'card-full-1' })).rejects.toMatchObject({
      code: 'pay.refund_id_conflict',
    });

    // Exact same key and payload recovers from the provider receipt without exceeds_captured or a second debit.
    const recovered = await pay.refund(payment.id, amt('10'), { refundId: 'card-full-1' });
    expect(recovered.status).toBe('refunded');
    expect(formatAmount(recovered.refundedAmount)).toBe('10');

    // Subsequent replay after completion still succeeds once.
    const replay = await pay.refund(payment.id, amt('10'), { refundId: 'card-full-1' });
    expect(replay.status).toBe('refunded');
    expect(ledger.journal().filter((tx) => tx.reason === 'payment.refunded')).toHaveLength(1);
    expect(formatAmount((await ledger.balance(merchantClearing(merchant.id, 'USDT'))).amount)).toBe('0');
    expect((await pay.history(payment.id, 50)).filter((e) => e.event === 'refunded')).toHaveLength(1);
  });

  it('recovers concurrent card-sandbox partial-refund retries with one effect and keeps the remainder refundable (#4538)', async () => {
    const { merchant, payment } = await capturedCardPayment();
    loseNextCardReply();
    await expect(pay.refund(payment.id, amt('4'), { refundId: 'card-part-1' })).rejects.toThrow('card provider reply lost');

    const both = await Promise.allSettled([
      pay.refund(payment.id, amt('4'), { refundId: 'card-part-1' }),
      pay.refund(payment.id, amt('4'), { refundId: 'card-part-1' }),
    ]);
    expect(both.every((r) => r.status === 'fulfilled')).toBe(true);
    expect(ledger.journal().filter((tx) => tx.reason === 'payment.refunded')).toHaveLength(1);
    expect((await pay.history(payment.id, 50)).filter((e) => e.event === 'refunded')).toHaveLength(1);

    // Remaining 6 is still refundable under a new refundId — proves the provider did not double-debit.
    const rest = await pay.refund(payment.id, amt('6'), { refundId: 'card-part-2' });
    expect(rest.status).toBe('refunded');
    expect(formatAmount((await ledger.balance(merchantClearing(merchant.id, 'USDT'))).amount)).toBe('0');
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('keeps the reserved refund claim when card-sandbox refuses without proving not_sent (#4538)', async () => {
    const { merchant, payment } = await capturedCardPayment();
    loseNextCardReply();
    await expect(pay.refund(payment.id, amt('10'), { refundId: 'card-unk-1' })).rejects.toThrow('card provider reply lost');

    // A later provider failure on a key that queryRefund reports sent must NEVER reverse the ledger.
    card.refund = async (railRef, amount) =>
      railFailure({
        railRef,
        amount,
        assetId: 'USDT',
        failureCode: 'acquirer.unavailable',
        failureReason: 'Transient acquirer error',
      });
    await expect(pay.refund(payment.id, amt('10'), { refundId: 'card-unk-1' })).rejects.toMatchObject({
      code: 'pay.rail_outcome_unknown',
    });
    expect(await ledger.getTxByKey(`payment.refund.reverse:${payment.id}:card-unk-1`)).toBeNull();
    expect(formatAmount((await ledger.balance(merchantClearing(merchant.id, 'USDT'))).amount)).toBe('0');
    await expect(pay.refund(payment.id, amt('10'), { refundId: 'card-other' })).rejects.toMatchObject({
      code: 'pay.refund_in_flight',
    });
  });
});
