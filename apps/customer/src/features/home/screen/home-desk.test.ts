import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { orderedPanels } from './tiles';

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');

describe('Home keeps its panels to their content, its columns balanced and Spendable now readable, on the styles the drawn Home uses in place of the old desk sheet (project-state decision PR #4839)', () => {
  it('aligns desk panels to their content and keeps the chart height capped', () => {
    const css = read('./command.css');
    expect(css).not.toMatch(/align-items:\s*stretch/);
    expect(css).not.toMatch(/flex:\s*1\b/);
    const kit = read('../../../../../../packages/ui/src/app/components/parts.css');
    expect(kit).toMatch(/\n\.app-chart\s*\{[^}]*block-size:\s*var\(--app-chart-h\)/);
    const tokens = read('../../../../../../packages/ui/src/app/app.css');
    expect([...tokens.matchAll(/--app-chart-h:\s*([^;]+);/g)].map((m) => m[1])).toEqual([expect.stringMatching(/^\d+px$/)]);
  });

  it('each column stacks by itself: the balance then Positions, beside the actions, markets and Recent activity (#15317)', () => {
    const screen = read('./index.tsx');
    const main = screen.slice(screen.indexOf('<Col span={8} stack="col">'));
    expect(main.slice(0, main.indexOf('</Col>'))).toMatch(/\{hero\}[\s\S]*<OpenPositions/);
    const side = main.slice(main.indexOf('<Col span={4} stack="col">'));
    expect(side).toContain('{actions}');
    expect(orderedPanels(null)).toEqual(['work', 'markets', 'activity']);
    expect(side).toMatch(/first\}\s+\{second\}\s+\{third\}\s+<\/Col>/);
    const css = read('./command.css');
    expect(css).not.toMatch(/--if-(?!space-|dur-|ease)/);
  });

  it("puts a Spendable now part's reading or unread words on their own line, never in the amount's column (#15025)", () => {
    const css = read('./command.css');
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
