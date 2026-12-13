import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Breadcrumbs } from './page.js';

const html = (el: React.ReactElement) => renderToStaticMarkup(el);

describe('Breadcrumbs', () => {
  it('wraps long labels in full and keeps the full text in title', () => {
    const long = 'A very long account name that would otherwise break the line';
    const o = html(<Breadcrumbs items={[{ label: long, href: '/a' }, { label: 'x' }]} />);
    expect(o).not.toContain('truncate');
    expect(o).toContain('max-w-[24ch] break-words');
    expect(o).toContain(`>${long}</a>`);
    expect(o).toContain(`title="${long}"`);
  });
});
