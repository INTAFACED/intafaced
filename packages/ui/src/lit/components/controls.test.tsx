import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Stat } from './controls.js';

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
// The menu's own look sits in the kit parts' sheet beside its component.

describe('the headline figure', () => {
  it('says how fresh it is, in words, with its as-of time', () => {
    const at = Date.parse('2026-11-22T10:00:00Z');
    const live = html(<Stat label="Margin posted" value="10.0000 USDT" asOf={at} now={at + 1000} staleAfterMs={30_000} />);
    expect(live).toContain('role="group"');
    expect(live).toContain('Live');
    expect(live).toContain('dateTime="2026-11-22T10:00:00.000Z"');
    expect(html(<Stat label="Margin posted" value="1" asOf={at} now={at + 60_000} staleAfterMs={30_000} />)).toContain('Stale');
    expect(html(<Stat label="Margin posted" value={null} refused />)).toContain('Refused');
  });

  it('an unknown value is the dash, never 0', () => {
    const out = html(<Stat label="Margin calls" value={null} />);
    expect(out).toContain('—');
    expect(out).not.toContain('>0<');
  });
});
