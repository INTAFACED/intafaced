import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const ROOT = join(import.meta.dirname, '..', '..');

const FOUND = [
  ['tooling/ci/gates.mjs', 'svc-fix'],
  ['tooling/ci/bug-test-base.mjs', 'svc-fix'],
  ['tooling/scripts/mvn-run.mjs', 'svc-fix'],
  ['tooling/ci/journey-seal.mjs', 'svc-wallet'],
  ['tooling/ci/cross-package-reads.mjs', 'svc-bar'],
  ['apps/admin/src/lib/ops-desk/catalog.ts', 'svc-predict'],
];

test('#14332: each gone service name it found has no folder and is out of the live file it stood in', () => {
  const stood = [];
  for (const [path, name] of FOUND) {
    assert.ok(!existsSync(join(ROOT, 'services', name)) && !existsSync(join(ROOT, 'crates', name)), `${name} exists`);
    const re = new RegExp(`(?<![A-Za-z0-9_])${name}(?![a-z0-9-])`);
    if (re.test(readFileSync(join(ROOT, path), 'utf8'))) stood.push(`${path}: ${name}`);
  }
  assert.deepEqual(stood, []);
});
