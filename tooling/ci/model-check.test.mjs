/**
 * model-check.mjs on the repo's own tree and on planted trees: every model is found, the two that were never wired
 * (ReceivedHold, RewardPay) included; a change to a modelled service, to a services/ or packages/ path a COVERS file
 * names, or to the check
 * itself runs every model; any other change runs none; a model no check.sh would run fails the plan by name. The last
 * test reads the workflow: every pull request gets the plan, and each model's run must show a broken version failing.
 * Run by tooling/scripts/tooling-tests.mjs.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { SELF, findModels, goneNames, gonePaths, plan, trackedFiles } from './model-check.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPT = join(ROOT, 'tooling', 'ci', 'model-check.mjs');
const trackedRepo = () =>
  execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\0')
    .filter(Boolean);

/** A scratch git repository holding `files` ({ path: text }); a path ending in check.sh is made executable. */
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
    'services/svc-pay/model:PayoutQuery',
    'services/svc-trade/model:OneHold',
  ]);
});

test('a change to a modelled service runs every model', () => {
  for (const path of [
    'crates/svc-bank/src/transfers/holds.rs',
    'services/svc-campaigns/src/reward-payer.ts',
    'services/svc-pay/src/rails/evm-chain.ts',
    'services/svc-trade/src/index.ts',
  ]) {
    const p = plan(ROOT, [path]);
    assert.equal(p.run, true, path);
    assert.equal(p.models.length, 4, path);
  }
});

test("a path outside the service that a model's COVERS.md names runs the models; its neighbours do not", () => {
  assert.equal(plan(ROOT, ['crates/svc-matching/src/book/order_book.rs']).run, true);
  assert.equal(plan(ROOT, ['crates/svc-matching/README.md']).run, false);
});

test('project-state#3019: a shared package file a COVERS file names runs the models; its neighbours do not', () => {
  // OneHold's PaysOnce and its capped release rest on keys the ledger recipes build, ReceivedHold's HoldOnce and
  // RewardPay's BookedOnce likewise: a change there must re-check the models, though no service file changed.
  for (const path of [
    'packages/ledger-client/src/recipes/index.ts',
    'packages/ledger-client/src/recipes/pay-received-hold.ts',
    'packages/ledger-client/src/recipes/reward-owed.ts',
  ]) {
    const p = plan(ROOT, [path]);
    assert.equal(p.run, true, path);
    assert.match(p.reasons.join('\n'), /COVERS\.md names it/, path);
  }
  assert.equal(plan(ROOT, ['packages/ledger-client/README.md']).run, false);
  // A <name>-COVERS.md counts as much as COVERS.md.
  const dir = scratch({
    'services/svc-a/model/A.tla': '',
    'services/svc-a/model/check.sh': '',
    'services/svc-a/model/A-COVERS.md': '## What it covers\n\n| Step | Code |\n| --- | --- |\n| `S` | `packages/p/src/k.ts` |\n',
    'packages/p/src/k.ts': '',
  });
  try {
    assert.equal(plan(dir, ['packages/p/src/k.ts']).run, true);
    const gone = plan(dir, ['docs/x.md'], {
      files: ['services/svc-a/model/A.tla', 'services/svc-a/model/check.sh', 'services/svc-a/model/A-COVERS.md'],
    });
    assert.deepEqual(gone.errors, [
      'services/svc-a/model/A-COVERS.md names packages/p/src/k.ts, which is gone: the model no longer covers it; fix A-COVERS.md or the model',
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the check itself runs the models', () => {
  for (const path of SELF) assert.equal(plan(ROOT, [path]).run, true, path);
});

test('a change that touches no modelled service runs none', () => {
  const p = plan(ROOT, ['apps/customer/src/main.tsx', 'docs/ARCHITECTURE.md', 'services/svc-identity/src/index.ts']);
  assert.equal(p.run, false);
  assert.deepEqual(p.reasons, []);
  assert.equal(plan(ROOT, []).run, false);
  assert.equal(plan(ROOT, [], { all: true }).run, true);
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

test('the command line writes the matrix for the workflow', () => {
  const dir = mkdtempSync(join(tmpdir(), 'model-check-out-'));
  try {
    const out = join(dir, 'out');
    writeFileSync(out, '');
    const r = spawnSync('node', [SCRIPT, 'plan'], {
      cwd: ROOT,
      input: 'crates/svc-bank/src/lib.rs\n',
      encoding: 'utf8',
      env: { ...process.env, GITHUB_OUTPUT: out },
    });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const lines = Object.fromEntries(
      readFileSync(out, 'utf8')
        .trim()
        .split('\n')
        .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
    );
    assert.equal(lines.run, 'true');
    assert.equal(JSON.parse(lines.models).length, 4);
    const none = spawnSync('node', [SCRIPT, 'plan'], {
      cwd: ROOT,
      input: 'docs/ARCHITECTURE.md\n',
      encoding: 'utf8',
      env: { ...process.env, GITHUB_OUTPUT: out },
    });
    assert.equal(none.status, 0, none.stdout + none.stderr);
    assert.match(readFileSync(out, 'utf8'), /\nrun=false\n/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the workflow plans every pull request and needs a broken version failing in each model run', () => {
  const yml = readFileSync(join(ROOT, '.github/workflows/model-check.yml'), 'utf8');
  const on = yml.slice(yml.indexOf('\non:\n'), yml.indexOf('\npermissions:'));
  assert.match(on, /\n {2}pull_request:\n {2}push:/, 'pull_request has no path filter: the plan decides');
  for (const p of ['services/**', 'crates/**', 'packages/**', ...SELF]) assert.ok(on.includes(`- ${p}\n`), `push to main watches ${p}`);
  assert.match(yml, /node tooling\/ci\/model-check\.mjs plan/);
  assert.match(yml, /matrix:\n\s+model: \$\{\{ fromJSON\(needs\.plan\.outputs\.models\) \}\}/);
  assert.match(yml, /violated as it should be/);
  assert.match(yml, /\n {4}name: Model check\n {4}needs: \[plan, model\]\n {4}if: always\(\)/);
  // project-state#2962: exit 3 (could not check) is the Judge down step, never the Verdict; any other non-zero exit fails.
  assert.match(yml, /if \[ "\$code" -eq 3 \]; then[\s\S]*?echo "down=true" >> "\$GITHUB_OUTPUT"/);
  assert.match(yml, /\n {6}- name: Judge down\n {8}if: steps\.read\.outputs\.down != '0'\n/);
  assert.match(yml, /\n {6}- name: Verdict\n {8}if: steps\.read\.outputs\.down == '0'\n/);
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

test('project-state#2962: a path a COVERS.md names that is gone fails the plan by name', () => {
  const files = trackedRepo();
  assert.deepEqual(gonePaths(ROOT, findModels(ROOT, files).models, files), [], 'every path named today is there');
  const gone = files.filter((f) => f !== 'services/svc-campaigns/src/reward-payer.ts');
  const p = plan(ROOT, ['docs/x.md'], { files: gone });
  assert.equal(p.run, false);
  assert.deepEqual(p.errors, [
    'services/svc-campaigns/model/COVERS.md names services/svc-campaigns/src/reward-payer.ts, which is gone: the model no longer covers it; fix COVERS.md or the model',
  ]);
  // A folder a COVERS.md names counts as there while it holds a tracked file.
  const dir = scratch({
    'services/svc-a/model/A.tla': '',
    'services/svc-a/model/check.sh': '',
    'services/svc-a/model/COVERS.md': '## What it covers\n\n| Step | Code |\n| --- | --- |\n| `S` | `packages/p/src/` |\n',
    'packages/p/src/k.ts': '',
  });
  try {
    const all = trackedFiles(dir);
    const { models } = findModels(dir, all);
    assert.deepEqual(gonePaths(dir, models, all), []);
    assert.deepEqual(
      gonePaths(
        dir,
        models,
        all.filter((f) => !f.startsWith('packages/p/src/')),
      ),
      ['services/svc-a/model/COVERS.md names packages/p/src, which is gone: the model no longer covers it; fix COVERS.md or the model'],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("project-state#4355 A3: every code path and name the models' COVERS files name is in the tree", () => {
  const files = trackedRepo();
  const { models } = findModels(ROOT, files);
  assert.deepEqual(gonePaths(ROOT, models, files), [], 'every path a COVERS file names is there');
  assert.deepEqual(goneNames(ROOT, models, files), [], 'every name a "What it covers" row gives is in its files');
});

test('project-state#4355 A3 planted: a stale path, a short name and a renamed function each fail the plan by name', () => {
  const tla = '---- MODULE M ----\n====\n';
  const cover = (row) =>
    [
      '# M',
      '',
      '```',
      'services/svc-x/model/check.sh',
      '```',
      '',
      '## What it covers',
      '',
      '| Model step | Code (`services/svc-x/src/pay.ts`) |',
      '| ---------- | ---------------------------------- |',
      row,
      '',
      '## Last confirmed',
    ].join('\n');
  const tree = (row, code = 'export function settle() {}\nexport const take = 1;\n') => ({
    'services/svc-x/model/M.tla': tla,
    'services/svc-x/model/check.sh': '#!/bin/sh\n',
    'services/svc-x/model/COVERS.md': cover(row),
    'services/svc-x/src/pay.ts': code,
  });
  const errorsOf = (files) => {
    const dir = scratch(files);
    try {
      return plan(dir, ['docs/x.md']).errors;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  // Known good: every path and name is there, `check.sh` and `M.tla` beside COVERS.md included.
  assert.deepEqual(errorsOf(tree('| `Settle` | `settle`, `take` |')), []);
  // A path from the root that is gone.
  assert.deepEqual(errorsOf(tree('| `Settle` | `settle` (`services/svc-x/src/gone.ts`) |')), [
    'services/svc-x/model/COVERS.md names services/svc-x/src/gone.ts, which is gone: the model no longer covers it; fix COVERS.md or the model',
  ]);
  // A short name the check could not follow, though a file of that name exists elsewhere: svc-bank's `received-holds.ts`.
  assert.deepEqual(errorsOf(tree('| `Settle` | `settle` (`pay.ts`) |')), [
    'services/svc-x/model/COVERS.md names `pay.ts`, which is not a file beside it: write a code path from the repo root so the check can follow it',
  ]);
  // Every path still there, but the function the row names was renamed.
  assert.deepEqual(errorsOf(tree('| `Settle` | `settle`, `take` |', 'export function settleAll() {}\nexport const take = 1;\n')), [
    'services/svc-x/model/COVERS.md: the row "`Settle`" names `settle`, which services/svc-x/src/pay.ts no longer has: fix COVERS.md from the code, or the model',
  ]);
  // A dotted name is read part by part; a name in a header-less table with no file to find it in fails.
  assert.deepEqual(errorsOf(tree('| `Settle` | `store.settle` |', 'const store = {};\nexport function settle() {}\n')), []);
  assert.deepEqual(errorsOf(tree('| `Settle` | `store.settle` |')), [
    'services/svc-x/model/COVERS.md: the row "`Settle`" names `store`, which services/svc-x/src/pay.ts no longer has: fix COVERS.md from the code, or the model',
  ]);
  const noFile = tree('| `Settle` | `settle` |');
  noFile['services/svc-x/model/COVERS.md'] = noFile['services/svc-x/model/COVERS.md'].replace(' (`services/svc-x/src/pay.ts`)', '');
  assert.deepEqual(errorsOf(noFile), ['services/svc-x/model/COVERS.md: the row "`Settle`" names `settle` and no file to find them in']);
});

test('project-state#4355 A3 planted: a call with arguments, a header name, prose paths and fences are read, other files are not names', () => {
  const tla = '---- MODULE M ----\n====\n';
  const tree = (cover, code = 'fn drive() {}\nfn with_lock() {}\nfn held_bank() {}\nfn move_() {}\n') => ({
    'services/svc-x/model/M.tla': tla,
    'services/svc-x/model/check.sh': '#!/bin/sh\n',
    'services/svc-x/model/COVERS.md': cover,
    'services/svc-x/src/pay.rs': code,
  });
  const table = (head, row, after = '') =>
    ['## What it covers', '', `| Step | ${head} |`, '| --- | --- |', `| \`S\` | ${row} |`, '', after].join('\n');
  const errorsOf = (files) => {
    const dir = scratch(files);
    try {
      return plan(dir, ['docs/x.md']).errors;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  const head = 'Code (`services/svc-x/src/pay.rs`, `drive`)';
  const row = '`with_lock(d.store, &w.gate, ...)`, `held_bank(...).move_`';
  // Known good: callee names, a header name, another kind of file, a cited line, a fenced block with backticks inside.
  const good = table(head, `${row}, \`M.cfg\`, \`services/svc-x/src/pay.rs:2\``, '```\nlet x = `not_a_name`;\n```\n');
  assert.deepEqual(errorsOf(tree(good)), []);
  // A callee renamed, though its arguments are in the span.
  assert.deepEqual(errorsOf(tree(table(head, row), 'fn drive() {}\nfn lock_with() {}\nfn held_bank() {}\nfn move_() {}\n')), [
    'services/svc-x/model/COVERS.md: the row "`S`" names `with_lock`, which services/svc-x/src/pay.rs no longer has: fix COVERS.md from the code, or the model',
  ]);
  // A name in the column's header renamed.
  assert.deepEqual(errorsOf(tree(table(head, row), 'fn steer() {}\nfn with_lock() {}\nfn held_bank() {}\nfn move_() {}\n')), [
    'services/svc-x/model/COVERS.md: the row "Step (the header)" names `drive`, which services/svc-x/src/pay.rs no longer has: fix COVERS.md from the code, or the model',
  ]);
  // A path from the root written outside backticks still fails when gone (project-state#2962).
  assert.deepEqual(errorsOf(tree(table(head, row, 'Proven by services/svc-x/src/gone.test.ts.'))), [
    'services/svc-x/model/COVERS.md names services/svc-x/src/gone.test.ts, which is gone: the model no longer covers it; fix COVERS.md or the model',
  ]);
});
