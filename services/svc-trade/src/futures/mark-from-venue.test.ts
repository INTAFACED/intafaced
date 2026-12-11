import { describe, expect, it, vi } from 'vitest';
import { createVenueMarketDataAdapter } from './mark-from-venue.js';
import { bootTrade } from '../__tests__/entry.js';
import { tradeEnvWith } from './testing/doors.js';





















describe('the boot warning and the env name the venues the factory knows, okx-spot included', () => {
  it('an unknown TRADE_VENUE_MARK_VENUE boots with venue mark off and a warning listing every id the factory builds', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    let warned: string[] = [];
    try {
      const booted = await bootTrade({ TRADE_VENUE_MARK_VENUE: 'not-a-venue', TRADE_VENUE_MARK_SYMBOLS: 'm1:BTC/USDT' });
      warned = warn.mock.calls.map((args) => String(args[0])).filter((line) => line.includes('TRADE_VENUE_MARK_VENUE='));
      const health = (await (await booted.request('/health')).json()) as { futuresJobs: { venueMarkConfigured: unknown } };
      await booted.close();
      expect(health.futuresJobs.venueMarkConfigured).toBe(false);
    } finally {
      warn.mockRestore();
    }
    expect(warned).toHaveLength(1);
    const named = /Supported: (.*)$/.exec(warned[0]!)?.[1]?.split(', ') ?? [];
    expect(named).toEqual(['binance-spot', 'bybit-spot', 'okx-spot']);
    for (const id of named) {
      expect(createVenueMarketDataAdapter(id)?.venue.id, id).toBe(id);
      expect(tradeEnvWith({ TRADE_VENUE_MARK_VENUE: id }).TRADE_VENUE_MARK_VENUE, id).toBe(id);
    }
    expect(createVenueMarketDataAdapter('not-a-venue')).toBeNull();
  }, 60_000);
});
