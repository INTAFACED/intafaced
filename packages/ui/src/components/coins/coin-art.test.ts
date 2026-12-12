import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CoinArt } from './coin-art.js';
import { withoutFullClip } from './generate.js';
import { coinArt } from './coin-art.generated.js';

describe('coin manifest', () => {
  it('SVG files contain no script, event handler or external reference', () => {
    for (const svg of Object.values(coinArt)) {
      expect(svg).toMatch(/^<svg /);
      expect(svg).not.toMatch(/<script|\son[a-z]+=|<foreignObject|xlink:href|href="http/i);
      expect(svg.replace(/\sid="__art\d+"|url\(#__art\d+\)/g, '')).not.toMatch(/\sid\s*=|url\(|href\s*=/i);
    }
  });

  it("strips only a clip the size of the whole picture, and refuses any id but a gradient's", () => {
    const clipped =
      '<svg width="24" height="24" viewBox="0 0 24 24" fill="none"><g clip-path="url(#c)"><path d="M0 0"/></g><defs><clipPath id="c"><rect width="24" height="24" fill="white"/></clipPath></defs></svg>';
    expect(withoutFullClip(clipped, 't.svg')).toBe(
      '<svg width="24" height="24" viewBox="0 0 24 24" fill="none">\n<path d="M0 0"/>\n</svg>',
    );
    expect(() =>
      withoutFullClip(clipped.replace('width="24" height="24" fill="white"', 'width="12" height="24" fill="white"'), 't.svg'),
    ).toThrow(/no id/);
    expect(() => withoutFullClip('<svg viewBox="0 0 24 24"><filter id="g"/><path filter="url(#g)"/></svg>', 'g.svg')).toThrow(/no id/);
    expect(() => withoutFullClip('<svg viewBox="0 0 24 24"><linearGradient id="g"/><path fill="url(#x)"/></svg>', 'g.svg')).toThrow(
      /no id/,
    );
  });

  // Catches: the Solana logo drawn twice on a page sharing one gradient id, so a hidden first copy leaves the second blank.
  it('gives every drawn copy of a gradient logo its own ids', () => {
    const html = renderToStaticMarkup(
      createElement('div', null, createElement(CoinArt, { asset: 'sol' }), createElement(CoinArt, { asset: 'SOL' })),
    );
    const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
    expect([...html.matchAll(/url\(#([^)]+)\)/g)].map((m) => m[1])).toEqual(ids);
  });
});
