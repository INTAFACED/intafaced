import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const git = (cwd, ...a) =>
  execFileSync('git', a, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
const BUILDER = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CI' && k !== 'GITHUB_ACTIONS'));

function plant({ prettier = null, oxlint = false, base = {}, change = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pre-push-'));
  const remote = join(dir, 'remote.git');
  const work = join(dir, 'work');
  execFileSync('git', ['init', '-q', '--bare', remote]);
  execFileSync('git', ['init', '-q', '-b', 'main', work]);
  git(work, 'config', 'user.email', 't@example.invalid');
  git(work, 'config', 'user.name', 't');
  mkdirSync(join(work, '.githooks'), { recursive: true });
  copyFileSync(join(ROOT, '.githooks', 'pre-push'), join(work, '.githooks', 'pre-push'));
  chmodSync(join(work, '.githooks', 'pre-push'), 0o755);
  mkdirSync(join(work, 'tooling', 'scripts'), { recursive: true });
  writeFileSync(join(work, '.gitignore'), 'node_modules\n');
  writeFileSync(join(work, 'README.md'), 'base\n');
  const write = (files) => {
    for (const [f, body] of Object.entries(files)) {
      mkdirSync(dirname(join(work, f)), { recursive: true });
      writeFileSync(join(work, f), body);
    }
  };
  write(base);
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '-m', 'base');
  git(work, 'remote', 'add', 'origin', remote);
  git(work, 'push', '-q', 'origin', 'main');
  git(work, 'fetch', '-q', 'origin');
  git(work, 'config', 'core.hooksPath', '.githooks');
  if (prettier !== null) {
    mkdirSync(join(work, 'node_modules', '.bin'), { recursive: true });
    writeFileSync(join(work, 'node_modules', '.bin', 'prettier'), `#!/bin/sh\n${prettier}\n`);
    chmodSync(join(work, 'node_modules', '.bin', 'prettier'), 0o755);
  }
  if (oxlint) {
    writeFileSync(join(work, 'node_modules', '.bin', 'oxlint'), `#!/bin/sh\nexec '${join(ROOT, 'node_modules', '.bin', 'oxlint')}' "$@"\n`);
    chmodSync(join(work, 'node_modules', '.bin', 'oxlint'), 0o755);
  }
  git(work, 'checkout', '-q', '-b', 'feat');
  mkdirSync(join(work, 'src'), { recursive: true });
  writeFileSync(join(work, 'src', 'a.ts'), 'export const a = 1;\n');
  write(change);
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '-m', 'change');
  const push = (ref = 'feat', env = BUILDER) => {
    const r = spawnSync('git', ['push', 'origin', `HEAD:refs/heads/${ref}`], { cwd: work, encoding: 'utf8', env });
    return { code: r.status, out: `${r.stdout}${r.stderr}` };
  };
  return { push, work, done: () => rmSync(dir, { recursive: true, force: true }) };
}

const RED_SCAN = {
  'tooling/ci/secret-scan.mjs': `console.log('scan ran');\nprocess.exit(1);\n`,
};

test('a direct push to main is still refused, before any check runs', () => {
  const p = plant({ prettier: 'exit 0', base: RED_SCAN });
  try {
    const r = p.push('main');
    assert.notEqual(r.code, 0, r.out);
    assert.match(r.out, /Direct push to main refused/);
    assert.doesNotMatch(r.out, /scan ran/);
  } finally {
    p.done();
  }
});

test('a push that only deletes a branch runs no checks', () => {
  const p = plant({ prettier: 'exit 0', base: RED_SCAN });
  try {
    git(p.work, 'push', '-q', '--no-verify', 'origin', 'HEAD:refs/heads/gone');
    const r = spawnSync('git', ['push', 'origin', ':refs/heads/gone'], { cwd: p.work, encoding: 'utf8', env: BUILDER });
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

test('a push that raises a lint rule in the files it touches is refused, named, as CI would (J-agents-01 a6e6a2e3, replayed)', () => {
  const p = plant({
    prettier: 'exit 0',
    oxlint: true,
    base: { ...RATCHET, ...copy([]) },
    change: copy(["paidFrom: 'Paid from',", "paidOwed: 'Owed, not collected yet',"]),
  });
  try {
    const started = Date.now();
    const r = p.push();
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

test('a rule main gained after the branch was cut refuses the push though origin/main is stale (J-derivatives-04 ea7d4f6c, replayed)', () => {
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
    const r = p.push();
    assert.notEqual(r.code, 0, r.out);
    assert.match(r.out, /garden\/no-history-comment\[private-record\] rose from 0 to 1/);
    assert.match(r.out, /apps\/customer\/tests\/real-app\/J-x\.pw\.mjs:1 {2}\[private-record\]/);
    assert.match(r.out, /- lint-ratchet/);
  } finally {
    p.done();
  }
});

test('no oxlint in the worktree: the push is refused, with how to install it, never let through unchecked', () => {
  const p = plant({ prettier: 'exit 0', base: { ...RATCHET, ...copy([]) }, change: copy(["paidOwed: 'Owed, not collected yet',"]) });
  try {
    const r = p.push();
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /lint-ratchet needs this worktree's oxlint — push refused\. Install it: pnpm install --frozen-lockfile/);
  } finally {
    p.done();
  }
});

test('until the launch a push waits for no lint and needs no install, and a secret still stops it; any other word is strict', () => {
  const phase = (word) => ({ 'tooling/ci/phase.mjs': `export const PHASE = '${word}';\n` });
  const change = copy(["paidOwed: 'Owed, not collected yet',"]);
  for (const [base, code] of [
    [{ ...RATCHET, ...phase('building') }, 0],
    [{ ...RATCHET, ...phase('launch') }, 1],
    [{ ...RATCHET, ...phase('bulding') }, 1],
    [{ ...RATCHET, ...RED_SCAN, ...phase('building') }, 1],
  ]) {
    const p = plant({ prettier: 'exit 0', base: { ...base, ...copy([]) }, change });
    try {
      const r = p.push();
      assert.equal(r.code, code, r.out);
      if (base[Object.keys(RED_SCAN)[0]]) assert.match(r.out, /- secrets/);
    } finally {
      p.done();
    }
  }
});

test('a pushed workflow that may write statuses is refused, named; one that only reads goes through', () => {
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
      const r = p.push('feat', { ...BUILDER, WORKFLOW_YAML_DIR: ROOT });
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

const pushRefs = (p, ...refs) =>
  (({ status, stdout, stderr }) => ({ code: status, out: `${stdout}${stderr}` }))(
    spawnSync('git', ['push', 'origin', ...refs.map((r) => `HEAD:refs/heads/${r}`)], { cwd: p.work, encoding: 'utf8', env: BUILDER }),
  );

// Catches: a proto/* branch riding along lets another branch, or main, past its checks.
test('a push that sends a proto/* branch with another branch runs every check, and with main is refused', () => {
  const p = plant({ prettier: 'exit 0', base: RED_SCAN });
  try {
    const r = pushRefs(p, 'proto/a', 'feat/a');
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /- secrets/);
    const m = pushRefs(p, 'proto/a', 'main');
    assert.equal(m.code, 1, m.out);
    assert.match(m.out, /Direct push to main refused/);
  } finally {
    p.done();
  }
});

// Catches: the proto/* skip moved above the workflow-writes refusal, so a trial's workflow could write statuses the moment it is pushed.
test('a proto/* push that adds a workflow which may write statuses or checks is refused, named', () => {
  for (const perm of ['statuses: write', 'checks: write']) {
    const workflow = `on: push\npermissions:\n  ${perm}\njobs:\n  j:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: echo\n`;
    const p = plant({ prettier: 'exit 0', change: { '.github/workflows/w.yml': workflow } });
    try {
      mkdirSync(join(p.work, 'tooling', 'ci'), { recursive: true });
      copyFileSync(join(ROOT, 'tooling', 'ci', 'workflow-writes.mjs'), join(p.work, 'tooling', 'ci', 'workflow-writes.mjs'));
      const r = p.push('proto/direction-x', { ...BUILDER, WORKFLOW_YAML_DIR: ROOT });
      assert.equal(r.code, 1, r.out);
      assert.match(r.out, /workflows may not write commit statuses or checks/);
      assert.match(r.out, /- workflow writes/);
    } finally {
      p.done();
    }
  }
});

// Catches: the proto/* skip dropping the secret scan with the quality checks, so a trial could publish a credential.
test('a proto/* push that adds a credential-shaped literal is refused by the secret scan; a clean one goes through', () => {
  const url = ['postgres://', 'admin', ':', 'Zq8vT3kLw9pXr2', '@db.internal:5432/app'].join('');
  for (const [body, code] of [
    [`database:\n  url: ${url}\n`, 1],
    ['database:\n  url: ${DATABASE_URL}\n', 0],
  ]) {
    const p = plant({ prettier: 'exit 0', change: { 'config/app.yml': body } });
    try {
      mkdirSync(join(p.work, 'tooling', 'ci'), { recursive: true });
      copyFileSync(join(ROOT, 'tooling', 'ci', 'secret-scan.mjs'), join(p.work, 'tooling', 'ci', 'secret-scan.mjs'));
      const r = p.push('proto/direction-x');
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
test('an orphan proto/* trial with a credential-shaped literal is refused by the secret scan', () => {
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
    const r = p.push('proto/orphan');
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /SECRET SCAN FAILED/);
    assert.match(r.out, /- secrets/);
  } finally {
    p.done();
  }
});

test('a push touching no workflow file skips spawning workflow-writes.mjs', () => {
  const p = plant({
    prettier: 'exit 0',
    base: { 'tooling/ci/workflow-writes.mjs': "console.error('workflow-writes ran unexpectedly');\nprocess.exit(1);\n" },
  });
  try {
    const r = p.push();
    assert.equal(r.code, 0, r.out);
    assert.doesNotMatch(r.out, /workflow-writes ran unexpectedly/);
  } finally {
    p.done();
  }
});

test('renaming a file into .github/workflows/ still invokes workflow-writes.mjs and refuses checks: write', () => {
  const badWorkflow =
    'on: pull_request\npermissions:\n  checks: write\njobs:\n  j:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: echo\n';
  const p = plant({ prettier: 'exit 0', base: { 'draft-workflow.yml': badWorkflow } });
  try {
    mkdirSync(join(p.work, '.github', 'workflows'), { recursive: true });
    mkdirSync(join(p.work, 'tooling', 'ci'), { recursive: true });
    copyFileSync(join(ROOT, 'tooling', 'ci', 'workflow-writes.mjs'), join(p.work, 'tooling', 'ci', 'workflow-writes.mjs'));
    git(p.work, 'mv', 'draft-workflow.yml', '.github/workflows/renamed.yml');
    git(p.work, 'commit', '-q', '-m', 'rename into workflows');
    const r = p.push('feat', { ...BUILDER, WORKFLOW_YAML_DIR: ROOT });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /workflows may not write commit statuses or checks/);
    assert.match(r.out, /- workflow writes/);
  } finally {
    p.done();
  }
});

test('an orphan push with no merge-base against origin/main still invokes workflow-writes.mjs and refuses checks: write', () => {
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
    const r = p.push('orphan-wf', { ...BUILDER, WORKFLOW_YAML_DIR: ROOT });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /workflows may not write commit statuses or checks/);
    assert.match(r.out, /- workflow writes/);
  } finally {
    p.done();
  }
});

// Catches: git C-quoting paths containing quotes/backslashes (even with core.quotePath=false) bypassing workflow-writes detection.
test('a workflow filename containing a double-quote still invokes workflow-writes.mjs and refuses checks: write', () => {
  const badWorkflow =
    'on: pull_request\npermissions:\n  checks: write\njobs:\n  j:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: echo\n';
  const p = plant({ prettier: 'exit 0', change: { '.github/workflows/a"b.yml': badWorkflow } });
  try {
    mkdirSync(join(p.work, 'tooling', 'ci'), { recursive: true });
    copyFileSync(join(ROOT, 'tooling', 'ci', 'workflow-writes.mjs'), join(p.work, 'tooling', 'ci', 'workflow-writes.mjs'));
    const r = p.push('feat', { ...BUILDER, WORKFLOW_YAML_DIR: ROOT });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /workflows may not write commit statuses or checks/);
    assert.match(r.out, /- workflow writes/);
  } finally {
    p.done();
  }
});

// Catches: silent failure of git diff enumeration letting a push past secret-scan/workflow-writes.
test('a git diff enumeration error fails closed and refuses the push', () => {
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
    const r = spawnSync('/bin/sh', [join(p.work, '.githooks', 'pre-push'), 'origin', 'https://example.invalid/repo.git'], {
      cwd: p.work,
      input: `refs/heads/feat ${sha} refs/heads/feat 0000000000000000000000000000000000000000\n`,
      encoding: 'utf8',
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
