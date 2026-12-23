import { describe, expect, it } from 'vitest';
import { termsVerdict, type SendQuote } from './send-terms';

const quote = (over: Partial<SendQuote> = {}) => ({
  kind: 'ready' as const,
  quote: {
    assetId: 'USDT',
    amount: '40',
    perTransferLimit: '1000',
    dailyLimit: '5000',
    spentToday: '25',
    fee: '0',
    feeBlocker: null,
    withinPerTransfer: true,
    withinDaily: true,
    ...over,
  },
});

// Catches: a send to a person offered for review although the bank's own quote refuses it; every verdict has a valid type, so no type holds it.
describe('what the bank’s quote says about a send to a person', () => {
  it('allows a send within both limits, with exact figures for what is left today', () => {
    expect(termsVerdict(quote({ amount: '40.000000000000000001', fee: '0.1' }), '40.000000000000000001')).toMatchObject({
      kind: 'ok',
      fee: '0.1',
      left: '4975',
      leftAfter: '4934.999999999999999999',
    });
  });

  it('refuses a fee the transfer cannot charge first, then the limit per payment, then today’s limit', () => {
    const everything = { feeBlocker: 'bank.personal_transfer_fee_unwired', withinPerTransfer: false, withinDaily: false };
    expect(termsVerdict(quote(everything), '40')).toEqual({ kind: 'feeUnwired' });
    expect(termsVerdict(quote({ ...everything, feeBlocker: null }), '40')).toEqual({ kind: 'overPayment', limit: '1000' });
    expect(termsVerdict(quote({ spentToday: '4990', withinDaily: false }), '40')).toEqual({ kind: 'overDaily', left: '10' });
    expect(termsVerdict(quote({ spentToday: '6000', withinDaily: false }), '40')).toEqual({ kind: 'overDaily', left: '0' });
  });

  it('allows nothing while the quote is missing, unread or about another amount', () => {
    expect(termsVerdict(quote({ amount: '41' }), '40')).toEqual({ kind: 'checking' });
    expect(termsVerdict(quote(), null)).toEqual({ kind: 'checking' });
    expect(termsVerdict({ kind: 'unset' }, '40')).toEqual({ kind: 'unset' });
    expect(termsVerdict({ kind: 'unavailable' }, '40')).toEqual({ kind: 'unavailable' });
  });
});
