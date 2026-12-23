import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { assetsDirFrom, renderCoinFiles, validateCoinSvg, validateCoinWebp, validateLicence, type CoinManifest } from './generate.js';
import { coinFiles } from './coin-art.generated.js';
import { CoinArt, coinArtUrl, hasCoinArt, normalizeCoinKey } from './coin-art.js';

const coinsDir = dirname(fileURLToPath(import.meta.url));
const assetsDir = assetsDirFrom(coinsDir);

describe('coin manifest and static venue logo pipeline', () => {
  // Catches: manifest.json or packages/ui/assets/coins/* drifting out of sync with coin-art.generated.ts, shipping an unlicensed icon, or leaving orphaned files on disk; types and lint do not compare generated maps to static asset files.
  it('coin-art.generated.ts is in sync with manifest.json and every static file is licensed, valid, and non-text', () => {
    expect(renderCoinFiles(coinsDir)).toBe(readFileSync(join(coinsDir, 'coin-art.generated.ts'), 'utf8'));
    const manifest: CoinManifest = JSON.parse(readFileSync(join(coinsDir, 'manifest.json'), 'utf8'));
    expect(Object.keys(coinFiles).length).toBeGreaterThanOrEqual(200);
    const manifestFiles = new Set<string>();
    for (const [asset, meta] of Object.entries(manifest.assets)) {
      if (meta.file === null) continue;
      manifestFiles.add(meta.file);
      expect(() => validateLicence(asset, meta)).not.toThrow();
      const abs = join(assetsDir, meta.file);
      expect(existsSync(abs), `${asset} file ${meta.file} exists`).toBe(true);
      if (meta.file.endsWith('.svg')) {
        const svg = readFileSync(abs, 'utf8');
        validateCoinSvg(svg, meta.file);
        expect(svg, `${asset} SVG must not contain <text> monogram fallback`).not.toMatch(/<text\b|<tspan\b/i);
      } else {
        validateCoinWebp(readFileSync(abs), meta.file);
      }
      expect(coinFiles[asset]).toBe(meta.file);
    }
    const onDisk = readdirSync(assetsDir)
      .filter((f) => !f.startsWith('.'))
      .sort();
    expect(onDisk).toEqual([...manifestFiles].sort());
  });

  // Catches: disguised lettered-fallback <text> SVGs, unsafe SVG scripts/external URLs, oversized files, or corrupted WebP binaries entering packages/ui/assets/coins/; Vite copies static assets verbatim without validating contents.
  it('rejects <text> monogram SVGs, unsafe SVG payloads, oversized files, invalid WebP headers, and a file with no licence or no origin', () => {
    expect(() => validateCoinSvg('<svg><circle r="16"/><text>AAPL</text></svg>', 'fake.svg')).toThrow(/<text>/i);
    expect(() => validateCoinSvg('<svg><tspan>TSLA</tspan></svg>', 'fake2.svg')).toThrow(/<text>/i);
    expect(() => validateCoinSvg('<svg><script>alert(1)</script></svg>', 'bad.svg')).toThrow(/unsafe/i);
    expect(() => validateCoinSvg('<svg onload="x()"></svg>', 'bad.svg')).toThrow(/unsafe/i);
    expect(() => validateCoinSvg('<svg><a href="https://evil.test"/></svg>', 'bad.svg')).toThrow(/unsafe/i);
    expect(() => validateCoinSvg(`<svg>${'a'.repeat(70_000)}</svg>`, 'big.svg')).toThrow(/exceeds/i);
    expect(() => validateCoinWebp(Buffer.from('not-a-webp'), 'bad.webp')).toThrow(/invalid WebP/i);
    const published = { file: 'x.svg', source: 'https://x.test/kit.zip', retrieved: '2026-12-23', licence: 'project-published' };
    expect(() => validateLicence('X', published)).not.toThrow();
    expect(() => validateLicence('X', { ...published, source: 'their site' })).toThrow(/source/);
    expect(() => validateLicence('X', { ...published, retrieved: undefined })).toThrow(/retrieved/);
    expect(() => validateLicence('X', { ...published, licence: 'unknown' })).toThrow(/disallowed/);
  });

  // Catches: CoinArt using loading="lazy" which false-fails offscreen broken-image DOM checks in scrollable lists, or dropping eager same-origin /coins/ rendering.
  it('renders CoinArt eagerly from same-origin /coins/ and returns null for uncovered assets', () => {
    const btcHtml = renderToStaticMarkup(createElement(CoinArt, { asset: 'BTC', className: 'mark' }));
    expect(btcHtml).toContain('src="/coins/btc.svg"');
    expect(btcHtml).toContain('loading="eager"');
    expect(btcHtml).not.toContain('loading="lazy"');
    const bonkHtml = renderToStaticMarkup(createElement(CoinArt, { asset: 'kBONK' }));
    expect(bonkHtml).toContain('src="/coins/bonk.webp"');
    expect(renderToStaticMarkup(createElement(CoinArt, { asset: 'xyz:EWY' }))).toBe('');
  });

  // Catches: HIP-3 dex prefixes (xyz:GOLD, xyz:EUR), k-multiplier perps (kPEPE, kBONK), contract suffixes, or wrapped spot aliases falling back to lettered circles, a share wearing the logo of the coin with the same ticker, or uncovered equities silently faking a logo.
  it('normalizes HIP-3 dex prefixes, k-multipliers, contract suffixes, and wrapped spot aliases honestly', () => {
    expect(normalizeCoinKey('xyz:GOLD')).toBe('GOLD');
    expect(normalizeCoinKey('xyz:EUR')).toBe('EUR');
    expect(normalizeCoinKey('xyz:TSLA')).toBe('TSLA');
    expect(normalizeCoinKey('kPEPE')).toBe('PEPE');
    expect(normalizeCoinKey('kSHIB')).toBe('SHIB');
    expect(normalizeCoinKey('kBONK')).toBe('BONK');
    expect(normalizeCoinKey('BTC-PERP')).toBe('BTC');
    expect(normalizeCoinKey('ETH/USDC')).toBe('ETH');
    expect(normalizeCoinKey('UBTC')).toBe('BTC');
    expect(coinArtUrl('xyz:GOLD')).toBe('/coins/gold.svg');
    expect(coinArtUrl('xyz:EUR')).toBe('/coins/eur.svg');
    expect(coinArtUrl('kPEPE')).toBe('/coins/pepe.svg');
    expect(coinArtUrl('kBONK')).toBe('/coins/bonk.webp');
    expect(hasCoinArt('XYZ')).toBe(false);
    expect(hasCoinArt('xyz:EWY')).toBe(false);
    expect(coinArtUrl('xyz:TSLA-PERP')).toBe('/coins/share-tsla.svg');
    expect(coinArtUrl('xyz:STX-PERP')).toBe('/coins/share-stx.svg');
    expect(coinArtUrl('STX-PERP')).toBe('/coins/stx.svg');
  });

  // Catches: regression in real licensed coverage for core beta assets, covered Hyperliquid mainnet perps, metals/FX, or core spot tokens, or untracked uncovered markets; types cannot verify manifest coverage against the venue catalog.
  it('covers 100% of licensed core beta assets, covered mainnet perps, metals/FX, and core spot tokens', () => {
    const catalog: {
      coreBetaAssets: string[];
      coveredPerps: string[];
      coveredHip3: string[];
      coveredCoreSpot: string[];
    } = JSON.parse(readFileSync(join(coinsDir, 'venue-markets.json'), 'utf8'));
    const required = [...catalog.coreBetaAssets, ...catalog.coveredPerps, ...catalog.coveredHip3, ...catalog.coveredCoreSpot];
    const missing = [...required.filter((sym) => !hasCoinArt(sym)), ...catalog.coveredHip3.filter((sym) => !hasCoinArt(`xyz:${sym}`))];
    expect(missing, `missing licensed logos for required markets: ${missing.join(', ')}`).toEqual([]);
    expect(catalog.coveredPerps.length).toBeGreaterThanOrEqual(150);
  });
});
