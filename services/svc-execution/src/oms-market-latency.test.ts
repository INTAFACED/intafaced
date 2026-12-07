import { describe, expect, it } from 'vitest';
import type { MarketDataAdapter } from '@intafaced/venue-contracts';
import { marketDataAdapterLatency } from './oms-market-latency.js';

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

describe('marketDataAdapterLatency', () => {
  it('throws when the adapter has no latencyGrade method — does not invent F', () => {
    const observe = marketDataAdapterLatency(adapter());
    expect(() => observe()).toThrow(/latencyGrade is not wired/);
  });
});
