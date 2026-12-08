// No product code reads a colour from the page root: a chart inside a part of the page with its own palette
// (data-palette, the new perp desk's Lime A) would draw the root's colours (intafaced issue 11370). Colours are read
// from the box a chart draws in, through boxColours.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const src = join(dirname(fileURLToPath(import.meta.url)), '..');
const ROOT_READ = /getComputedStyle\(\s*document\.documentElement\s*\)/;

function productFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'vendor' ? [] : productFiles(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe('colours are read from the box, never the page root', () => {
  it('has no product file that reads getComputedStyle(document.documentElement): use boxColours(box) from shared/box-colours', () => {
    const readers = productFiles(src)
      .filter((path) => ROOT_READ.test(readFileSync(path, 'utf8')))
      .map((path) => relative(src, path));
    expect(readers).toEqual([]);
  });
});
