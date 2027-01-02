import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { removedAtExit } from '../scripts/temp-dir.test-util.mjs';
import {
  BUILD_SLOTS,
  LOCK_BUSY_CODE,
  TEST_MONEY_MARKER,
  assertTestMoneyPage,
  buildEnv,
  customerBuildSpec,
  customerDepOutputsReady,
  customerDepsStamp,
  customerWorkspaceDeps,
  installIfChanged,
  publishTry,
  runInBuildSlot,
  seedNodeModules,
  shouldRebuildCustomerDeps,
  slotPaths,
  standsHere,
  viteBinFor,
} from './beta-try.mjs';

// Catches: beta-try stripping TURBO_CACHE_DIR/worker caps (causing cache misses and 15-thread pnpm spikes) or leaking secrets into preview builds (project-state#5643).
test('buildEnv defaults shared Turbo cache and worker caps while keeping zero secrets', () => {
  const home = '/home/tester';
  const out = buildEnv(
    {
      PATH: '/usr/local/bin:/usr/bin',
      GITHUB_TOKEN: 'placeholder-token',
      DATABASE_URL: 'placeholder-db-url',
      AWS_SECRET_ACCESS_KEY: 'placeholder-secret',
      ANTHROPIC_API_KEY: 'placeholder-api-key',
      TURBO_TOKEN: 'placeholder-turbo-token',
      NPM_TOKEN: 'placeholder-npm-token',
      UNRELATED_VAR: 'ignore-me',
    },
    home,
  );

  assert.deepEqual(out, {
    PATH: '/usr/local/bin:/usr/bin',
    HOME: home,
    LANG: 'en_US.UTF-8',
    TURBO_CACHE_DIR: path.join(home, '.cache', 'intafaced', 'turbo'),
    PNPM_MAX_WORKERS: '2',
    ROLLDOWN_WORKER_THREADS: '2',
    RAYON_NUM_THREADS: '2',
    TOKIO_WORKER_THREADS: '2',
    GOMAXPROCS: '2',
  });
});

test('buildEnv inherits explicit cache and worker cap overrides and optional SCCACHE_DIR', () => {
  const out = buildEnv(
    {
      PATH: '/usr/bin',
      TURBO_CACHE_DIR: ' /var/cache/turbo ',
      PNPM_MAX_WORKERS: '4',
      ROLLDOWN_WORKER_THREADS: '3',
      RAYON_NUM_THREADS: '1',
      TOKIO_WORKER_THREADS: '3',
      GOMAXPROCS: '4',
      SCCACHE_DIR: ' /var/cache/sccache ',
      SECRET_KEY: 'placeholder-secret-key',
    },
    '/home/tester',
  );

  assert.deepEqual(out, {
    PATH: '/usr/bin',
    HOME: '/home/tester',
    LANG: 'en_US.UTF-8',
    TURBO_CACHE_DIR: '/var/cache/turbo',
    PNPM_MAX_WORKERS: '4',
    ROLLDOWN_WORKER_THREADS: '3',
    RAYON_NUM_THREADS: '1',
    TOKIO_WORKER_THREADS: '3',
    GOMAXPROCS: '4',
    SCCACHE_DIR: '/var/cache/sccache',
  });
});

test('buildEnv falls back to defaults when overrides are missing or blank', () => {
  const home = '/home/tester';
  const out = buildEnv(
    {
      TURBO_CACHE_DIR: '   ',
      PNPM_MAX_WORKERS: '',
      ROLLDOWN_WORKER_THREADS: ' ',
      SCCACHE_DIR: '  ',
    },
    home,
  );

  assert.equal(out.PATH, '');
  assert.equal(out.TURBO_CACHE_DIR, path.join(home, '.cache', 'intafaced', 'turbo'));
  assert.equal(out.PNPM_MAX_WORKERS, '2');
  assert.equal(out.ROLLDOWN_WORKER_THREADS, '2');
  assert.equal(out.RAYON_NUM_THREADS, '2');
  assert.equal(out.TOKIO_WORKER_THREADS, '2');
  assert.equal(out.GOMAXPROCS, '2');
  assert.equal('SCCACHE_DIR' in out, false);
});

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

function gitIn(cwd, ...args) {
  const r = spawnSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'user.name=test', '-c', 'user.email=test@localhost', ...args], {
    cwd,
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, `git ${args.join(' ')} failed: ${r.stderr}`);
  return (r.stdout ?? '').trim();
}

function makeFixtureRepo() {
  const dir = removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), 'beta-try-repo-')));
  fs.writeFileSync(path.join(dir, 'pnpm-workspace.yaml'), "packages:\n  - 'apps/*'\n  - 'packages/*'\n  - 'services/*'\n");
  fs.writeFileSync(path.join(dir, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n');
  fs.writeFileSync(path.join(dir, 'tsconfig.base.json'), '{"compilerOptions":{"strict":true}}\n');
  writeJson(path.join(dir, 'package.json'), { name: 'root', private: true });

  writeJson(path.join(dir, 'apps', 'customer', 'package.json'), {
    name: '@intafaced/customer',
    dependencies: {
      '@intafaced/ui': 'workspace:*',
      '@intafaced/contracts': 'workspace:*',
      react: '^19.0.0',
    },
  });
  writeJson(path.join(dir, 'packages', 'ui', 'package.json'), {
    name: '@intafaced/ui',
    main: './dist/index.js',
    scripts: { build: 'tsc' },
    dependencies: { '@intafaced/i18n': 'workspace:*' },
  });
  writeJson(path.join(dir, 'packages', 'i18n', 'package.json'), {
    name: '@intafaced/i18n',
    main: './dist/index.js',
    scripts: { build: 'tsc' },
    dependencies: { '@intafaced/config': 'workspace:*' },
  });
  writeJson(path.join(dir, 'packages', 'contracts', 'package.json'), {
    name: '@intafaced/contracts',
    main: './dist/index.js',
    scripts: { build: 'tsc' },
    devDependencies: { '@intafaced/test-only-dep': 'workspace:*' },
  });
  writeJson(path.join(dir, 'packages', 'config', 'package.json'), {
    name: '@intafaced/config',
    main: './dist/index.js',
    scripts: { build: 'tsc' },
  });
  writeJson(path.join(dir, 'packages', 'test-only-dep', 'package.json'), {
    name: '@intafaced/test-only-dep',
    main: './dist/index.js',
    scripts: { build: 'tsc' },
  });
  writeJson(path.join(dir, 'packages', 'backend-only', 'package.json'), {
    name: '@intafaced/backend-only',
    main: './dist/index.js',
    scripts: { build: 'tsc' },
  });
  fs.writeFileSync(path.join(dir, 'packages', 'ui', 'index.ts'), 'export const ui = 1;\n');
  fs.writeFileSync(path.join(dir, 'packages', 'i18n', 'index.ts'), 'export const i18n = 1;\n');
  fs.writeFileSync(path.join(dir, 'packages', 'backend-only', 'index.ts'), 'export const backend = 1;\n');

  gitIn(dir, 'init', '-q', '-b', 'main');
  gitIn(dir, 'add', '.');
  gitIn(dir, 'commit', '-q', '-m', 'init');
  return dir;
}

test('customerWorkspaceDeps dynamically resolves transitive workspace deps of @intafaced/customer in the live repo', () => {
  const deps = customerWorkspaceDeps(REPO_ROOT);
  assert.ok(Array.isArray(deps) && deps.length > 0, 'resolved non-empty workspace deps');
  assert.ok(deps.includes('packages/ui'), 'includes direct dep packages/ui');
  assert.ok(deps.includes('packages/contracts'), 'includes direct dep packages/contracts');
  assert.ok(deps.includes('packages/auth'), 'includes transitive dep packages/auth via contracts');
  assert.ok(deps.includes('packages/config'), 'includes transitive dep packages/config');
  assert.ok(deps.includes('packages/ledger-client'), 'includes transitive dep packages/ledger-client');
  assert.ok(!deps.includes('apps/customer'), 'excludes @intafaced/customer itself');
  assert.ok(!deps.includes('packages/db'), 'excludes backend-only packages/db');
  assert.ok(!deps.includes('packages/events'), 'excludes backend-only packages/events');
  assert.ok(!deps.includes('packages/service-kit'), 'excludes backend-only packages/service-kit');
  assert.ok(!deps.includes('packages/venue-practice'), 'excludes backend-only packages/venue-practice');
  assert.deepEqual(deps, [...deps].sort(), 'sorted deterministically');
});

test('customerWorkspaceDeps handles cycles, picks up newly added deps dynamically, and falls back safely if manifest is missing', () => {
  const dir = makeFixtureRepo();
  assert.deepEqual(customerWorkspaceDeps(dir), [
    'packages/config',
    'packages/contracts',
    'packages/i18n',
    'packages/test-only-dep',
    'packages/ui',
  ]);

  // Introduce a dependency cycle and add a brand-new workspace dep dynamically.
  writeJson(path.join(dir, 'packages', 'config', 'package.json'), {
    name: '@intafaced/config',
    dependencies: { '@intafaced/i18n': 'workspace:*', '@intafaced/backend-only': 'workspace:*' },
  });
  assert.deepEqual(
    customerWorkspaceDeps(dir),
    ['packages/backend-only', 'packages/config', 'packages/contracts', 'packages/i18n', 'packages/test-only-dep', 'packages/ui'],
    'newly added transitive dep is picked up immediately without infinite loop on cycles',
  );

  const empty = removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), 'beta-try-empty-')));
  assert.equal(customerWorkspaceDeps(empty), null, 'missing customer manifest returns null for safe fallback');

  // Unresolved @intafaced/* or workspace:* dep MUST fail closed to null (broad HEAD:packages fallback).
  writeJson(path.join(dir, 'packages', 'config', 'package.json'), {
    name: '@intafaced/config',
    dependencies: { '@intafaced/unmapped-package': 'workspace:*' },
  });
  assert.equal(
    customerWorkspaceDeps(dir),
    null,
    'unresolved transitive @intafaced/* dependency returns null so stamp falls back to HEAD:packages',
  );
  gitIn(dir, 'add', '.');
  gitIn(dir, 'commit', '-q', '-m', 'add unmapped dep');
  const fallbackStamp = customerDepsStamp(dir);
  assert.match(fallbackStamp, /^HEAD:packages=/m, 'customerDepsStamp falls back to broad HEAD:packages when unresolved');
});

test('narrow customerDepsStamp ignores unrelated backend package edits and invalidates on customer dep, lockfile, or tsconfig edits', () => {
  const dir = makeFixtureRepo();
  const baseStamp = customerDepsStamp(dir);
  assert.match(baseStamp, /^HEAD:packages\/ui=/m);
  assert.match(baseStamp, /^HEAD:packages\/i18n=/m);
  assert.match(baseStamp, /^HEAD:pnpm-lock\.yaml=/m);
  assert.match(baseStamp, /^HEAD:tsconfig\.base\.json=/m);
  assert.doesNotMatch(baseStamp, /backend-only/);

  // 1. Unrelated backend-only package edit -> stamp MUST stay identical (rebuild skipped).
  fs.writeFileSync(path.join(dir, 'packages', 'backend-only', 'index.ts'), 'export const backend = 2;\n');
  gitIn(dir, 'add', '.');
  gitIn(dir, 'commit', '-q', '-m', 'backend-only edit');
  assert.equal(customerDepsStamp(dir), baseStamp, 'backend-only change keeps customer dep stamp identical');

  // 2. Transitive customer dep edit (packages/i18n) -> stamp MUST change (rebuild triggered).
  fs.writeFileSync(path.join(dir, 'packages', 'i18n', 'index.ts'), 'export const i18n = 2;\n');
  gitIn(dir, 'add', '.');
  gitIn(dir, 'commit', '-q', '-m', 'i18n edit');
  const afterI18n = customerDepsStamp(dir);
  assert.notEqual(afterI18n, baseStamp, 'transitive customer dep change invalidates stamp');

  // 3. tsconfig.base.json edit -> stamp MUST change.
  fs.writeFileSync(path.join(dir, 'tsconfig.base.json'), '{"compilerOptions":{"strict":true,"target":"ES2023"}}\n');
  gitIn(dir, 'add', '.');
  gitIn(dir, 'commit', '-q', '-m', 'tsconfig edit');
  const afterTsconfig = customerDepsStamp(dir);
  assert.notEqual(afterTsconfig, afterI18n, 'tsconfig.base.json change invalidates stamp');

  // 4. pnpm-lock.yaml edit -> stamp MUST change.
  fs.writeFileSync(path.join(dir, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n# bumped\n');
  gitIn(dir, 'add', '.');
  gitIn(dir, 'commit', '-q', '-m', 'lockfile edit');
  const afterLock = customerDepsStamp(dir);
  assert.notEqual(afterLock, afterTsconfig, 'pnpm-lock.yaml change invalidates stamp');

  // 5. Adding a new customer dep to apps/customer/package.json -> stamp MUST change.
  writeJson(path.join(dir, 'apps', 'customer', 'package.json'), {
    name: '@intafaced/customer',
    dependencies: {
      '@intafaced/ui': 'workspace:*',
      '@intafaced/contracts': 'workspace:*',
      '@intafaced/backend-only': 'workspace:*',
    },
  });
  gitIn(dir, 'add', '.');
  gitIn(dir, 'commit', '-q', '-m', 'add new customer dep');
  const afterNewDep = customerDepsStamp(dir);
  assert.notEqual(afterNewDep, afterLock, 'new customer workspace dep invalidates stamp');
  assert.match(afterNewDep, /^HEAD:packages\/backend-only=/m);
});

test('shouldRebuildCustomerDeps skips when stamp matches and built outputs exist, and rebuilds if any dep output is missing', () => {
  const dir = makeFixtureRepo();
  const depDirs = customerWorkspaceDeps(dir);
  const stampFile = path.join(dir, 'node_modules', '.beta-try');
  const wantStamp = customerDepsStamp(dir, { depDirs });

  assert.equal(shouldRebuildCustomerDeps(dir, { stampFile, wantStamp, depDirs }), true, 'rebuilds when stamp missing');

  fs.mkdirSync(path.dirname(stampFile), { recursive: true });
  fs.writeFileSync(stampFile, `${wantStamp}\n`);
  assert.equal(customerDepOutputsReady(dir, depDirs), false, 'detects missing dist/index.js');
  assert.equal(shouldRebuildCustomerDeps(dir, { stampFile, wantStamp, depDirs }), true, 'rebuilds when dist outputs are absent');

  for (const rel of depDirs) {
    const out = path.join(dir, rel, 'dist', 'index.js');
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, 'export {};\n');
  }
  assert.equal(customerDepOutputsReady(dir, depDirs), true);
  assert.equal(shouldRebuildCustomerDeps(dir, { stampFile, wantStamp, depDirs }), false, 'skips when stamp and outputs match');
  assert.equal(
    shouldRebuildCustomerDeps(dir, { stampFile, wantStamp: `${wantStamp}\nHEAD:extra=123`, depDirs }),
    true,
    'rebuilds when stamp changed',
  );
});

test('customerBuildSpec invokes vite.js directly with LOCAL_STACK_FAST_FRONT=1, falls back to pnpm when missing, and blocks VITE_MONEY=real', () => {
  const buildDir = removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), 'beta-try-vite-')));
  const outDir = path.join(buildDir, 'out', 'site');

  // Missing vite binary -> clean pnpm fallback still with LOCAL_STACK_FAST_FRONT=1.
  assert.equal(viteBinFor(buildDir), null);
  const fallback = customerBuildSpec(buildDir, outDir, {
    env: { PATH: '/usr/bin', HOME: '/tmp', LANG: 'en_US.UTF-8', VITE_SUPPORT_EMAIL: 'help@example.invalid' },
  });
  assert.equal(fallback.direct, false);
  assert.equal(fallback.cmd, 'pnpm');
  assert.deepEqual(fallback.args, ['--filter', '@intafaced/customer', 'run', 'build', `--outDir=${outDir}`, '--emptyOutDir']);
  assert.equal(fallback.cwd, buildDir);
  assert.equal(fallback.env.VITE_MONEY, 'test');
  assert.equal(fallback.env.LOCAL_STACK_FAST_FRONT, '1');
  assert.equal(fallback.env.VITE_SUPPORT_EMAIL, 'help@example.invalid');

  // Present vite binary -> direct node invocation in apps/customer.
  const viteBin = path.join(buildDir, 'apps', 'customer', 'node_modules', 'vite', 'bin', 'vite.js');
  fs.mkdirSync(path.dirname(viteBin), { recursive: true });
  fs.writeFileSync(viteBin, '#!/usr/bin/env node\n');
  assert.equal(viteBinFor(buildDir), viteBin);

  const direct = customerBuildSpec(buildDir, outDir, {
    env: { PATH: '/usr/bin', HOME: '/tmp', LANG: 'en_US.UTF-8', VITE_CUSTOM_FLAG: 'on' },
    execPath: '/custom/node',
  });
  assert.equal(direct.direct, true);
  assert.equal(direct.cmd, '/custom/node');
  assert.deepEqual(direct.args, [viteBin, 'build', `--outDir=${outDir}`, '--emptyOutDir']);
  assert.equal(direct.cwd, path.join(buildDir, 'apps', 'customer'));
  assert.equal(direct.env.VITE_MONEY, 'test', 'pins VITE_MONEY=test so .env* files cannot override TEST mode');
  assert.equal(direct.env.LOCAL_STACK_FAST_FRONT, '1');
  assert.equal(direct.env.VITE_CONFIG_NATIVE_IGNORE_WARNING, 'true');
  assert.equal(direct.env.VITE_CUSTOM_FLAG, 'on');

  // Safety invariant: real-money build is refused upfront.
  assert.throws(
    () => customerBuildSpec(buildDir, outDir, { env: { PATH: '/usr/bin', VITE_MONEY: 'real' } }),
    /never builds with VITE_MONEY=real/,
  );
});

test('assertTestMoneyPage requires both index.html and walk-away.html to exist and carry data-money-mode="test"', () => {
  const siteDir = removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), 'beta-try-site-')));
  const okHtml = `<!doctype html><html><body><div id="local-test-stack-banner" hidden ${TEST_MONEY_MARKER}></div></body></html>`;
  fs.writeFileSync(path.join(siteDir, 'index.html'), okHtml);
  fs.writeFileSync(path.join(siteDir, 'walk-away.html'), okHtml);
  assert.doesNotThrow(() => assertTestMoneyPage(siteDir));

  // Planted fault 1: index.html missing data-money-mode="test" MUST fail.
  fs.writeFileSync(path.join(siteDir, 'index.html'), '<!doctype html><html><body><div>no banner</div></body></html>');
  assert.throws(() => assertTestMoneyPage(siteDir), /doesn't say TEST money/);

  // Planted fault 2: walk-away.html missing data-money-mode="test" MUST fail.
  fs.writeFileSync(path.join(siteDir, 'index.html'), okHtml);
  fs.writeFileSync(path.join(siteDir, 'walk-away.html'), '<!doctype html><html><body><div>no banner</div></body></html>');
  assert.throws(() => assertTestMoneyPage(siteDir), /walk-away page doesn't say TEST money/);

  // The page to pay by a link: a branch from before has none, and one that is there says it too.
  fs.writeFileSync(path.join(siteDir, 'walk-away.html'), okHtml);
  fs.writeFileSync(path.join(siteDir, 'pay.html'), '<!doctype html><html><body></body></html>');
  assert.throws(() => assertTestMoneyPage(siteDir), /page to pay by a link doesn't say TEST money/);
  fs.writeFileSync(path.join(siteDir, 'pay.html'), okHtml);
  assert.doesNotThrow(() => assertTestMoneyPage(siteDir));

  // Planted fault 3: walk-away.html missing from build output MUST fail closed.
  fs.rmSync(path.join(siteDir, 'walk-away.html'));
  assert.throws(() => assertTestMoneyPage(siteDir), /walk-away page \(walk-away\.html\) is missing/);

  // Planted fault 4: index.html missing from build output MUST fail closed.
  fs.writeFileSync(path.join(siteDir, 'walk-away.html'), okHtml);
  fs.rmSync(path.join(siteDir, 'index.html'));
  assert.throws(() => assertTestMoneyPage(siteDir), /page \(index\.html\) is missing/);
});

// Catches: no preview at all after the beta moved to another server, because the copied build space still names the old one (2 January 2027).
test('standsHere takes a build space only where its repository is there too', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-try-moved-'));
  try {
    const at = path.join(dir, 'repo', 'worktrees', 'build-0');
    assert.equal(standsHere(dir), false);
    fs.writeFileSync(path.join(dir, '.git'), `gitdir: ${at}\n`);
    assert.equal(standsHere(dir), false);
    fs.mkdirSync(at, { recursive: true });
    assert.equal(standsHere(dir), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('runInBuildSlot picks slot 0 when free, falls through to slot 1 when slot 0 is busy, waits on slot 0 when both busy, and never retries real errors', () => {
  assert.equal(BUILD_SLOTS, 2);
  const triesDir = '/tmp/beta-tries-fake';

  const s0 = slotPaths(triesDir, 0);
  const s1 = slotPaths(triesDir, 1);
  assert.equal(s0.build, path.join(triesDir, '.build-0'));
  assert.equal(s1.build, path.join(triesDir, '.build-1'));
  assert.notEqual(s0.lock, s1.lock);
  assert.notEqual(s0.next, s1.next);
  assert.notEqual(s0.old, s1.old);
  assert.notEqual(s0.log, s1.log);
  assert.notEqual(s0.branchRef, s1.branchRef);
  assert.notEqual(s0.mainRef, s1.mainRef);

  // Case 1: slot 0 free.
  const calls1 = [];
  const r1 = runInBuildSlot(triesDir, {
    tryLock: (slot) => (calls1.push(`try:${slot}`), 0),
    waitLock: (slot) => (calls1.push(`wait:${slot}`), 0),
  });
  assert.deepEqual(r1, { slot: 0, status: 0, waited: false });
  assert.deepEqual(calls1, ['try:0']);

  // Case 2: slot 0 busy -> immediately runs on slot 1 without waiting.
  const calls2 = [];
  const r2 = runInBuildSlot(triesDir, {
    tryLock: (slot) => (calls2.push(`try:${slot}`), slot === 0 ? LOCK_BUSY_CODE : 0),
    waitLock: (slot) => (calls2.push(`wait:${slot}`), 0),
  });
  assert.deepEqual(r2, { slot: 1, status: 0, waited: false });
  assert.deepEqual(calls2, ['try:0', 'try:1']);

  // Case 3: both slots busy -> waits on slot 0.
  const calls3 = [];
  const r3 = runInBuildSlot(triesDir, {
    waitSeconds: 42,
    tryLock: (slot) => (calls3.push(`try:${slot}`), LOCK_BUSY_CODE),
    waitLock: (slot, _info, waitSeconds) => (calls3.push(`wait:${slot}:${waitSeconds}`), 0),
  });
  assert.deepEqual(r3, { slot: 0, status: 0, waited: true });
  assert.deepEqual(calls3, ['try:0', 'try:1', 'wait:0:42']);

  // Case 4: slot 0 acquired lock and failed with build error (status 1) -> does NOT retry slot 1.
  const calls4 = [];
  const r4 = runInBuildSlot(triesDir, {
    tryLock: (slot) => (calls4.push(`try:${slot}`), 1),
    waitLock: (slot) => (calls4.push(`wait:${slot}`), 0),
  });
  assert.deepEqual(r4, { slot: 0, status: 1, waited: false });
  assert.deepEqual(calls4, ['try:0']);
});

test('seedNodeModules uses CoW only (never hardlinks), strips stamps/caches, and falls back cleanly to installIfChanged when CoW is unsupported', () => {
  const root = removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), 'beta-try-seed-')));
  const seed = path.join(root, 'checkout');
  fs.mkdirSync(path.join(seed, 'node_modules', '.pnpm', 'pkg@1.0.0'), { recursive: true });
  fs.mkdirSync(path.join(seed, 'node_modules', '.cache'), { recursive: true });
  fs.writeFileSync(path.join(seed, 'node_modules', '.modules.yaml'), 'hoistPattern: []\n');
  fs.writeFileSync(path.join(seed, 'node_modules', '.pnpm', 'lock.yaml'), 'lockfileVersion: 9.0\n');
  fs.writeFileSync(path.join(seed, 'node_modules', '.pnpm', 'pkg@1.0.0', 'index.js'), 'module.exports = 1;\n');
  fs.writeFileSync(path.join(seed, 'node_modules', '.cache', 'stale.json'), '{}');
  fs.writeFileSync(path.join(seed, 'node_modules', '.beta-try'), 'old-stamp\n');
  fs.writeFileSync(path.join(seed, 'node_modules', '.beta-try-lock'), 'old-lock\n');

  // Case 1: Linux CoW succeeds -> invokes `cp --reflink=always -a` ONLY, strips caches/stamps, never invokes hardlink `-al`.
  const slotLinux = path.join(root, '.build-linux');
  fs.mkdirSync(slotLinux, { recursive: true });
  const linuxCalls = [];
  const resLinux = seedNodeModules(slotLinux, seed, {
    platform: 'linux',
    spawn: (cmd, args) => {
      linuxCalls.push([cmd, args]);
      fs.cpSync(args[2], args[3], { recursive: true });
      return { status: 0 };
    },
  });
  assert.deepEqual(resLinux, { seeded: true, mode: 'reflink', reason: null });
  assert.equal(linuxCalls.length, 1);
  assert.deepEqual(linuxCalls[0].slice(0, 1), ['cp']);
  assert.deepEqual(linuxCalls[0][1].slice(0, 2), ['--reflink=always', '-a']);
  assert.equal(fs.existsSync(path.join(slotLinux, 'node_modules', '.cache')), false);
  assert.equal(fs.existsSync(path.join(slotLinux, 'node_modules', '.beta-try')), false);
  assert.equal(fs.existsSync(path.join(slotLinux, 'node_modules', '.beta-try-lock')), false);
  assert.equal(fs.existsSync(path.join(slotLinux, 'node_modules', '.modules.yaml')), true);
  assert.deepEqual(seedNodeModules(slotLinux, seed), { seeded: false, mode: null, reason: 'already-present' });

  // Case 2: macOS APFS CoW succeeds -> invokes `cp -cR` ONLY.
  const slotMac = path.join(root, '.build-mac');
  fs.mkdirSync(slotMac, { recursive: true });
  const macCalls = [];
  const resMac = seedNodeModules(slotMac, seed, {
    platform: 'darwin',
    spawn: (cmd, args) => {
      macCalls.push([cmd, args]);
      fs.cpSync(args[1], args[2], { recursive: true });
      return { status: 0 };
    },
  });
  assert.deepEqual(resMac, { seeded: true, mode: 'clonefile', reason: null });
  assert.equal(macCalls.length, 1);
  assert.deepEqual(macCalls[0][1].slice(0, 1), ['-cR']);

  // Case 3: CoW unsupported (e.g. ext4) -> does NOT fall back to `cp -al`, leaves no partial dir, installIfChanged runs cleanly.
  const slotExt4 = path.join(root, '.build-ext4');
  fs.mkdirSync(slotExt4, { recursive: true });
  fs.writeFileSync(path.join(slotExt4, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n');
  fs.writeFileSync(path.join(slotExt4, 'package.json'), '{"name":"root"}\n');
  const ext4Calls = [];
  const resExt4 = seedNodeModules(slotExt4, seed, {
    platform: 'linux',
    spawn: (cmd, args) => {
      ext4Calls.push([cmd, args]);
      return { status: 1 };
    },
  });
  assert.deepEqual(resExt4, { seeded: false, mode: null, reason: 'cow-unsupported' });
  assert.equal(ext4Calls.length, 1, 'never retries with cp -al hardlinks');
  assert.equal(fs.existsSync(path.join(slotExt4, '.node_modules.seed')), false);
  assert.equal(fs.existsSync(path.join(slotExt4, 'node_modules')), false);

  let ran = 0;
  assert.equal(
    installIfChanged(slotExt4, {
      runInstall: () => {
        ran += 1;
        fs.mkdirSync(path.join(slotExt4, 'node_modules'), { recursive: true });
        fs.writeFileSync(path.join(slotExt4, 'node_modules', '.modules.yaml'), 'hoistPattern: []\n');
      },
    }),
    true,
  );
  assert.equal(ran, 1);
});

test('publishTry keeps stable preview names, blocks out-of-order stale overwrites, rolls back on rename error, and prunes beyond limit', () => {
  const liveDir = removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), 'beta-try-pub-')));
  const triesDir = path.join(liveDir, 'tries');
  fs.mkdirSync(triesDir, { recursive: true });
  // Counted from now: a preview older than TRY_DAYS is gone, so a fixed date would end this test one day.
  const start = Date.now() - 4 * 3_600_000;
  const at = (minutes) => new Date(start + minutes * 60_000);

  const stage = (slot, html) => {
    const info = slotPaths(triesDir, slot);
    fs.mkdirSync(path.join(info.next, 'site'), { recursive: true });
    fs.writeFileSync(path.join(info.next, 'site', 'index.html'), html);
    return info;
  };

  const s0 = stage(0, 'v1');
  const first = publishTry(liveDir, {
    branch: 'feat/alpha',
    sha: '1111111111',
    nextDir: s0.next,
    oldDir: s0.old,
    startedAt: 1000,
    most: 2,
    now: at(0),
  });
  assert.equal(first.skippedStale, false);
  assert.match(first.name, /^feat-alpha-[0-9a-f]{8}$/);
  assert.equal(fs.readFileSync(path.join(triesDir, first.name, 'site', 'index.html'), 'utf8'), 'v1');

  // Re-publishing same branch from slot 1 with newer startedAt replaces it and keeps its preview name.
  const s1 = stage(1, 'v2-newer');
  const newer = publishTry(liveDir, {
    branch: 'feat/alpha',
    sha: '2222222222',
    nextDir: s1.next,
    oldDir: s1.old,
    startedAt: 2000,
    most: 2,
    now: at(60),
  });
  assert.deepEqual(newer, { name: first.name, skippedStale: false });
  assert.equal(fs.readFileSync(path.join(triesDir, first.name, 'site', 'index.html'), 'utf8'), 'v2-newer');
  assert.equal(fs.existsSync(s1.old), false);

  // Out-of-order stale finish (startedAt 1500 < 2000) MUST NOT overwrite the newer build.
  const s0Stale = stage(0, 'v1.5-stale');
  const stale = publishTry(liveDir, {
    branch: 'feat/alpha',
    sha: '1515151515',
    nextDir: s0Stale.next,
    oldDir: s0Stale.old,
    startedAt: 1500,
    most: 2,
    now: at(65),
  });
  assert.deepEqual(stale, { name: first.name, skippedStale: true });
  assert.equal(fs.readFileSync(path.join(triesDir, first.name, 'site', 'index.html'), 'utf8'), 'v2-newer');
  assert.equal(fs.existsSync(s0Stale.next), false, 'stale staging dir cleaned up');

  // Atomic rollback: if swapping nextDir into targetDir throws after moving targetDir -> oldDir, previous preview is restored.
  const s0Broken = stage(0, 'v3-broken');
  let renames = 0;
  assert.throws(
    () =>
      publishTry(liveDir, {
        branch: 'feat/alpha',
        sha: '3333333333',
        nextDir: s0Broken.next,
        oldDir: s0Broken.old,
        startedAt: 3000,
        most: 2,
        now: at(70),
        renameSync: (from, to) => {
          renames += 1;
          if (renames === 2) throw new Error('simulated rename failure');
          fs.renameSync(from, to);
        },
      }),
    /simulated rename failure/,
  );
  assert.equal(
    fs.readFileSync(path.join(triesDir, first.name, 'site', 'index.html'), 'utf8'),
    'v2-newer',
    'previous preview restored intact after rename failure',
  );
  assert.equal(fs.existsSync(s0Broken.old), false, 'oldDir moved back into place');
  fs.rmSync(s0Broken.next, { recursive: true, force: true });

  // Two more branches prune the oldest beyond `most: 2`.
  const s0b = stage(0, 'beta');
  const second = publishTry(liveDir, {
    branch: 'feat/beta',
    sha: '3333333333',
    nextDir: s0b.next,
    oldDir: s0b.old,
    startedAt: 4000,
    most: 2,
    now: at(120),
  });
  const s1c = stage(1, 'gamma');
  const third = publishTry(liveDir, {
    branch: 'feat/gamma',
    sha: '4444444444',
    nextDir: s1c.next,
    oldDir: s1c.old,
    startedAt: 5000,
    most: 2,
    now: at(180),
  });
  assert.equal(fs.existsSync(path.join(triesDir, first.name)), false, 'oldest preview pruned');
  assert.equal(fs.existsSync(path.join(triesDir, second.name)), true);
  assert.equal(fs.existsSync(path.join(triesDir, third.name)), true);
});

test('OS-level flock -E 75 -n routes a concurrent build to slot 1 immediately while slot 0 is held', async () => {
  const triesDir = removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), 'beta-try-flock-')));
  const s0 = slotPaths(triesDir, 0);
  const holder = spawn('flock', ['-x', s0.lock, process.execPath, '-e', 'process.stdout.write("LOCKED\\n"); process.stdin.resume();'], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  try {
    await new Promise((resolve, reject) => {
      let buf = '';
      holder.stdout.on('data', (chunk) => {
        buf += String(chunk);
        if (buf.includes('LOCKED')) resolve();
      });
      holder.once('exit', (code) => reject(new Error(`holder exited early (${code})`)));
    });
    const started = Date.now();
    const res = runInBuildSlot(triesDir, {
      tryLock: (slot, info) =>
        spawnSync('flock', ['-E', String(LOCK_BUSY_CODE), '-n', info.lock, process.execPath, '-e', 'process.exit(0)']).status ?? 1,
      waitLock: () => {
        throw new Error('must not block while slot 1 is free');
      },
    });
    const elapsedMs = Date.now() - started;
    assert.deepEqual(res, { slot: 1, status: 0, waited: false });
    assert.ok(elapsedMs < 5000, `expected immediate slot-1 acquisition, took ${elapsedMs}ms`);
  } finally {
    holder.stdin.end();
    await new Promise((resolve) => holder.once('close', resolve));
  }
});
