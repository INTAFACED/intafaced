import { expect } from './journey.mjs';
import { MINUTE, minuteStart } from './clock.mjs';
import { testVenue } from './venue.mjs';

/**
 * TEST setup, not a flow: a simulator perpetual has no trades on a fresh stack, and a market with none draws no chart.
 * Ten TEST prints around the simulator's own 60,000 over the last ten minutes give `symbol`'s chart its candles.
 */
export async function seedChartCandles(symbol) {
  const now = minuteStart(Date.now());
  const entries = Array.from({ length: 10 }, (_, n) => ({
    tradedAt: new Date(now - (10 - n) * MINUTE + 5_000).toISOString(),
    price: String(59_995 + (n % 3) * 5),
    amount: '0.001',
    takerSide: n % 2 === 0 ? 'buy' : 'sell',
  }));
  const seeded = await testVenue('/test/seed-prints', { symbol, entries });
  expect(seeded.status, JSON.stringify(seeded.body)).toBe(200);
}
