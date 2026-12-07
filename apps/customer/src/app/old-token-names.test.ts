import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { GUARDS, repoRenames, transform } from '../../../../tooling/scripts/lit-roles-codemod.mjs';

// The app reads the kit's roles, never an old token name (kit-set.mjs OLD_NAMES; intafaced issue 14330): the codemod
// that moved them finds nothing left to rename and no read it cannot, but in the tests that name the old names on purpose.
const app = join(dirname(fileURLToPath(import.meta.url)), '../..');
const SKIP = new Set(['node_modules', 'dist', 'test-results', 'playwright-report']);
const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? (SKIP.has(e.name) ? [] : walk(join(dir, e.name))) : /\.(css|tsx?|m?js|html)$/.test(e.name) ? [join(dir, e.name)] : [],
  );

describe('old token names in the customer app', () => {
  it('are read nowhere but in the tests that guard against them', () => {
    const map = repoRenames();
    const guards = new Set(GUARDS.map((g) => g.replace('apps/customer/', '')));
    const left = walk(app)
      .filter((f) => !guards.has(relative(app, f)))
      .flatMap((f) => transform(readFileSync(f, 'utf8'), map).left.map((l) => `${relative(app, f)}:${l}`));
    expect(left).toEqual([]);
  });
});
