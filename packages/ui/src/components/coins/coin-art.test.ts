import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ALLOWED_LICENCES, assetsDirFrom, renderCoinFiles, validateCoinSvg, type CoinManifest } from './generate.js';
import { coinFiles } from './coin-art.generated.js';
import { coinArtUrl, hasCoinArt, normalizeCoinKey } from './coin-art.js';

const coinsDir = dirname(fileURLToPath(import.meta.url));
const assetsDir = assetsDirFrom(coinsDir);

describe('coin manifest and static venue logo pipeline', () => {
  // Catches: manifest.json or packages/ui/assets/coins/*.svg drifting out of sync with coin-art.generated.ts, shipping an unlicensed icon, or breaking an asset path; types and lint do not compare generated maps to static asset files on disk.
  it('coin-art.generated.ts is in sync with manifest.json and every static file is licensed and safe', () => {
    expect(renderCoinFiles(coinsDir)).toBe(readFileSync(join(coinsDir, 'coin-art.generated.ts'), 'utf8'));
    const manifest: CoinManifest = JSON.parse(readFileSync(join(coinsDir, 'manifest.json'), 'utf8'));
    expect(Object.keys(coinFiles).length).toBeGreaterThanOrEqual(350);
    for (const [asset, meta] of Object.entries(manifest.assets)) {
      if (meta.file === null) continue;
      expect(ALLOWED_LICENCES.has(meta.licence), `${asset} licence "${meta.licence}"`).toBe(true);
      const abs = join(assetsDir, meta.file);
      expect(existsSync(abs), `${asset} file ${meta.file} exists`).toBe(true);
      if (meta.file.endsWith('.svg')) validateCoinSvg(readFileSync(abs, 'utf8'), meta.file);
      expect(coinFiles[asset]).toBe(meta.file);
    }
  });

  // Catches: unsafe SVG scripts, event handlers, external URLs, or multi-megabyte icon files entering packages/ui/assets/coins/; TypeScript and Vite copy static SVGs verbatim without sanitizing or size-capping them.
  it('rejects unsafe SVG payloads and oversized files', () => {
    expect(() => validateCoinSvg('<svg><script>alert(1)</script></svg>', 'bad.svg')).toThrow(/unsafe/i);
    expect(() => validateCoinSvg('<svg onload="x()"></svg>', 'bad.svg')).toThrow(/unsafe/i);
    expect(() => validateCoinSvg('<svg><a href="https://evil.test"/></svg>', 'bad.svg')).toThrow(/unsafe/i);
    expect(() => validateCoinSvg(`<svg>${'a'.repeat(70_000)}</svg>`, 'big.svg')).toThrow(/exceeds/i);
  });

  // Catches: HIP-3 dex prefixes (xyz:TSLA, xyz:GOLD), k-multiplier perps (kPEPE), or wrapped spot symbols falling back to lettered circles in Coin/AssetIcon; string types accept any ticker without checking normalization.
  it('normalizes HIP-3 dex prefixes, k-multipliers, contract suffixes, and wrapped spot aliases', () => {
    expect(normalizeCoinKey('xyz:TSLA')).toBe('TSLA');
    expect(normalizeCoinKey('xyz:GOLD')).toBe('GOLD');
    expect(normalizeCoinKey('xyz:XYZ100')).toBe('XYZ100');
    expect(normalizeCoinKey('kPEPE')).toBe('PEPE');
    expect(normalizeCoinKey('kSHIB')).toBe('SHIB');
    expect(normalizeCoinKey('BTC-PERP')).toBe('BTC');
    expect(normalizeCoinKey('ETH/USDC')).toBe('ETH');
    expect(normalizeCoinKey('UBTC')).toBe('BTC');
    expect(coinArtUrl('xyz:TSLA')).toBe('/coins/tsla.svg');
    expect(coinArtUrl('kPEPE')).toBe('/coins/pepe.svg');
    expect(hasCoinArt('XYZ')).toBe(false);
  });

  // Catches: an active Hyperliquid mainnet perp, HIP-3 market, or core spot token rendering without a logo (lettered fallback); types cannot verify manifest coverage against the venue market catalog.
  it('covers 100% of active Hyperliquid mainnet perps, HIP-3 markets, and core spot tokens without lettered fallback', () => {
    const catalog: {
      perps: string[];
      hip3: string[];
      coreSpot: string[];
    } = JSON.parse(readFileSync(join(coinsDir, 'venue-markets.json'), 'utf8'));
    const missing = [...catalog.perps, ...catalog.hip3, ...catalog.coreSpot].filter((sym) => !hasCoinArt(sym));
    expect(missing, `missing logos for active venue markets: ${missing.join(', ')}`).toEqual([]);
  });
});
