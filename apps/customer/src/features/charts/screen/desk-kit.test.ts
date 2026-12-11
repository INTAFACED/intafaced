import { readdirSync, readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The chart workbench (/charts) on the desk's kit: what the look gate's kit check reads off the kit there (old token
// names, raw controls and type off the desk's scale), in the workbench and the watchlist and news panels it draws.
const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');
const css = (file: string) => read(file).replace(/\/\*[\s\S]*?\*\//g, '');

// The kit check's own list of old names (tooling/ci/look-gate/kit-set.mjs OLD_NAMES), read from it: no second list.
const kitSet = read('../../../../../../tooling/ci/look-gate/kit-set.mjs');
const OLD_NAMES = new RegExp(/const OLD_NAMES =\s*'([^']+)'/.exec(kitSet)![1]!, 'g');

const SHEETS = [
  '../../../shared/charts.css',
  './studies/studies.css',
  './drawings/drawings.css',
  './trading/chart-trading.css',
  '../../watchlists/watchlists.css',
];

const roomFiles = (dir: string): string[] =>
  readdirSync(new URL(dir, import.meta.url)).flatMap((name) => {
    const path = dir + name;
    if (statSync(new URL(path, import.meta.url)).isDirectory()) return roomFiles(path + '/');
    return name.endsWith('.tsx') && !name.includes('.test.') ? [path] : [];
  });
const FILES = [...roomFiles('./'), '../../watchlists/WatchlistPanel.tsx', '../../trade/news/NewsWidget.tsx'];

describe('the chart workbench draws on the desk kit only', () => {
  // Catches: the chart workbench slipping off the desk kit again (old tokens, off-role type sizes, raw controls); type checks and the look gate read no stylesheet text.
  it.each(SHEETS)('%s reads no old token name', (sheet) => {
    expect(css(sheet).match(OLD_NAMES) ?? []).toEqual([]);
  });

  // Catches: the chart workbench slipping off the desk kit again (old tokens, off-role type sizes, raw controls); type checks and the look gate read no stylesheet text.
  it.each(SHEETS)('%s sets every type size from the desk type roles', (sheet) => {
    const sizes = [...css(sheet).matchAll(/font(?:-size)?:\s*([^;]+);/g)].map((m) => m[1]!.trim());
    expect(sizes.filter((s) => /\d(?:px|rem|em)\b/.test(s.split('/')[0]!) && !/var\(--lit-type-/.test(s))).toEqual([]);
  });

  // Catches: the chart workbench slipping off the desk kit again (old tokens, off-role type sizes, raw controls); type checks and the look gate read no stylesheet text.
  it.each(FILES)('%s draws no raw button, input, select or text box', (file) => {
    expect(read(file).match(/<(?:button|input|select|textarea)\b/g) ?? []).toEqual([]);
  });

  // Catches: the chart workbench slipping off the desk kit again (old tokens, off-role type sizes, raw controls); type checks and the look gate read no stylesheet text.
  it("the workbench's bare keys keep their sheets' look, over the kit's unlayered reset", () => {
    expect(css('../../../shared/charts.css')).toMatch(
      /:where\(\.cw-page, \.cw-templates, \.cw-settings, \.st-dialog\) button \{[^}]*padding: revert-layer;[^}]*background: revert-layer;/,
    );
  });
});
