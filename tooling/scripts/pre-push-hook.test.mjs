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

function plant({ prettier = null, oxlint = false, ciChecks = 'process.exit(0);', base = {}, change = {} } = {}) {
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
  writeFileSync(join(work, 'tooling', 'scripts', 'ci-checks.mjs'), `${ciChecks}\n`);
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

test('no node_modules here or in the main checkout: the push goes through', () => {
  const p = plant();
  try {
    const r = p.push();
    assert.equal(r.code, 0, r.out);
    git(p.work, 'checkout', '-q', 'main');
    writeFileSync(join(p.work, 'README.md'), 'main change\n');
    git(p.work, 'commit', '-qam', 'main move');
    git(p.work, 'push', '-q', '--no-verify', 'origin', 'main');
    git(p.work, 'fetch', '-q', 'origin');
    git(p.work, 'checkout', '-q', 'feat');
    writeFileSync(join(p.work, 'README.md'), 'branch conflict\n');
    git(p.work, 'commit', '-qam', 'conflict');
    const c = p.push();
    assert.notEqual(c.code, 0, c.out);
    assert.match(c.out, /merge conflict with origin\/main/);
    assert.match(c.out, /CONFLICT.*README\.md/);
  } finally {
    p.done();
  }
});

test('a direct push to main is still refused, before any check runs', () => {
  const p = plant({ prettier: 'exit 0', base: { ...scan(false), ...sizeStep(1) }, change: JOURNEY });
  try {
    const r = p.push('main');
    assert.notEqual(r.code, 0, r.out);
    assert.match(r.out, /Direct push to main refused/);
    assert.doesNotMatch(r.out, /journey scan ran|size step/);
  } finally {
    p.done();
  }
});

test('a push that only deletes a branch runs no checks', () => {
  const p = plant({ prettier: 'exit 0', ciChecks: "console.log('ran'); process.exit(1);" });
  try {
    git(p.work, 'push', '-q', '--no-verify', 'origin', 'HEAD:refs/heads/gone');
    const r = spawnSync('git', ['push', 'origin', ':refs/heads/gone'], { cwd: p.work, encoding: 'utf8', env: BUILDER });
    assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
    assert.doesNotMatch(`${r.stdout}${r.stderr}`, /\bran\b/);
  } finally {
    p.done();
  }
});

test("a push CI's Test-diff guard will fail goes through, with the guard's findings and what to write in the description", () => {
  const guard = (code) => ({
    'tooling/ci/test-diff-guard.mjs': `console.log('assertions x: 0');\nconsole.error('✖ test-diff-guard FAILED: planted finding');\nprocess.exit(${code});\n`,
  });
  for (const [code, says] of [
    [1, true],
    [0, false],
  ]) {
    const p = plant({ prettier: 'exit 0', base: guard(code) });
    try {
      const r = p.push();
      assert.equal(r.code, 0, r.out);
      assert.equal(/Test-diff guard will fail this push unless the pull request's description says why/.test(r.out), says, r.out);
      assert.equal(/planted finding/.test(r.out), says, r.out);
    } finally {
      p.done();
    }
  }
});

const MARK = '// Before a push: runs from .githooks/pre-push when the push changes a journey file (it takes under a second).';
const scan = (ok) => ({
  'tooling/scripts/journey-rule.test.mjs': `${MARK}\nconsole.log('journey scan ran');\n${ok ? '' : "throw new Error('planted: a journey file breaks the rule');\n"}`,
  'tooling/scripts/slow.test.mjs': "console.log('slow test ran'); process.exit(1);\n",
});
const JOURNEY = { 'apps/customer/tests/real-app/J-x-01.pw.mjs': 'export const x = 1;\n' };

test('a push that changes a journey file runs the marked journey-file tests, and a red one refuses it, named', () => {
  const p = plant({ prettier: 'exit 0', base: scan(false), change: JOURNEY });
  try {
    const r = p.push();
    assert.notEqual(r.code, 0, r.out);
    assert.match(r.out, /journey-file scans: 1 tooling test file/);
    assert.match(r.out, /planted: a journey file breaks the rule/);
    assert.match(r.out, /tooling test that reads every journey file failed — push refused/);
    assert.doesNotMatch(r.out, /slow test ran/);
  } finally {
    p.done();
  }
});

test('a push that changes a journey file goes through when the marked journey-file tests pass', () => {
  const p = plant({ prettier: 'exit 0', base: scan(true), change: JOURNEY });
  try {
    const r = p.push();
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /journey-file scans: 1 tooling test file/);
    assert.match(r.out, /journey scan ran/);
    assert.doesNotMatch(r.out, /slow test ran/);
  } finally {
    p.done();
  }
});

test('a push with no journey file runs no journey-file tests, even a red one', () => {
  const p = plant({ prettier: 'exit 0', base: scan(false) });
  try {
    const r = p.push();
    assert.equal(r.code, 0, r.out);
    assert.doesNotMatch(r.out, /journey-file scans|journey scan ran/);
  } finally {
    p.done();
  }
});

const RATCHET = Object.fromEntries(
  execFileSync(
    'git',
    [
      'ls-files',
      '--',
      '.oxlintrc.json',
      'tooling/lint',
      'tooling/ci/lint-ratchet.mjs',
      'tooling/ci/exact-revert.mjs',
      'tooling/scripts/is-entry.mjs',
      'tooling/scripts/tool-spawn.mjs',
    ],
    {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
    },
  )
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
    assert.match(r.out, /lint-ratchet failed — push refused/);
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
    assert.match(r.out, /lint-ratchet failed — push refused/);
  } finally {
    p.done();
  }
});

test('a push that adds an `as unknown as` cast is refused in seconds, with the line and the fix', () => {
  const file = 'services/svc-x/src/a.ts';
  const p = plant({
    prettier: 'exit 0',
    oxlint: true,
    base: { ...RATCHET, [file]: 'export const n = 1;\n' },
    change: { [file]: 'export const n = "1" as unknown as number;\n' },
  });
  try {
    const started = Date.now();
    const r = p.push();
    assert.notEqual(r.code, 0, r.out);
    assert.match(r.out, /services\/svc-x\/src\/a\.ts:1 {2}`as unknown as` turns type checking off here: narrow with a type guard/);
    assert.ok(Date.now() - started < 20_000, `the push took ${Date.now() - started} ms`);
  } finally {
    p.done();
  }
});

test('a push that holds every lint rule goes through with the ratchet run', () => {
  const p = plant({
    prettier: 'exit 0',
    oxlint: true,
    base: { ...RATCHET, ...copy([]) },
    change: copy(["paidFrom: 'Paid from',", "paidOwed: 'Owed by the partner',"]),
  });
  try {
    const r = p.push();
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /Lint ratchet: \d+ touched file\(s\)/);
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

const sizeStep = (code) => ({
  'tooling/scripts/review-before-push.mjs': `console.log('size step:', process.argv.slice(2).join(' '));\nprocess.exit(${code});\n`,
});

test("the CI review's size count runs on the pushed head and branch, and its refusal refuses the push", () => {
  const p = plant({ prettier: 'exit 0', base: sizeStep(1) });
  try {
    const head = git(p.work, 'rev-parse', 'HEAD').trim();
    const r = p.push('feat');
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, new RegExp(`size step: --size --head ${head} --branch feat`));
  } finally {
    p.done();
  }
});

test("the size count's pass lets the push through, and a push that only deletes a branch never counts", () => {
  const p = plant({ prettier: 'exit 0', base: sizeStep(0) });
  try {
    const r = p.push('feat');
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /size step: --size --head [0-9a-f]{40} --branch feat/);
    writeFileSync(join(p.work, 'tooling', 'scripts', 'review-before-push.mjs'), sizeStep(1)['tooling/scripts/review-before-push.mjs']);
    const d = spawnSync('git', ['push', 'origin', ':refs/heads/feat'], { cwd: p.work, encoding: 'utf8', env: BUILDER });
    assert.equal(d.status, 0, `${d.stdout}${d.stderr}`);
    assert.doesNotMatch(`${d.stdout}${d.stderr}`, /size step/);
  } finally {
    p.done();
  }
});

const replayStep = (code) => ({
  'tooling/scripts/pre-push-wire-replay.mjs': `console.log('wire replay step');\n${code ? "console.error('✖ @intafaced/svc-trade wire replay does not answer as recorded');\n" : ''}process.exit(${code});\n`,
});

test('a red wire replay refuses the push, named; a green one lets it through (project-state#3682)', () => {
  const p = plant({ prettier: 'exit 0', base: replayStep(1) });
  try {
    const r = p.push();
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /wire replay step/);
    assert.match(r.out, /- wire replay/);
    writeFileSync(
      join(p.work, 'tooling', 'scripts', 'pre-push-wire-replay.mjs'),
      replayStep(0)['tooling/scripts/pre-push-wire-replay.mjs'],
    );
    const g = p.push();
    assert.equal(g.code, 0, g.out);
    assert.match(g.out, /wire replay step/);
  } finally {
    p.done();
  }
});

test('every check runs and every refusal is named in one run, listed at the end (fix/ps-3343-curriculum 09d41f0f86, replayed)', () => {
  const file = 'crates/svc-academy/scripts/record-curriculum.mjs';
  const p = plant({
    prettier: 'exit 0',
    oxlint: true,
    base: { ...RATCHET, [file]: 'export const n = 1;\n', ...sizeStep(1) },
    change: { [file]: 'export const n = 1;\nexport const reply = { then: () => n };\n' },
  });
  try {
    const r = p.push();
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /unicorn\/no-thenable rose from 0 to 1 in the touched files/);
    assert.match(r.out, /size step: --size --head [0-9a-f]{40} --branch feat/);
    assert.match(
      r.out,
      /push refused by 2 check\(s\), each named above, all from this one run:\n {6}- lint-ratchet\n {6}- CI review size \(feat\)\n/,
    );
  } finally {
    p.done();
  }
});

function mainGains(p, files) {
  git(p.work, 'checkout', '-q', 'main');
  git(p.work, 'merge', '-q', '--ff-only', 'origin/main');
  for (const [f, body] of Object.entries(files)) {
    mkdirSync(dirname(join(p.work, f)), { recursive: true });
    writeFileSync(join(p.work, f), body);
  }
  git(p.work, 'add', '-A');
  git(p.work, 'commit', '-q', '-m', 'main moves on');
  git(p.work, 'push', '-q', '--no-verify', 'origin', 'main');
  git(p.work, 'fetch', '-q', 'origin');
  git(p.work, 'checkout', '-q', 'feat');
}
const SKIPPED = /this push adds nothing beyond origin\/main and what the remote already holds; the checks are skipped/;

test('a branch moved to a commit on main skips every check, even a red one', () => {
  const p = plant({ prettier: 'exit 0', base: sizeStep(1) });
  try {
    git(p.work, 'push', '-q', '--no-verify', 'origin', 'origin/main:refs/heads/volt/layer');
    mainGains(p, { 'main.txt': 'main\n' });
    git(p.work, 'checkout', '-q', '--detach', 'origin/main');
    const started = Date.now();
    const r = p.push('volt/layer');
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, SKIPPED);
    assert.doesNotMatch(r.out, /size step/);
    assert.ok(Date.now() - started < 5_000, `the push took ${Date.now() - started} ms`);
  } finally {
    p.done();
  }
});

test('a clean merge of main into the pushed branch skips every check, even a red one', () => {
  const p = plant({ prettier: 'exit 0', base: sizeStep(1) });
  try {
    git(p.work, 'push', '-q', '--no-verify', 'origin', 'HEAD:refs/heads/feat');
    mainGains(p, { 'main.txt': 'main\n' });
    git(p.work, 'merge', '-q', '--no-edit', 'origin/main');
    const r = p.push();
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, SKIPPED);
    assert.doesNotMatch(r.out, /size step/);
  } finally {
    p.done();
  }
});

test('a merge with a conflict resolution, or an edit folded into a clean merge, runs every check (planted red size count)', () => {
  const p = plant({ prettier: 'exit 0', base: sizeStep(1), change: { 'README.md': 'branch\n' } });
  try {
    git(p.work, 'push', '-q', '--no-verify', 'origin', 'HEAD:refs/heads/feat');
    mainGains(p, { 'README.md': 'main\n' });
    spawnSync('git', ['merge', '-q', '--no-edit', 'origin/main'], { cwd: p.work });
    writeFileSync(join(p.work, 'README.md'), 'branch and main\n');
    git(p.work, 'commit', '-q', '-am', 'merge main, resolved');
    const r = p.push();
    assert.equal(r.code, 1, r.out);
    assert.doesNotMatch(r.out, SKIPPED);
    assert.match(r.out, /size step: --size/);
    assert.match(r.out, /push refused by 1 check\(s\)[^\n]*\n {6}- CI review size \(/);
  } finally {
    p.done();
  }
  const q = plant({ prettier: 'exit 0', base: sizeStep(1) });
  try {
    git(q.work, 'push', '-q', '--no-verify', 'origin', 'HEAD:refs/heads/feat');
    mainGains(q, { 'main.txt': 'main\n' });
    git(q.work, 'merge', '-q', '--no-edit', 'origin/main');
    writeFileSync(join(q.work, 'src', 'a.ts'), 'export const a = 2;\n');
    git(q.work, 'commit', '-q', '-a', '--amend', '--no-edit');
    const e = q.push();
    assert.equal(e.code, 1, e.out);
    assert.doesNotMatch(e.out, SKIPPED);
    assert.match(e.out, /push refused by 1 check\(s\)[^\n]*\n {6}- CI review size \(/);
  } finally {
    q.done();
  }
});

test('a new commit on top of a clean merge of main runs every check (planted red size count)', () => {
  const p = plant({ prettier: 'exit 0', base: sizeStep(1) });
  try {
    git(p.work, 'push', '-q', '--no-verify', 'origin', 'HEAD:refs/heads/feat');
    mainGains(p, { 'main.txt': 'main\n' });
    git(p.work, 'merge', '-q', '--no-edit', 'origin/main');
    writeFileSync(join(p.work, 'src', 'b.ts'), 'export const b = 1;\n');
    git(p.work, 'add', '-A');
    git(p.work, 'commit', '-q', '-m', 'new work');
    const r = p.push();
    assert.equal(r.code, 1, r.out);
    assert.doesNotMatch(r.out, SKIPPED);
    assert.match(r.out, /push refused by 1 check\(s\)[^\n]*\n {6}- CI review size \(/);
  } finally {
    p.done();
  }
});

test('a lint rise of the branch’s own, then a clean merge of main, still fails the lint ratchet (planted rise)', () => {
  const p = plant({ prettier: 'exit 0', oxlint: true, base: { ...RATCHET, ...copy([]) } });
  try {
    git(p.work, 'push', '-q', '--no-verify', 'origin', 'HEAD:refs/heads/feat');
    writeFileSync(join(p.work, COPY), copy(["paidOwed: 'Owed, not collected yet',"])[COPY]);
    git(p.work, 'commit', '-q', '-am', 'a promise of later');
    mainGains(p, { 'main.txt': 'main\n' });
    git(p.work, 'merge', '-q', '--no-edit', 'origin/main');
    const r = p.push();
    assert.equal(r.code, 1, r.out);
    assert.doesNotMatch(r.out, SKIPPED);
    assert.match(r.out, /garden\/no-promise-copy rose from 0 to 1 in the touched files/);
    assert.match(r.out, /lint-ratchet failed — push refused/);
  } finally {
    p.done();
  }
});

test('a push to main is refused though it brings nothing new (main moved back to an older commit of its own)', () => {
  const p = plant({ prettier: 'exit 0', base: sizeStep(1) });
  try {
    mainGains(p, { 'main.txt': 'main\n' });
    const r = (({ status, stdout, stderr }) => ({ code: status, out: `${stdout}${stderr}` }))(
      spawnSync('git', ['push', '--force', 'origin', 'origin/main~1:refs/heads/main'], { cwd: p.work, encoding: 'utf8', env: BUILDER }),
    );
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /Direct push to main refused/);
    assert.doesNotMatch(r.out, SKIPPED);
  } finally {
    p.done();
  }
});

const notice = (code) => ({
  'tooling/scripts/pre-push-ci-running.mjs': `console.log('notice for ' + process.argv.slice(2).join(' ')); process.exit(${code});\n`,
});

test('the CI-running notice gets the head each push replaces and prints at the end; it never refuses (project-state#3754)', () => {
  for (const code of [0, 1]) {
    const p = plant({ change: notice(code) });
    try {
      assert.equal(p.push().code, 0);
      const before = git(p.work, 'rev-parse', 'HEAD').trim();
      writeFileSync(join(p.work, 'src', 'a.ts'), 'export const a = 2;\n');
      git(p.work, 'commit', '-qam', 'again');
      const r = p.push();
      assert.equal(r.code, 0, r.out);
      assert.match(r.out, new RegExp(`^notice for ${before}$`, 'm'), 'its line names the replaced head');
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

const LOOK = Object.fromEntries(
  [
    'tooling/scripts/pre-push-changed.mjs',
    'tooling/scripts/local-jobs.mjs',
    'tooling/scripts/tool-spawn.mjs',
    'tooling/scripts/is-entry.mjs',
    'tooling/ci/look-drift.mjs',
  ].map((f) => [f, readFileSync(join(ROOT, f), 'utf8')]),
);
const TRIAL = 'apps/customer/src/features/trial/Trial.tsx';
const RAW = {
  [TRIAL]: "export function Trial() {\n  return <button style={{ color: '#ff0000' }}>Go</button>;\n}\n",
};
const PROTO_SKIP = /every branch this push sends is proto\/\*, a design trial that never merges; the quality checks are skipped/;
const pushRefs = (p, ...refs) =>
  (({ status, stdout, stderr }) => ({ code: status, out: `${stdout}${stderr}` }))(
    spawnSync('git', ['push', 'origin', ...refs.map((r) => `HEAD:refs/heads/${r}`)], { cwd: p.work, encoding: 'utf8', env: BUILDER }),
  );

// Catches: the proto/* skip reaching other branches, or proto/* trials refused again for the raw values that are their point (project-state#5004).
test('a proto/* push with a raw <button> and a raw hex colour goes through, the quality checks skipped; the same on feat/* is refused', () => {
  const guard = { 'tooling/ci/test-diff-guard.mjs': "console.error('FAILED: planted guard'); process.exit(1);\n" };
  const base = { ...RATCHET, ...LOOK, ...sizeStep(1), ...notice(0), ...guard };
  const p = plant({ prettier: 'exit 0', oxlint: true, base, change: RAW });
  try {
    const r = p.push('proto/direction-x');
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, PROTO_SKIP);
    assert.doesNotMatch(r.out, /notice for|planted guard/, 'a trial waits for no notice about a pull request');
    assert.doesNotMatch(r.out, /size step|Lint ratchet/);
    const f = p.push('feat/direction-x');
    assert.equal(f.code, 1, f.out);
    assert.doesNotMatch(f.out, PROTO_SKIP);
    assert.match(f.out, /notice for/);
    assert.match(f.out, /planted guard/);
    assert.match(f.out, /garden\/no-raw-control rose from 0 to 1/);
    assert.match(f.out, /Trial\.tsx:2 {2}raw colour/);
    assert.match(f.out, /- lint-ratchet\n {6}- look drift\n/);
  } finally {
    p.done();
  }
});

// Catches: a proto/* branch riding along lets another branch, or main, past its checks.
test('a push that sends a proto/* branch with another branch runs every check, and with main is refused', () => {
  const p = plant({ prettier: 'exit 0', base: sizeStep(1) });
  try {
    const r = pushRefs(p, 'proto/a', 'feat/a');
    assert.equal(r.code, 1, r.out);
    assert.doesNotMatch(r.out, PROTO_SKIP);
    assert.match(r.out, /- CI review size \(proto\/a\)\n {6}- CI review size \(feat\/a\)/);
    const m = pushRefs(p, 'proto/a', 'main');
    assert.equal(m.code, 1, m.out);
    assert.match(m.out, /Direct push to main refused/);
    assert.doesNotMatch(m.out, PROTO_SKIP);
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
      assert.match(r.out, PROTO_SKIP);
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
      assert.match(r.out, PROTO_SKIP);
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
    assert.match(r.out, PROTO_SKIP);
    assert.match(r.out, /SECRET SCAN FAILED/);
    assert.match(r.out, /- secrets/);
  } finally {
    p.done();
  }
});
