import { describe, expect, it } from 'vitest';
import { groupSlices, type ServerAllocation } from './allocation-source';

// TEST data, not real balances.
const answer = (over: Partial<ServerAllocation> = {}): ServerAllocation => ({
  totalValueUsd: '52750',
  classes: [
    { class: 'fiat', valueUsd: '250', share: '0.004739336492890995', assets: [] },
    { class: 'stablecoin', valueUsd: '1500', share: '0.028436018957345972', assets: [] },
    { class: 'crypto', valueUsd: '51000', share: '0.966824644549763033', assets: [] },
  ],
  classesRefused: null,
  types: [
    { type: 'available', valueUsd: '31750', share: '0.601895734597156398' },
    { type: 'locked', valueUsd: '21000', share: '0.398104265402843602' },
  ],
  unpriced: [],
  asOf: 1,
  ...over,
});

describe('groupSlices', () => {
  it('refuses the whole grouping when one share does not parse, never showing it as zero', () => {
    const bad = answer({
      types: [
        { type: 'available', valueUsd: '1', share: 'abc' },
        { type: 'locked', valueUsd: '0', share: '0' },
      ],
    });
    expect(groupSlices(bad, 'type')).toBeNull();
  });
});
