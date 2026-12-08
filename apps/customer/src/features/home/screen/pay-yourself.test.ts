import { describe, expect, it } from 'vitest';
import { parseAmount } from '../../../shared/money';
import { sourceFigure, spendableNow } from './pay-yourself';

const asOf = '2026-12-06T03:15:00.000Z';

describe('Spendable now (J-bank-31)', () => {
  it('J-bank-31 #1: the partner balance held in USDT counts, as Net worth counts it (#13865)', () => {
    const partner = sourceFigure('partner', { state: 'read', asOf, rows: [{ asset: 'USDT', amount: '1000' }] });
    expect(partner).toMatchObject({ id: 'partner', state: 'read', asOf });
    expect(parseAmount(partner.amount!)).toBe(parseAmount('1000'));

    const venue = sourceFigure('venue', { state: 'read', asOf, rows: [{ asset: 'USDC', amount: '25.5' }] });
    const wallet = sourceFigure('wallet', {
      state: 'read',
      asOf,
      rows: [
        { asset: 'USDC', amount: '4.5' },
        { asset: 'ETH', amount: '2' },
      ],
    });
    const spendable = spendableNow([partner, venue, wallet]);
    expect(parseAmount(spendable.total!)).toBe(parseAmount('1030'));
    expect(spendable.parts.map((p) => [p.id, p.asOf])).toEqual([
      ['partner', asOf],
      ['venue', asOf],
      ['wallet', asOf],
    ]);
  });

  it('J-bank-31 #1: no total while a source is unread, and a coin that is not a dollar is not spendable', () => {
    const partner = sourceFigure('partner', { state: 'read', asOf, rows: [{ asset: 'BTC', amount: '1' }] });
    expect(parseAmount(partner.amount!)).toBe(0n);
    expect(spendableNow([partner, sourceFigure('wallet', { state: 'unread' })]).total).toBeNull();
  });
});
