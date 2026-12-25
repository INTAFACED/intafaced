import { expect, it } from 'vitest';
import { venuePreviewSchema } from '../../venue-api';
import { totalToCommit } from './VenueFuturesDesk';

it('totals a perpetual review from the venue figures, never below what the venue locks, or not known', () => {
  const preview = venuePreviewSchema.parse({
    symbol: 'BTC-PERP',
    kind: 'perpetual',
    lock: { asset: 'USDC', amount: '603.3' },
    role: 'taker',
    venueFee: { known: true, value: { asset: 'USDC', amount: '2.7' } },
    builderFee: { known: true, value: { asset: 'USDC', amount: '0.3' } },
    perpetual: {
      leverageBps: 100000,
      marginMode: 'isolated',
      initialMargin: { known: true, value: '601' },
      liquidationPrice: { known: false },
    },
  });
  expect(totalToCommit(preview)).toBe('604');
  expect(totalToCommit({ ...preview, venueFee: { known: false } })).toBeNull();
  const resting = venuePreviewSchema.parse({
    symbol: 'XEXB-PERP',
    kind: 'perpetual',
    lock: { asset: 'USDC', amount: '1.9095' },
    role: 'maker',
    venueFee: { known: true, value: { asset: 'USDC', amount: '0.00285' } },
    builderFee: { known: true, value: { asset: 'USDC', amount: '0.00095' } },
    perpetual: {
      leverageBps: 100000,
      marginMode: 'isolated',
      initialMargin: { known: true, value: '1.9' },
      liquidationPrice: { known: true, value: '87.4' },
    },
  });
  expect(totalToCommit(resting)).toBe('1.9095');
  expect(totalToCommit({ ...resting, builderFee: { known: false } })).toBeNull();
});
