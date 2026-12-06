// The desk's frame takes its small corners and its own type steps from the kit's roles (#13976): the look gate's kit
// check reads `/trade/perps` and `/trade/futures` as off the kit for a 2px panel corner, a 4px key corner and 10.5, 11.5,
// 15 and 21px type, the redesign's measured values the kit had no role for. The kit now names them, and the desk reads
// them there, so a value changed in the kit changes on the desk.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const desk = (file: string) => readFileSync(join(process.cwd(), 'src/screens/trade/perps', file), 'utf8');
const kit = readFileSync(join(process.cwd(), '../../packages/ui/src/lit/lit.css'), 'utf8');
/** The block of one top-level rule, by its selector as written at the start of a line. */
const rule = (css: string, selector: string) => {
  const at = `\n${css}`.indexOf(`\n${selector} {`);
  expect(at, `${selector} is in the desk's stylesheet`).toBeGreaterThanOrEqual(0);
  return css.slice(at, css.indexOf('}', at));
};
/** The value one role takes in the look, as the kit writes it. */
const role = (name: string) => {
  const look = kit.slice(kit.indexOf('/* Volt, dark: the look. */'));
  return look.match(new RegExp(`\\n\\s*${name}: ([^;]+);`))?.[1];
};

describe("the desk's frame on the kit's scale (#13976)", () => {
  it("the kit names the redesign's 2px and 4px corners and its 21, 10.5, 11.5 and 15px type", () => {
    expect([role('--lit-radius-mark'), role('--lit-radius-chip')]).toEqual(['0.142857143rem', '4px']);
    expect(['pane', 'caption', 'readout', 'notice'].map((r) => role(`--lit-type-${r}-size`))).toEqual([
      '1.5rem',
      '0.75rem',
      '0.821428571rem',
      '1.071428571rem',
    ]);
  });

  it("panels, colour chips and the desk's small keys take the kit's corners", () => {
    expect(rule(desk('perps.css'), '.pd-panel')).toContain('border-radius: var(--lit-radius-mark);');
    expect(rule(desk('redesign/shell.css'), ':where(.rd) .color-chip')).toContain('border-radius: var(--lit-radius-mark);');
    expect(rule(desk('chart.css'), '.chart-header .chart-symbol')).toContain('border-radius: var(--lit-radius-chip);');
    for (const file of ['chart.css', 'frame.css', 'blotter.css', 'redesign/shell.css', 'perps.css'])
      expect(desk(file), `${file} reads the older 4px corner`).not.toContain('--if-r-xs');
  });

  it("panel titles, the overview's capitals, the chart's readout and an empty list's words take the kit's type", () => {
    const shell = desk('redesign/shell.css');
    expect(rule(shell, ':where(.rd) .widget-title')).toContain('font-size: var(--lit-type-pane-size);');
    expect(rule(shell, ':where(.rd) .account-head h2')).toContain('font-size: var(--lit-type-pane-size);');
    expect(rule(shell, ':where(.rd) .overview-title')).toContain('font-size: var(--lit-type-caption-size);');
    expect(rule(shell, ':where(.rd) .ohlc')).toContain('font-size: var(--lit-type-readout-size);');
    expect(rule(desk('blotter.css'), '.pd-empty-text')).toContain('font-size: var(--lit-type-notice-size);');
  });
});
