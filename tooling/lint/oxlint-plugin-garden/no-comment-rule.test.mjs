import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compare, lintSide } from '../../ci/lint-ratchet.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const OXLINT = join(ROOT, 'node_modules', '.bin', 'oxlint');
const skip = !existsSync(OXLINT) && 'no node_modules';
const RULE = 'garden/no-comment';

function counts(files) {
  const config = JSON.parse(readFileSync(join(ROOT, '.oxlintrc.json'), 'utf8'));
  delete config.$schema;
  config.jsPlugins = config.jsPlugins.map((p) => join(ROOT, p));
  const dir = mkdtempSync(join(tmpdir(), 'garden-no-comment-'));
  try {
    return lintSide(files, config, join(dir, 'side'), OXLINT);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const starts = JSON.parse(readFileSync(join(ROOT, 'tooling/lint/ratchet.json'), 'utf8'));
const code = 'export const inc = (n: number) => n + 1;\n';

test('a planted comment fails the ratchet, in a changed file and in an added one', { skip }, () => {
  const base = counts({ 'apps/x/src/a.ts': code });
  const head = counts({ 'apps/x/src/a.ts': '// adds one\n' + code, 'apps/x/src/b.ts': '// a new file says why\n' + code });
  const row = compare(base, head, starts, new Set(['apps/x/src/b.ts'])).failing.find((r) => r.rule === RULE);
  assert.ok(row, 'garden/no-comment fails');
  assert.deepEqual(row.files, ['apps/x/src/a.ts', 'apps/x/src/b.ts']);
});

test('the keep-list passes: directives, suppressions with their reason, licences, links and External: lines', { skip }, () => {
  const kept = [
    '// External: Safari drops the cookie unless SameSite=None',
    '// See https://bugs.webkit.org/show_bug.cgi?id=1',
    '// SPDX-License-Identifier: MIT',
    '// The value is read once on mount.',
    '// oxlint-disable-next-line eslint/no-console',
    'console.log(1);',
  ].join('\n');
  assert.equal(counts({ 'apps/x/src/a.ts': kept + '\n' + code })[RULE]?.['apps/x/src/a.ts'] ?? 0, 0);
});
