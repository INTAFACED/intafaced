import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const css = readFileSync(fileURLToPath(new URL('./templates.css', import.meta.url)), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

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
