/**
 * #14332's own instances: the gone service names it counted in live code are out of it. Node built-ins only, so it
 * runs on the code before the fix too; the general check is service-names.test.mjs.
 * No network. Run: node --test tooling/ci/service-names-sweep.test.mjs
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const ROOT = join(import.meta.dirname, '..', '..');

/** Each live file #14332 found a gone name in, and that name. */
const FOUND = [
  ['tooling/ci/gates.mjs', 'svc-fix'],
  ['tooling/ci/bug-test-base.mjs', 'svc-fix'],
  ['tooling/scripts/mvn-run.mjs', 'svc-fix'],
  ['tooling/ci/journey-seal.mjs', 'svc-wallet'],
  ['tooling/ci/cross-package-reads.mjs', 'svc-bar'],
  ['services/svc-dex/src/quote/market-data-source.ts', 'svc-connect'],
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
