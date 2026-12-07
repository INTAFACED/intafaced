// The desk's one type scale (issue 14360): every font size in the desk's styles is one of the kit's type roles, never a
// size of its own, so a fix to one selector can't leave its sibling a step smaller; and the desk sets the label and micro
// roles to its text size, the redesign's 13px, so table cells, notes, hints, chips, tabs and heads read at 13.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const shellCss = join(here, 'redesign/shell.css');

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

/** The value a custom property takes in the desk's `.pd {` block. */
function deskRole(name: string): string | undefined {
  const css = readFileSync(shellCss, 'utf8');
  const block = /\n\.pd \{([^}]*)\}/.exec(css)?.[1] ?? '';
  return new RegExp(`--${name}:\\s*([^;]+);`).exec(block)?.[1]?.trim();
}

describe('the desk’s type roles (issue 14360)', () => {
  it('every font size in the desk’s styles is a kit type role', () => {
    const sheets = deskSheets(here);
    expect(sheets.length).toBeGreaterThan(10);
    const found = sheets.flatMap((path) => sizesOutsideRoles(readFileSync(path, 'utf8')).map((at) => `${relative(here, path)}:${at}`));
    expect(found, 'write var(--lit-type-<role>-size), never a size of the desk’s own').toEqual([]);
  });

  it('refuses a planted 12px, a rem size and a size in the shorthand, and passes the roles', () => {
    expect(sizesOutsideRoles('.a { font-size: 12px; }')).toEqual(['1: 12px']);
    expect(sizesOutsideRoles('.a {\n  color: red;\n  font-size: 0.857142857rem;\n}')).toEqual(['3: 0.857142857rem']);
    expect(sizesOutsideRoles('.a { font: 600 12px/16px sans-serif; }')).toEqual(['1: font: 600 12px/16px sans-serif']);
    expect(sizesOutsideRoles('.a { font-size: var(--if-text-sm); }')).toEqual(['1: var(--if-text-sm)']);
    expect(
      sizesOutsideRoles('.a { font-size: var(--lit-type-label-size); font: inherit; }\n.b { font-size: 0; font-size: inherit; }'),
    ).toEqual([]);
  });

  it('the desk sets the label and micro roles to its text role, 13px', () => {
    expect(deskRole('lit-type-label-size')).toBe('var(--lit-type-body-size)');
    expect(deskRole('lit-type-micro-size')).toBe('var(--lit-type-body-size)');
  });
});
