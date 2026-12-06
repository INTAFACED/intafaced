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

/** Each model's runs for the paths #13651 found missing, by the code they stand for. */
const RUNS = {
  'services/svc-pay/model/check.sh': [
    'code-lock-held', // the code, reorgs and the signer going and coming back included
    'code-lock-lost',
    'broken-reverted-not-final', // #10183: a reverted receipt gives the hold back only once final
    'broken-nosigner-closes-held', // #12895: with no signer, a key holding signed bytes is not closed
    'shallow-settle', // #14175: a reconcile settles below the rail's depth (open finding, expected to fail its rule)
    'shallow-settle-fixed',
  ],
  'services/svc-trade/model/check.sh': [
    'code-amend', // an amend that lowers the quantity releases part of the hold (applyNativeAmendHold)
    'broken-close-skips-paid-check', // #12402: finalize refuses while a written fill is not booked (assertFillsPaid)
    'broken-sweep-skips-unpaid', // #12402: sweepUnbookedFills pays a fill the bus gave up on
    'broken-sweep-skips-held-closes', // #12402: retryHeldCloses closes an order a refusal held open
    'broken-amend-skips-fill-wait', // the amend waits for the fills the engine executed
    'broken-amend-release-unkeyed', // the amend's release is keyed by its version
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
