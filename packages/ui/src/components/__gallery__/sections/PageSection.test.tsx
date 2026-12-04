import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Breadcrumbs } from '../../page.js';
import { PageSection } from './PageSection.js';

describe('kit gallery Page section', () => {
  it('describes the breadcrumbs the way they draw: a long label wraps, it is not truncated', () => {
    const crumb = renderToStaticMarkup(<Breadcrumbs items={[{ label: 'A very long label (TEST)' }]} />);
    expect(crumb).toContain('break-words');
    expect(crumb).not.toContain('truncate');

    const out = renderToStaticMarkup(<PageSection />);
    expect(out).toContain('a long label wraps onto more lines');
    expect(out).not.toMatch(/truncat/i);
  });
});
