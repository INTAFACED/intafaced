import { describe, expect, it } from 'vitest';
import type { MarketDataAdapter } from '@intafaced/venue-contracts';
import { VenueUnavailableError } from '@intafaced/venue-contracts';
import { marketDataAdapterBorrow } from './oms-market-borrow.js';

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

describe('marketDataAdapterBorrow', () => {
  it('throws when the adapter has no borrowRate method — does not invent 0', async () => {
    const observe = marketDataAdapterBorrow(adapter());
    await expect(observe('USDT')).rejects.toThrow(/borrowRate is not wired/);
  });

  it('propagates venue not_ready — does not invent a rate', async () => {
    const observe = marketDataAdapterBorrow(
      adapter({
        borrowRate: async () => {
          throw new VenueUnavailableError('street', 'not_ready', 'borrowRate: not built');
        },
      }),
    );
    await expect(observe('USDT')).rejects.toBeInstanceOf(VenueUnavailableError);
  });
});
