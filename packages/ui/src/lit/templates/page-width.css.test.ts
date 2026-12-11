import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');
const templates = read('./templates.css');
const components = read('../components/components.css');
const volt = read('../../../../../apps/customer/src/app/volt.css');

/** Every rule as its selector (comments dropped) and body. Nested at-rules give their inner rules. */
function rules(css: string) {
  return [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({
    selector: selector!.replace(/^[\s\S]*;/, '').trim(),
    body: body!,
  }));
}
const bodyOf = (css: string, selector: string) =>
  rules(css)
    .filter((r) => r.selector === selector)
    .map((r) => r.body);

// The reading and form pages (help, fees, status, support, buy and the like) sat in a 45rem or 40rem column at the
// start of a frame twice as wide, so the right half of the page was empty on a computer.
describe('reading and form pages', () => {
  it('take the page width and gutter PageGrid takes', () => {
    expect(bodyOf(components, '.lt-page').join('')).toMatch(/max-inline-size:\s*var\(--lt-page-max\)/);
    expect(bodyOf(components, '.lt-page').join('')).toMatch(/padding-inline:\s*var\(--lt-page-gutter\)/);
    const frame = rules(volt).find(
      (r) => r.selector.includes("[data-template='reading']") && r.selector.includes("[data-template='flow']"),
    );
    expect(frame?.body).toMatch(/max-inline-size:\s*var\(--lt-page-max\)/);
    expect(frame?.body).toMatch(/padding-inline:\s*var\(--lt-page-gutter\)/);
  });

  it('never hold the article or the form column to a fixed width beside an empty one', () => {
    for (const selector of ['.lt-grid-reading-toc', ".lt-grid-reading-toc:not(:has(> [data-region='toc']))", '.lt-grid-flow']) {
      const bodies = bodyOf(templates, selector);
      expect(bodies.length, selector).toBeGreaterThan(0);
      for (const body of bodies) expect(body, selector).not.toMatch(/minmax\(0,\s*4[05]rem\)/);
    }
  });
});
