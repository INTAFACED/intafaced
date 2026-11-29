// garden/no-new-comment on planted files: a narrating comment in product code is a finding with its fix, and the kept
// kinds (a licence header, a directive or suppression, a doc comment on a declaration outside a function body, a cited
// outside constraint) are not; tests and tooling are not judged. The lint ratchet turns the count into "only a new one fails".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compare } from '../../ci/lint-ratchet.mjs';
import { keptKind } from './new-comment-rule.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const OXLINT = join(ROOT, 'node_modules', '.bin', 'oxlint');
const skip = !existsSync(OXLINT) && 'no node_modules';
const RULE = 'garden(no-new-comment)';

/** Lints planted files with the root config; returns the rule's lines of oxlint's unix output. */
function run(files) {
  const config = JSON.parse(readFileSync(join(ROOT, '.oxlintrc.json'), 'utf8'));
  const dir = mkdtempSync(join(tmpdir(), 'garden-new-comment-'));
  try {
    writeFileSync(join(dir, '.oxlintrc.json'), JSON.stringify({ ...config, jsPlugins: config.jsPlugins.map((p) => join(ROOT, p)) }));
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), text);
    }
    let out = '';
    try {
      out = execFileSync(OXLINT, ['-c', '.oxlintrc.json', '--format', 'unix', ...Object.keys(files)], { cwd: dir, encoding: 'utf8' });
    } catch (e) {
      out = String(e.stdout ?? '');
    }
    return out.split('\n').filter((l) => l.includes(RULE));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('the kept kinds are named by their text', () => {
  assert.equal(keptKind(' Copyright 2026 The Authors. Licensed under the MIT License. ', 'Block'), 'licence');
  assert.equal(keptKind(' SPDX-License-Identifier: Apache-2.0 ', 'Line'), 'licence');
  assert.equal(keptKind(' prettier-ignore', 'Line'), 'directive');
  assert.equal(keptKind(' oxlint-disable-next-line no-console -- the CLI prints', 'Line'), 'directive');
  assert.equal(keptKind(' @ts-expect-error the vendor type is wrong', 'Line'), 'directive');
  assert.equal(keptKind(' @vite-ignore ', 'Block'), 'directive');
  assert.equal(keptKind(' look-drift-allow: the partner mark colour', 'Line'), 'directive');
  assert.equal(keptKind(' Safari drops the header: https://bugs.webkit.org/show_bug.cgi?id=1 ', 'Line'), 'link');
  assert.equal(keptKind(' The venue rounds down (vercel/next.js#51234). ', 'Line'), 'link');
  assert.equal(keptKind(' Bech32 checksum, RFC 3548 section 6. ', 'Line'), 'link');
  assert.equal(keptKind(' EIP-1559 fees: the tip is separate. ', 'Line'), 'link');
  assert.equal(keptKind(' Read the balance, then post. ', 'Line'), null);
  assert.equal(keptKind(' See issue #1234. ', 'Line'), null);
});

test('in product code a narrating comment fails with its fix, and the kept kinds pass', skip, () => {
  const lines = run({
    'services/svc-x/src/a.ts': [
      '// SPDX-License-Identifier: MIT',
      '// Read the balance first, then post.',
      'export const a = 1;',
      '/** The fee a quote carries, as a decimal string. */',
      'export function fee(): string {',
      '  /* add the spread */',
      '  /** the spread, written as a doc comment */',
      "  return '0';",
      '}',
      '/** The shape of a reply. */',
      'export interface Reply {',
      '  /** The reply id. */',
      '  id: string;',
      '}',
      'export class Book {',
      '  /** The best bid. */',
      '  best(): number {',
      '    return 0;',
      '  }',
      '}',
      '/** An internal helper: a doc comment on a declaration. */',
      'const helper = () => 1;',
      '// prettier-ignore',
      'export const grid = [1,0,0,1];',
      '// The venue answers late: https://example.com/venue/issues/12',
      'export const late = helper();',
    ].join('\n'),
    'services/svc-x/src/a.test.ts': '// Read the balance first.\nexport const t = 1;\n',
    'tooling/ci/b.mjs': '// Reads the balance.\nexport const e = 1;\n',
  });
  assert.equal(lines.length, 3, lines.join('\n'));
  assert.match(lines[0], /a\.ts:2:/u);
  assert.match(lines[1], /a\.ts:6:/u);
  assert.match(lines[2], /a\.ts:7:/u);
  for (const l of lines) assert.match(l, /say it in code \(a name, a type, a test\), or delete it/u, l);
  assert.ok(
    lines.every((l) => l.startsWith('services/svc-x/src/a.ts')),
    'tests and tooling are not judged',
  );
});

test('the ratchet fails a change that adds one and passes one that keeps or removes them', () => {
  const rule = 'garden/no-new-comment';
  const base = { [rule]: { 'services/svc-x/src/a.ts': 2 } };
  assert.equal(compare(base, { [rule]: { 'services/svc-x/src/a.ts': 3 } }, {}).failing.length, 1);
  assert.equal(compare(base, { [rule]: { 'services/svc-x/src/a.ts': 2 } }, {}).failing.length, 0);
  assert.equal(compare(base, { [rule]: { 'services/svc-x/src/a.ts': 1 } }, {}).failing.length, 0);
});
