import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Layout c, the desk, is Simple Home's only layout on every build, so `?look=a` and `?look=b` draw it too, and nothing of layouts a and b is left.
const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');

describe('Simple Home keeps the desk only', () => {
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
});
