import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Comments go first, so a brace inside one can't split a rule.
const css = readFileSync(fileURLToPath(new URL('./templates.css', import.meta.url)), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

// A modal sheet is drawn in the top layer but inherits from the element that holds it. The position close review is
// opened from a dense table's cell, which sets white-space: nowrap, and its note ran 570px wide in a 330px sheet on a
// phone. The sheet and the dialog set their own wrapping, so no holder's no-wrap reaches their lines.
describe('a sheet or dialog opened from a no-wrap place', () => {
  it('wraps its own lines', () => {
    const rules = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].map(([, selector, body]) => ({
      selectors: selector!.split(',').map((s) => s.trim()),
      body: body!,
    }));
    for (const part of ['.lt-sheet', '.lt-dialog']) {
      expect(rules.some(({ selectors, body }) => selectors.includes(part) && /white-space\s*:\s*normal/.test(body))).toBe(true);
    }
  });
});
