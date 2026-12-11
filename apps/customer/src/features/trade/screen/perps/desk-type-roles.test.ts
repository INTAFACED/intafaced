// The desk's one type scale (issue 14360): every font size in the desk's styles is one of the kit's type roles, never a
// size of its own, so a fix to one selector can't leave its sibling a step smaller, and a change to a role's size reaches
// every text that takes it.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));

/** A font size the desk may write: a kit type role, `inherit`, or 0 (a box whose words are hidden). */
const ROLE = /^(var\(--lit-type-[a-z]+-size\)|inherit|0)$/;

/** Each font size in a style sheet that is not a role, as `line: value`. */
function sizesOutsideRoles(css: string): string[] {
  const out: string[] = [];
  css.split('\n').forEach((line, i) => {
    for (const m of line.matchAll(/(?:^|[;{\s])font-size\s*:\s*([^;}]+)/g)) {
      const value = m[1]!.replace(/\s*!important\s*$/, '').trim();
      if (!ROLE.test(value)) out.push(`${i + 1}: ${value}`);
    }
    // The shorthand carries a size too; only `font: inherit` keeps to the roles.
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

  // Catches: a desk font size outside the kit's type roles; CSS is not type-checked.
  it('refuses a planted 12px, a rem size and a size in the shorthand, and passes the roles', () => {
    expect(sizesOutsideRoles('.a { font-size: 12px; }')).toEqual(['1: 12px']);
    expect(sizesOutsideRoles('.a {\n  color: red;\n  font-size: 0.857142857rem;\n}')).toEqual(['3: 0.857142857rem']);
    expect(sizesOutsideRoles('.a { font: 600 12px/16px sans-serif; }')).toEqual(['1: font: 600 12px/16px sans-serif']);
    expect(sizesOutsideRoles('.a { font-size: var(--if-text-sm); }')).toEqual(['1: var(--if-text-sm)']);
    expect(
      sizesOutsideRoles('.a { font-size: var(--lit-type-label-size); font: inherit; }\n.b { font-size: 0; font-size: inherit; }'),
    ).toEqual([]);
  });
});
