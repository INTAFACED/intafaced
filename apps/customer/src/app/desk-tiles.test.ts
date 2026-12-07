import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { drawsDeskTiles } from './Shell';

// Issue 14306: Home, Activity, Notifications and More still drew the pre-redesign frame. Their panels are the desk's
// flat tiles (the kit's tile mode on main), and the app's bar is the desk's: on the page, no line, the desk's tabs.
describe('the rooms that draw the desk tiles (#14306)', () => {
  it('are Home, Activity, Notifications and More, with their own pages and queries', () => {
    for (const path of ['/home', '/money/activity', '/money/activity?kind=trades', '/notifications', '/notifications/alerts', '/more'])
      expect(drawsDeskTiles(path), path).toBe(true);
  });
  it('are no other room', () => {
    for (const path of ['/money', '/homes', '/more-things', '/trade/futures', '/verification', '/settings'])
      expect(drawsDeskTiles(path), path).toBe(false);
  });
});

describe("the app's top bar is the desk's (#14306)", () => {
  const css = readFileSync(new URL('./shell.css', import.meta.url), 'utf8');
  const rule = (selector: string) => {
    const at = css.indexOf(`${selector} {`);
    expect(at, selector).toBeGreaterThanOrEqual(0);
    return css.slice(at, css.indexOf('}', at));
  };
  it('sits on the page with no line under it', () => {
    const bar = rule(':root :is(.tb, .public-header)');
    expect(bar).toContain('background: var(--lit-page);');
    expect(bar).toContain('border-block-end: 1px solid transparent;');
  });
  it("draws the open door as the desk's raised layout tab", () => {
    expect(rule(":root .tb-tab[aria-current='page']")).toContain(
      'background: color-mix(in srgb, var(--lit-solid-bg-raised) 68%, var(--lit-solid-bg));',
    );
  });
  it("draws the account as the desk's round key", () => {
    const account = rule(':root .tb .tb-account > .tb-icon-button');
    expect(account).toContain('border-radius: 50%;');
    expect(account).toContain('background: color-mix(in srgb, var(--lit-text-1) 89%, var(--lit-solid-bg-raised));');
  });
});
