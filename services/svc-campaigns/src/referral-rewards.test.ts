import { describe, expect, it } from 'vitest';
import { formatAmount, parseAmount } from '@intafaced/ledger-client';
import { CAMPAIGNS_REFERRAL_EARNINGS } from '@intafaced/contracts/campaigns-referral-earnings-procedures';
import { campaignReferralSchema } from '@intafaced/contracts/campaigns-catalogue';
import { decideSide, nextTierOf, referralPeriodOf, referralRewardKeyOf, tierOf, type LimitSkip } from './referral-rewards.js';

const TIERS = [
  { qualified: 3, reward: { asset: 'USDC', amount: '15' } },
  { qualified: 10, reward: { asset: 'USDC', amount: '25' } },
];

// The same rule the reward_intents_key_ck clause for referrals states, so a key this code writes is one Postgres takes.
const KEY_RULE = (key: string, campaignId: string, period: string) =>
  /^referral:[^:]+:(referrer|referee)$/.test(period) && key === `referral:${campaignId}:${period.split(':')[1]}:${period.split(':')[2]}`;

// A small seeded generator, so a failing run can be replayed from its seed.
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 0x1_0000_0000;
  };
}

describe('referral tiers', () => {
  it('pays the flat reward before the first tier and the last tier reached after', () => {
    expect(tierOf(TIERS, 1)).toBeNull();
    expect(tierOf(TIERS, 2)).toBeNull();
    expect(tierOf(TIERS, 3)).toEqual({ tier: 1, reward: TIERS[0]!.reward });
    expect(tierOf(TIERS, 9)).toEqual({ tier: 1, reward: TIERS[0]!.reward });
    expect(tierOf(TIERS, 10)).toEqual({ tier: 2, reward: TIERS[1]!.reward });
    expect(tierOf(TIERS, 1_000)).toEqual({ tier: 2, reward: TIERS[1]!.reward });
    expect(tierOf(undefined, 50)).toBeNull();
    expect(tierOf([], 50)).toBeNull();
  });

  it('names the next tier and its threshold, and none past the last', () => {
    expect(nextTierOf(TIERS, 0)).toEqual({ tier: 1, qualified: 3, reward: TIERS[0]!.reward });
    expect(nextTierOf(TIERS, 3)).toEqual({ tier: 2, qualified: 10, reward: TIERS[1]!.reward });
    expect(nextTierOf(TIERS, 10)).toBeNull();
    expect(nextTierOf(undefined, 0)).toBeNull();
  });

  it('the tier reached never falls as more invitees qualify', () => {
    let was = 0;
    for (let n = 1; n <= 30; n += 1) {
      const t = tierOf(TIERS, n)?.tier ?? 0;
      expect(t).toBeGreaterThanOrEqual(was);
      was = t;
    }
  });

  it('a programme without tiers still parses, and one with them keeps them', () => {
    const base = {
      sides: 'double',
      criteria: { verification: 'basic', asset: 'USDC', depositMin: '10', tradeVolumeMin: '50', windowSeconds: 86_400 },
      rewards: { referrer: { asset: 'USDC', amount: '10' }, referee: { asset: 'USDC', amount: '5' } },
    } as const;
    expect(campaignReferralSchema.parse(base)).toEqual(base);
    expect(campaignReferralSchema.parse({ ...base, tiers: TIERS }).tiers).toEqual(TIERS);
    expect(campaignReferralSchema.safeParse({ ...base, tiers: [{ qualified: 1, reward: TIERS[0]!.reward }] }).success).toBe(false);
    expect(campaignReferralSchema.safeParse({ ...base, tiers: [{ qualified: 3, reward: { asset: 'USDC', amount: 15 } }] }).success).toBe(
      false,
    );
  });
});

describe('referral reward keys', () => {
  it('are business keys the reward_intents key rule accepts, one per invitee and side', () => {
    const key = referralRewardKeyOf('c-1', 'invitee-1', 'referrer');
    expect(key).toBe('referral:c-1:invitee-1:referrer');
    expect(KEY_RULE(key, 'c-1', referralPeriodOf('invitee-1', 'referrer'))).toBe(true);
    expect(KEY_RULE(referralRewardKeyOf('c-1', 'invitee-1', 'referee'), 'c-1', referralPeriodOf('invitee-1', 'referee'))).toBe(true);
    expect(referralRewardKeyOf('c-1', 'invitee-1', 'referrer')).toBe(key);
    expect(referralRewardKeyOf('c-1', 'invitee-1', 'referee')).not.toBe(key);
    expect(KEY_RULE(key, 'c-2', referralPeriodOf('invitee-1', 'referrer'))).toBe(false);
  });
});

describe('one side of a referral reward', () => {
  const ok = { reward: { asset: 'USDC', amount: '10' }, budgetAsset: 'USDC', budgetLimit: parseAmount('100'), drawn: 0n, limit: null };

  it('pays the whole reward when everything is set and the budget has room', () => {
    expect(decideSide(ok)).toEqual({ pay: parseAmount('10'), skipped: null });
    expect(decideSide({ ...ok, drawn: parseAmount('90') })).toEqual({ pay: parseAmount('10'), skipped: null });
  });

  it('refuses each way, by name, and never pays part of a reward', () => {
    expect(decideSide({ ...ok, reward: null }).skipped).toBe('campaigns.reward_unset');
    expect(decideSide({ ...ok, reward: { asset: 'USDC', amount: '0' } }).skipped).toBe('campaigns.reward_unset');
    expect(decideSide({ ...ok, budgetAsset: null }).skipped).toBe('campaigns.budget_unset');
    expect(decideSide({ ...ok, budgetLimit: null }).skipped).toBe('campaigns.budget_unset');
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

  it('a blank owner value refuses before any limit or budget room is weighed', () => {
    expect(decideSide({ ...ok, budgetLimit: null, limit: 'campaigns.customer_limit_reached' }).skipped).toBe('campaigns.budget_unset');
  });

  // Invariant: however qualifications, sides, amounts and limits fall, what is written never draws the budget past its
  // limit, each written side pays exactly its reward, and each skipped side names why.
  it('never draws a programme past its budget, over many random runs', () => {
    const limits: (LimitSkip | null)[] = [null, null, null, 'campaigns.customer_limit_reached', 'campaigns.redemption_limit_reached'];
    for (let seed = 1; seed <= 300; seed += 1) {
      const r = rng(seed);
      const budget = parseAmount(String(1 + Math.floor(r() * 500)));
      let drawn = 0n;
      for (let q = 0; q < 60; q += 1) {
        for (const side of r() < 0.5 ? ['referrer'] : ['referrer', 'referee']) {
          const amount = formatAmount(BigInt(1 + Math.floor(r() * 40_000)) * 10n ** 15n);
          const d = decideSide({
            reward: r() < 0.05 ? null : { asset: 'USDC', amount },
            budgetAsset: 'USDC',
            budgetLimit: budget,
            drawn,
            limit: limits[Math.floor(r() * limits.length)]!,
          });
          if (d.pay !== null) {
            expect(d.pay, `seed ${seed} ${side}`).toBe(parseAmount(amount));
            drawn += d.pay;
          } else {
            expect(d.skipped, `seed ${seed} ${side}`).toBeTruthy();
          }
          expect(drawn <= budget, `seed ${seed}: drawn ${formatAmount(drawn)} over ${formatAmount(budget)}`).toBe(true);
        }
      }
    }
  });
});

describe('the referral earnings record', () => {
  it('accepts no input but an empty object', () => {
    expect(CAMPAIGNS_REFERRAL_EARNINGS.input.safeParse({}).success).toBe(true);
    expect(CAMPAIGNS_REFERRAL_EARNINGS.input.safeParse({ referrerId: 'someone-else' }).success).toBe(false);
    expect(CAMPAIGNS_REFERRAL_EARNINGS.input.safeParse(42).success).toBe(false);
  });

  it('carries money only as decimal strings, never a number', () => {
    const line = {
      side: 'referrer',
      place: 1,
      programme: { id: 'c-1', name: 'TEST referral' },
      qualifiedAt: '2026-12-20T12:00:00.000Z',
      qualifiedCount: 1,
      tier: null,
      reward: {
        rewardKey: 'referral:c-1:i-1:referrer',
        asset: 'USDC',
        amount: '10',
        state: 'held',
        status: 'on_hold',
        reason: null,
        tries: 0,
      },
      skipped: null,
    };
    const reply = { earnings: [line], totals: [{ status: 'on_hold', asset: 'USDC', amount: '10', count: 1 }], programmes: [], more: false };
    expect(CAMPAIGNS_REFERRAL_EARNINGS.output.safeParse(reply).success).toBe(true);
    const asNumber = { ...reply, earnings: [{ ...line, reward: { ...line.reward, amount: 10 } }] };
    expect(CAMPAIGNS_REFERRAL_EARNINGS.output.safeParse(asNumber).success).toBe(false);
    const totalAsNumber = { ...reply, totals: [{ status: 'on_hold', asset: 'USDC', amount: 10, count: 1 }] };
    expect(CAMPAIGNS_REFERRAL_EARNINGS.output.safeParse(totalAsNumber).success).toBe(false);
  });
});
