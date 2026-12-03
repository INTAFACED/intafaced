import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// The customer shells own the one `<main>` landmark of a page. A room inside them that draws a second one breaks the
// landmark for screen readers and makes `locator('main')` match two elements, which failed J-home-ia-02 #1 on
// /trade/bots whenever the room had drawn before the check ran (#8228).
const src = join(dirname(fileURLToPath(import.meta.url)), '..');
const SHELLS = new Set(['app/Shell.tsx', 'app/Web3Shell.tsx', 'features/public/PublicRoutes.tsx']);

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'harness' || entry.name === '__gallery__' ? [] : sources(path);
    return entry.name.endsWith('.tsx') && !entry.name.endsWith('.test.tsx') ? [path] : [];
  });
}

describe('one main landmark per customer page', () => {
  const files = sources(src).map((path) => ({ file: relative(src, path), text: readFileSync(path, 'utf8') }));

  it('rooms draw no <main> of their own; only the shells do', () => {
    const extra = files.filter(({ file, text }) => !SHELLS.has(file) && /(^|[^`])<main[\s>]/m.test(text)).map(({ file }) => file);
    expect(extra).toEqual([]);
  });
});
