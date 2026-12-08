/**
 * gates.mjs --changed: a builder's local run leaves the tooling tests to CI only when nothing they read changed.
 * Run: node --test tooling/ci/gates.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';
import { GATES, NOT_GATES, gateAnnotation, gatesToRun, changedSinceMain, runGates, AFTER_TOOLING_TESTS, BESIDE } from './gates.mjs';
import { existsSync } from 'node:fs';

const ids = (gates) => gates.map((g) => g.id);
const allButTooling = ids(GATES).filter((id) => id !== 'tooling-tests');

test('a full run (no --changed) runs every gate, the tooling tests included', () => {
  assert.deepEqual(ids(gatesToRun(GATES, null)), ids(GATES));
  assert.ok(ids(GATES).includes('tooling-tests'));
});

test('a product-only diff leaves out the tooling tests and nothing else', () => {
  const run = ids(gatesToRun(GATES, ['services/svc-ledger/src/index.ts', 'apps/customer/src/main.tsx', 'docs/x.md']));
  assert.deepEqual(run, allButTooling);
});

test('an empty diff leaves out the tooling tests and nothing else', () => {
  assert.deepEqual(ids(gatesToRun(GATES, [])), allButTooling);
});

test('a diff touching tooling/ or .github/ runs every gate', () => {
  assert.deepEqual(ids(gatesToRun(GATES, ['services/a.ts', 'tooling/scripts/local-test-stack.mjs'])), ids(GATES));
  assert.deepEqual(ids(gatesToRun(GATES, ['.github/workflows/ci.yml'])), ids(GATES));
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

test('the diff is read from the merge-base with origin/main: commits, uncommitted edits and untracked files', () => {
  const r = repo();
  try {
    assert.deepEqual(changedSinceMain(r.dir), []);
    writeFileSync(join(r.dir, 'services/a.ts'), 'b\n');
    r.git('commit', '-qam', 'product');
    assert.deepEqual(changedSinceMain(r.dir), ['services/a.ts']);
    assert.deepEqual(ids(gatesToRun(GATES, changedSinceMain(r.dir))), allButTooling);

    // origin/main moving on with a tooling change of its own is not this branch's change.
    r.git('checkout', '-q', 'main');
    writeFileSync(join(r.dir, 'tooling/t.mjs'), 'main moved\n');
    r.git('commit', '-qam', 'main tooling');
    r.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    r.git('checkout', '-q', 'work');
    assert.deepEqual(changedSinceMain(r.dir), ['services/a.ts']);

    writeFileSync(join(r.dir, 'tooling/t.mjs'), 'edited, not committed\n');
    assert.deepEqual(changedSinceMain(r.dir), ['services/a.ts', 'tooling/t.mjs']);
    assert.deepEqual(ids(gatesToRun(GATES, changedSinceMain(r.dir))), ids(GATES));
    r.git('checkout', '--', 'tooling/t.mjs');

    writeFileSync(join(r.dir, 'tooling/new.test.mjs'), 'untracked\n');
    assert.ok(changedSinceMain(r.dir).includes('tooling/new.test.mjs'));
    assert.deepEqual(ids(gatesToRun(GATES, changedSinceMain(r.dir))), ids(GATES));
    rmSync(join(r.dir, 'tooling/new.test.mjs'));

    // A file moved out of tooling/ counts on both sides.
    r.git('mv', 'tooling/t.mjs', 'services/t.mjs');
    assert.ok(changedSinceMain(r.dir).includes('tooling/t.mjs'));
  } finally {
    r.done();
  }
});

test('an unreadable diff (no origin/main, or not a repo) is null, so every gate runs', () => {
  const r = repo();
  try {
    r.git('update-ref', '-d', 'refs/remotes/origin/main');
    assert.equal(changedSinceMain(r.dir), null);
    assert.deepEqual(ids(gatesToRun(GATES, changedSinceMain(r.dir))), ids(GATES));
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

// The real runner on a planted root: every gate a stub, so the manifest check holds and only the planted reds fail.
function stubRoot(stub) {
  const dir = mkdtempSync(join(tmpdir(), 'gates-stub-'));
  mkdirSync(join(dir, 'tooling', 'ci'), { recursive: true });
  copyFileSync(join(dirname(fileURLToPath(import.meta.url)), 'gates.mjs'), join(dir, 'tooling', 'ci', 'gates.mjs'));
  for (const file of Object.keys(NOT_GATES)) if (file !== 'gates.mjs') writeFileSync(join(dir, 'tooling', 'ci', file), '');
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

// J-cex-spot-10's red Doctrine gates run (17 Nov) carried no annotation of its own, only the exit code and a runner
// notice, so a reader of annotations could say "a gate" and never which: each red gate now annotates by its id.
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

test('the tooling tests run beside the other gates; a gate writing the checkout runs after them; results keep the list order (project-state#4566)', async () => {
  for (const id of [BESIDE, ...AFTER_TOOLING_TESTS])
    assert.ok(
      GATES.some((g) => g.id === id),
      `${id} is a gate`,
    );
  const gates = [{ id: 'a' }, { id: BESIDE }, { id: 'money-property-mutation' }, { id: 'b' }];
  const log = [];
  let marker = null;
  const run = async (g, env) => {
    log.push(`start ${g.id}`);
    if (g.id === BESIDE) {
      marker = env.TOOLING_TESTS_ALONE_AFTER;
      // Its alone files wait for the marker: the gates beside it have all ended by then.
      while (!existsSync(marker)) await new Promise((r) => setImmediate(r));
      log.push('marker seen');
    } else await new Promise((r) => setImmediate(r));
    log.push(`end ${g.id}`);
    return { ok: true, output: g.id, ms: 1 };
  };
  const results = await runGates(gates, run);
  assert.deepEqual(
    results.map((r) => r.output),
    ['a', BESIDE, 'money-property-mutation', 'b'],
  );
  assert.deepEqual(log.slice(0, 2), ['start tooling-tests', 'start a'], 'the tooling tests start first, the rest beside them');
  assert.ok(log.indexOf('end b') < log.indexOf('marker seen'), log.join(', '));
  assert.ok(log.indexOf('end tooling-tests') < log.indexOf('start money-property-mutation'), log.join(', '));
  assert.ok(!existsSync(marker), 'its marker folder is removed');
});
