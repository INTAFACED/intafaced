import { describe, expect, it } from 'vitest';
import type { MarketDataAdapter } from '@intafaced/venue-contracts';
import { VenueUnavailableError } from '@intafaced/venue-contracts';
import { marketDataAdapterFunding } from './oms-market-funding.js';

function adapter(over: Partial<MarketDataAdapter> = {}): MarketDataAdapter {
  return {
    venue: { id: 'street', displayName: 'Street', kind: 'external-cex', sequencedDepth: true },
    markets: async () => [],
    snapshotBook: async () => {
      throw new Error('snapshot unused');
    },
    streamBook: async () => {
      throw new Error('stream unused');
    },
    ...over,
  };
}

describe('marketDataAdapterFunding', () => {
  it('throws when the adapter has no fundingRate method — does not invent 0', async () => {
    const observe = marketDataAdapterFunding(adapter());
    await expect(observe('BTC/USDT')).rejects.toThrow(/fundingRate is not wired/);
  });

  it('propagates venue not_ready — does not invent a rate', async () => {
    const observe = marketDataAdapterFunding(
      adapter({
        fundingRate: async () => {
          throw new VenueUnavailableError('street', 'not_ready', 'fundingRate: not built');
        },
      }),
    );
    await expect(observe('BTC/USDT')).rejects.toBeInstanceOf(VenueUnavailableError);
  });
});
