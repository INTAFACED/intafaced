import { test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, chmodSync, copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ownTemp } from './own-temp.test-util.mjs';

process.env.TMPDIR = ownTemp();

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const git = (cwd, ...a) =>
  execFileSync('git', a, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
const BUILDER = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CI' && k !== 'GITHUB_ACTIONS'));

// No clean-up after each step, nothing that has to survive a power cut, and no signature of whoever runs this.
const THROWAWAY = `[gc]
\tauto = 0
[maintenance]
\tauto = false
[receive]
\tautogc = false
[core]
\tfsync = none
[commit]
\tgpgsign = false
[user]
\temail = t@example.invalid
\tname = t
`;
// The remote is named from the checkout, so that a copy pushes to the remote copied with it.
const CHECKOUT = `${THROWAWAY}[remote "origin"]
\turl = ../remote.git
\tfetch = +refs/heads/*:refs/remotes/origin/*
`;
/** One program to its end, without holding up the other tests. */
const run = (command, args, { input = '', ...options }) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, { ...options, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (text) => (stdout += text));
    child.stderr.setEncoding('utf8').on('data', (text) => (stderr += text));
    child.on('error', reject).on('close', (status) => resolve({ status, stdout, stderr }));
    child.stdin.on('error', () => undefined).end(input);
  });

let free = Math.min(4, availableParallelism());
const waiting = [];
/** Every test has repositories of its own and mostly waits for a push, so a few run at once. Each still reports for itself. */
function test(name, body) {
  const work = (async () => {
    if (free > 0) free -= 1;
    else await new Promise((resolve) => waiting.push(resolve));
    try {
      await body();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else free += 1;
    }
  })();
  work.catch(() => undefined);
  nodeTest(name, () => work);
}

const TEMP = mkdtempSync(join(tmpdir(), 'pre-push-'));

function writeAll(work, files) {
  for (const [f, body] of Object.entries(files)) {
    mkdirSync(dirname(join(work, f)), { recursive: true });
    writeFileSync(join(work, f), body);
  }
}

const planted = new Map();
/** The remote and the checkout as every test finds them, on `feat` with nothing changed yet: made once for each `base`, then copied. */
function plantedOn(base) {
  const key = JSON.stringify(base);
  if (planted.has(key)) return planted.get(key);
  const dir = join(TEMP, `base-${planted.size}`);
  const remote = join(dir, 'remote.git');
  const work = join(dir, 'work');
  execFileSync('git', ['init', '-q', '-b', 'main', '--template=', work]);
  appendFileSync(join(work, '.git', 'config'), CHECKOUT);
  mkdirSync(join(work, '.githooks'), { recursive: true });
  // The few seconds a push gives the lint are for people who wait; a crowded test machine may take longer (lint-ratchet.test.mjs holds the limit).
  const hook = readFileSync(join(ROOT, '.githooks', 'pre-push'), 'utf8').replace(/--within \d+ /, '--within 120 ');
  writeFileSync(join(work, '.githooks', 'pre-push'), hook);
  chmodSync(join(work, '.githooks', 'pre-push'), 0o755);
  mkdirSync(join(work, 'tooling', 'scripts'), { recursive: true });
  writeFileSync(join(work, '.gitignore'), 'node_modules\n');
  writeFileSync(join(work, 'README.md'), 'base\n');
  writeAll(work, base);
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '-m', 'base');
  git(work, 'clone', '-q', '--bare', '--template=', '.', remote);
  appendFileSync(join(remote, 'config'), THROWAWAY);
  git(work, 'update-ref', 'refs/remotes/origin/main', 'main');
  git(work, 'config', 'core.hooksPath', '.githooks');
  git(work, 'checkout', '-q', '-b', 'feat');
  planted.set(key, dir);
  return dir;
}

function plant({ prettier = null, oxlint = false, base = {}, change = {} } = {}) {
  const dir = mkdtempSync(join(TEMP, 'test-'));
  const work = join(dir, 'work');
  cpSync(plantedOn(base), dir, { recursive: true, preserveTimestamps: true });
  if (prettier !== null) {
    mkdirSync(join(work, 'node_modules', '.bin'), { recursive: true });
    writeFileSync(join(work, 'node_modules', '.bin', 'prettier'), `#!/bin/sh\n${prettier}\n`);
    chmodSync(join(work, 'node_modules', '.bin', 'prettier'), 0o755);
  }
  if (oxlint) {
    writeFileSync(join(work, 'node_modules', '.bin', 'oxlint'), `#!/bin/sh\nexec '${join(ROOT, 'node_modules', '.bin', 'oxlint')}' "$@"\n`);
    chmodSync(join(work, 'node_modules', '.bin', 'oxlint'), 0o755);
  }
  writeAll(work, { 'src/a.ts': 'export const a = 1;\n', ...change });
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '-m', 'change');
  const push = async (ref = 'feat', env = BUILDER) => {
    const r = await run('git', ['push', 'origin', `HEAD:refs/heads/${ref}`], { cwd: work, env });
    return { code: r.status, out: `${r.stdout}${r.stderr}` };
  };
  return { push, work, done: () => rmSync(dir, { recursive: true, force: true }) };
}

const RED_SCAN = {
  'tooling/ci/secret-scan.mjs': `console.log('scan ran');\nprocess.exit(1);\n`,
};

test('a direct push to main is still refused, before any check runs', async () => {
  const p = plant({ prettier: 'exit 0', base: RED_SCAN });
  try {
    const r = await p.push('main');
    assert.notEqual(r.code, 0, r.out);
    assert.match(r.out, /Direct push to main refused/);
    assert.doesNotMatch(r.out, /scan ran/);
  } finally {
    p.done();
  }
});

test('a push that only deletes a branch runs no checks', async () => {
  const p = plant({ prettier: 'exit 0', base: RED_SCAN });
  try {
    git(p.work, 'push', '-q', '--no-verify', 'origin', 'HEAD:refs/heads/gone');
    const r = await run('git', ['push', 'origin', ':refs/heads/gone'], { cwd: p.work, env: BUILDER });
    assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
    assert.doesNotMatch(`${r.stdout}${r.stderr}`, /\bran\b/);
  } finally {
    p.done();
  }
});

const RATCHET = Object.fromEntries(
  execFileSync('git', ['ls-files', '--', '.oxlintrc.json', 'tooling/lint', 'tooling/ci/lint-ratchet.mjs', 'tooling/scripts/is-entry.mjs'], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  })
    .split('\n')
    .filter(Boolean)
    .map((f) => [f, readFileSync(join(ROOT, f), 'utf8')]),
);
const COPY = 'apps/customer/src/features/more/agents-catalogue-copy.ts';
const copy = (lines) => ({ [COPY]: `export const en = {\n  windowState: 'State',\n${lines.map((l) => `  ${l}\n`).join('')}};\n` });

test('a push that raises a lint rule in the files it touches is refused, named, as CI would (J-agents-01 a6e6a2e3, replayed)', async () => {
  const p = plant({
    prettier: 'exit 0',
    oxlint: true,
    base: { ...RATCHET, ...copy([]) },
    change: copy(["paidFrom: 'Paid from',", "paidOwed: 'Owed, not collected yet',"]),
  });
  try {
    const started = Date.now();
    const r = await p.push();
    assert.notEqual(r.code, 0, r.out);
    assert.match(
      r.out,
      /garden\/no-promise-copy rose from 0 to 1 in the touched files \(apps\/customer\/src\/features\/more\/agents-catalogue-copy\.ts\)/,
    );
    assert.match(r.out, /- lint-ratchet/);
    assert.ok(Date.now() - started < 20_000, `the push took ${Date.now() - started} ms`);
  } finally {
    p.done();
  }
});

test('a rule main gained after the branch was cut refuses the push though origin/main is stale (J-derivatives-04 ea7d4f6c, replayed)', async () => {
  const off = JSON.parse(RATCHET['.oxlintrc.json']);
  off.rules['garden/no-history-comment'] = 'off';
  const file = 'apps/customer/tests/real-app/J-x.pw.mjs';
  const p = plant({
    prettier: 'exit 0',
    oxlint: true,
    base: { ...RATCHET, '.oxlintrc.json': JSON.stringify(off, null, 2) },
    change: { [file]: '// The rule comes from project-state row d12.\nexport const x = 1;\n' },
  });
  try {
    const stale = git(p.work, 'rev-parse', 'origin/main').trim();
    git(p.work, 'checkout', '-q', 'main');
    writeFileSync(join(p.work, '.oxlintrc.json'), RATCHET['.oxlintrc.json']);
    git(p.work, 'commit', '-q', '-am', 'main gains a rule');
    git(p.work, 'push', '-q', '--no-verify', 'origin', 'main');
    git(p.work, 'update-ref', 'refs/remotes/origin/main', stale);
    git(p.work, 'checkout', '-q', 'feat');
    const r = await p.push();
    assert.notEqual(r.code, 0, r.out);
    assert.match(r.out, /garden\/no-history-comment\[private-record\] rose from 0 to 1/);
    assert.match(r.out, /apps\/customer\/tests\/real-app\/J-x\.pw\.mjs:1 {2}\[private-record\]/);
    assert.match(r.out, /- lint-ratchet/);
  } finally {
    p.done();
  }
});

test('no oxlint in the worktree: the push is refused, with how to install it, never let through unchecked', async () => {
  const p = plant({ prettier: 'exit 0', base: { ...RATCHET, ...copy([]) }, change: copy(["paidOwed: 'Owed, not collected yet',"]) });
  try {
    const r = await p.push();
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /lint-ratchet needs this worktree's oxlint — push refused\. Install it: pnpm install --frozen-lockfile/);
  } finally {
    p.done();
  }
});

// Catches: the lint gone from the push again, one that can't run holding a push up, a push that hides it was not linted, and any
// of this reaching the launch.
test("until the launch a finding refuses the push, a linter that can't run says so and lets it through; any other word is strict", async () => {
  const phase = (word) => ({ 'tooling/ci/phase.mjs': `export const PHASE = '${word}';\n` });
  const red = copy(["paidOwed: 'Owed, not collected yet',"]);
  const clean = copy(["windowSize: 'Size',"]);
  for (const [base, change, oxlint, code, says] of [
    [phase('building'), red, true, 1, /garden\/no-promise-copy rose from 0 to 1[^]*- lint-ratchet\n/],
    [phase('building'), clean, true, 0, null],
    [phase('building'), red, false, 0, /not linted here: the push goes on, and GitHub lints it/],
    [phase('launch'), red, false, 1, /- lint-ratchet \(no oxlint\)/],
    [phase('bulding'), red, false, 1, /- lint-ratchet \(no oxlint\)/],
    [{ ...RED_SCAN, ...phase('building') }, clean, true, 1, /- secrets/],
  ]) {
    const p = plant({ prettier: 'exit 0', oxlint, base: { ...RATCHET, ...base, ...copy([]) }, change });
    try {
      const r = await p.push();
      assert.equal(r.code, code, r.out);
      if (says) assert.match(r.out, says);
      else assert.doesNotMatch(r.out, /lint/);
    } finally {
      p.done();
    }
  }
});

test('a pushed workflow that may write statuses is refused, named; one that only reads goes through', async () => {
  const workflow = (perm) =>
    `on: pull_request\npermissions:\n  ${perm}\njobs:\n  j:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: echo\n`;
  for (const [perm, code] of [
    ['statuses: write', 1],
    ['statuses: read', 0],
  ]) {
    const p = plant({ prettier: 'exit 0', change: { '.github/workflows/w.yml': workflow(perm) } });
    try {
      mkdirSync(join(p.work, 'tooling', 'ci'), { recursive: true });
      copyFileSync(join(ROOT, 'tooling', 'ci', 'workflow-writes.mjs'), join(p.work, 'tooling', 'ci', 'workflow-writes.mjs'));
      const r = await p.push('feat', { ...BUILDER, WORKFLOW_YAML_DIR: ROOT });
      assert.equal(r.code, code, r.out);
      if (code) {
        assert.match(r.out, /workflows may not write commit statuses or checks/);
        assert.match(r.out, /- workflow writes/);
      }
    } finally {
      p.done();
    }
  }
});

const pushRefs = async (p, ...refs) => {
  const args = ['push', 'origin', ...refs.map((r) => `HEAD:refs/heads/${r}`)];
  const { status, stdout, stderr } = await run('git', args, { cwd: p.work, env: BUILDER });
  return { code: status, out: `${stdout}${stderr}` };
};

// Catches: a proto/* branch riding along lets another branch, or main, past its checks.
test('a push that sends a proto/* branch with another branch runs every check, and with main is refused', async () => {
  const p = plant({ prettier: 'exit 0', base: RED_SCAN });
  try {
    const r = await pushRefs(p, 'proto/a', 'feat/a');
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /- secrets/);
    const m = await pushRefs(p, 'proto/a', 'main');
    assert.equal(m.code, 1, m.out);
    assert.match(m.out, /Direct push to main refused/);
  } finally {
    p.done();
  }
});

// Catches: the proto/* skip moved above the workflow-writes refusal, so a trial's workflow could write statuses the moment it is pushed.
test('a proto/* push that adds a workflow which may write statuses or checks is refused, named', async () => {
  for (const perm of ['statuses: write', 'checks: write']) {
    const workflow = `on: push\npermissions:\n  ${perm}\njobs:\n  j:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: echo\n`;
    const p = plant({ prettier: 'exit 0', change: { '.github/workflows/w.yml': workflow } });
    try {
      mkdirSync(join(p.work, 'tooling', 'ci'), { recursive: true });
      copyFileSync(join(ROOT, 'tooling', 'ci', 'workflow-writes.mjs'), join(p.work, 'tooling', 'ci', 'workflow-writes.mjs'));
      const r = await p.push('proto/direction-x', { ...BUILDER, WORKFLOW_YAML_DIR: ROOT });
      assert.equal(r.code, 1, r.out);
      assert.match(r.out, /workflows may not write commit statuses or checks/);
      assert.match(r.out, /- workflow writes/);
    } finally {
      p.done();
    }
  }
});

// Catches: the proto/* skip dropping the secret scan with the quality checks, so a trial could publish a credential.
test('a proto/* push that adds a credential-shaped literal is refused by the secret scan; a clean one goes through', async () => {
  const url = ['postgres://', 'admin', ':', 'Zq8vT3kLw9pXr2', '@db.internal:5432/app'].join('');
  for (const [body, code] of [
    [`database:\n  url: ${url}\n`, 1],
    ['database:\n  url: ${DATABASE_URL}\n', 0],
  ]) {
    const p = plant({ prettier: 'exit 0', change: { 'config/app.yml': body } });
    try {
      mkdirSync(join(p.work, 'tooling', 'ci'), { recursive: true });
      copyFileSync(join(ROOT, 'tooling', 'ci', 'secret-scan.mjs'), join(p.work, 'tooling', 'ci', 'secret-scan.mjs'));
      const r = await p.push('proto/direction-x');
      assert.equal(r.code, code, r.out);
      if (code) {
        assert.match(r.out, /SECRET SCAN FAILED/);
        assert.match(r.out, /- secrets/);
      }
    } finally {
      p.done();
    }
  }
});

// Catches: the secret scan skipped when a proto/* trial shares no history with origin/main, so its changed files come up empty.
test('an orphan proto/* trial with a credential-shaped literal is refused by the secret scan', async () => {
  const url = ['postgres://', 'admin', ':', 'Zq8vT3kLw9pXr2', '@db.internal:5432/app'].join('');
  const p = plant({ prettier: 'exit 0' });
  try {
    git(p.work, 'checkout', '-q', '--orphan', 'trial');
    git(p.work, 'rm', '-rq', '--cached', '.');
    mkdirSync(join(p.work, 'config'), { recursive: true });
    writeFileSync(join(p.work, 'config', 'app.yml'), `database:\n  url: ${url}\n`);
    mkdirSync(join(p.work, 'tooling', 'ci'), { recursive: true });
    copyFileSync(join(ROOT, 'tooling', 'ci', 'secret-scan.mjs'), join(p.work, 'tooling', 'ci', 'secret-scan.mjs'));
    git(p.work, 'add', 'config/app.yml', 'tooling/ci/secret-scan.mjs');
    git(p.work, 'commit', '-q', '-m', 'orphan trial');
    const r = await p.push('proto/orphan');
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /SECRET SCAN FAILED/);
    assert.match(r.out, /- secrets/);
  } finally {
    p.done();
  }
});

test('a push touching no workflow file skips spawning workflow-writes.mjs', async () => {
  const p = plant({
    prettier: 'exit 0',
    base: { 'tooling/ci/workflow-writes.mjs': "console.error('workflow-writes ran unexpectedly');\nprocess.exit(1);\n" },
  });
  try {
    const r = await p.push();
    assert.equal(r.code, 0, r.out);
    assert.doesNotMatch(r.out, /workflow-writes ran unexpectedly/);
  } finally {
    p.done();
  }
});

test('renaming a file into .github/workflows/ still invokes workflow-writes.mjs and refuses checks: write', async () => {
  const badWorkflow =
    'on: pull_request\npermissions:\n  checks: write\njobs:\n  j:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: echo\n';
  const p = plant({ prettier: 'exit 0', base: { 'draft-workflow.yml': badWorkflow } });
  try {
    mkdirSync(join(p.work, '.github', 'workflows'), { recursive: true });
    mkdirSync(join(p.work, 'tooling', 'ci'), { recursive: true });
    copyFileSync(join(ROOT, 'tooling', 'ci', 'workflow-writes.mjs'), join(p.work, 'tooling', 'ci', 'workflow-writes.mjs'));
    git(p.work, 'mv', 'draft-workflow.yml', '.github/workflows/renamed.yml');
    git(p.work, 'commit', '-q', '-m', 'rename into workflows');
    const r = await p.push('feat', { ...BUILDER, WORKFLOW_YAML_DIR: ROOT });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /workflows may not write commit statuses or checks/);
    assert.match(r.out, /- workflow writes/);
  } finally {
    p.done();
  }
});

test('an orphan push with no merge-base against origin/main still invokes workflow-writes.mjs and refuses checks: write', async () => {
  const badWorkflow = 'on: push\npermissions:\n  checks: write\njobs:\n  j:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: echo\n';
  const p = plant({ prettier: 'exit 0' });
  try {
    git(p.work, 'checkout', '-q', '--orphan', 'orphan-wf');
    git(p.work, 'rm', '-rq', '--cached', '.');
    mkdirSync(join(p.work, '.github', 'workflows'), { recursive: true });
    writeFileSync(join(p.work, '.github', 'workflows', 'bad.yml'), badWorkflow);
    mkdirSync(join(p.work, 'tooling', 'ci'), { recursive: true });
    copyFileSync(join(ROOT, 'tooling', 'ci', 'workflow-writes.mjs'), join(p.work, 'tooling', 'ci', 'workflow-writes.mjs'));
    git(p.work, 'add', '.github/workflows/bad.yml', 'tooling/ci/workflow-writes.mjs');
    git(p.work, 'commit', '-q', '-m', 'orphan bad workflow');
    const r = await p.push('orphan-wf', { ...BUILDER, WORKFLOW_YAML_DIR: ROOT });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /workflows may not write commit statuses or checks/);
    assert.match(r.out, /- workflow writes/);
  } finally {
    p.done();
  }
});

// Catches: git C-quoting paths containing quotes/backslashes (even with core.quotePath=false) bypassing workflow-writes detection.
test('a workflow filename containing a double-quote still invokes workflow-writes.mjs and refuses checks: write', async () => {
  const badWorkflow =
    'on: pull_request\npermissions:\n  checks: write\njobs:\n  j:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: echo\n';
  const p = plant({ prettier: 'exit 0', change: { '.github/workflows/a"b.yml': badWorkflow } });
  try {
    mkdirSync(join(p.work, 'tooling', 'ci'), { recursive: true });
    copyFileSync(join(ROOT, 'tooling', 'ci', 'workflow-writes.mjs'), join(p.work, 'tooling', 'ci', 'workflow-writes.mjs'));
    const r = await p.push('feat', { ...BUILDER, WORKFLOW_YAML_DIR: ROOT });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /workflows may not write commit statuses or checks/);
    assert.match(r.out, /- workflow writes/);
  } finally {
    p.done();
  }
});

// Catches: silent failure of git diff enumeration letting a push past secret-scan/workflow-writes.
test('a git diff enumeration error fails closed and refuses the push', async () => {
  const p = plant({ prettier: 'exit 0' });
  const shimDir = mkdtempSync(join(tmpdir(), 'pre-push-git-shim-'));
  try {
    const realGit = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
    const shimGit = join(shimDir, 'git');
    writeFileSync(
      shimGit,
      `#!/bin/sh\nif [ "$1" = "diff" ]; then echo "simulated diff failure" >&2; exit 128; fi\nexec "${realGit}" "$@"\n`,
    );
    chmodSync(shimGit, 0o755);
    const sha = git(p.work, 'rev-parse', 'HEAD').trim();
    const r = await run('/bin/sh', [join(p.work, '.githooks', 'pre-push'), 'origin', 'https://example.invalid/repo.git'], {
      cwd: p.work,
      input: `refs/heads/feat ${sha} refs/heads/feat 0000000000000000000000000000000000000000\n`,
      env: { ...BUILDER, PATH: `${shimDir}:${BUILDER.PATH ?? ''}` },
    });
    const out = `${r.stdout}${r.stderr}`;
    assert.equal(r.status, 1, out);
    assert.match(out, /failed to enumerate changed files/);
    assert.match(out, /- file enumeration/);
  } finally {
    rmSync(shimDir, { recursive: true, force: true });
    p.done();
  }
});
