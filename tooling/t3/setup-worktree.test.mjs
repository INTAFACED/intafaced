import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  ensureGitWorktreePerf,
  ensureHooksPath,
  parseRustToolchain,
  pinnedRustToolchainInstalled,
  pnpmInstallArgs,
  pnpmInstallEnv,
} from './setup-worktree.mjs';

test('pnpmInstallArgs passes --ignore-scripts and bounded concurrency', () => {
  assert.deepEqual(pnpmInstallArgs({}), [
    'install',
    '--frozen-lockfile',
    '--prefer-offline',
    '--ignore-scripts',
    '--child-concurrency=2',
    '--network-concurrency=4',
  ]);
  assert.deepEqual(pnpmInstallArgs({ INTAFACED_LOCAL_JOBS: '4' }), [
    'install',
    '--frozen-lockfile',
    '--prefer-offline',
    '--ignore-scripts',
    '--child-concurrency=4',
    '--network-concurrency=4',
  ]);
});

test('pnpmInstallEnv sets CI=1 and bounds PNPM_MAX_WORKERS unless explicitly overridden', () => {
  assert.deepEqual(pnpmInstallEnv({ PATH: '/usr/bin' }), {
    PATH: '/usr/bin',
    CI: '1',
    PNPM_MAX_WORKERS: '2',
  });
  assert.deepEqual(pnpmInstallEnv({ INTAFACED_LOCAL_JOBS: '4' }), {
    INTAFACED_LOCAL_JOBS: '4',
    CI: '1',
    PNPM_MAX_WORKERS: '4',
  });
  assert.deepEqual(pnpmInstallEnv({ PNPM_MAX_WORKERS: '3' }), {
    CI: '1',
    PNPM_MAX_WORKERS: '3',
  });
  assert.deepEqual(pnpmInstallEnv({ INTAFACED_LOCAL_JOBS: '4', PNPM_MAX_WORKERS: '3' }), {
    INTAFACED_LOCAL_JOBS: '4',
    CI: '1',
    PNPM_MAX_WORKERS: '3',
  });
  assert.deepEqual(pnpmInstallEnv({ PNPM_MAX_WORKERS: '' }), {
    CI: '1',
    PNPM_MAX_WORKERS: '2',
  });
});

test('parseRustToolchain reads pinned channel and components while ignoring comments', () => {
  const toml = `# channel = "0.0.0"\n[toolchain]\nchannel = "1.100.0"\ncomponents = ["rustfmt", "clippy"]\nprofile = "minimal"\n`;
  assert.deepEqual(parseRustToolchain(toml), { channel: '1.100.0', components: ['rustfmt', 'clippy'] });
  assert.equal(parseRustToolchain('[toolchain]\nprofile = "minimal"\n'), null);
});

test('pinnedRustToolchainInstalled matches exact pinned channel and required components', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'setup-worktree-rust-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const worktree = join(root, 'wt');
  const rustupHome = join(root, 'rustup');
  const ext = process.platform === 'win32' ? '.exe' : '';
  mkdirSync(worktree, { recursive: true });

  assert.equal(pinnedRustToolchainInstalled(worktree, { RUSTUP_HOME: rustupHome }), false);

  writeFileSync(join(worktree, 'rust-toolchain.toml'), '[toolchain]\nchannel = "1.100.0"\ncomponents = ["rustfmt", "clippy"]\n');
  assert.equal(pinnedRustToolchainInstalled(worktree, { RUSTUP_HOME: rustupHome }), false);

  const wrongBinDir = join(rustupHome, 'toolchains', '1.100.1-x86_64-unknown-linux-gnu', 'bin');
  mkdirSync(wrongBinDir, { recursive: true });
  for (const name of ['rustc', 'rustfmt', 'cargo-clippy']) writeFileSync(join(wrongBinDir, `${name}${ext}`), '');
  assert.equal(pinnedRustToolchainInstalled(worktree, { RUSTUP_HOME: rustupHome }), false);

  const binDir = join(rustupHome, 'toolchains', '1.100.0-x86_64-unknown-linux-gnu', 'bin');
  mkdirSync(binDir, { recursive: true });
  writeFileSync(join(binDir, `rustc${ext}`), '');
  writeFileSync(join(binDir, `rustfmt${ext}`), '');
  assert.equal(pinnedRustToolchainInstalled(worktree, { RUSTUP_HOME: rustupHome }), false, 'missing clippy must still run rustup');

  writeFileSync(join(binDir, `cargo-clippy${ext}`), '');
  assert.equal(pinnedRustToolchainInstalled(worktree, { RUSTUP_HOME: rustupHome }), true);

  writeFileSync(join(worktree, 'rust-toolchain.toml'), '[toolchain]\nchannel = "1.100.0"\ncomponents = ["llvm-tools-preview"]\n');
  assert.equal(pinnedRustToolchainInstalled(worktree, { RUSTUP_HOME: rustupHome }), false, 'unknown component falls back to rustup');
});

test('ensureHooksPath skips writing git config when core.hooksPath is already .githooks', () => {
  const calls = [];
  const alreadySet = ensureHooksPath('/tmp/wt', (cmd, args) => {
    calls.push([cmd, args]);
    return { status: 0, stdout: '.githooks\n' };
  });
  assert.equal(alreadySet, false);
  assert.deepEqual(calls, [['git', ['config', '--get', 'core.hooksPath']]]);

  calls.length = 0;
  const newlySet = ensureHooksPath('/tmp/wt', (cmd, args) => {
    calls.push([cmd, args]);
    return { status: 1, stdout: '' };
  });
  assert.equal(newlySet, true);
  assert.deepEqual(calls, [
    ['git', ['config', '--get', 'core.hooksPath']],
    ['git', ['config', 'core.hooksPath', '.githooks']],
  ]);
});

test('ensureGitWorktreePerf sets worktree and search defaults only when unset', () => {
  const read = (key) => ['git', ['config', '--get', key]];
  const write = (key, value) => ['git', ['config', key, value]];
  const cache = 'core.untrackedCache';
  const files = 'feature.manyFiles';
  const threads = 'grep.threads';
  const reads = [read(cache), read(files), read(threads)];
  function check(current, applied, expected) {
    const calls = [];
    const changed = ensureGitWorktreePerf('/tmp/wt', (cmd, args) => {
      calls.push([cmd, args]);
      if (current === null) return { status: 128, stdout: '' };
      if (args[1] !== '--get') return { status: 0 };
      const value = current[args[2]];
      return { status: value === undefined ? 1 : 0, stdout: value === undefined ? '' : `${value}\n` };
    });
    assert.deepEqual(changed, applied);
    assert.deepEqual(calls, expected);
  }

  check(
    {},
    [cache, files, threads],
    [read(cache), write(cache, 'true'), read(files), write(files, 'true'), read(threads), write(threads, '1')],
  );
  check({ [cache]: 'true', [files]: 'true', [threads]: '1' }, [], reads);
  check({ [cache]: 'false', [files]: 'false', [threads]: '0' }, [], reads);
  check({ [cache]: 'false', [threads]: '4' }, [files], [read(cache), read(files), write(files, 'true'), read(threads)]);
  check({ [cache]: 'true', [files]: 'true' }, [threads], [...reads, write(threads, '1')]);
  check(null, [], [read(cache)]);
});
