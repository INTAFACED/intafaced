import { describe, expect, it } from 'vitest';
import type { MarketDataAdapter } from '@intafaced/venue-contracts';
import { VenueUnavailableError } from '@intafaced/venue-contracts';
import { marketDataAdapterMarkets } from './oms-market-markets.js';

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

describe('marketDataAdapterMarkets', () => {
  it('propagates venue not_ready — does not invent a catalog', async () => {
    const observe = marketDataAdapterMarkets(
      adapter({
        markets: async () => {
          throw new VenueUnavailableError('street', 'not_ready', 'markets: not built');
        },
      }),
    );
    await expect(observe()).rejects.toBeInstanceOf(VenueUnavailableError);
  });
});
