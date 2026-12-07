import { describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client';
import type { AccountAdapter, TransferRail } from '@intafaced/venue-contracts';
import { VenueCredentialsMissingError } from '@intafaced/venue-contracts';
import { accountAdapterRails } from './oms-account-rails.js';

const now = new Date('2026-08-17T12:00:00.000Z');

function usdtRail(over: Partial<TransferRail> = {}): TransferRail {
  return {
    fromVenueId: 'street',
    toVenueId: 'harbour',
    asset: 'USDT',
    network: 'trc20',
    minAmount: parseAmount('10'),
    fee: parseAmount('1'),
    estimatedSeconds: 600,
    enabled: false,
    observedAt: now,
    ...over,
  };
}

function adapter(rails: TransferRail[] | ((asset: string) => Promise<TransferRail[]>)): AccountAdapter {
  return {
    venue: { id: 'street', displayName: 'Street', kind: 'external-cex', sequencedDepth: true },
    balances: async () => [],
    positions: async () => [],
    transferRails: async (asset) => (typeof rails === 'function' ? rails(asset) : rails),
  };
}

describe('accountAdapterRails', () => {
  it('passes the asset through', async () => {
    const seen: string[] = [];
    const observe = accountAdapterRails(
      adapter(async (asset) => {
        seen.push(asset);
        return [usdtRail({ asset })];
      }),
    );
    await observe('USDC');
    expect(seen).toEqual(['USDC']);
  });

  it('propagates a missing key — does not invent an empty rail list', async () => {
    const observe = accountAdapterRails(
      adapter(async () => {
        throw new VenueCredentialsMissingError('street', 'transferRails', 'venue credentials missing for street');
      }),
    );
    await expect(observe('USDT')).rejects.toBeInstanceOf(VenueCredentialsMissingError);
  });
});
