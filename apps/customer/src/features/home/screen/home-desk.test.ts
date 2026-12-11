import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');

describe('Simple Home keeps the desk only', () => {
  it('draws the desk unconditionally, with no `?look=` switch', () => {
    const screen = read('./index.tsx');
    expect(screen).not.toMatch(/look-variant|useLookVariant|data-home-look/);
    expect(screen).toContain(`<PageGrid layout="split" className="hm-desk">`);
    expect(screen).toContain(`import './home-desk.css';`);
  });

  it('styles only the desk', () => {
    const css = read('./home-desk.css');
    expect(css).not.toMatch(/data-home-look|look=/);
    expect(css).toContain('.hm .lt-page-grid.hm-desk {');
  });

  it('aligns desk panels to their content and keeps the chart height capped', () => {
    const css = read('./home-desk.css');
    expect(css).not.toMatch(/align-items:\s*stretch/);
    expect(css).not.toMatch(/flex:\s*1\b/);
    expect(css).toMatch(/\.hm-chart\s*\{\s*block-size:\s*clamp\(/);
  });

  it('balances the columns: the centre holds the markets, the open positions and orders and the recent activity', () => {
    const screen = read('./index.tsx');
    const centre = screen.slice(screen.indexOf('<div className="hm-centre"'), screen.indexOf('<PageColumn className="hm-side"'));
    expect(centre).toContain('marketsPanel');
    expect(centre).toContain('<OpenPositions');
    expect(centre).toContain('<RecentActivity');
    const css = read('./home-desk.css');
    expect(css).not.toMatch(/--if-(?!space-|dur-|ease)/);
  });

  // Catches: a Spendable now part's reading or unread words styled into the amount's end column, where they squeeze its
  // name to nothing and draw over it (INTAFACED/intafaced#15025); types, lint and the jsdom render tests do no layout, so none see it.
  it("puts a Spendable now part's reading or unread words on their own line, never in the amount's column (#15025)", () => {
    const css = read('./home-desk.css');
    const rules = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^}]*)\}/g)].map(([, selector = '', body = '']) => ({
      selector: selector.trim(),
      body,
    }));
    const state = rules.filter((r) => r.selector.includes('[data-spendable]') && r.selector.includes('[data-part-name] + .lt-hint'));
    expect(state.length).toBeGreaterThan(0);
    for (const r of state) expect(r.body).not.toMatch(/justify-self:\s*end/);
    expect(state.some((r) => /grid-column:\s*1\s*\/\s*-1/.test(r.body))).toBe(true);
  });
});
