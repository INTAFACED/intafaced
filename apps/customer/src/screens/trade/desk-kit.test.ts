import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The trading desks and the front door on the desk's kit (issue 13995): what the look gate found off the kit on the
// options, OTC, execution, margin and convert rooms, the venue spot desk, a blocked room's note and the landing page.
const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');
const css = (file: string) => read(file).replace(/\/\*[\s\S]*?\*\//g, '');

const ROOMS = ['./options/', './otc/', './execution/', './margin/', './rooms/'];
const roomFiles = ROOMS.flatMap((dir) =>
  readdirSync(new URL(dir, import.meta.url))
    .filter((f) => f.endsWith('.tsx') && !f.includes('.test.'))
    .map((f) => dir + f),
);

// The older Tailwind names: a type size, weight or face, and the colours that read the old tokens (`--color-*`).
const OLD_CLASS =
  /(?:^|[\s"'`])(?:text-(?:2xs|xs|sm|base|md|lg|xl|[2-9]xl|fg(?:-[23])?|warn|accent-text|muted)|font-(?:medium|semibold|bold|mono)|bg-(?:panel|field|lime)|border-line|rounded-(?:sm|md|pill))(?=$|[\s"'`])/;

describe('the trading desks draw on the desk kit only (#13995)', () => {
  it.each(roomFiles)('%s sets type, colour and panels with kit parts, not the older classes', (file) => {
    const classes = [...read(file).matchAll(/className="([^"]*)"/g)].map((m) => m[1]);
    expect(classes.filter((c) => OLD_CLASS.test(` ${c} `))).toEqual([]);
    expect(read(file)).not.toMatch(/var\(--if-(?:lime|line-stronger|fg|panel)\)/);
  });

  it('the iceberg form names its Lead trade switch with the kit Switch, not a raw checkbox', () => {
    const src = read('./execution/IcebergTab.tsx');
    expect(src).not.toMatch(/<input\b/);
    expect(src).toMatch(/<Switch\b[^>]*label=\{t\('Lead trade'\)\}/);
  });

  it("the venue spot desk's chart market is the kit's select field", () => {
    const src = read('./desk/VenueSpotDesk.tsx');
    expect(src).not.toMatch(/<select\b/);
    expect(src).toMatch(/<SelectField\s+label=\{f\('Chart market'\)\}/);
  });

  it("a blocked room's note takes the kit's control radius", () => {
    expect(css('../../app/shell.css')).toMatch(/\.room-blocker \{[^}]*border-radius: var\(--lit-radius-control\);/);
  });

  it("the landing page's text sizes are the desk's type roles", () => {
    const sizes = [...css('../../features/public/landing.css').matchAll(/font-size:\s*([^;]+);/g)].map((m) => m[1]!.trim());
    expect(sizes.filter((s) => !/^var\(--lit-type-[a-z]+-size\)$/.test(s) && !s.startsWith('clamp('))).toEqual([]);
  });

  it("the kit's fields take their corners from --lit-radius-control, never the old radius names", () => {
    for (const sheet of ['components/components.css', 'templates/templates.css']) {
      const text = css(`../../../../../packages/ui/src/lit/${sheet}`);
      expect(text).not.toContain('var(--if-r-2xs)');
    }
    const components = css('../../../../../packages/ui/src/lit/components/components.css');
    expect(components).toMatch(/\.lit-field-control input \{[^}]*border-radius: var\(--lit-radius-control\);/);
  });

  it("the kit's disclosure head is a kit control (convert's questions)", () => {
    const src = read('../../../../../packages/ui/src/lit/components/b2-basics.tsx');
    expect(src).toMatch(/<h3 className="lt-disclosure-head">\s*<button\s+type="button"\s+className="lt-disclosure-toggle"/);
  });
});
