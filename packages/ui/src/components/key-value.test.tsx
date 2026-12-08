import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { KeyValue } from './key-value.js';

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const text = (out: string) => out.replace(/<[^>]+>/g, '');

describe('KeyValue null handling', () => {
  const out = html(<KeyValue items={[{ label: 'Venue', value: null }]} />);
  it('draws the dash with an sr-only unknown, never 0', () => {
    expect(out).toContain('>—<');
    expect(out).toContain('<span class="sr-only">unknown</span>');
    expect(out).toContain('data-unknown="true"');
    expect(text(out)).not.toMatch(/\b0\b/);
  });
});

describe('KeyValue asOf', () => {
  it('draws a time element with dateTime', () => {
    const out = html(
      <KeyValue
        items={[{ label: 'Rate', value: '1.0', asOf: '2026-10-17T14:03:07Z' }]}
        timeZone="UTC"
        locale="en-GB"
        now={Date.UTC(2026, 9, 17, 14, 5, 0)}
      />,
    );
    expect(out).toContain('<time dateTime="2026-10-17T14:03:07.000Z">14:03:07</time>');
    expect(text(out)).toContain('as of 14:03:07');
  });
  it('draws nothing for an unusable asOf', () => {
    expect(html(<KeyValue items={[{ label: 'Rate', value: '1.0', asOf: 'nope' }]} />)).not.toContain('<time');
  });
});
