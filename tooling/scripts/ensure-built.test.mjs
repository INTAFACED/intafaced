import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs, { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import ensureBuiltDefault, {
  ENSURE_BUILT_DONE_ENV,
  builtPackagesOf,
  ensureBuilt,
  isBuildMissing,
  localTurboOptions,
  runsTheBeta,
  withBuildCache,
} from './ensure-built.mjs';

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

test('matching builds wait for the first, then restore independently and report their own failures', async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'ensure-built-cache-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cache = join(root, 'cache');
  const env = { TURBO_CACHE_DIR: cache };
  const first = join(root, 'first');
  const second = join(root, 'second');
  mkdirSync(join(first, 'packages'), { recursive: true });
  runGit(first, 'init', '-q');
  writeFileSync(join(first, 'packages', 'input'), 'original');
  runGit(first, 'add', 'packages');
  runGit(first, 'commit', '-qm', 'initial');
  runGit(first, 'worktree', 'add', '-q', '--detach', second);

  const calls = [];
  let follower;
  await withBuildCache(first, ['b', 'a'], env, async () => {
    calls.push('first');
    follower = withBuildCache(second, ['a', 'b'], env, () => {
      assert.deepEqual(readdirSync(cache), [], 'a follower does not lock out other restores');
      calls.push('second');
    });
    await withBuildCache(second, ['c'], env, () => calls.push('other'));
    await withBuildCache(second, ['a', 'b'], env, () => calls.push('timeout'), 0);
    for (const skip of [{ CI: '1' }, { TURBO_HASH: 'nested' }]) {
      await withBuildCache(second, ['a', 'b'], { ...env, ...skip }, () => calls.push('skip'));
    }
    assert.deepEqual(calls, ['first', 'other', 'timeout', 'skip', 'skip']);
  });
  await follower;
  assert.equal(calls.at(-1), 'second');
  assert.deepEqual(readdirSync(cache), []);

  let attempts = 0;
  const fail = () => {
    attempts++;
    throw new Error('compiler failed');
  };
  await assert.rejects(withBuildCache(first, ['a'], env, fail), /compiler failed/);
  assert.deepEqual(readdirSync(cache), []);
  const file = join(root, 'not-a-directory');
  writeFileSync(file, '');
  await assert.rejects(withBuildCache(first, ['a'], { TURBO_CACHE_DIR: file }, fail), /compiler failed/);
  assert.equal(attempts, 2);

  let marker;
  await withBuildCache(first, ['a'], env, () => {
    marker = join(cache, readdirSync(cache)[0]);
  });
  mkdirSync(marker);
  utimesSync(marker, 1, 1);
  assert.equal(await withBuildCache(second, ['a'], env, () => 'restored'), 'restored');
  assert.deepEqual(readdirSync(cache), []);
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
  assert.equal(forTest.has('@intafaced/service-kit'), false);
  assert.equal(forBoth.has('@intafaced/service-kit'), true);
  assert.ok(forBoth.size > forTest.size, 'typecheck adds workspace builds beyond test');

  const configDir = join(REPO, 'packages/config');
  assert.equal(builtPackagesOf(configDir, ['test']).has('@intafaced/auth'), false);
  assert.equal(builtPackagesOf(configDir).has('@intafaced/auth'), true);
});

test('isBuildMissing detects missing dist entrypoints and ignores built or non-dist packages', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'ensure-built-missing-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const typesPkg = join(root, 'types-pkg');
  mkdirSync(typesPkg, { recursive: true });
  writeFileSync(
    join(typesPkg, 'package.json'),
    JSON.stringify({ name: '@intafaced/types-pkg', exports: { '.': { types: './dist/index.d.ts', default: './dist/index.js' } } }),
  );
  assert.equal(isBuildMissing(typesPkg), true);
  mkdirSync(join(typesPkg, 'dist'), { recursive: true });
  writeFileSync(join(typesPkg, 'dist', 'index.d.ts'), 'export {};\n');
  assert.equal(isBuildMissing(typesPkg), false);

  const mainPkg = join(root, 'main-pkg');
  mkdirSync(mainPkg, { recursive: true });
  writeFileSync(join(mainPkg, 'package.json'), JSON.stringify({ name: '@intafaced/main-pkg', main: './dist/index.js' }));
  assert.equal(isBuildMissing(mainPkg), true);
  mkdirSync(join(mainPkg, 'dist'), { recursive: true });
  writeFileSync(join(mainPkg, 'dist', 'index.js'), 'export {};\n');
  assert.equal(isBuildMissing(mainPkg), false);

  const srcPkg = join(root, 'src-pkg');
  mkdirSync(srcPkg, { recursive: true });
  writeFileSync(join(srcPkg, 'package.json'), JSON.stringify({ name: '@intafaced/src-pkg', main: './src/index.js' }));
  assert.equal(isBuildMissing(srcPkg), false);
});

test('ensureBuilt short-circuits immediately when INTAFACED_ENSURE_BUILT_DONE=1', async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'ensure-built-fast-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const libDir = join(root, 'packages', 'lib');
  const appDir = join(root, 'apps', 'demo');
  mkdirSync(libDir, { recursive: true });
  mkdirSync(join(appDir, 'node_modules', '@intafaced'), { recursive: true });
  writeFileSync(join(root, 'turbo.json'), JSON.stringify({ tasks: {} }));
  writeFileSync(join(libDir, 'package.json'), JSON.stringify({ name: '@intafaced/lib', exports: { '.': { types: './dist/index.d.ts' } } }));
  writeFileSync(
    join(appDir, 'package.json'),
    JSON.stringify({ name: '@intafaced/demo', dependencies: { '@intafaced/lib': 'workspace:*' } }),
  );
  symlinkSync(libDir, join(appDir, 'node_modules', '@intafaced', 'lib'));

  // With INTAFACED_ENSURE_BUILT_DONE=1, ensureBuilt skips scanning, locking, and spawning turbo even though dist is missing.
  await ensureBuilt(appDir, ['test', 'typecheck'], {
    env: { ...process.env, [ENSURE_BUILT_DONE_ENV]: '1' },
    repo: root,
  });

  // Vitest globalSetup default export honors process.env.INTAFACED_ENSURE_BUILT_DONE=1 too.
  const prev = process.env[ENSURE_BUILT_DONE_ENV];
  process.env[ENSURE_BUILT_DONE_ENV] = '1';
  t.after(() => {
    if (prev === undefined) delete process.env[ENSURE_BUILT_DONE_ENV];
    else process.env[ENSURE_BUILT_DONE_ENV] = prev;
  });
  await ensureBuiltDefault({ config: { root: appDir } });

  // Without INTAFACED_ENSURE_BUILT_DONE=1 (including '0'), ensureBuilt still attempts the build and fails when turbo is absent.
  await assert.rejects(
    ensureBuilt(appDir, ['test', 'typecheck'], {
      env: { ...process.env, [ENSURE_BUILT_DONE_ENV]: '0' },
      repo: root,
    }),
    /the build of @intafaced\/lib failed/,
  );
});

// Catches: a type check in the beta's own folder that builds packages under the running services, so that the beta restarts.
test('nothing is built in the checkout the beta runs from', async (t) => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'ensure-built-beta-')));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const checkout = (at) => {
    const own = join(at, 'packages', 'own');
    const needed = join(at, 'packages', 'needed');
    mkdirSync(join(own, 'node_modules', '@intafaced'), { recursive: true });
    mkdirSync(needed, { recursive: true });
    writeFileSync(join(at, 'turbo.json'), '{}');
    writeFileSync(join(own, 'package.json'), JSON.stringify({ name: '@intafaced/own', dependencies: { '@intafaced/needed': '*' } }));
    writeFileSync(join(needed, 'package.json'), JSON.stringify({ name: '@intafaced/needed', main: 'dist/index.js' }));
    symlinkSync(needed, join(own, 'node_modules', '@intafaced', 'needed'));
    return { repo: at, own, needed };
  };
  const beta = checkout(join(home, '.intafaced', 'beta', 'checkout'));
  const mine = checkout(join(home, 'worktree'));

  await assert.rejects(ensureBuilt(beta.own, undefined, { env: {}, repo: beta.repo, home }), /The beta runs from this checkout/);
  assert.deepEqual(readdirSync(beta.repo).sort(), ['packages', 'turbo.json'], 'no lock and no build is left there');
  assert.equal(runsTheBeta(mine.repo, home), false);
  // There is no Turbo in this made-up worktree: the build starts and fails, it isn't refused.
  await assert.rejects(ensureBuilt(mine.own, undefined, { env: {}, repo: mine.repo, home }), /the build of @intafaced\/needed failed/);

  // What the check needs is there: it runs in the beta's folder as anywhere.
  mkdirSync(join(beta.needed, 'dist'));
  writeFileSync(join(beta.needed, 'dist', 'index.js'), '');
  await ensureBuilt(beta.own, undefined, { env: {}, repo: beta.repo, home });
});

test('ensureBuilt reads a package once per scan and reads it again after waiting for a build', async (t) => {
  const repo = realpathSync(mkdtempSync(join(tmpdir(), 'ensure-built-scan-')));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const lib = join(repo, 'packages', 'lib');
  const file = join(lib, 'package.json');
  const lock = join(repo, 'node_modules', '.cache', 'ensure-built');
  mkdirSync(join(lib, 'dist'), { recursive: true });
  writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: '@intafaced/demo' }));
  writeFileSync(join(repo, 'turbo.json'), JSON.stringify({ tasks: { '@intafaced/demo#test': { dependsOn: ['@intafaced/lib#build'] } } }));
  writeFileSync(file, JSON.stringify({ name: '@intafaced/lib', main: 'dist/index.js' }));
  writeFileSync(join(lib, 'dist', 'index.js'), '');

  const read = t.mock.method(fs, 'readFileSync');
  syncBuiltinESMExports();
  t.after(() => {
    read.mock.restore();
    syncBuiltinESMExports();
  });
  const reads = () => read.mock.calls.filter(({ arguments: args }) => args[0] === file).length;
  const run = () => ensureBuilt(repo, ['test'], { repo, env: { CI: '1' } });
  await run();
  assert.equal(reads(), 1);

  mkdirSync(lock, { recursive: true });
  writeFileSync(join(lock, 'pid'), String(process.pid));
  const waiting = run();
  try {
    writeFileSync(file, JSON.stringify({ name: '@intafaced/lib', main: 'dist/other.js' }));
  } finally {
    rmSync(lock, { recursive: true });
  }
  await assert.rejects(waiting, /the build of @intafaced\/lib failed/);
  assert.equal(reads(), 3);
});
