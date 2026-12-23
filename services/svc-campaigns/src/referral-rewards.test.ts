import { describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client';
import { decideSide, nextTierOf, tierOf } from './referral-rewards.js';

const TIERS = [
  { qualified: 3, reward: { asset: 'USDC', amount: '15' } },
  { qualified: 10, reward: { asset: 'USDC', amount: '25' } },
];

describe('referral tiers', () => {
  // Catches: an off-by-one at a tier threshold, or the first tier's reward paid to invitees before it, which overpays or
  // underpays real referrers; types and schemas only see a valid reward either way.
  it('pays the flat reward before the first tier, the last tier reached after, and names the next', () => {
    expect(tierOf(TIERS, 1)).toBeNull();
    expect(tierOf(TIERS, 2)).toBeNull();
    expect(tierOf(TIERS, 3)).toEqual({ tier: 1, reward: TIERS[0]!.reward });
    expect(tierOf(TIERS, 9)).toEqual({ tier: 1, reward: TIERS[0]!.reward });
    expect(tierOf(TIERS, 10)).toEqual({ tier: 2, reward: TIERS[1]!.reward });
    expect(tierOf(TIERS, 1_000)).toEqual({ tier: 2, reward: TIERS[1]!.reward });
    expect(tierOf(undefined, 50)).toBeNull();
    expect(nextTierOf(TIERS, 0)).toEqual({ tier: 1, qualified: 3, reward: TIERS[0]!.reward });
    expect(nextTierOf(TIERS, 3)).toEqual({ tier: 2, qualified: 10, reward: TIERS[1]!.reward });
    expect(nextTierOf(TIERS, 10)).toBeNull();
  });
});

describe('one side of a referral reward', () => {
  const ok = { reward: { asset: 'USDC', amount: '10' }, budgetAsset: 'USDC', budgetLimit: parseAmount('100'), drawn: 0n, limit: null };

  // Catches: a reward paid with a blank budget or in the wrong asset, a limit ignored, or a reward paid in part when the
  // budget is short (money paid that the owner never set aside); every branch returns a well-typed value.
  it('pays the whole reward only when everything is set, and otherwise refuses by name, blank settings first', () => {
    expect(decideSide(ok)).toEqual({ pay: parseAmount('10'), skipped: null });
    expect(decideSide({ ...ok, drawn: parseAmount('90') })).toEqual({ pay: parseAmount('10'), skipped: null });
    expect(decideSide({ ...ok, reward: null }).skipped).toBe('campaigns.reward_unset');
    expect(decideSide({ ...ok, reward: { asset: 'USDC', amount: '0' } }).skipped).toBe('campaigns.reward_unset');
    expect(decideSide({ ...ok, budgetAsset: null }).skipped).toBe('campaigns.budget_unset');
    expect(decideSide({ ...ok, budgetLimit: null, limit: 'campaigns.customer_limit_reached' }).skipped).toBe('campaigns.budget_unset');
    expect(decideSide({ ...ok, budgetAsset: 'USDT' }).skipped).toBe('campaigns.budget_asset_mismatch');
    for (const limit of [
      'campaigns.per_customer_limit_unset',
      'campaigns.customer_limit_reached',
      'campaigns.redemption_limit_reached',
    ] as const) {
      expect(decideSide({ ...ok, limit })).toEqual({ pay: null, skipped: limit });
    }
    expect(decideSide({ ...ok, drawn: parseAmount('90.000000000000000001') })).toEqual({
      pay: null,
      skipped: 'campaigns.budget_exhausted',
    });
  });
});
