import { describe, expect, it } from 'vitest';
import type { AccountAdapter, VenueBalance } from '@intafaced/venue-contracts';
import { VenueCredentialsMissingError } from '@intafaced/venue-contracts';
import { accountAdapterBalances } from './oms-account-balances.js';

function adapter(balances: VenueBalance[] | (() => Promise<VenueBalance[]>)): AccountAdapter {
  return {
    venue: { id: 'street', displayName: 'Street', kind: 'external-cex', sequencedDepth: true },
    balances: async () => (typeof balances === 'function' ? balances() : balances),
    positions: async () => [],
    transferRails: async () => [],
  };
}

describe('accountAdapterBalances', () => {
  it('propagates a missing key — does not invent an empty wallet', async () => {
    const observe = accountAdapterBalances(
      adapter(async () => {
        throw new VenueCredentialsMissingError('street', 'balances', 'venue credentials missing for street');
      }),
    );
    await expect(observe()).rejects.toBeInstanceOf(VenueCredentialsMissingError);
  });
});
