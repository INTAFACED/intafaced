import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';
import { GATES, GATES_LAST, gateAnnotation, gatesToRun, changedSinceMain, runGates, runsAllToolingTests } from './gates.mjs';

const ids = (gates) => gates.map((g) => g.id);
const now = ids(GATES).filter((id) => id !== 'cross-package-reads');
const allButTooling = now.filter((id) => id !== 'tooling-tests');

test('a full run (no --changed) runs every gate, the tooling tests included; until the launch without its bookkeeping', () => {
  assert.deepEqual(ids(gatesToRun(GATES, null, false)), ids(GATES));
  assert.deepEqual(ids(gatesToRun(GATES, null, true)), now);
  assert.ok(now.includes('tooling-tests'));
});

test('a product-only diff leaves out the tooling tests and nothing else', () => {
  const run = ids(gatesToRun(GATES, ['services/svc-ledger/src/index.ts', 'apps/customer/src/main.tsx', 'docs/x.md'], true));
  assert.deepEqual(run, allButTooling);
});

test('a diff touching tooling/ or .github/ runs every gate', () => {
  assert.deepEqual(ids(gatesToRun(GATES, ['services/a.ts', 'tooling/scripts/local-test-stack.mjs'], false)), ids(GATES));
  assert.deepEqual(ids(gatesToRun(GATES, ['.github/workflows/ci.yml'], false)), ids(GATES));
});

function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'gates-changed-'));
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 't@example.invalid');
  git('config', 'user.name', 't');
  git('config', 'commit.gpgsign', 'false');
  mkdirSync(join(dir, 'services'), { recursive: true });
  mkdirSync(join(dir, 'tooling'), { recursive: true });
  writeFileSync(join(dir, 'services/a.ts'), 'a\n');
  writeFileSync(join(dir, 'tooling/t.mjs'), 't\n');
  git('add', '-A');
  git('commit', '-qm', 'base');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  git('checkout', '-qb', 'work');
  return { dir, git, done: () => rmSync(dir, { recursive: true, force: true }) };
}

test('an unreadable diff (no origin/main, or not a repo) is null, so every gate runs', () => {
  const r = repo();
  try {
    r.git('update-ref', '-d', 'refs/remotes/origin/main');
    assert.equal(changedSinceMain(r.dir), null);
    assert.deepEqual(ids(gatesToRun(GATES, changedSinceMain(r.dir), false)), ids(GATES));
  } finally {
    r.done();
  }
  const plain = mkdtempSync(join(tmpdir(), 'gates-norepo-'));
  try {
    assert.equal(changedSinceMain(plain), null);
  } finally {
    rmSync(plain, { recursive: true, force: true });
  }
});

// Catches: a piece of the tooling tests that no job runs any more, or a job that has its name and runs something else.
test("CI's parts are all of the tooling tests, and each planted gap is seen", () => {
  const ci = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', '.github', 'workflows', 'ci.yml'), 'utf8');
  assert.ok(runsAllToolingTests(ci));
  assert.ok(runsAllToolingTests('        run: node tooling/scripts/tooling-tests.mjs\n'), 'in one step');
  for (const [from, to] of [
    [", 'Tooling tests (3/3)'", ''],
    ["'Tooling tests (1/3)', ", ''],
    [/, 'Tooling tests \(1\/3\)'.*'Tooling tests \(3\/3\)'/, ''],
    ['Tooling tests (2/3)', 'Tooling tests (2/4)'],
    ['tooling-tests.mjs --shard "${piece%)}"', 'tooling-tests.mjs --shard 1/2'],
    ['tooling-tests.mjs --shard "${piece%)}"', 'tooling-tests.mjs --shard "${piece%)}" || true'],
  ]) {
    const planted = ci.replace(from, to);
    assert.notEqual(planted, ci, String(from));
    assert.ok(!runsAllToolingTests(planted), `${from} -> ${to}`);
  }
});

function stubRoot(stub) {
  const dir = mkdtempSync(join(tmpdir(), 'gates-stub-'));
  mkdirSync(join(dir, 'tooling', 'ci'), { recursive: true });
  for (const file of ['gates.mjs', 'phase.mjs'])
    copyFileSync(join(dirname(fileURLToPath(import.meta.url)), file), join(dir, 'tooling', 'ci', file));
  for (const gate of GATES) {
    mkdirSync(dirname(join(dir, gate.script)), { recursive: true });
    writeFileSync(join(dir, gate.script), stub(gate.id));
  }
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'GITHUB_ACTIONS'));
  const run = (...args) => spawnSync(process.execPath, ['tooling/ci/gates.mjs', ...args], { cwd: dir, encoding: 'utf8', env });
  const onActions = (...args) =>
    spawnSync(process.execPath, ['tooling/ci/gates.mjs', ...args], { cwd: dir, encoding: 'utf8', env: { ...env, GITHUB_ACTIONS: 'true' } });
  return { run, onActions, done: () => rmSync(dir, { recursive: true, force: true }) };
}

test('on GitHub Actions each red gate is an error annotation titled by its id; a green gate and a laptop run make none', () => {
  const r = stubRoot((id) => (id === 'lint-ratchet' ? "console.error('rose');\nprocess.exitCode = 1;\n" : "console.log('clean');\n"));
  try {
    const ci = r.onActions();
    assert.equal(ci.status, 1, `${ci.stdout}${ci.stderr}`);
    const lines = ci.stdout.split('\n').filter((l) => l.startsWith('::error'));
    const ratchet = GATES.find((g) => g.id === 'lint-ratchet');
    assert.deepEqual(lines, [`::error title=lint-ratchet::Doctrine gate lint-ratchet failed: ${ratchet.doctrine}`]);
    assert.equal(lines[0], gateAnnotation(ratchet));
    assert.doesNotMatch(r.run().stdout, /::error/);
  } finally {
    r.done();
  }
});

test('money-property-mutation runs concurrently with the other gates instead of serialising last', async () => {
  assert.equal(GATES_LAST.has('money-property-mutation'), false);
  const active = new Set();
  let concurrentWithMoney = false;
  const subset = GATES.filter((g) => ['brand', 'boundary', 'money-property-mutation', 'lint-ratchet'].includes(g.id));
  const allStarted = Promise.withResolvers();
  const results = await runGates(
    subset,
    async (gate) => {
      active.add(gate.id);
      if (active.has('money-property-mutation') && active.size > 1) concurrentWithMoney = true;
      if (active.size === subset.length) {
        allStarted.resolve();
      } else {
        await Promise.race([allStarted.promise, Promise.resolve().then(() => Promise.resolve())]);
      }
      if (active.has('money-property-mutation') && active.size > 1) concurrentWithMoney = true;
      active.delete(gate.id);
      return { ok: true, output: gate.id, ms: 0 };
    },
    4,
  );
  assert.equal(concurrentWithMoney, true, 'money-property-mutation overlapped with peer gates');
  assert.deepEqual(
    results.map((r) => r.output),
    subset.map((g) => g.id),
    'results stay in GATES order even when heavy gates launch first',
  );
});
