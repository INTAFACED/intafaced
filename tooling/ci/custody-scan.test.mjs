import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const REPO = process.cwd();
const SCAN = join(REPO, 'tooling', 'ci', 'custody-scan.mjs');

// Catches: the custody scan no longer failing when the vendored Java exchange tree (vendor/) returns (#15153); the scan
// reads the working tree it runs in and had no test, so a dropped or disabled vendor/ check stays green everywhere.
test('the scan fails when a vendor/ tree is back beside the code', () => {
  const root = mkdtempSync(join(tmpdir(), 'custody-scan-'));
  try {
    for (const entry of readdirSync(REPO)) {
      if (entry !== 'vendor' && entry !== '.git') symlinkSync(join(REPO, entry), join(root, entry));
    }
    mkdirSync(join(root, 'vendor'));
    const run = spawnSync(process.execPath, [SCAN], { cwd: root, encoding: 'utf8' });
    assert.equal(run.status, 1, run.stdout + run.stderr);
    assert.match(run.stderr, /\[vendored-tree-returned\] vendor\//);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
