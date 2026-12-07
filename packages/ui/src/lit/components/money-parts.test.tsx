import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AssetIcon, hasAssetArt } from './asset-icon.js';
import { HeroFigure, HIDDEN_MASK } from './hero-figure.js';

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const usd = [
  { type: 'currency', value: '$' },
  { type: 'integer', value: '12,468' },
  { type: 'decimal', value: '.' },
  { type: 'fraction', value: '50' },
] as const;

describe('AssetIcon', () => {
  it('draws an honest lettered disc for an unknown asset, never a borrowed logo', () => {
    expect(hasAssetArt('ZZZ')).toBe(false);
    const out = html(<AssetIcon asset="zzz" size="lg" />);
    expect(out).toContain('data-fallback="lettered"');
    expect(out).toContain('data-size="lg"');
    expect(out).toMatch(/>Z<\/span>$/);
    expect(out).not.toContain('<svg');
    expect(html(<AssetIcon asset="" />)).toMatch(/>\?<\/span>$/);
  });
});

describe('HeroFigure', () => {
  it('masks the figure when balances are hidden, and never leaks it', () => {
    const out = html(<HeroFigure parts={usd} hidden hiddenLabel="Balance hidden" unknownLabel="Not available" />);
    expect(out).toContain('role="img" aria-label="Balance hidden"');
    expect(out).toContain(HIDDEN_MASK);
    expect(out).not.toContain('12,468');
  });

  it('says there is no figure with a dash, never a zero', () => {
    const out = html(<HeroFigure parts={null} hiddenLabel="Balance hidden" unknownLabel="Not available" />);
    expect(out).toContain('data-unknown="true"');
    expect(out).toContain('aria-label="Not available"');
    expect(out).toContain('>—<');
    expect(out).not.toMatch(/>0</);
  });
});
