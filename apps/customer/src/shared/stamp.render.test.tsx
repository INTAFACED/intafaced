import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Stamp } from './Stamp';

describe('a stored time on a screen', () => {
  // Catches: Stamp printing `at` as sent (the raw-code-shown class) or losing the exact value on dateTime; both are
  // strings, so types and lint pass either way.
  it('reads as a day and time, the exact value kept on dateTime', () => {
    const html = renderToStaticMarkup(<Stamp at="2025-10-14T11:29:00Z" />);
    expect(html).toContain('dateTime="2025-10-14T11:29:00Z"');
    expect(html).toMatch(/>14 Oct 2025, \d\d:\d\d</);
    expect(html).not.toContain('>2025-10-14T11:29:00Z<');
  });

  // Catches: a date-only value parsed as UTC midnight and shown in a zone west of UTC as the day before.
  it('a calendar day reads as that day, not shifted by the zone', () => {
    expect(renderToStaticMarkup(<Stamp at="2026-12-01" />)).toContain('>1 Dec 2026<');
  });

  // Catches: a fallback that shows the unparseable raw text (or "Invalid Date") instead of a dash.
  it('an unreadable time shows a dash, never the raw text', () => {
    expect(renderToStaticMarkup(<Stamp at="soon" />)).toContain('>—<');
  });
});
