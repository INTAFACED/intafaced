import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { builtPackagesOf, localTurboOptions } from './ensure-built.mjs';

const REPO = fileURLToPath(new URL('../..', import.meta.url));

function runGit(cwd, ...args) {
  const r = spawnSync(
    'git',
    ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args],
    { cwd, encoding: 'utf8' },
  );
  assert.equal(r.status, 0, `git ${args.join(' ')} failed: ${r.stderr}`);
  return r.stdout.trim();
}

test('localTurboOptions is a no-op in CI', () => {
  assert.deepEqual(localTurboOptions({ env: { CI: 'true' } }), { args: [], env: {} });
  assert.deepEqual(localTurboOptions({ env: { CI: '1' } }), { args: [], env: {} });
});

test('localTurboOptions shares one TURBO_CACHE_DIR across main checkout and linked worktrees and caps concurrency', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'ensure-built-wt-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const mainRepo = join(root, 'main');
  const linked = join(root, 'linked');
  mkdirSync(mainRepo, { recursive: true });
  runGit(mainRepo, 'init', '-q');
  writeFileSync(join(mainRepo, 'README.md'), 'hi\n');
  runGit(mainRepo, 'add', 'README.md');
  runGit(mainRepo, 'commit', '-qm', 'init');
  runGit(mainRepo, 'worktree', 'add', '-q', '-b', 'wt-branch', linked);

  const expectedCache = join(mainRepo, '.git', 'intafaced-turbo-cache');
  const fromMain = localTurboOptions({ cwd: mainRepo, env: {} });
  const fromLinked = localTurboOptions({ cwd: linked, env: {} });

  assert.deepEqual(fromMain, { args: ['--concurrency=2'], env: { TURBO_CACHE_DIR: expectedCache } });
  assert.deepEqual(fromLinked, fromMain);

  const withJobs = localTurboOptions({ cwd: linked, env: { INTAFACED_LOCAL_JOBS: '4' } });
  assert.deepEqual(withJobs, { args: ['--concurrency=4'], env: { TURBO_CACHE_DIR: expectedCache } });

  const withOverrides = localTurboOptions({
    cwd: linked,
    env: { TURBO_CACHE_DIR: '/custom/cache', TURBO_CONCURRENCY: '3' },
  });
  assert.deepEqual(withOverrides, { args: [], env: {} });
});

test('localTurboOptions falls back cleanly outside a git repository', (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'ensure-built-nogit-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.deepEqual(localTurboOptions({ cwd: dir, env: {} }), { args: ['--concurrency=2'], env: {} });
});

test('builtPackagesOf for test excludes typecheck-only turbo deps so Vitest never triggers nested builds in CI', () => {
  const adminDir = join(REPO, 'apps/admin');
  const forTest = builtPackagesOf(adminDir, ['test']);
  const forBoth = builtPackagesOf(adminDir);

  assert.equal(forTest.has('@intafaced/exchange-contract'), true);
  assert.equal(forTest.has('@intafaced/ledger-client'), true);
  assert.equal(forTest.has('@intafaced/telemetry'), true);
  assert.equal(forTest.has('@intafaced/venue-contracts'), true);

  assert.equal(forTest.has('@intafaced/venue-hyperliquid'), false);
  assert.equal(forTest.has('@intafaced/address-reader'), false);
  assert.equal(forTest.has('@intafaced/market-reader'), false);
  assert.equal(forBoth.has('@intafaced/venue-hyperliquid'), true);
  assert.equal(forBoth.has('@intafaced/address-reader'), true);

  const configDir = join(REPO, 'packages/config');
  assert.equal(builtPackagesOf(configDir, ['test']).has('@intafaced/auth'), false);
  assert.equal(builtPackagesOf(configDir).has('@intafaced/auth'), true);
});
