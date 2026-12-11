import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

import { feeTierSchema, type FeeTier } from '../public';
import { PerksView } from './PerksRoom';

const tier = (over: Partial<FeeTier> = {}): FeeTier =>
  feeTierSchema.parse({
    tier: 'regular',
    scheduleVersion: 'v-test',
    program: {
      thresholds: [{ tierId: 'test-vip-1', minVolume30d: '1000' }],
      volumeQuotes: ['USDT'],
      snapshotTimeUtc: null,
      benefits: null,
      downgradeGraceDays: null,
      subAccounts: null,
      botsAndCopy: null,
      assets: null,
    },
    volume: { amount: '0', fills: 0, from: '2026-10-17T03:00:00.000Z', to: '2026-11-16T03:00:00.000Z', reaches: 'regular' },
    next: { tierId: 'test-vip-1', minVolume30d: '1000', remaining: '1000' },
    snapshotsRunning: false,
    nextSnapshotAt: null,
    lastSnapshot: null,
    trial: null,
    pass: null,
    passes: [],
    rates: [
      { tierId: 'regular', makerBps: 8, takerBps: 10, takerMultiplier: '1' },
      { tierId: 'test-vip-1', makerBps: 6, takerBps: 9, takerMultiplier: '0.9' },
    ],
    snapshots: [],
    excluded: [],
    ...over,
  });
const ready = (data: FeeTier) => renderToString(<PerksView load={{ status: 'ready', data } as never} />).replace(/<!-- -->/g, '');

describe('/uc/promotion/perks', () => {



  it('says thresholds are not set when there is no programme, and the multiplier is not set without rates', () => {
    const html = ready(tier({ program: null, next: null, rates: null }));
    expect(html).toContain('No tier levels are set');
    expect(html).toContain('Not set: this tier has no fee.');
  });
});
