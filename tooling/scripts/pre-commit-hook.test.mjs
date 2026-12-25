import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const BUILDER = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CI' && k !== 'GITHUB_ACTIONS'));

function plant({ formatCheck = 'prettier --check "**/*.{ts,tsx,mjs,js,md,json,yml,yaml}"', prettier = 'exit 0' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pre-commit-'));
  const log = join(dir, 'prettier.args');
  execFileSync('git', ['init', '-q', '-b', 'main', dir]);
  git(dir, 'config', 'user.email', 't@example.invalid');
  git(dir, 'config', 'user.name', 't');
  mkdirSync(join(dir, '.githooks'), { recursive: true });
  copyFileSync(join(ROOT, '.githooks', 'pre-commit'), join(dir, '.githooks', 'pre-commit'));
  chmodSync(join(dir, '.githooks', 'pre-commit'), 0o755);
  git(dir, 'config', 'core.hooksPath', '.githooks');
  writeFileSync(join(dir, 'package.json'), `${JSON.stringify({ scripts: { 'format:check': formatCheck } }, null, 2)}\n`);
  mkdirSync(join(dir, 'node_modules', '.bin'), { recursive: true });
  writeFileSync(join(dir, 'node_modules', '.bin', 'prettier'), `#!/bin/sh\nprintf '%s\\n' "$@" > '${log}'\n${prettier}\n`);
  chmodSync(join(dir, 'node_modules', '.bin', 'prettier'), 0o755);

  const commit = (files, env = BUILDER) => {
    for (const [rel, body] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, rel)), { recursive: true });
      writeFileSync(join(dir, rel), body);
      git(dir, 'add', rel);
    }
    const r = spawnSync('git', ['commit', '-m', 'test'], { cwd: dir, encoding: 'utf8', env });
    const args = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : null;
    return { code: r.status, out: `${r.stdout}${r.stderr}`, args };
  };
  return { dir, commit, done: () => rmSync(dir, { recursive: true, force: true }) };
}

test('pre-commit passes --cache and --cache-location under node_modules/.cache to prettier --check', () => {
  const p = plant();
  try {
    const r = p.commit({ 'src/a.ts': 'export const a = 1;\n', 'README.txt': 'ignored\n' });
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(r.args, [
      '--check',
      '--cache',
      '--cache-location',
      join(p.dir, 'node_modules', '.cache', 'pre-commit-prettier'),
      'src/a.ts',
    ]);
  } finally {
    p.done();
  }
});

// Catches: the hook's cache standing as a file where prettier wants its own folder, so that `pnpm check` fails on the format after every commit.
test('prettier can still write after a commit, also where an older hook left its file', () => {
  const real = join(ROOT, 'node_modules', '.bin', 'prettier');
  const p = plant({ prettier: `exec '${real}' "$@"` });
  const cache = join(p.dir, 'node_modules', '.cache');
  const write = () => spawnSync(real, ['--write', 'src/a.ts'], { cwd: p.dir, encoding: 'utf8' });
  try {
    mkdirSync(cache, { recursive: true });
    writeFileSync(join(cache, 'prettier'), '{}');
    assert.notEqual(write().status, 0, 'a file there stops prettier');
    const r = p.commit({ 'src/a.ts': 'export const a = 1;\n' });
    assert.equal(r.code, 0, r.out);
    assert.ok(existsSync(join(cache, 'pre-commit-prettier')));
    const after = write();
    assert.equal(after.status, 0, after.stderr);
  } finally {
    p.done();
  }
});

test('pre-commit refuses the commit when prettier fails', () => {
  const p = plant({ prettier: 'echo "unformatted" >&2; exit 1' });
  try {
    const r = p.commit({ 'src/a.ts': 'const a=1\n' });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /prettier --write/);
  } finally {
    p.done();
  }
});

test('pre-commit skips prettier when no staged file matches format:check extensions', () => {
  const p = plant({ prettier: 'exit 1' });
  try {
    const r = p.commit({ 'notes.txt': 'plain text\n' });
    assert.equal(r.code, 0, r.out);
    assert.equal(r.args, null);
  } finally {
    p.done();
  }
});

test('pre-commit refuses when package.json format:check no longer lists extensions in braces', () => {
  const p = plant({ formatCheck: 'prettier --check .' });
  try {
    const r = p.commit({ 'src/a.ts': 'export const a = 1;\n' });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /format:check changed shape/);
  } finally {
    p.done();
  }
});

test('pre-commit extracts the exact format:check extensions from the repository package.json', () => {
  const rootPkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  const formatCheck = rootPkg.scripts['format:check'];
  const expected = formatCheck.match(/\{([^}]+)\}/)[1].split(',');
  const p = plant({ formatCheck });
  try {
    const files = Object.fromEntries(expected.map((ext) => [`sample.${ext}`, 'x\n']));
    const r = p.commit(files);
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(r.args.slice(4).sort(), expected.map((ext) => `sample.${ext}`).sort());
  } finally {
    p.done();
  }
});
