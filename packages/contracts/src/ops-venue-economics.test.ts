import { describe, expect, it } from 'vitest';
import { opsCostAmountSchema, opsVenueEconomicsSchema } from './ops-venue-economics.js';
import { ledgerFeeRevenueAssetSchema } from './ledger-fee-revenue.js';

describe('venue economics contract', () => {
  it('accepts non-negative decimal strings only', () => {
    expect(opsCostAmountSchema.safeParse('12.5').success).toBe(true);
    expect(opsCostAmountSchema.safeParse('-1').success).toBe(false);
    expect(opsCostAmountSchema.safeParse(12 as unknown as string).success).toBe(false);
    expect(opsCostAmountSchema.safeParse('1.1234567890123456789').success).toBe(false);
  });

  it('accepts a net by asset and a ledger fee revenue block, and refuses a number', () => {
    const base = {
      asOf: '2026-11-02T00:00:00Z',
      period: '2026-10',
      revenue: { status: 'unavailable', code: 'ops.warehouse_unwired', message: 'x' },
      costs: [],
      completeness: { status: 'complete' },
      costTotals: { partial: false, byAsset: [] },
    };
    const ok = {
      ...base,
      feeRevenue: {
        status: 'ok',
        assets: [
          { venueId: null, assetId: 'USDT', earned: '12.5', returned: '0.5', net: '12', collected: null },
          { venueId: 'test-venue', assetId: 'USDC', earned: '3', returned: '0', net: '3', collected: '1' },
        ],
      },
      net: { status: 'ok', byAsset: [{ asset: 'USDT', revenue: '12', costs: '15', net: '-3' }] },
    };
    expect(opsVenueEconomicsSchema.safeParse(ok).success).toBe(true);
    expect(opsVenueEconomicsSchema.safeParse({ ...base, net: { status: 'unavailable', reason: 'costs_incomplete' } }).success).toBe(true);
    expect(
      opsVenueEconomicsSchema.safeParse({ ...ok, net: { status: 'ok', byAsset: [{ asset: 'USDT', revenue: 12, costs: '1', net: '11' }] } })
        .success,
    ).toBe(false);
    expect(opsVenueEconomicsSchema.safeParse({ ...base, net: { status: 'unavailable', reason: 'guess' } }).success).toBe(false);
  });

  it('a fee revenue row says earned and collected apart, and never takes the old "collected" for earned (OWNER 288)', () => {
    const row = { venueId: 'test-venue', assetId: 'USDC', earned: '3', returned: '0', net: '3', collected: '1' };
    expect(ledgerFeeRevenueAssetSchema.safeParse(row).success).toBe(true);
    // The figure before this change: one "collected" that summed earned fees, with no earned and no venue.
    expect(ledgerFeeRevenueAssetSchema.safeParse({ assetId: 'USDC', collected: '3', returned: '0', net: '3' }).success).toBe(false);
    const { collected: _collected, ...noCollected } = row;
    expect(ledgerFeeRevenueAssetSchema.safeParse(noCollected).success).toBe(false);
    expect(ledgerFeeRevenueAssetSchema.safeParse({ ...row, venueId: null, collected: null }).success).toBe(true);
  });
});
