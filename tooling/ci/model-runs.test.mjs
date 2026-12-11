/**
 * The TLA+ model runs that cover code the models once lagged (#13651): each run named here exists in its model's
 * check.sh and ends as that run expects (`ok <name>`). CI's Model check runs every model whole; this runs only the
 * named runs (check.sh's ONLY), so a model that drops one of these paths, or no longer catches its broken variant, fails
 * here by name. Needs Java 11+ (`java` on the PATH, or $JAVA); with none it skips outside CI and fails in CI. The TLA+
 * tools download into a temporary folder of its own (TLA_CACHE), never the shared cache.
 * Run by tooling/scripts/tooling-tests.mjs.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const java = process.env.JAVA || 'java';
const hasJava = spawnSync(java, ['-version'], { stdio: 'ignore' }).status === 0;

const RUNS = {
  'services/svc-pay/model/check.sh': [
    'code-lock-held',
    'code-lock-lost',
    'broken-reverted-not-final',
    'broken-nosigner-closes-held',
    'before-14191-shallow-settle',
  ],
  'services/svc-trade/model/check.sh': [
    'broken-sweep-skips-unpaid',
    'broken-sweep-skips-held-closes',
    'broken-amend-retry-reposts',
  ],
};

for (const [check, runs] of Object.entries(RUNS)) {
  test(`${check} runs ${runs.join(', ')} and each ends as expected`, { skip: !hasJava && !process.env.CI && 'no Java' }, () => {
    const cache = mkdtempSync(join(tmpdir(), 'model-runs-'));
    let r;
    try {
      r = spawnSync(join(ROOT, check), [], {
        cwd: ROOT,
        encoding: 'utf8',
        env: { ...process.env, ONLY: runs.join(' '), TLA_CACHE: cache },
        timeout: 150_000,
      });
    } finally {
      rmSync(cache, { recursive: true, force: true });
    }
    const out = `${r.stdout}${r.stderr}`;
    assert.notEqual(r.status, 3, `${check} could not check:\n${out}`);
    for (const name of runs) assert.match(out, new RegExp(`^ok   ${name}:`, 'm'), `${check} has no passing run ${name}:\n${out}`);
    assert.equal(r.status, 0, `${check} failed:\n${out}`);
  });
}
