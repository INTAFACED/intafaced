import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MyTierView } from './MyTierPage';
import { feeTierSchema, type FeeTier } from './fee-tier';

const SNAPSHOT = {
  key: 'tier-snapshot:2026-10-24T07:00Z:11111111-1111-4111-8111-111111111111',
  instant: '2026-10-24T07:00:00.000Z',
  tierId: 'test-vip-1',
  volume30d: '1250.5',
  countedFills: 4,
  scheduleVersion: 'v7',
};
const tier: FeeTier = feeTierSchema.parse({
  tier: 'test-vip-1',
  scheduleVersion: 'v7',
  program: {
    thresholds: [
      { tierId: 'test-vip-1', minVolume30d: '1000' },
      { tierId: 'test-vip-2', minVolume30d: '5000' },
    ],
    volumeQuotes: ['USDT', 'USDC'],
    snapshotTimeUtc: '07:00',
    benefits: null,
    downgradeGraceDays: null,
    subAccounts: null,
    botsAndCopy: null,
    assets: null,
  },
  volume: { amount: '1300', fills: 5, from: '2026-09-24T09:00:00.000Z', to: '2026-10-24T09:00:00.000Z', reaches: 'test-vip-1' },
  next: { tierId: 'test-vip-2', minVolume30d: '5000', remaining: '3700' },
  snapshotsRunning: true,
  nextSnapshotAt: '2026-10-25T07:00:00.000Z',
  lastSnapshot: SNAPSHOT,
  snapshots: [SNAPSHOT],
  excluded: ['other_quotes', 'futures_and_options', 'bots_and_copy', 'sub_accounts', 'assets'],
});
const ready = (data: FeeTier | null) => ({ status: 'ready' as const, data, asOf: 0 });

describe('/fees/my-tier', () => {




  it("with our own book off, names the venue's tier and no 30-day programme of ours", () => {
    const html = renderToString(<MyTierView load={ready(tier)} ownBook={false} />);
    expect(html).toContain('data-tier-page="own-book-off"');
    expect(html).toContain('Your tier is the venue’s');
    expect(html).not.toContain('30-day');
    expect(html).not.toContain('data-tier-page="tier"');
    expect(html).not.toContain('data-tier-page="volume"');
  });

  it("with our own book off, keeps our VIP programme's benefits tier and table beside the venue's tier", () => {
    const blank = { prioritySupport: null, vipPortal: null, ambassador: null, subAccountCap: null, withdrawalLimit24h: null };
    const onTrial = feeTierSchema.parse({
      ...tier,
      lastSnapshot: null,
      program: { ...tier.program, benefits: [{ ...blank, tierId: 'test-vip-1', prioritySupport: true }] },
      trial: {
        applicationId: '55555555-5555-4555-8555-555555555555',
        tierId: 'test-vip-1',
        startsAt: '2026-10-25T03:00:00.000Z',
        endsAt: '2026-11-24T03:00:00.000Z',
      },
    });
    const html = renderToString(<MyTierView load={ready(onTrial)} ownBook={false} />);
    expect(html).toContain('data-tier-page="own-book-off"');
    expect(html).toMatch(
      /data-tier-page="programme"><h2 id="tier-programme-title" data-tier="test-vip-1">Your VIP benefits: test-vip-1<\/h2>/,
    );
    expect(html).toContain('From your VIP trial, until 2026-11-24 03:00 UTC. The venue still sets your trading rates.');
    expect(html).toMatch(
      /data-benefits="test-vip-1" aria-current="true"><th scope="row">test-vip-1 \(yours\)<\/th><td data-benefit="prioritySupport">Yes<\/td>/,
    );
    expect(html).not.toContain('data-tier-page="tier"');
    expect(html).not.toContain('data-tier-page="volume"');
    expect(html).not.toContain('data-tier-page="snapshots"');
    expect(html).not.toContain('30-day');

    const regular = renderToString(<MyTierView load={ready({ ...tier, tier: 'regular', lastSnapshot: null })} ownBook={false} />);
    expect(regular).toContain('Your VIP benefits: Regular');
    expect(regular).toContain('The regular tier’s benefits.');
    expect(regular).toContain('data-benefits="not-set"');
  });
});
