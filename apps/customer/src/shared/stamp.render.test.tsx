import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Stamp } from './Stamp';

describe('a stored time on a screen', () => {
  it('reads as a day and time, the exact value kept on dateTime', () => {
    const html = renderToStaticMarkup(<Stamp at="2025-10-14T11:29:00Z" />);
    expect(html).toContain('dateTime="2025-10-14T11:29:00Z"');
    expect(html).toMatch(/>14 Oct 2025, \d\d:\d\d</);
    expect(html).not.toContain('>2025-10-14T11:29:00Z<');
  });

  it('a calendar day reads as that day, not shifted by the zone', () => {
    expect(renderToStaticMarkup(<Stamp at="2026-12-01" />)).toContain('>1 Dec 2026<');
  });

  it('an unreadable time shows a dash, never the raw text', () => {
    expect(renderToStaticMarkup(<Stamp at="soon" />)).toContain('>—<');
  });
});
