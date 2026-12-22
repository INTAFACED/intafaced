import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { findModels, goneNames, gonePaths, plan } from './model-check.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPT = join(ROOT, 'tooling', 'ci', 'model-check.mjs');
const trackedRepo = () =>
  execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\0')
    .filter(Boolean);

function scratch(files) {
  const dir = mkdtempSync(join(tmpdir(), 'model-check-'));
  for (const [p, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), text);
    if (p.endsWith('check.sh')) chmodSync(join(dir, p), 0o755);
  }
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['add', '-A'], { cwd: dir });
  return dir;
}

test("the repo's own tree: every model is found, none unwired", () => {
  const { models, errors } = findModels(ROOT);
  assert.deepEqual(errors, []);
  assert.deepEqual(models.map((m) => `${m.dir}:${m.name}`).sort(), [
    'crates/svc-bank/model:CashOutLock+ReceivedHold',
    'services/svc-campaigns/model:RewardPay',
    'services/svc-identity/model:SessionApiKeyRevocation',
    'services/svc-p2p/model:P2pEscrowLifecycle',
    'services/svc-pay/model:PayoutQuery+WithdrawalApprovalStepUp',
    'services/svc-trade/model:OneHold+OrderHoldLifecycle',
    'services/svc-ws/model:WsReconnectGapReplay',
  ]);
});

test('a change to a modelled service runs every model', () => {
  for (const path of [
    'crates/svc-bank/src/transfers/holds.rs',
    'services/svc-campaigns/src/reward-payer.ts',
    'services/svc-identity/src/router.ts',
    'services/svc-p2p/src/p2p-service.ts',
    'services/svc-pay/src/rails/evm-chain.ts',
    'services/svc-trade/src/index.ts',
    'services/svc-ws/src/private/hub.ts',
  ]) {
    const p = plan(ROOT, [path]);
    assert.equal(p.run, true, path);
    assert.equal(p.models.length, 7, path);
  }
});

test("a path outside the service that a model's COVERS.md names runs the models; its neighbours do not", () => {
  assert.equal(plan(ROOT, ['crates/svc-matching/src/book/order_book.rs']).run, true);
  assert.equal(plan(ROOT, ['crates/svc-matching/README.md']).run, false);
});

test('a new model in a new service is wired the day it lands', () => {
  const dir = scratch({ 'services/svc-new/model/New.tla': '', 'services/svc-new/model/check.sh': '', 'services/svc-new/src/a.ts': '' });
  try {
    const p = plan(dir, ['services/svc-new/src/a.ts']);
    assert.deepEqual(p.errors, []);
    assert.equal(p.run, true);
    assert.deepEqual(p.models, [
      { name: 'New', service: 'services/svc-new', dir: 'services/svc-new/model', check: 'services/svc-new/model/check.sh' },
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('planted: a model no check.sh would run fails the plan by name', () => {
  const cases = {
    'outside a model folder': [
      { 'services/svc-a/src/A.tla': '', 'services/svc-a/model/check.sh': '' },
      /services\/svc-a\/src\/A\.tla is a model outside/,
    ],
    'no check.sh': [{ 'services/svc-a/model/A.tla': '' }, /services\/svc-a\/model\/A\.tla has no services\/svc-a\/model\/check\.sh/],
    'check.sh not executable': [{ 'services/svc-a/model/A.tla': '' }, /check\.sh is not executable/],
  };
  for (const [name, [files, error]] of Object.entries(cases)) {
    const dir = scratch(files);
    try {
      if (name === 'check.sh not executable') {
        writeFileSync(join(dir, 'services/svc-a/model/check.sh'), '');
        execFileSync('git', ['add', '-A'], { cwd: dir });
      }
      const p = plan(dir, ['services/svc-a/model/A.tla']);
      assert.equal(p.run, false, name);
      assert.match(p.errors.join('\n'), error, name);
      const cli = spawnSync('node', [SCRIPT, 'plan', '--all'], { cwd: dir, encoding: 'utf8' });
      assert.equal(cli.status, 1, `${name}: ${cli.stdout}${cli.stderr}`);
      assert.match(cli.stdout, /::error::/, name);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('project-state#2962: every model check.sh prints the whole trace and tells a broken rule from could not check', () => {
  for (const m of findModels(ROOT).models) {
    const checks = [m.check, ...(m.check.endsWith('svc-bank/model/check.sh') ? ['crates/svc-bank/model/check-cashout.sh'] : [])];
    for (const c of checks) {
      const sh = readFileSync(join(ROOT, c), 'utf8');
      assert.doesNotMatch(sh, /sed -n '1,\d+p'/, `${c} cuts the trace short`);
      assert.match(sh, /sed -nE '\/is violated\|Deadlock reached\/,\$p'/, `${c} prints the trace from the break to the end`);
      assert.match(
        sh,
        /case "\$status" in 0 \| 11 \| 12 \| 13\) ;; \*\) echo "COULD NOT CHECK/,
        `${c} reads a TLC exit outside 0, 11-13 as could not check`,
      );
      assert.match(
        sh,
        /if \[ "\$failed" -eq 0 \] && \[ "\$couldnt" -eq 1 \]; then exit 3; fi\nexit "\$failed"\n$/,
        `${c} exits 3 only with no rule broken`,
      );
      assert.match(sh, /did not download" >&2; exit 3; \}/, `${c} reads a failed download as could not check`);
    }
  }
});

test("project-state#4355 A3: every code path and name the models' COVERS files name is in the tree", () => {
  const files = trackedRepo();
  const { models } = findModels(ROOT, files);
  assert.deepEqual(gonePaths(ROOT, models, files), [], 'every path a COVERS file names is there');
  assert.deepEqual(goneNames(ROOT, models, files), [], 'every name a "What it covers" row gives is in its files');
});

