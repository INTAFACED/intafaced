import { describe, expect, it } from 'vitest';
import {
  venueAccountSummarySchema,
  venueBalanceSchema,
  venueIsolatedMarginSchema,
  venueLeverageChangeSchema,
  venuePositionSchema,
} from './trade-venue-door.js';

// Catches: unsigned wire schemas rejecting negative isolated posted margin while keeping removable/used/marginFor unsigned.
describe('trade-venue-door negative isolated posted margin schemas', () => {
  it('accepts signed posted margin on positions, leverageChange, and isolatedMargin', () => {
    expect(
      venuePositionSchema.safeParse({
        symbol: 'BTC-PERP',
        side: 'long',
        size: '1',
        entryPrice: '100000',
        markPrice: '200000',
        unrealisedPnl: '100000',
        marginMode: 'isolated',
        margin: '-300',
        leverageBps: 100_000,
        liquidationPrice: { known: false, none: true },
      }).success,
    ).toBe(true);

    expect(
      venueLeverageChangeSchema.safeParse({
        symbol: 'BTC-PERP',
        leverageBps: 80_000,
        marginMode: 'isolated',
        maxLeverageBps: 400_000,
        positionSize: '1',
        marginNow: '-300',
        marginAfter: '-300',
        difference: '0',
      }).success,
    ).toBe(true);

    expect(
      venueIsolatedMarginSchema.safeParse({
        symbol: 'BTC-PERP',
        side: 'long',
        size: '1',
        margin: '-300',
        minimumMargin: '20000',
        removable: '79700',
        free: '500',
        asset: 'USDC',
        liquidationPrice: { known: false, none: true },
        rule: 'at least 10%',
      }).success,
    ).toBe(true);
  });

  it('rejects negative removable, usedMargin, and marginFor position margin', () => {
    expect(
      venueIsolatedMarginSchema.safeParse({
        symbol: 'BTC-PERP',
        side: 'long',
        size: '1',
        margin: '-300',
        minimumMargin: '20000',
        removable: '-300',
        free: '500',
        asset: 'USDC',
        liquidationPrice: { known: false, none: true },
        rule: 'at least 10%',
      }).success,
    ).toBe(false);

    expect(
      venueAccountSummarySchema.safeParse({
        asset: 'USDC',
        equity: '1200',
        free: '500',
        usedMargin: '-300',
        maintenanceMargin: '100',
        marginRatio: { known: true, value: '0.083334' },
      }).success,
    ).toBe(false);

    expect(
      venueBalanceSchema.safeParse({
        asset: 'USDC',
        free: '500',
        locked: '100',
        total: '600',
        marginFor: {
          amount: '100',
          positions: [{ symbol: 'BTC-PERP', side: 'long', margin: '-300' }],
        },
      }).success,
    ).toBe(false);
  });
});
