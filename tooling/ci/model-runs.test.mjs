// tooling-tests: first. Takes ~28 s on CI (run 49477975603).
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
  'services/svc-trade/model/check.sh': ['broken-sweep-skips-unpaid', 'broken-sweep-skips-held-closes', 'broken-amend-retry-reposts'],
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
