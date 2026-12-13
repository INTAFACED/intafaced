import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const customer = join(here, '..');
const kit = join(here, '../../../../packages/ui/src/lit');

function sheets(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sheets(path);
    return entry.name.endsWith('.css') ? [path] : [];
  });
}

const withoutComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');

describe('the root text size is 16px, so a rem is what the drawings mean', () => {
  // Catches: the page root shrunk to 14px (issue 15594), so every rem drew an eighth smaller than the drawings meant.
  it("leaves the page root at the browser's 16px", () => {
    const root = /:root\s*\{([^}]*)\}/.exec(withoutComments(readFileSync(join(here, 'styles.css'), 'utf8')))?.[1] ?? '';
    expect(/font-size:\s*([^;]+);/.exec(root)?.[1]).toBe('100%');
  });

  // Catches: a rem written for the old 14px root, such as 0.7857rem drawing 12.5712px where 11px was meant.
  it('writes no rem that lands off an eighth of a pixel at 16px (a hairline under 1px may be finer)', () => {
    const off = [customer, kit].flatMap((dir) =>
      sheets(dir).flatMap((path) =>
        [...withoutComments(readFileSync(path, 'utf8')).matchAll(/(?<![\w.$-])(-?\d*\.?\d+)rem\b/g)]
          .map((m) => ({ value: m[0], px: Number(m[1]) * 16 }))
          .filter(({ px }) => Math.abs(px) >= 1 && Math.abs(px * 8 - Math.round(px * 8)) > 1e-6)
          .map(({ value, px }) => `${relative(customer, path)}: ${value} (${px}px)`),
      ),
    );
    expect(off).toEqual([]);
  });
});
