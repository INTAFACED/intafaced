import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));

const ROLE = /^(var\(--lit-type-[a-z]+-size\)|inherit|0)$/;

function sizesOutsideRoles(css: string): string[] {
  const out: string[] = [];
  css.split('\n').forEach((line, i) => {
    for (const m of line.matchAll(/(?:^|[;{\s])font-size\s*:\s*([^;}]+)/g)) {
      const value = m[1]!.replace(/\s*!important\s*$/, '').trim();
      if (!ROLE.test(value)) out.push(`${i + 1}: ${value}`);
    }
    for (const m of line.matchAll(/(?:^|[;{\s])font\s*:\s*([^;}]+)/g)) {
      if (m[1]!.trim() !== 'inherit') out.push(`${i + 1}: font: ${m[1]!.trim()}`);
    }
  });
  return out;
}

function deskSheets(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return deskSheets(path);
    return name.endsWith('.css') ? [path] : [];
  });
}

describe('the desk’s type roles (issue 14360)', () => {
  // Catches: a desk font size outside the kit's type roles; CSS is not type-checked.
  it('every font size in the desk’s styles is a kit type role', () => {
    const sheets = deskSheets(here);
    expect(sheets.length).toBeGreaterThan(10);
    const found = sheets.flatMap((path) => sizesOutsideRoles(readFileSync(path, 'utf8')).map((at) => `${relative(here, path)}:${at}`));
    expect(found, 'write var(--lit-type-<role>-size), never a size of the desk’s own').toEqual([]);
  });
});
