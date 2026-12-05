import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { TileRow } from './page-grid';

describe('a row of market tiles that swipes sideways on a phone', () => {
  it('is a named region a keyboard can reach and scroll, so it is announced as more than what shows', () => {
    const html = renderToStaticMarkup(
      <TileRow min="card" label="What's moving">
        <a href="/a">A</a>
      </TileRow>,
    );
    expect(html).toMatch(/^<div[^>]* role="region"/);
    expect(html).toContain('aria-label="What&#x27;s moving"');
    expect(html).toContain('tabindex="0"');
  });
  it('stays a plain row when it has no name (a loading skeleton) or does not swipe', () => {
    expect(renderToStaticMarkup(<TileRow min="card" aria-hidden="true" />)).not.toContain('role=');
    expect(renderToStaticMarkup(<TileRow min="narrow" label="Stats" />)).not.toContain('role=');
  });
});
