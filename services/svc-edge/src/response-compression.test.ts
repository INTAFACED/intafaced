import { brotliCompressSync, brotliDecompressSync, constants as zlibConstants, gunzipSync, gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { compressBuffer } from './response-compression.js';

function realisticMarketCatalogJson(count = 1400): Buffer {
  const bases = ['BTC', 'ETH', 'SOL', 'ARB', 'OP', 'AVAX', 'LINK', 'SUI', 'AAVE', 'UNI', 'DOGE', 'TON'];
  const markets = Array.from({ length: count }, (_, i) => {
    const base = bases[i % bases.length]!;
    const suffix = i < bases.length ? '' : `_${Math.floor(i / bases.length)}`;
    const price = (100 + ((i * 7919) % 95_000) + ((i * 37) % 99) / 100).toFixed(2);
    return {
      symbol: `${base}${suffix}-USD`,
      baseAsset: `${base}${suffix}`,
      quoteAsset: 'USD',
      kind: i % 3 === 0 ? 'spot' : 'perp',
      status: 'active',
      markPrice: price,
      indexPrice: price,
      fundingRate8h: ((i % 21) * 0.00001 - 0.0001).toFixed(6),
      openInterestUsd: String(1_000_000 + i * 12_345),
      volume24hUsd: String(5_000_000 + i * 54_321),
      tickSize: '0.01',
      stepSize: '0.0001',
      maxLeverage: i % 3 === 0 ? 1 : 20,
      updatedAt: '2026-12-25T03:45:00.000Z',
    };
  });
  return Buffer.from(JSON.stringify({ asOf: '2026-12-25T03:45:00.000Z', markets }), 'utf8');
}

describe('svc-edge response compression', () => {
  // Catches: regressing Brotli quality back to 1 or corrupting compressed bytes on large API catalogs; types and schemas cannot check compression ratio
  it('compresses a realistic 300+ KB JSON payload smaller at Brotli q=4 than q=1 and gzip L5 <= L4 with lossless roundtrip', async () => {
    const raw = realisticMarketCatalogJson(1400);
    expect(raw.byteLength).toBeGreaterThan(300_000);
    expect(raw.byteLength).toBeLessThan(500_000);

    const brQ1 = brotliCompressSync(raw, {
      params: {
        [zlibConstants.BROTLI_PARAM_QUALITY]: 1,
        [zlibConstants.BROTLI_PARAM_MODE]: zlibConstants.BROTLI_MODE_TEXT,
        [zlibConstants.BROTLI_PARAM_SIZE_HINT]: raw.byteLength,
      },
    });
    const brQ4 = await compressBuffer(raw, 'br');
    expect(brQ4.byteLength).toBeLessThan(brQ1.byteLength);
    expect(brotliDecompressSync(brQ4).equals(raw)).toBe(true);

    const gzL4 = gzipSync(raw, { level: 4 });
    const gzL5 = await compressBuffer(raw, 'gzip');
    expect(gzL5.byteLength).toBeLessThanOrEqual(gzL4.byteLength);
    expect(gunzipSync(gzL5).equals(raw)).toBe(true);
  });
});
