import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { heldBeyond, unrestored } from './test-delta.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'test-delta.mjs');
const ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_') && k !== 'GITHUB_ACTIONS'));
const CASES = "import { it } from 'vitest';\nit('pays once', () => {});\nit('refuses a second send', () => {});\n";

function restore(files, date) {
  const dir = mkdtempSync(join(tmpdir(), 'test-delta-'));
  const git = (...a) => execFileSync('git', a, { cwd: dir, env: ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const write = (fs) => {
    for (const [p, t] of Object.entries(fs)) {
      mkdirSync(dirname(join(dir, p)), { recursive: true });
      writeFileSync(join(dir, p), t);
    }
  };
  try {
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 'test@example.invalid');
    git('config', 'user.name', 'test');
    write({ 'src/pay.test.ts': CASES });
    git('add', '-A');
    git('commit', '-q', '--no-verify', '-m', 'main');
    git('rm', '-q', 'src/pay.test.ts');
    git('commit', '-q', '--no-verify', ...(date ? [`--date=${date}`] : []), '-m', 'a purge deletes it');
    git('checkout', '-q', '-b', 'pr');
    write(files);
    git('add', '-A');
    git('commit', '-q', '--no-verify', '-m', 'restore');
    const run = spawnSync(process.execPath, [SCRIPT, 'guard', 'main'], { cwd: dir, env: ENV, encoding: 'utf8' });
    return { code: run.status, out: `${run.stdout}${run.stderr}` };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Catches: a restore of regression tests the purge cut wrongly failing the guard for 1,800 unnamed cases (the restore
// of project-state#4594), or the exemption swallowing a new case written into the restored file; only a run over a real
// deletion shows which side of the history the guard reads.
test('a test file main deleted lately comes back unnamed; a case added beyond it still fails', () => {
  const back = restore({ 'src/pay.test.ts': CASES });
  assert.equal(back.code, 0, back.out);
  assert.match(back.out, /2 case\(s\) come back/);
  const more = restore({ 'src/pay.test.ts': `${CASES}it('a new case', () => {});\n` });
  assert.equal(more.code, 1, more.out);
  assert.match(more.out, /1 added test case\(s\) name no regression/);
});

// Catches: a window that never closes: a file deleted long ago, or a new file at a fresh path, could carry any number of
// unnamed cases in by name alone.
test('a file deleted over 90 days ago, or one main never held, needs its cases named', () => {
  const old = restore({ 'src/pay.test.ts': CASES }, '200 days ago');
  assert.equal(old.code, 1, old.out);
  const fresh = restore({ 'src/other.test.ts': CASES });
  assert.equal(fresh.code, 1, fresh.out);
});

// Catches: unrestored counting a held line more times than the deleted file held it, so a pasted copy of a restored case
// would pass unnamed.
test('unrestored sets aside each held case once, per file', () => {
  const u = (path, text) => ({ path, line: 1, text });
  const held = { 'a.test.ts': ["it('x', () => {});"] };
  const left = unrestored(
    [u('a.test.ts', "it('x', () => {});"), u('a.test.ts', "it('x', () => {});"), u('b.test.ts', "it('x', () => {});")],
    (p) => held[p] ?? null,
  );
  assert.deepEqual(
    left.map((x) => x.path),
    ['a.test.ts', 'b.test.ts'],
  );
});

function recut(back) {
  const dir = mkdtempSync(join(tmpdir(), 'test-delta-'));
  const git = (...a) => execFileSync('git', a, { cwd: dir, env: ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const put = (t) => {
    mkdirSync(join(dir, 'src'), { recursive: true });
    writeFileSync(join(dir, 'src/pay.test.ts'), t);
  };
  try {
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 'test@example.invalid');
    git('config', 'user.name', 'test');
    put(CASES);
    git('add', '-A');
    git('commit', '-q', '--no-verify', '-m', 'main');
    put("import { it } from 'vitest';\nit('pays once', () => {});\n");
    git('commit', '-q', '--no-verify', '-am', 'a case cut takes one case');
    git('checkout', '-q', '-b', 'pr');
    put(back);
    git('commit', '-q', '--no-verify', '-am', 'restore');
    const run = spawnSync(process.execPath, [SCRIPT, 'guard', 'main'], { cwd: dir, env: ENV, encoding: 'utf8' });
    return { code: run.status, out: `${run.stdout}${run.stderr}` };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Catches: the restore of project-state#4594 (PR #15245) failing the guard for 568 unnamed cases, because a case cut
// that leaves its file standing was not read as main's own deletion; or the exemption letting a second copy of a case
// main still holds, or of the one it cut, in unnamed.
test('a case a cut took from a file that stays comes back unnamed; a copy beyond what main held still fails', () => {
  const back = recut(CASES);
  assert.equal(back.code, 0, back.out);
  assert.match(back.out, /1 case\(s\) come back/);
  const twice = recut(`${CASES}it('refuses a second send', () => {});\n`);
  assert.equal(twice.code, 1, twice.out);
  const kept = recut(`${CASES}it('pays once', () => {});\n`);
  assert.equal(kept.code, 1, kept.out);
});

// Catches: heldBeyond counting a case main still holds as one it cut, which would let a pasted copy in unnamed.
test('heldBeyond gives the copies a recent version held beyond what main holds now', () => {
  assert.deepEqual(heldBeyond([['a', 'b'], ['a']], ['a']), ['b']);
  assert.deepEqual(heldBeyond([['a', 'a']], ['a']), ['a']);
  assert.deepEqual(heldBeyond([['a']], ['a']), []);
});
