import { describe, expect, it } from 'vitest';
import {
  MemoryLedger,
  formatAmount,
  insuranceFund,
  merchantClearing,
  merchantProceeds,
  parseAmount as amt,
  recipes,
  railBoundary,
  type MemoryLedgerBook,
} from '@intafaced/ledger-client';
import {
  chargebackKeys,
  disputeOpeningKey,
  disputeShortfallKey,
  disputeShortfallRecoveredKey,
  disputeWonKey,
  postDisputeOpening,
  postDisputeShortfall,
  postDisputeShortfallRecovered,
  postDisputeWon,
} from './chargeback-ledger.js';
import { payLedgerOver } from './ledger-client.js';

const MERCHANT = '33333333-3333-4333-8333-333333333333';
const MERCHANT_USER = '44444444-4444-4444-8444-444444444444';
const PAYMENT = 'pay-cb-1';
const RAIL = 'card-sandbox';

describe('postDisputeOpening — ledger-client only', () => {

  it('pins lookup keys to the recipes and posts shortfall then won recovery once', async () => {
    const ledger = new MemoryLedger();
    const open = {
      disputeId: 'dsp-keys',
      paymentId: PAYMENT,
      merchantId: MERCHANT,
      merchantUserId: MERCHANT_USER,
      assetId: 'USDT',
      rail: RAIL,
      fromClearing: amt('10'),
      fromMerchantBalance: amt('0'),
    };
    const short = {
      disputeId: 'dsp-keys',
      paymentId: PAYMENT,
      merchantId: MERCHANT,
      assetId: 'USDT',
      rail: RAIL,
      amount: amt('5'),
    };
    expect(chargebackKeys('dsp-keys')).toEqual({
      open: disputeOpeningKey(open),
      shortfall: disputeShortfallKey(short),
      won: disputeWonKey(open),
      recovered: disputeShortfallRecoveredKey(short),
    });
    await ledger.post(
      recipes.paymentCapture({
        paymentId: PAYMENT,
        merchantId: MERCHANT,
        assetId: 'USDT',
        amount: amt('10'),
        rail: RAIL,
        railRef: `ch_${PAYMENT}`,
      }),
    );
    await ledger.post({
      idempotencyKey: 'test.insurance.seed:dsp-keys',
      module: 'pay',
      reason: 'test.insurance.funded',
      entries: [
        { account: railBoundary('test-seed', 'USDT'), direction: 'credit', amount: amt('5') },
        { account: insuranceFund('USDT'), direction: 'debit', amount: amt('5') },
      ],
    });
    await postDisputeOpening(payLedgerOver(ledger), open);
    await postDisputeShortfall(payLedgerOver(ledger), short);
    expect(formatAmount((await ledger.balance(merchantClearing(MERCHANT, 'USDT'))).amount)).toBe('0');
    expect(formatAmount((await ledger.balance(insuranceFund('USDT'))).amount)).toBe('0');
    await postDisputeShortfallRecovered(payLedgerOver(ledger), short);
    await postDisputeWon(payLedgerOver(ledger), open);
    const again = await postDisputeWon(payLedgerOver(ledger), open);
    expect(again.txId).toBe((await ledger.getTxByKey(disputeWonKey(open)))?.id);
    expect(formatAmount((await ledger.balance(merchantClearing(MERCHANT, 'USDT'))).amount)).toBe('10');
    expect(formatAmount((await ledger.balance(insuranceFund('USDT'))).amount)).toBe('5');
    expect(formatAmount((await ledger.balance(merchantProceeds(MERCHANT, 'USDT'))).amount)).toBe('0');
    expect(ledger.journal().filter((tx) => tx.reason === 'pay.chargeback.won')).toHaveLength(1);
    expect(ledger.reconcile()).toEqual({ ok: true });
  });




});

describe('chargeback posts check the ledger receipt', () => {
  async function foreignReceiptLedger(): Promise<MemoryLedgerBook> {
    const inner = new MemoryLedger();
    const foreign = await inner.post(
      recipes.paymentCapture({
        paymentId: 'pay-foreign',
        merchantId: MERCHANT,
        assetId: 'USDT',
        amount: amt('5'),
        rail: RAIL,
        railRef: 'ch_pay-foreign',
      }),
    );
    return Object.assign(Object.create(inner) as MemoryLedgerBook, { post: async () => foreign });
  }
  const open = {
    disputeId: 'dsp-foreign',
    paymentId: PAYMENT,
    merchantId: MERCHANT,
    merchantUserId: MERCHANT_USER,
    assetId: 'USDT',
    rail: RAIL,
    fromClearing: amt('10'),
    fromMerchantBalance: amt('0'),
  };
  const short = { disputeId: 'dsp-foreign', paymentId: PAYMENT, merchantId: MERCHANT, assetId: 'USDT', rail: RAIL, amount: amt('3') };
  const cases: [string, (ledger: MemoryLedgerBook) => Promise<unknown>][] = [
    ['opening', (l) => postDisputeOpening(payLedgerOver(l), open)],
    ['shortfall', (l) => postDisputeShortfall(payLedgerOver(l), short)],
    ['won', (l) => postDisputeWon(payLedgerOver(l), open)],
    ['shortfall recovered', (l) => postDisputeShortfallRecovered(payLedgerOver(l), short)],
  ];
  for (const [name, post] of cases) {
    it(`refuses a foreign receipt for the ${name} post instead of reading it as booked`, async () => {
      await expect(post(await foreignReceiptLedger())).rejects.toMatchObject({ code: 'pay.ledger_receipt_mismatch' });
    });
  }
});
