import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The venue perp and futures desks on the desk's kit (issue 14014): what the look gate's kit check found off the kit on
// `venue /trade/futures`, `venue new-tester /trade/futures` and `venue /trade/perps`.
const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');
const css = (file: string) => read(file).replace(/\/\*[\s\S]*?\*\//g, '');
const rule = (sheet: string, selector: string) => {
  const at = sheet.indexOf(`\n${selector} {`);
  expect(at, selector).toBeGreaterThan(-1);
  return sheet.slice(at, sheet.indexOf('}', at));
};
const KIT = '../../../../../../../packages/ui/src/lit/';

describe('the venue perp and futures desks draw on the desk kit only (#14014)', () => {
  it.each(['./VenueFuturesDesk.tsx', './VenueProtect.tsx'])('%s holds no raw control', (file) => {
    expect(read(file)).not.toMatch(/<(?:button|input|select|textarea)\b/);
    expect(read(file)).not.toMatch(/<DateOrInput\b/);
  });

  it('the margin step names its amounts and modes with the kit Field and Radio', () => {
    const src = read('./VenueFuturesDesk.tsx');
    expect(src).toMatch(/<Field\s+label=\{t\('Market margin amount'/);
    expect(src).toMatch(/<Field\s+label=\{t\('Leverage x'\)\}/);
    expect(src).toMatch(/<Radio name=\{`mode-\$\{market\.symbol\}`\}/);
    expect(read('./VenueProtect.tsx')).toMatch(/<Field label=\{label\} aria-label=\{label\} inputMode="decimal"/);
  });

  it("the kit's field box takes its corner from --lit-radius-control, never the old radius names", () => {
    expect(rule(css(`${KIT}components/components.css`), '.lit-field-control input')).toContain('border-radius: var(--lit-radius-control);');
  });
});
