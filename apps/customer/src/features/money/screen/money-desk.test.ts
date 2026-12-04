import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Money, Activity and Profit and loss on the desk's kit (issue 13340): their sheets take only the kit's roles.
const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');
const SHEETS = ['./volt.css', './wallet-looks.css', './money-desk.css', './harness/harness-tokens.css'];
const OLD = /--(?:color|font|spacing)-[\w-]+|--text-(?:14|15|18)\b|--if-(?!space-|dur-|ease|container-max)[\w-]+/;

describe('Money draws on the desk kit only', () => {
  it.each(SHEETS)('%s holds no old token name, raw colour or pixel size', (sheet) => {
    const css = read(sheet).replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css).not.toMatch(OLD);
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\brgba?\(/);
    expect(css.replace(/\b1px\b/g, '')).not.toMatch(/\d+px\b/);
  });

  it('loads the desk sheet and no longer the old one', () => {
    const screen = read('./index.tsx');
    expect(screen).toContain(`import './money-desk.css';`);
    expect(screen).not.toContain(`import './money.css';`);
  });

  it("puts Activity's filters on one toolbar row and P&L's date key on the fields' line", () => {
    const css = read('./money-desk.css');
    expect(css).toMatch(/\.money-filters \{\s*flex-wrap: nowrap;/);
    expect(css).toMatch(/\.money-tax-effect > button \{\s*align-self: flex-start;/);
    expect(css).toMatch(/\.money-range \{\s*align-items: flex-end;/);
    expect(read('./Activity.tsx')).toContain('className="lt-toolbar money-filters"');
    expect(read('./TaxEffects.tsx')).toContain('className="lt-stack money-tax-effect"');
    expect(read('./pnl/time-line.tsx')).toContain('className="lt-actions money-range"');
  });

  it('never caps a column of the Assets page, so Movers shows whole when scrolled to (J-portfolio-01 #7)', () => {
    const css = read('./money-desk.css').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css).not.toMatch(/lt-page-(?:grid|col)/);
  });
});
