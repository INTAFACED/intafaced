import { describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client/money';
import { decodeVenueWire, encodeVenueWire } from '@intafaced/venue-contracts';
import { TestVenueSimulator } from './simulator.js';
import { TEST_VENUE_MARKETS, answerTestVenue } from './http-server.js';

// `/test/day-open` (J-charts-desk-24 #5): a perpetual's price 24 hours ago, published as the venue publishes it, so a
// scan by the 24 h move has figures to order; every other perpetual still publishes none.

async function call(sim: TestVenueSimulator, path: string, body: unknown) {
  const [status, out] = await answerTestVenue(sim, 'POST', path, JSON.stringify(encodeVenueWire(body)));
  return { status, out: decodeVenueWire<Record<string, unknown>>(out) };
}

describe('the TEST venue publishes a perpetual price 24 hours ago only when set', () => {
  const sim = new TestVenueSimulator({ clock: () => new Date(Date.UTC(2026, 11, 5, 3)), markets: TEST_VENUE_MARKETS });
  const openOf = async (symbol: string) => (await sim.perpetualPrices()).value.find((p) => p.symbol === symbol)?.openPrice;

  it('publishes none by default', async () => {
    expect(await openOf('BTC-PERP')).toBeUndefined();
  });

  it('publishes the price set, on that perpetual alone, and none again once cleared', async () => {
    expect((await call(sim, '/test/day-open', { symbol: 'BTC-PERP', price: parseAmount('50000') })).status).toBe(200);
    expect(await openOf('BTC-PERP')).toBe(parseAmount('50000'));
    expect(await openOf('ETH-PERP')).toBeUndefined();
    expect((await call(sim, '/test/day-open', { symbol: 'BTC-PERP' })).status).toBe(200);
    expect(await openOf('BTC-PERP')).toBeUndefined();
  });

  it('refuses a spot market and a price at or below zero', async () => {
    expect((await call(sim, '/test/day-open', { symbol: 'BTC-USDC', price: parseAmount('1') })).status).not.toBe(200);
    expect((await call(sim, '/test/day-open', { symbol: 'ETH-PERP', price: parseAmount('0') })).status).not.toBe(200);
    expect(await openOf('ETH-PERP')).toBeUndefined();
  });
});
