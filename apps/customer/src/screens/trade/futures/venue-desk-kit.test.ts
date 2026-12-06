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
const KIT = '../../../../../../packages/ui/src/lit/';
const SHEETS = ['../perps/chart.css', '../perps/blotter.css', '../perps/frame.css', '../perps/perps.css', '../perps/redesign/shell.css'];

describe('the venue perp and futures desks draw on the desk kit only (#14014)', () => {
  it.each(['./VenueFuturesDesk.tsx', './VenueProtect.tsx', '../perps/ChartSearch.tsx'])('%s holds no raw control', (file) => {
    expect(read(file)).not.toMatch(/<(?:button|input|select|textarea)\b/);
    expect(read(file)).not.toMatch(/<DateOrInput\b/);
  });

  it("the chart's market name is the kit's search field", () => {
    expect(read('../perps/ChartSearch.tsx')).toMatch(/<SearchField\s+className="chart-search-field"\s+inputClassName="chart-symbol"/);
  });

  it('the margin step names its amounts and modes with the kit Field and Radio', () => {
    const src = read('./VenueFuturesDesk.tsx');
    expect(src).toMatch(/<Field\s+label=\{t\('Market margin amount'/);
    expect(src).toMatch(/<Field\s+label=\{t\('Leverage x'\)\}/);
    expect(src).toMatch(/<Radio name=\{`mode-\$\{market\.symbol\}`\}/);
    expect(read('./VenueProtect.tsx')).toMatch(/<Field label=\{label\} aria-label=\{label\} inputMode="decimal"/);
  });

  it.each(SHEETS)('%s reads no old radius name', (sheet) => {
    expect(css(sheet)).not.toMatch(/var\(--if-r-/);
  });

  it("the desk's panes and small keys take their corners from the kit's roles", () => {
    expect(rule(css('../perps/perps.css'), '.pd-panel')).toContain('border-radius: var(--lit-radius-pane);');
    expect(rule(css('../perps/blotter.css'), ".pd-blotter td[data-cell='status'] > bdi")).toContain(
      'border-radius: var(--lit-radius-chip);',
    );
    expect(rule(css('../perps/chart.css'), ".chart-header .chart-search-field [data-part='box'] .chart-symbol")).toContain(
      'border-radius: var(--lit-radius-chip);',
    );
  });

  it("the desk's titles, small heads, candle readout and empty words are the kit's type roles", () => {
    const shell = css('../perps/redesign/shell.css');
    expect(rule(shell, ':where(.rd) .account-head h2')).toContain('font-size: var(--lit-type-title-size);');
    expect(rule(shell, ':where(.rd) .widget-title')).toContain('font-size: var(--lit-type-title-size);');
    expect(rule(shell, ':where(.rd) .overview-title')).toContain('font-size: var(--lit-type-micro-size);');
    expect(rule(shell, ':where(.rd) .ohlc')).toContain('font-size: var(--lit-type-micro-size);');
    expect(rule(css('../perps/blotter.css'), '.pd-empty-text')).toContain('font-size: var(--lit-type-body-size);');
  });

  it("the chart's market name keeps the redesign's 13px bold inside the kit's field", () => {
    const key = rule(css('../perps/chart.css'), ".chart-header .chart-search-field [data-part='box'] .chart-symbol");
    expect(key).toContain('font-size: var(--lit-type-body-size);');
    expect(key).toContain('font-weight: 700;');
  });

  it("the kit's field box takes its corner from --lit-radius-control, never the old radius names", () => {
    expect(rule(css(`${KIT}components/components.css`), '.lit-field-control input')).toContain('border-radius: var(--lit-radius-control);');
  });

  it("the kit names the redesign's 2px pane and 4px key corners as roles", () => {
    const lit = read(`${KIT}lit.css`);
    expect(lit).toContain('--lit-radius-pane: 2px;');
    expect(lit).toContain('--lit-radius-chip: 4px;');
  });

  it("the kit's chart mark, pressed on a chart, is marked as a kit part", () => {
    expect(read(`${KIT}components/b2-controls.tsx`)).toMatch(/data-mark=\{kind\}\s+data-slot="chart-mark"/);
  });
});
