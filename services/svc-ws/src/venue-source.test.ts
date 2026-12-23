import { describe, expect, it, vi } from 'vitest';
import { DepthSourceError } from './depth/source.js';
import { VenueDepthSource } from './venue-source.js';

const jsonRes = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('svc-ws venue-source (J-cex-spot-14 #8)', () => {
  it('VenueDepthSource refuses a book with a number for a price or amount, or without a whole sequence', async () => {
    const good = { symbol: 'BTC-USDC', sequence: 42, bids: [{ price: '50000', amount: '2' }], asks: [] };
    for (const bad of [
      { bids: [{ price: 50000, amount: '2' }] },
      { bids: [{ price: '50000', amount: 2 }] },
      { sequence: undefined },
      { sequence: 1.5 },
    ]) {
      const src = new VenueDepthSource({
        tradeUrl: 'http://trade',
        fetch: vi.fn(async () => jsonRes(200, { value: { ...good, ...bad } })),
      });
      await expect(src.snapshot('BTC-USDC', 20)).rejects.toBeInstanceOf(DepthSourceError);
    }
  });
});
