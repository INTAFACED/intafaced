import { describe, expect, it } from 'vitest';
import { parseAmount, type LedgerTx } from '@intafaced/ledger-client';
import {
  matchBookedCapture,
  matchBookedFeeCapture,
  matchZeroFeeRailCapture,
  matchZeroFeeRailCaptureEvent,
  type AuthorizedPaymentRow,
  type CaptureAccountIds,
  type FeeCaptureAccountIds,
} from './capture-reconcile.js';
import { createLedgerClient } from './ledger-client.js';

const VERIFIED: CaptureAccountIds = { railBoundaryAccountId: 'a1', merchantClearingAccountId: 'a2' };

function row(over: Partial<AuthorizedPaymentRow> = {}): AuthorizedPaymentRow {
  return {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    merchant_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    profile_id: null,
    amount: '10',
    currency: 'USDT',
    method: 'card',
    rail_adapter: 'card-sandbox',
    rail_ref: 'rail-1',
    status: 'authorized',
    created_at: new Date('2026-10-16T00:00:00.000Z'),
    ...over,
  };
}

function booked(over: Partial<LedgerTx> = {}, entryAmount = parseAmount('10')): LedgerTx {
  const payment = row();
  return {
    id: 'tx-1',
    idempotencyKey: `payment.capture:${payment.id}`,
    module: 'pay',
    reason: 'payment.captured',
    meta: { paymentId: payment.id, railRef: 'rail-1' },
    postedAt: new Date('2026-10-16T00:00:01.000Z'),
    hash: 'h',
    previousHash: null,
    entries: [
      {
        id: 'e1',
        txId: 'tx-1',
        accountId: 'a1',
        assetId: 'USDT',
        direction: 'credit',
        amount: entryAmount,
        balanceAfter: entryAmount,
      },
      {
        id: 'e2',
        txId: 'tx-1',
        accountId: 'a2',
        assetId: 'USDT',
        direction: 'debit',
        amount: entryAmount,
        balanceAfter: entryAmount,
      },
    ],
    ...over,
  };
}

describe('matchBookedCapture', () => {
  const postedAt = new Date('2026-10-16T00:00:01.000Z');

  it('rejects outside-custody rows on the platform capture matcher', () => {
    expect(matchBookedCapture(row({ custody: 'merchant_wallet' }), booked(), VERIFIED)).toBeNull();
    expect(matchBookedCapture(row({ custody: 'partner' }), booked(), VERIFIED)).toBeNull();
  });
});

describe('matchBookedFeeCapture', () => {
  const postedAt = new Date('2026-10-16T00:00:01.000Z');
  const FEE_VERIFIED: FeeCaptureAccountIds = { houseFeesAccountId: 'fees-1', receivableAccountId: 'recv-1' };
  const FEE_UNVERIFIED: FeeCaptureAccountIds = { houseFeesAccountId: '', receivableAccountId: '' };

  function walletRow(over: Partial<AuthorizedPaymentRow> = {}): AuthorizedPaymentRow {
    return row({
      amount: '1000',
      currency: 'USDC',
      method: 'crypto',
      rail_adapter: 'crypto-native',
      rail_ref: '0xwallet-1',
      custody: 'merchant_wallet',
      ...over,
    });
  }

  function partnerRow(over: Partial<AuthorizedPaymentRow> = {}): AuthorizedPaymentRow {
    return row({
      amount: '1000',
      currency: 'EUR',
      method: 'bank_transfer',
      rail_adapter: 'bank-transfer-sandbox',
      rail_ref: 'BT1234567890AB',
      custody: 'partner',
      ...over,
    });
  }

  function feeTx(kind: 'merchant_wallet' | 'partner', over: Partial<LedgerTx> = {}, feeAmount = parseAmount('10')): LedgerTx {
    const payment = kind === 'merchant_wallet' ? walletRow() : partnerRow();
    return {
      id: 'fee-tx-1',
      idempotencyKey:
        kind === 'merchant_wallet' ? `merchant-fee:earned:pay:${payment.id}` : `partner-fee:earned:${payment.rail_adapter}:${payment.id}`,
      module: 'pay',
      reason: kind === 'merchant_wallet' ? 'merchant_fee.earned' : 'partner_fee.earned',
      meta:
        kind === 'merchant_wallet'
          ? { merchantId: payment.merchant_id, paymentId: payment.id, grossAmount: '1000', rateBps: 100 }
          : { partnerId: payment.rail_adapter, paymentId: payment.id, grossAmount: '1000', rateBps: 100 },
      postedAt,
      hash: 'hf',
      previousHash: null,
      entries: [
        {
          id: 'fe1',
          txId: 'fee-tx-1',
          accountId: 'fees-1',
          assetId: payment.currency,
          direction: 'debit',
          amount: feeAmount,
          balanceAfter: feeAmount,
        },
        {
          id: 'fe2',
          txId: 'fee-tx-1',
          accountId: 'recv-1',
          assetId: payment.currency,
          direction: 'credit',
          amount: feeAmount,
          balanceAfter: -feeAmount,
        },
      ],
      ...over,
    };
  }

  const fee = (accounts = FEE_VERIFIED, expectedFeeBps = 100) => ({ accounts, expectedFeeBps });

  it('accepts merchant_wallet and partner fee captures with full meta or empty HTTP meta', () => {
    expect(matchBookedFeeCapture(walletRow(), feeTx('merchant_wallet'), fee())).toEqual({
      ledgerTxId: 'fee-tx-1',
      amount: parseAmount('1000'),
      railRef: '0xwallet-1',
      postedAt,
    });
    expect(matchBookedFeeCapture(walletRow(), feeTx('merchant_wallet', { meta: {} }), fee())).toEqual({
      ledgerTxId: 'fee-tx-1',
      amount: parseAmount('1000'),
      railRef: '0xwallet-1',
      postedAt,
    });
    expect(matchBookedFeeCapture(partnerRow(), feeTx('partner'), fee())).toEqual({
      ledgerTxId: 'fee-tx-1',
      amount: parseAmount('1000'),
      railRef: 'BT1234567890AB',
      postedAt,
    });
    expect(matchBookedFeeCapture(partnerRow(), feeTx('partner', { meta: {} }), fee())).toEqual({
      ledgerTxId: 'fee-tx-1',
      amount: parseAmount('1000'),
      railRef: 'BT1234567890AB',
      postedAt,
    });
  });

  it('rejects platform custody, blank rail_ref, unreadable accounts, and zero expected fee', () => {
    expect(matchBookedFeeCapture(row({ custody: 'platform' }), feeTx('merchant_wallet'), fee())).toBeNull();
    expect(matchBookedFeeCapture(walletRow({ rail_ref: null }), feeTx('merchant_wallet'), fee())).toBeNull();
    expect(matchBookedFeeCapture(walletRow({ rail_ref: '' }), feeTx('merchant_wallet'), fee())).toBeNull();
    expect(matchBookedFeeCapture(walletRow(), feeTx('merchant_wallet'), fee(FEE_UNVERIFIED))).toBeNull();
    expect(
      matchBookedFeeCapture(walletRow(), feeTx('merchant_wallet'), fee({ houseFeesAccountId: 'fees-1', receivableAccountId: '' })),
    ).toBeNull();
    expect(
      matchBookedFeeCapture(walletRow(), feeTx('merchant_wallet'), fee({ houseFeesAccountId: 'same', receivableAccountId: 'same' })),
    ).toBeNull();
    expect(matchBookedFeeCapture(walletRow(), feeTx('merchant_wallet'), fee(FEE_VERIFIED, 0))).toBeNull();
    expect(matchBookedFeeCapture(walletRow(), feeTx('merchant_wallet'), fee(FEE_VERIFIED, -1))).toBeNull();
    expect(matchBookedFeeCapture(walletRow(), feeTx('merchant_wallet'), fee(FEE_VERIFIED, 10_001))).toBeNull();
  });

  it('rejects wrong fee amount, asset, key, reason, module, direction, accounts, or meta', () => {
    const w = walletRow();
    const p = partnerRow();
    expect(matchBookedFeeCapture(w, feeTx('merchant_wallet', {}, parseAmount('9')), fee())).toBeNull();
    expect(matchBookedFeeCapture(walletRow({ currency: 'USDT' }), feeTx('merchant_wallet'), fee())).toBeNull();
    expect(matchBookedFeeCapture(w, feeTx('merchant_wallet', { idempotencyKey: 'merchant-fee:earned:pay:other' }), fee())).toBeNull();
    expect(matchBookedFeeCapture(w, feeTx('merchant_wallet', { reason: 'partner_fee.earned' }), fee())).toBeNull();
    expect(matchBookedFeeCapture(p, feeTx('partner', { reason: 'merchant_fee.earned' }), fee())).toBeNull();
    expect(matchBookedFeeCapture(w, feeTx('merchant_wallet', { module: 'bank' }), fee())).toBeNull();
    expect(matchBookedFeeCapture(w, feeTx('merchant_wallet', { entries: [] }), fee())).toBeNull();
    expect(
      matchBookedFeeCapture(
        w,
        feeTx('merchant_wallet', { meta: { paymentId: 'other', merchantId: w.merchant_id, grossAmount: '1000', rateBps: 100 } }),
        fee(),
      ),
    ).toBeNull();
    expect(
      matchBookedFeeCapture(
        w,
        feeTx('merchant_wallet', { meta: { paymentId: w.id, merchantId: 'other-merchant', grossAmount: '1000', rateBps: 100 } }),
        fee(),
      ),
    ).toBeNull();
    expect(
      matchBookedFeeCapture(
        p,
        feeTx('partner', { meta: { paymentId: p.id, partnerId: 'other-partner', grossAmount: '1000', rateBps: 100 } }),
        fee(),
      ),
    ).toBeNull();
    expect(
      matchBookedFeeCapture(
        w,
        feeTx('merchant_wallet', { meta: { paymentId: w.id, merchantId: w.merchant_id, grossAmount: '999', rateBps: 100 } }),
        fee(),
      ),
    ).toBeNull();
    expect(
      matchBookedFeeCapture(
        w,
        feeTx('merchant_wallet', { meta: { paymentId: w.id, merchantId: w.merchant_id, grossAmount: '1000', rateBps: 200 } }),
        fee(),
      ),
    ).toBeNull();
    expect(
      matchBookedFeeCapture(
        w,
        feeTx('merchant_wallet', { meta: {} }),
        fee({ houseFeesAccountId: 'recv-1', receivableAccountId: 'fees-1' }),
      ),
    ).toBeNull();
    const reversed = feeTx('merchant_wallet', { meta: {} });
    expect(
      matchBookedFeeCapture(
        w,
        { ...reversed, entries: reversed.entries.map((e) => ({ ...e, direction: e.direction === 'debit' ? 'credit' : 'debit' })) },
        fee(),
      ),
    ).toBeNull();
  });

  it('accepts the HTTP ledger client shape (empty meta) for outside-custody fee captures', async () => {
    const payment = walletRow();
    const txId = '9d2a8a4e-6f31-4c0e-9a55-0d7f4b1c2e22';
    const key = `merchant-fee:earned:pay:${payment.id}`;
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL) => {
      const path = new URL(String(input)).pathname;
      const body =
        path === '/trpc/txByKey'
          ? { found: true, txId, hash: 'hf9', postedAt: postedAt.toISOString(), module: 'pay', reason: 'merchant_fee.earned' }
          : {
              found: true,
              txId,
              idempotencyKey: key,
              hash: 'hf9',
              postedAt: postedAt.toISOString(),
              module: 'pay',
              reason: 'merchant_fee.earned',
              entries: [
                { accountId: 'fees-http', assetId: 'USDC', direction: 'debit', amount: '10' },
                { accountId: 'recv-http', assetId: 'USDC', direction: 'credit', amount: '10' },
              ],
            };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    try {
      const tx = await createLedgerClient('http://ledger.test', 'test-internal-service-secret-32-chars').getTxByKey(key);
      expect(tx?.meta).toEqual({});
      expect(matchBookedFeeCapture(payment, tx!, fee({ houseFeesAccountId: 'fees-http', receivableAccountId: 'recv-http' }))).toEqual({
        ledgerTxId: txId,
        amount: parseAmount('1000'),
        railRef: '0xwallet-1',
        postedAt,
      });
      expect(matchBookedFeeCapture(payment, tx!, fee(FEE_UNVERIFIED))).toBeNull();
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

describe('zero-fee outside-custody matchers', () => {
  const at = new Date('2026-10-16T00:00:05.000Z');
  const partner = row({ custody: 'partner', amount: '50', currency: 'EUR', rail_adapter: 'bank-transfer-sandbox', rail_ref: 'BT1' });
  const wallet = row({ custody: 'merchant_wallet', amount: '30', currency: 'USDC', rail_adapter: 'crypto-native', rail_ref: '0xabc' });

  it('matchZeroFeeRailCapture accepts exact zero-fee capture and rejects positive fee or any mismatch', () => {
    expect(
      matchZeroFeeRailCapture(partner, { status: 'captured', railRef: 'BT1', amount: parseAmount('50'), assetId: 'EUR', at }, 0),
    ).toEqual({
      ledgerTxId: null,
      amount: parseAmount('50'),
      railRef: 'BT1',
      postedAt: at,
    });
    expect(
      matchZeroFeeRailCapture(
        partner,
        { status: 'captured', railRef: 'BT1', amount: parseAmount('50'), assetId: 'EUR', at, funds: { state: 'pending' } },
        0,
      ),
    ).toEqual({
      ledgerTxId: null,
      amount: parseAmount('50'),
      railRef: 'BT1',
      postedAt: at,
      funds: { state: 'pending' },
    });
    expect(
      matchZeroFeeRailCapture(partner, { status: 'captured', railRef: 'BT1', amount: parseAmount('50'), assetId: 'EUR', at }, 100),
    ).toBeNull();
    expect(
      matchZeroFeeRailCapture(
        row({ custody: 'platform' }),
        { status: 'captured', railRef: 'rail-1', amount: parseAmount('10'), assetId: 'USDT', at },
        0,
      ),
    ).toBeNull();
    expect(matchZeroFeeRailCapture(partner, { status: 'not_captured' }, 0)).toBeNull();
    expect(matchZeroFeeRailCapture(partner, { status: 'unknown' }, 0)).toBeNull();
    expect(
      matchZeroFeeRailCapture(partner, { status: 'captured', railRef: 'BT2', amount: parseAmount('50'), assetId: 'EUR', at }, 0),
    ).toBeNull();
    expect(
      matchZeroFeeRailCapture(partner, { status: 'captured', railRef: 'BT1', amount: parseAmount('49'), assetId: 'EUR', at }, 0),
    ).toBeNull();
    expect(
      matchZeroFeeRailCapture(partner, { status: 'captured', railRef: 'BT1', amount: parseAmount('50'), assetId: 'USD', at }, 0),
    ).toBeNull();
    expect(
      matchZeroFeeRailCapture(
        partner,
        { status: 'captured', railRef: 'BT1', amount: parseAmount('50'), assetId: 'EUR', at: new Date('invalid') },
        0,
      ),
    ).toBeNull();
  });

  it('matchZeroFeeRailCaptureEvent accepts exact zero-fee event and rejects positive fee or any mismatch', () => {
    const okEvent = { ok: true, status: 'captured', railRef: '0xabc', amount: '30', assetId: 'USDC', at: at.toISOString() };
    expect(matchZeroFeeRailCaptureEvent(wallet, okEvent, 0)).toEqual({
      ledgerTxId: null,
      amount: parseAmount('30'),
      railRef: '0xabc',
      postedAt: at,
    });
    expect(matchZeroFeeRailCaptureEvent(wallet, okEvent, 100)).toBeNull();
    expect(
      matchZeroFeeRailCaptureEvent(row({ custody: 'platform', rail_ref: '0xabc', amount: '30', currency: 'USDC' }), okEvent, 0),
    ).toBeNull();
    expect(matchZeroFeeRailCaptureEvent(wallet, { ...okEvent, ok: false }, 0)).toBeNull();
    expect(matchZeroFeeRailCaptureEvent(wallet, { ...okEvent, status: 'authorized' }, 0)).toBeNull();
    expect(matchZeroFeeRailCaptureEvent(wallet, { ...okEvent, railRef: '0xother' }, 0)).toBeNull();
    expect(matchZeroFeeRailCaptureEvent(wallet, { ...okEvent, amount: '29' }, 0)).toBeNull();
    expect(matchZeroFeeRailCaptureEvent(wallet, { ...okEvent, assetId: 'USDT' }, 0)).toBeNull();
    expect(matchZeroFeeRailCaptureEvent(wallet, { ...okEvent, at: 'not-a-date' }, 0)).toBeNull();
  });
});
