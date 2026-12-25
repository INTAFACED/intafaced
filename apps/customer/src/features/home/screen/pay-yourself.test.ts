import { describe, expect, it } from 'vitest';
import { venueAccountSummarySchema } from '@intafaced/contracts/trade-venue-door';
import { parseAmount } from '../../../shared/money';
import { askable, venueFigures } from './pay-yourself';

describe('Pay yourself checks the balance the venue pays from (#15178)', () => {
  const USDC_PERP = venueAccountSummarySchema.shape.asset.parse('USDC-PERP');
  // External: Hyperliquid in standard mode reports spot USDC apart from the perpetual account's USDC-PERP.

  it('reads withdrawable from the perpetual account rather than spot USDC', () => {
    const paid = venueFigures(
      [
        { asset: 'USDC', free: '5000', locked: '0' },
        { asset: 'USDC-PERP', free: '100', locked: '0' },
      ],
      USDC_PERP,
    );
    expect(paid).toEqual({ asset: USDC_PERP, withdrawable: '100', locked: '0' });
  });
});

describe('Pay yourself asks at most what the venue lets leave, its fee on top', () => {
  const USDC = venueAccountSummarySchema.shape.asset.parse('USDC');
  const balances = [{ asset: 'USDC', free: '2130.87165', locked: '0' }];

  // Catches: Max filling in the whole balance and leaving no room for the 1.00 USDC venue fee.
  it('J-bank-31 #3: Max picks an amount leaving room for the venue fee', () => {
    const fee = '1';
    const reported = venueFigures(balances, USDC, '2129.87165');
    expect(reported).toEqual({ asset: 'USDC', withdrawable: '2129.87165', locked: '0', feeTaken: true });
    expect(askable(reported, fee)).toBe('2129.87165');

    const unreported = venueFigures(balances, USDC);
    const most = askable(unreported, fee);
    expect(parseAmount(most)).toBe(parseAmount('2129.87165'));
    expect(askable(unreported, null), 'no fee published: the free balance').toBe('2130.87165');
  });
});
