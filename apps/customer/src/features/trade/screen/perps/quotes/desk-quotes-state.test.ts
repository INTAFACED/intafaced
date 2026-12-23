import { describe, expect, it } from 'vitest';
import { liveReducer, quoteRows, type LiveQuotes } from './desk-quotes-state';
import type { DeskQuotes } from './desk-quotes-adapter';

const SNAPSHOT = (asOfMs: number, overrides: Partial<DeskQuotes['quotes'][number]> = {}): DeskQuotes => ({
  quotes: [
    {
      marketId: 'btc-perp',
      symbol: 'BTC-PERP',
      last: '99900',
      price24hAgo: '99000',
      bid: '99899',
      ask: '99901',
      halted: false,
      status: 'trading',
      traded: true,
      asOf: new Date(asOfMs).toISOString(),
      ...overrides,
    },
  ],
});

describe('desk-quotes-state', () => {
  // Catches: identical live frames skipping state allocation without advancing freshness, so a newer polled snapshot drops live bid/ask sizes to null.
  it('keeps live quote and trade figures ahead of a newer snapshot after identical frames without re-allocating state', () => {
    let state: LiveQuotes = {};
    state = liveReducer(state, {
      kind: 'frame',
      frame: { kind: 'quote', symbol: 'BTC-PERP', bid: '100000', bidSize: '2.5', ask: '100001', askSize: '1.8', time: 1_000 },
    });
    state = liveReducer(state, {
      kind: 'frame',
      frame: { kind: 'trade', symbol: 'BTC-PERP', tradeId: 't1', price: '100000.5', size: '0.1', side: 'buy', time: 1_000 },
    });

    // Identical frames arrive at t=5_000 after a polled snapshot at t=4_000.
    const afterQuote = liveReducer(state, {
      kind: 'frame',
      frame: { kind: 'quote', symbol: 'BTC-PERP', bid: '100000', bidSize: '2.5', ask: '100001', askSize: '1.8', time: 5_000 },
    });
    const afterTrade = liveReducer(afterQuote, {
      kind: 'frame',
      frame: { kind: 'trade', symbol: 'BTC-PERP', tradeId: 't2', price: '100000.5', size: '0.2', side: 'sell', time: 5_000 },
    });
    expect(afterQuote).toBe(state);
    expect(afterTrade).toBe(state);

    const [row] = quoteRows(['BTC-PERP'], SNAPSHOT(4_000), afterTrade);
    expect(row).toMatchObject({
      bid: '100000',
      bidSize: '2.5',
      ask: '100001',
      askSize: '1.8',
      last: '100000.5',
      live: true,
    });

    // Once the stream goes down and a newer snapshot arrives at t=6_000, the polled snapshot takes over cleanly.
    const down = liveReducer(afterTrade, { kind: 'down', symbol: 'BTC-PERP' });
    const [polled] = quoteRows(['BTC-PERP'], SNAPSHOT(6_000), down);
    expect(polled).toMatchObject({
      bid: '99899',
      bidSize: null,
      ask: '99901',
      askSize: null,
      last: '99900',
      live: false,
    });
  });

  // Catches: a newer polled snapshot overtaking a quiet live quote, followed by an identical live frame that must trigger a state update to restore live sizes.
  it('restores live quote and trade when an identical frame arrives after a newer snapshot', () => {
    let state: LiveQuotes = {};
    state = liveReducer(state, {
      kind: 'frame',
      frame: { kind: 'quote', symbol: 'BTC-PERP', bid: '100000', bidSize: '2.5', ask: '100001', askSize: '1.8', time: 1_000 },
    });
    state = liveReducer(state, {
      kind: 'frame',
      frame: { kind: 'trade', symbol: 'BTC-PERP', tradeId: 't1', price: '100000.5', size: '0.1', side: 'buy', time: 1_000 },
    });

    // A newer polled snapshot arrives before the next confirming live frame.
    const [overtaken] = quoteRows(['BTC-PERP'], SNAPSHOT(4_000), state);
    expect(overtaken).toMatchObject({ bid: '99899', bidSize: null, ask: '99901', askSize: null, last: '99900', live: true });

    // Confirming identical live frames arrive at t=5_000 and must allocate a fresh state reference so callers re-render with live figures.
    const restoredQuote = liveReducer(state, {
      kind: 'frame',
      frame: { kind: 'quote', symbol: 'BTC-PERP', bid: '100000', bidSize: '2.5', ask: '100001', askSize: '1.8', time: 5_000 },
    });
    expect(restoredQuote).not.toBe(state);
    const restoredBoth = liveReducer(restoredQuote, {
      kind: 'frame',
      frame: { kind: 'trade', symbol: 'BTC-PERP', tradeId: 't3', price: '100000.5', size: '0.3', side: 'sell', time: 5_000 },
    });
    expect(restoredBoth).not.toBe(restoredQuote);

    const [restored] = quoteRows(['BTC-PERP'], SNAPSHOT(4_000), restoredBoth);
    expect(restored).toMatchObject({
      bid: '100000',
      bidSize: '2.5',
      ask: '100001',
      askSize: '1.8',
      last: '100000.5',
      live: true,
    });
  });
});
