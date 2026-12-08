import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Issue 14306: the app's bar and the Home and More panels still drew the pre-redesign frame. The bar is the desk's (on
// the page, no line, the desk's tabs and round account key) and the panels are the desk's tiles, with no edge of their own.
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const rule = (css: string, selector: string) => {
  const at = css.indexOf(`${selector} {`);
  expect(at, selector).toBeGreaterThanOrEqual(0);
  return css.slice(at, css.indexOf('}', at));
};

describe("the app's top bar is the desk's (#14306)", () => {
  const css = read('./shell.css');
  it('sits on the page with no line under it', () => {
    const bar = rule(css, ':root :is(.tb, .public-header)');
    expect(bar).toContain('background: var(--lit-page);');
    expect(bar).toContain('border-block-end: 1px solid transparent;');
  });
  it("draws the open door as the desk's raised layout tab", () => {
    expect(rule(css, ":root .tb-tab[aria-current='page']")).toContain(
      'background: color-mix(in srgb, var(--lit-solid-bg-raised) 68%, var(--lit-solid-bg));',
    );
  });
  it("draws the account as the desk's round key", () => {
    const account = rule(css, ':root .tb .tb-account > .tb-icon-button');
    expect(account).toContain('border-radius: 50%;');
    expect(account).toContain('background: color-mix(in srgb, var(--lit-text-1) 89%, var(--lit-solid-bg-raised));');
  });
});

describe("Home's and More's panels are the desk's tiles (#14306)", () => {
  it('have no hairline edge of their own', () => {
    const home = rule(read('../features/home/screen/home-desk.css'), '.hm .lt-page-grid.hm-desk .hm-rail-sec');
    expect(home).toContain('border: 1px solid transparent;');
    const more = rule(read('../features/more/screen/more-hub.css'), '.lt-region .more-hub section.more-panel');
    expect(more).toContain('border: 1px solid transparent;');
  });
});

describe("Home, Activity, Notifications and More keep the desk's frame (#14306)", () => {
  const volt = read('./volt.css');
  it("take the page's whole width and the tile board's edge, not a reading column centred in the screen", () => {
    const room = rule(volt, ":root .if-app > main[data-panels='tiles'] .lt-room:not(.lt-room .lt-room, :has(.lt-page))");
    expect(room).toContain('max-inline-size: var(--lt-page-max);');
    expect(room).toContain('padding-inline: var(--lt-tiles-gutter);');
    expect(rule(volt, ":root .if-app > main[data-panels='tiles'] .lt-page")).toContain('padding-inline: var(--lt-tiles-gutter);');
  });
});
