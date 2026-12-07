import { describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client/money';
import { decodeVenueWire, encodeVenueWire } from '@intafaced/venue-contracts';
import { TestVenueSimulator } from './simulator.js';
import { TEST_VENUE_MARKETS, answerTestVenue } from './http-server.js';

// `/test/day-open` (J-charts-desk-24 #5, J-charts-desk-12 #1): a market's price 24 hours ago, published as the venue
// publishes it (Hyperliquid's `prevDayPx`, on perpetuals and spot alike), so a scan by the 24 h move has figures to order;
// every other market still publishes none.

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

  it('refuses a price at or below zero and a market the venue does not list', async () => {
    expect((await call(sim, '/test/day-open', { symbol: 'ETH-PERP', price: parseAmount('0') })).status).not.toBe(200);
    expect((await call(sim, '/test/day-open', { symbol: 'BTC-USDC', price: parseAmount('-1') })).status).not.toBe(200);
    expect((await call(sim, '/test/day-open', { symbol: 'NOPE-USDT', price: parseAmount('1') })).status).not.toBe(200);
    expect(await openOf('ETH-PERP')).toBeUndefined();
  });
});

describe('the TEST venue publishes a spot market price 24 hours ago only when set', () => {
  const sim = new TestVenueSimulator({ clock: () => new Date(Date.UTC(2026, 11, 5, 3)), markets: TEST_VENUE_MARKETS });
  const dayOf = async (symbol: string) => (await sim.spotDays()).value.find((d) => d.symbol === symbol);

  it('publishes none by default', async () => {
    expect((await dayOf('BTC-USDC'))?.openPrice).toBeUndefined();
  });

  it("publishes the price set in that spot market's day, on that market alone, and none again once cleared", async () => {
    expect((await call(sim, '/test/day-open', { symbol: 'BTC-USDC', price: parseAmount('57000') })).status).toBe(200);
    expect((await dayOf('BTC-USDC'))?.openPrice).toBe(parseAmount('57000'));
    expect((await dayOf('ETH-USDC'))?.openPrice).toBeUndefined();
    // A spot price 24 hours ago is not a perpetual's: the perpetuals' prices are untouched.
    expect((await sim.perpetualPrices()).value.some((p) => p.openPrice !== undefined)).toBe(false);
    expect((await call(sim, '/test/day-open', { symbol: 'BTC-USDC' })).status).toBe(200);
    expect((await dayOf('BTC-USDC'))?.openPrice).toBeUndefined();
  });

  it("publishes it on a market a journey listed for itself, as svc-trade's door reads it", async () => {
    const added = await call(sim, '/test/market-add', {
      symbol: 'SCAN-USDT',
      baseAsset: 'SCAN',
      quoteAsset: 'USDT',
      maxOrderQty: parseAmount('1000'),
      maxOrderNotional: parseAmount('1000000'),
    });
    expect(added.status).toBe(200);
    expect((await call(sim, '/test/day-open', { symbol: 'SCAN-USDT', price: parseAmount('100') })).status).toBe(200);
    expect(await dayOf('SCAN-USDT')).toMatchObject({ symbol: 'SCAN-USDT', openPrice: parseAmount('100') });
  });
});
