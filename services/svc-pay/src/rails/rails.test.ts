import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import { formatAmount, parseAmount as amt } from '@intafaced/ledger-client';
import { runRailAdapterConformance, type RailHarness } from './conformance.js';
import { CardSandboxAdapter } from './card-sandbox.js';
import { CryptoNativeAdapter, RailOutcomeUnknownError } from './crypto-native.js';
import { MemoryChain } from './chain-port.js';
import { signPayload } from './webhook-signature.js';
import { type PaymentIntent, type RailWebhookRequest } from './rail-adapter.js';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const SECRET = 'conformance-secret-at-least-32-chars-long';

const cardAdapter = new CardSandboxAdapter({ secret: SECRET, toleranceSeconds: 300 });

runRailAdapterConformance('card-sandbox', async (): Promise<RailHarness> => {
  const signRaw = (body: string): RailWebhookRequest => {
    const timestamp = Math.floor(TEST_NOW_MS / 1000).toString();
    return {
      headers: { 'x-sandbox-signature': signPayload(SECRET, timestamp, body), 'x-sandbox-timestamp': timestamp },
      body,
    };
  };

  return {
    adapter: cardAdapter,
    reset: async () => cardAdapter.reset(),
    primeAuthorization: async () => undefined,
    signWebhook: (event) =>
      signRaw(
        JSON.stringify({
          id: event.id,
          type: event.type,
          ref: event.ref,
          amount: event.amount === undefined ? undefined : formatAmount(event.amount),
          assetId: event.assetId,
        }),
      ),
    signRaw,
    failNext: () => cardAdapter.failNext(),
    payoutDestination: () => ({ kind: 'bank', ref: 'GB82WEST12345698765432' }),
  };
});

const chain = new MemoryChain();
const cryptoAdapter = new CryptoNativeAdapter({ chain, secret: SECRET, minConfirmations: 6, toleranceSeconds: 300 });

runRailAdapterConformance('crypto-native', async (): Promise<RailHarness> => {
  const signRaw = (body: string): RailWebhookRequest => {
    const timestamp = Math.floor(TEST_NOW_MS / 1000).toString();
    return {
      headers: { 'x-chain-signature': signPayload(SECRET, timestamp, body), 'x-chain-timestamp': timestamp },
      body,
    };
  };

  return {
    adapter: cryptoAdapter,
    reset: async () => {
      chain.reset();
      cryptoAdapter.reset();
    },
    primeAuthorization: async (intent: PaymentIntent) => {
      const address = await chain.acceptanceAddress(intent.paymentId, intent.assetId);
      if (intent.amount > 0n) {
        chain.credit({ address, assetId: intent.assetId, amount: intent.amount, confirmations: 12 });
      }
    },
    signWebhook: (event) =>
      signRaw(
        JSON.stringify({
          id: event.id,
          type: event.type,
          ref: event.ref,
          amount: event.amount === undefined ? undefined : formatAmount(event.amount),
          assetId: event.assetId,
        }),
      ),
    signRaw,
    failNext: () => chain.failNextCall(),
    payoutDestination: () => ({ kind: 'crypto', ref: '0x000000000000000000000000000000000000dEaD' }),
  };
});

describe('crypto-native — finality is the whole rail', () => {
  let localChain: MemoryChain;
  let adapter: CryptoNativeAdapter;

  const intent = (overrides: Partial<PaymentIntent> = {}): PaymentIntent => ({
    paymentId: 'p-fin-1',
    merchantId: 'm-1',
    amount: amt('100'),
    assetId: 'USDT',
    method: 'crypto',
    ...overrides,
  });

  beforeEach(() => {
    localChain = new MemoryChain();
    adapter = new CryptoNativeAdapter({ chain: localChain, secret: SECRET, minConfirmations: 6, toleranceSeconds: 300 });
  });

  it('still refuses to refund a two-payer payment when bound to both captured txHashes', async () => {
    const address = await localChain.acceptanceAddress('p-fin-1', 'USDT');
    localChain.creditAnother({ address, assetId: 'USDT', amount: amt('60'), from: '0xalice', confirmations: 12, txHash: '0x60' });
    localChain.creditAnother({ address, assetId: 'USDT', amount: amt('40'), from: '0xbob', confirmations: 12, txHash: '0x40' });
    const auth = await adapter.authorize(intent());
    await adapter.capture(auth.railRef, { authorized: auth.amount });

    expect((await adapter.refund(auth.railRef, amt('10'), { capturedTxHashes: ['0x60', '0x40'] })).failureCode).toBe(
      'refund.destination_ambiguous',
    );
    expect(localChain.outboundTransfers()).toHaveLength(0);
  });

  it('ignores later dust from a second address when bound to captured txHashes (#12416)', async () => {
    const address = await localChain.acceptanceAddress('p-fin-1', 'USDT');
    localChain.creditAnother({ address, assetId: 'USDT', amount: amt('60'), from: '0xbuyer', confirmations: 12, txHash: '0x60' });
    localChain.creditAnother({ address, assetId: 'USDT', amount: amt('40'), from: '0xbuyer', confirmations: 12, txHash: '0x40' });
    const auth = await adapter.authorize(intent());
    await adapter.capture(auth.railRef, { authorized: auth.amount });

    localChain.creditAnother({
      address,
      assetId: 'USDT',
      amount: amt('0.000001'),
      from: '0xstranger',
      confirmations: 12,
      txHash: '0xdust',
    });

    const refunded = await adapter.refund(auth.railRef, amt('100'), { refundId: 'rf-dust', capturedTxHashes: ['0x60', '0x40'] });
    expect(refunded.ok).toBe(true);
    expect(localChain.outboundTransfers()).toHaveLength(1);
    expect(localChain.outboundTransfers()[0]).toMatchObject({ to: '0xbuyer', assetId: 'USDT', amount: amt('100') });
  });

  it('refuses when a captured transfer hash is missing instead of sending to an unrelated sender', async () => {
    const address = await localChain.acceptanceAddress('p-fin-1', 'USDT');
    localChain.credit({ address, assetId: 'USDT', amount: amt('100'), from: '0xstranger', confirmations: 12, txHash: '0xold' });

    const refused = await adapter.refund(address, amt('100'), { refundId: 'rf-missing', capturedTxHashes: ['0xbuyerTx'] });
    expect(refused.ok).toBe(false);
    expect(refused.failureCode).toBe('rail.unknown_reference');
    expect(localChain.outboundTransfers()).toHaveLength(0);
  });

  it('does not advance its refunded total when the broadcast fails', async () => {
    const address = await localChain.acceptanceAddress('p-fin-1', 'USDT');
    localChain.credit({ address, assetId: 'USDT', amount: amt('100'), confirmations: 12 });
    const auth = await adapter.authorize(intent());
    await adapter.capture(auth.railRef);

    localChain.failNextBroadcast();
    const outcome = await adapter.refund(auth.railRef, amt('100')).then(
      () => undefined,
      (err: unknown) => err,
    );
    expect(outcome).toBeInstanceOf(RailOutcomeUnknownError);
    expect(outcome).toMatchObject({ code: 'pay.rail_outcome_unknown' });

    const retry = await adapter.refund(auth.railRef, amt('100'));
    expect(retry.ok).toBe(true);
    expect(localChain.totalSent('USDT')).toBe('100');
  });

  it('answers a replayed full refund with its first result, not refund.exceeds_captured', async () => {
    const address = await localChain.acceptanceAddress('p-fin-1', 'USDT');
    localChain.credit({ address, assetId: 'USDT', amount: amt('100'), from: '0xbuyer', confirmations: 12 });
    const auth = await adapter.authorize(intent());
    await adapter.capture(auth.railRef);

    const first = await adapter.refund(auth.railRef, amt('100'), { refundId: 'pay-1:1' });
    expect(first.ok).toBe(true);

    const replay = await adapter.refund(auth.railRef, amt('100'), { refundId: 'pay-1:1' });
    expect(replay.ok).toBe(true);
    expect(replay.raw).toMatchObject({ idempotencyKey: `pay.refund:${auth.railRef}:pay-1:1` });
    expect(localChain.outboundTransfers()).toHaveLength(1);
    expect(localChain.totalSent('USDT')).toBe('100');
  });
});
