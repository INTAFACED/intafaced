import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const css = readFileSync(fileURLToPath(new URL('./templates.css', import.meta.url)), 'utf8');

describe("the settings room's sections slot", () => {
  it('never sets the margin of a dialog it holds', () => {
    const rules = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)]
      .map(([, selector, body]) => ({ selector: selector!.replace(/\/\*[\s\S]*?\*\//g, '').trim(), body: body! }))
      .filter(({ selector, body }) => selector.includes("[data-region='sections']") && /(^|[\s;])margin\s*:/.test(body));
    expect(rules.length).toBeGreaterThan(0);
    for (const { selector } of rules) expect(selector).not.toMatch(/>\s*\*\s*$/);
    expect(rules.some(({ selector }) => selector.endsWith('> :not(dialog)'))).toBe(true);
  });
});
