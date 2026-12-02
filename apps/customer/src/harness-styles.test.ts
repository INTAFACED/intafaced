import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// A room's harness page (a `harness/index.html` that marks its root data-look="lit") draws the room with the app's own
// sheets: its entry loads app/lit-look-styles, the kit's sheets in the app's order, as main.tsx does. Without them the
// room draws unstyled and the harness's size and layout checks measure nothing real.
const root = fileURLToPath(new URL('.', import.meta.url));

function harnessPages(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...harnessPages(path));
    else if (entry.name === 'index.html' && dir.endsWith('/harness')) found.push(path);
  }
  return found;
}

function withoutKitSheets(): string[] {
  const missing: string[] = [];
  for (const page of harnessPages(root)) {
    const html = readFileSync(page, 'utf8');
    if (!/data-look="lit"/.test(html)) continue;
    const entry = /<script[^>]*type="module"[^>]*src="\.\/([^"]+)"/.exec(html)?.[1];
    const source = entry ? readFileSync(join(dirname(page), entry), 'utf8') : '';
    if (!/import '(\.\.\/)+app\/lit-look-styles';/.test(source)) missing.push(relative(root, page));
  }
  return missing.sort();
}

describe('room harness pages', () => {
  it('finds the harness pages', () => {
    expect(harnessPages(root).length).toBeGreaterThan(0);
  });
  it('load the kit sheets (app/lit-look-styles) on every page that draws the lit look', () => {
    expect(withoutKitSheets()).toEqual([]);
  });
});
