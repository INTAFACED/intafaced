import { describe, expect, it } from 'vitest';
import { knownTotals } from './mining-reads';

describe('a mining total says zero only when there is nothing to add up', () => {
  it.each([
    ['no rows', [], { state: 'none', sums: [], missing: false }],
    ['rows with no amount yet', [{ assetId: 'BTC', amount: null }], { state: 'unknown', sums: [], missing: true }],
    [
      'some amounts missing',
      [
        { assetId: 'BTC', amount: '0.5' },
        { assetId: 'BTC', amount: null },
      ],
      { state: 'known', sums: [{ assetId: 'BTC', amount: '0.5' }], missing: true },
    ],
    [
      'every amount known',
      [
        { assetId: 'BTC', amount: '0.5' },
        { assetId: 'BTC', amount: '0.25' },
      ],
      { state: 'known', sums: [{ assetId: 'BTC', amount: '0.75' }], missing: false },
    ],
  ] as const)('%s', (_, rows, expected) => {
    expect(knownTotals(rows)).toEqual(expected);
  });
});
