import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  cloneArgsFor,
  detectCloneMode,
  discoverWorkspaceDirs,
  ensureHooksPath,
  ensureUntrackedCache,
  findBinFiles,
  gitCommonDir,
  hydrateFromTemplate,
  parseRustToolchain,
  parseWorkspacePatterns,
  pinnedRustToolchainInstalled,
  pnpmInstallArgs,
  pnpmInstallEnv,
  populateTemplate,
  pruneTemplates,
  rewriteBinContent,
  rewriteWorkspaceState,
  templateKey,
} from './setup-worktree.mjs';

function makeFixtureWorktree(root, name, { withNodeModules = false } = {}) {
  const wt = join(root, name);
  mkdirSync(join(wt, 'apps', 'web'), { recursive: true });
  mkdirSync(join(wt, 'packages', 'core'), { recursive: true });
  mkdirSync(join(wt, 'patches'), { recursive: true });
  writeFileSync(join(wt, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\nimporters:\n  .:\n    devDependencies: {}\n");
  writeFileSync(join(wt, 'package.json'), JSON.stringify({ name: 'fixture-root', private: true, packageManager: 'pnpm@10.25.0' }, null, 2));
  writeFileSync(join(wt, 'pnpm-workspace.yaml'), "packages:\n  - 'apps/*'\n  - 'packages/*'\n");
  writeFileSync(join(wt, '.npmrc'), 'auto-install-peers=true\nlink-workspace-packages=true\n');
  writeFileSync(join(wt, 'patches', 'typescript@7.0.2.patch'), '--- a/bin/tsc\n+++ b/bin/tsc\n');
  writeFileSync(
    join(wt, 'apps', 'web', 'package.json'),
    JSON.stringify({ name: '@fixture/web', version: '0.0.0', dependencies: { '@fixture/core': 'workspace:*' } }, null, 2),
  );
  writeFileSync(join(wt, 'packages', 'core', 'package.json'), JSON.stringify({ name: '@fixture/core', version: '0.0.0' }, null, 2));

  if (withNodeModules) {
    const wtReal = realpathSync(wt);
    const pnpmPkg = join(wt, 'node_modules', '.pnpm', 'demo@1.0.0', 'node_modules', 'demo');
    mkdirSync(join(pnpmPkg, 'bin'), { recursive: true });
    mkdirSync(join(pnpmPkg, 'node_modules', '.bin'), { recursive: true });
    mkdirSync(join(wt, 'node_modules', '.bin'), { recursive: true });
    mkdirSync(join(wt, 'node_modules', '.pnpm', 'node_modules', '.bin'), { recursive: true });
    mkdirSync(join(wt, 'node_modules', '.t3-setup'), { recursive: true });
    mkdirSync(join(wt, 'node_modules', '.vite'), { recursive: true });
    mkdirSync(join(wt, 'node_modules', '.cache'), { recursive: true });
    mkdirSync(join(wt, 'apps', 'web', 'node_modules', '@fixture'), { recursive: true });
    mkdirSync(join(wt, 'apps', 'web', 'node_modules', '.bin'), { recursive: true });
    mkdirSync(join(wt, 'apps', 'web', 'node_modules', '.vite'), { recursive: true });

    writeFileSync(join(pnpmPkg, 'index.js'), 'export const demo = 42;\n');
    writeFileSync(join(pnpmPkg, 'bin', 'demo.mjs'), '#!/usr/bin/env node\nconsole.log(process.env.NODE_PATH || "");\n');
    chmodSync(join(pnpmPkg, 'bin', 'demo.mjs'), 0o755);

    symlinkSync('.pnpm/demo@1.0.0/node_modules/demo', join(wt, 'node_modules', 'demo'));
    symlinkSync('../../../../packages/core', join(wt, 'apps', 'web', 'node_modules', '@fixture', 'core'));

    const rootShim = `#!/bin/sh\nbasedir=$(dirname "$0")\nexport NODE_PATH="${wtReal}/node_modules/.pnpm/demo@1.0.0/node_modules:${wtReal}/node_modules/.pnpm/node_modules"\nexec node "$basedir/../.pnpm/demo@1.0.0/node_modules/demo/bin/demo.mjs" "$@"\n`;
    writeFileSync(join(wt, 'node_modules', '.bin', 'demo'), rootShim);
    chmodSync(join(wt, 'node_modules', '.bin', 'demo'), 0o755);

    const wsShim = `#!/bin/sh\nbasedir=$(dirname "$0")\nexport NODE_PATH="${wtReal}/node_modules/.pnpm/demo@1.0.0/node_modules"\nexec node "$basedir/../../../../node_modules/.pnpm/demo@1.0.0/node_modules/demo/bin/demo.mjs" "$@"\n`;
    writeFileSync(join(wt, 'apps', 'web', 'node_modules', '.bin', 'demo'), wsShim);
    chmodSync(join(wt, 'apps', 'web', 'node_modules', '.bin', 'demo'), 0o755);

    const selfBin = '#!/bin/sh\necho self-bin\n';
    writeFileSync(join(pnpmPkg, 'node_modules', '.bin', 'self-demo'), selfBin);
    chmodSync(join(pnpmPkg, 'node_modules', '.bin', 'self-demo'), 0o755);

    const binaryBin = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x00, 0x01, 0x02, 0x03]);
    writeFileSync(join(wt, 'node_modules', '.bin', 'native-bin'), binaryBin);
    chmodSync(join(wt, 'node_modules', '.bin', 'native-bin'), 0o755);

    writeFileSync(join(wt, 'node_modules', '.modules.yaml'), 'hoistPattern:\n  - "*"\nstoreDir: /tmp/store\n');
    writeFileSync(join(wt, 'node_modules', '.pnpm', 'lock.yaml'), "lockfileVersion: '9.0'\n");
    writeFileSync(
      join(wt, 'node_modules', '.pnpm-workspace-state-v1.json'),
      JSON.stringify(
        {
          projects: {
            [wtReal]: { name: 'fixture-root', version: '0.0.0' },
            [`${wtReal}/apps/web`]: { name: '@fixture/web', version: '0.0.0' },
            [`${wtReal}/packages/core`]: { name: '@fixture/core', version: '0.0.0' },
          },
          filteredInstall: false,
        },
        null,
        2,
      ),
    );
    writeFileSync(join(wt, 'node_modules', '.t3-setup', 'setup-running'), '99999\n');
    writeFileSync(join(wt, 'node_modules', '.vite', 'stale.bin'), 'stale');
    writeFileSync(join(wt, 'node_modules', '.cache', 'stale.bin'), 'stale');
    writeFileSync(join(wt, 'apps', 'web', 'node_modules', '.vite', 'stale.bin'), 'stale');
  }
  return wt;
}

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

test('ensureUntrackedCache sets true only when unset and respects explicit true or false', () => {
  const calls = [];
  assert.equal(
    ensureUntrackedCache('/tmp/wt', (cmd, args) => {
      calls.push([cmd, args]);
      return { status: 0, stdout: 'true\n' };
    }),
    false,
  );
  assert.deepEqual(calls, [['git', ['config', '--get', 'core.untrackedCache']]]);

  calls.length = 0;
  assert.equal(
    ensureUntrackedCache('/tmp/wt', (cmd, args) => {
      calls.push([cmd, args]);
      return { status: 0, stdout: 'false\n' };
    }),
    false,
  );
  assert.deepEqual(calls, [['git', ['config', '--get', 'core.untrackedCache']]]);

  calls.length = 0;
  assert.equal(
    ensureUntrackedCache('/tmp/wt', (cmd, args) => {
      calls.push([cmd, args]);
      return { status: 1, stdout: '' };
    }),
    true,
  );
  assert.deepEqual(calls, [
    ['git', ['config', '--get', 'core.untrackedCache']],
    ['git', ['config', 'core.untrackedCache', 'true']],
  ]);
});

test('gitCommonDir resolves absolute path and returns null outside git', () => {
  assert.equal(
    gitCommonDir('/tmp/wt', () => ({ status: 0, stdout: '/repo/.git\n' })),
    '/repo/.git',
  );
  assert.equal(
    gitCommonDir('/tmp/wt', () => ({ status: 128, stdout: '' })),
    null,
  );
});

test('parseWorkspacePatterns and discoverWorkspaceDirs handle standard globs and reject unsupported patterns', (t) => {
  const yaml = `# comment\npackages:\n  - 'apps/*'\n  - "services/*"\n  - packages/* # inline\npatchedDependencies:\n  typescript@7.0.2: patches/typescript@7.0.2.patch\n`;
  assert.deepEqual(parseWorkspacePatterns(yaml), ['apps/*', 'services/*', 'packages/*']);
  assert.equal(parseWorkspacePatterns('onlyBuiltDependencies:\n  - esbuild\n'), null);

  const root = mkdtempSync(join(tmpdir(), 'setup-worktree-ws-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const wt = makeFixtureWorktree(root, 'wt');
  mkdirSync(join(wt, 'apps', 'no-pkg-json'), { recursive: true });
  assert.deepEqual(discoverWorkspaceDirs(wt), ['apps/web', 'packages/core']);

  writeFileSync(join(wt, 'pnpm-workspace.yaml'), "packages:\n  - 'apps/**'\n");
  assert.equal(discoverWorkspaceDirs(wt), null, 'deep ** glob falls back safely');

  writeFileSync(join(wt, 'pnpm-workspace.yaml'), "packages:\n  - 'apps/*'\n  - '!apps/ignored'\n");
  assert.equal(discoverWorkspaceDirs(wt), null, 'negation glob falls back safely');
});

test('templateKey is deterministic and invalidates on every dependency and runtime input', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'setup-worktree-key-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const wt = makeFixtureWorktree(root, 'wt');
  const opts = { platform: 'linux', arch: 'x64', nodeVersion: 'v22.24.0', env: {} };

  const base = templateKey(wt, opts);
  assert.match(base, /^[0-9a-f]{32}$/);
  assert.equal(templateKey(wt, opts), base, 'identical inputs yield identical key');
  assert.equal(templateKey(wt, { ...opts, nodeVersion: 'v22.20.8' }), base, 'same Node major reuses template');

  // Runtime / platform / arch / Node major / store env changes invalidate key.
  assert.notEqual(templateKey(wt, { ...opts, platform: 'darwin' }), base);
  assert.notEqual(templateKey(wt, { ...opts, arch: 'arm64' }), base);
  assert.notEqual(templateKey(wt, { ...opts, nodeVersion: 'v24.0.0' }), base);
  assert.notEqual(templateKey(wt, { ...opts, env: { npm_config_store_dir: '/custom/store' } }), base);

  // Lockfile change invalidates key.
  const wtLock = makeFixtureWorktree(root, 'wt-lock');
  writeFileSync(join(wtLock, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\nimporters:\n  .:\n    dependencies: {}\n");
  assert.notEqual(templateKey(wtLock, opts), base);

  // Patch change (including nested scoped patch) invalidates key.
  const wtPatch = makeFixtureWorktree(root, 'wt-patch');
  writeFileSync(join(wtPatch, 'patches', 'typescript@7.0.2.patch'), '--- a/bin/tsc\n+++ b/bin/tsc\n+changed\n');
  assert.notEqual(templateKey(wtPatch, opts), base);

  const wtScopedPatch = makeFixtureWorktree(root, 'wt-scoped-patch');
  mkdirSync(join(wtScopedPatch, 'patches', '@scope'), { recursive: true });
  writeFileSync(join(wtScopedPatch, 'patches', '@scope', 'pkg@1.0.0.patch'), 'diff\n');
  assert.notEqual(templateKey(wtScopedPatch, opts), base);

  // Workspace manifest change invalidates key.
  const wtManifest = makeFixtureWorktree(root, 'wt-manifest');
  writeFileSync(join(wtManifest, 'packages', 'core', 'package.json'), JSON.stringify({ name: '@fixture/core', version: '0.0.1' }));
  assert.notEqual(templateKey(wtManifest, opts), base);

  // Root packageManager / .npmrc / pnpm-workspace.yaml changes invalidate key.
  const wtPm = makeFixtureWorktree(root, 'wt-pm');
  writeFileSync(join(wtPm, 'package.json'), JSON.stringify({ name: 'fixture-root', private: true, packageManager: 'pnpm@10.26.0' }));
  assert.notEqual(templateKey(wtPm, opts), base);

  const wtNpmrc = makeFixtureWorktree(root, 'wt-npmrc');
  writeFileSync(join(wtNpmrc, '.npmrc'), 'auto-install-peers=false\n');
  assert.notEqual(templateKey(wtNpmrc, opts), base);

  // Missing lockfile returns null.
  rmSync(join(wtNpmrc, 'pnpm-lock.yaml'));
  assert.equal(templateKey(wtNpmrc, opts), null);
});

test('cloneArgsFor and detectCloneMode pick macOS cp -cRPp, Linux reflink, Linux cp -al fallback, and skip unsupported OS', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'setup-worktree-clone-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const probeSrc = join(root, 'src.txt');
  const probeDst = join(root, 'dst.txt');
  writeFileSync(probeSrc, 'ok');

  assert.deepEqual(cloneArgsFor('darwin', 'reflink'), ['-cRPp']);
  assert.deepEqual(cloneArgsFor('linux', 'reflink'), ['--reflink=always', '-a']);
  assert.deepEqual(cloneArgsFor('linux', 'hardlink'), ['-al']);
  assert.equal(cloneArgsFor('darwin', 'hardlink'), null);
  assert.equal(cloneArgsFor('win32', 'reflink'), null);

  // macOS APFS clone probe succeeds.
  const darwinCalls = [];
  assert.equal(
    detectCloneMode({
      platform: 'darwin',
      probeSrc,
      probeDst,
      runSync: (cmd, args) => {
        darwinCalls.push([cmd, args]);
        return { status: 0 };
      },
    }),
    'reflink',
  );
  assert.deepEqual(darwinCalls, [['cp', ['-c', probeSrc, probeDst]]]);

  // macOS non-APFS probe fails -> returns null (never tries GNU -al on macOS).
  assert.equal(detectCloneMode({ platform: 'darwin', probeSrc, probeDst, runSync: () => ({ status: 1 }) }), null);

  // Linux btrfs/xfs reflink succeeds on first probe.
  const btrfsCalls = [];
  assert.equal(
    detectCloneMode({
      platform: 'linux',
      probeSrc,
      probeDst,
      runSync: (cmd, args) => {
        btrfsCalls.push([cmd, args]);
        return { status: 0 };
      },
    }),
    'reflink',
  );
  assert.deepEqual(btrfsCalls, [['cp', ['--reflink=always', probeSrc, probeDst]]]);

  // Linux ext4 reflink fails, falls back to hardlink probe.
  const ext4Calls = [];
  assert.equal(
    detectCloneMode({
      platform: 'linux',
      probeSrc,
      probeDst,
      runSync: (cmd, args) => {
        ext4Calls.push([cmd, args]);
        return { status: args[0] === '--reflink=always' ? 1 : 0 };
      },
    }),
    'hardlink',
  );
  assert.deepEqual(ext4Calls, [
    ['cp', ['--reflink=always', probeSrc, probeDst]],
    ['cp', ['-al', probeSrc, probeDst]],
  ]);

  // Windows unsupported.
  assert.equal(detectCloneMode({ platform: 'win32', probeSrc, probeDst, runSync: () => ({ status: 0 }) }), null);
});

test('rewriteBinContent and rewriteWorkspaceState relocate paths without colliding with sibling prefixes or $ tokens', () => {
  const shim = [
    '#!/bin/sh',
    'export NODE_PATH="/work/wt-a/node_modules/.pnpm/a/node_modules:/work/wt-a/node_modules/.pnpm/node_modules:/work/wt-a-other/node_modules"',
  ].join('\n');
  const target = '/work/wt-$&1';
  const { changed, text } = rewriteBinContent(shim, ['/work/wt-a'], target);
  assert.equal(changed, true);
  assert.equal(
    text,
    [
      '#!/bin/sh',
      'export NODE_PATH="/work/wt-$&1/node_modules/.pnpm/a/node_modules:/work/wt-$&1/node_modules/.pnpm/node_modules:/work/wt-a-other/node_modules"',
    ].join('\n'),
  );

  const stateRaw = JSON.stringify({
    projects: {
      '/work/wt-a': { name: 'root' },
      '/work/wt-a/apps/web': { name: 'web' },
      '/work/wt-a-other/apps/web': { name: 'other' },
    },
    pnpmfiles: ['/work/wt-a/.pnpmfile.cjs'],
    validation: {
      files: {
        '/work/wt-a/pnpm-lock.yaml': { size: 123 },
      },
    },
  });
  const rewrittenState = JSON.parse(rewriteWorkspaceState(stateRaw, ['/work/wt-a'], target));
  assert.deepEqual(rewrittenState, {
    projects: {
      '/work/wt-$&1': { name: 'root' },
      '/work/wt-$&1/apps/web': { name: 'web' },
      '/work/wt-a-other/apps/web': { name: 'other' },
    },
    pnpmfiles: ['/work/wt-$&1/.pnpmfile.cjs'],
    validation: {
      files: {
        '/work/wt-$&1/pnpm-lock.yaml': { size: 123 },
      },
    },
  });
});

test('hydrateFromTemplate dispatches exact macOS cp -cRPp and Linux cp --reflink=always -a / cp -al commands', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'setup-worktree-dispatch-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const templatesDir = join(root, 'templates');
  const key = 'a'.repeat(32);
  const templateDir = join(templatesDir, key);
  mkdirSync(join(templateDir, 'root', '.bin'), { recursive: true });
  mkdirSync(join(templateDir, 'workspaces', 'apps', 'web', 'node_modules'), { recursive: true });
  writeFileSync(join(templateDir, 'root', '.modules.yaml'), 'storeDir: /tmp/store\n');
  writeFileSync(
    join(templateDir, 'manifest.json'),
    JSON.stringify({
      version: 1,
      key,
      sourcePaths: ['/orig/wt'],
      workspaceDirs: ['apps/web'],
      binFiles: [],
    }),
  );

  for (const [label, platform, probeBehavior, expectedFlags] of [
    ['macOS APFS', 'darwin', () => ({ status: 0 }), ['-cRPp']],
    ['Linux btrfs/xfs reflink', 'linux', () => ({ status: 0 }), ['--reflink=always', '-a']],
    ['Linux ext4 hardlink', 'linux', (_cmd, args) => ({ status: args[0] === '--reflink=always' ? 1 : 0 }), ['-al']],
  ]) {
    const wt = makeFixtureWorktree(root, `wt-${label.replace(/[^a-z]/gi, '-')}`);
    const copyCalls = [];
    const res = await hydrateFromTemplate(wt, templatesDir, key, {
      platform,
      runSync: probeBehavior,
      runCopy: async (cmd, args) => {
        copyCalls.push([cmd, args]);
        // Simulate placing .modules.yaml so post-hydration check passes.
        mkdirSync(join(wt, 'node_modules'), { recursive: true });
        writeFileSync(join(wt, 'node_modules', '.modules.yaml'), 'storeDir: /tmp/store\n');
        return { status: 0, stderr: '' };
      },
    });
    assert.equal(res.ok, true, `${label} should hydrate cleanly: ${res.reason}`);
    assert.equal(copyCalls.length, 2, `${label} should run 1 root cp + 1 workspace cp`);
    assert.equal(copyCalls[0][0], 'cp');
    assert.deepEqual(copyCalls[0][1].slice(0, expectedFlags.length), expectedFlags, `${label} root flags`);
    assert.deepEqual(copyCalls[1][1].slice(0, expectedFlags.length), expectedFlags, `${label} workspace flags`);
  }
});

test('populateTemplate and hydrateFromTemplate relocate bins/state, unlink mutable files, exclude caches, and survive source deletion', async (t) => {
  if (process.platform !== 'linux' && process.platform !== 'darwin') return;
  const root = mkdtempSync(join(tmpdir(), 'setup-worktree-e2e-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const templatesDir = join(root, 'templates');
  const wtA = makeFixtureWorktree(root, 'wt-a', { withNodeModules: true });
  const wtB = makeFixtureWorktree(root, 'wt-b');
  mkdirSync(join(wtB, 'node_modules', '.t3-setup'), { recursive: true });
  writeFileSync(join(wtB, 'node_modules', '.t3-setup', 'setup-running'), '12345\n');

  const key = templateKey(wtA);
  assert.ok(key);
  assert.deepEqual(findBinFiles(wtA, ['apps/web']), [
    'apps/web/node_modules/.bin/demo',
    'node_modules/.bin/demo',
    'node_modules/.bin/native-bin',
    'node_modules/.pnpm/demo@1.0.0/node_modules/demo/node_modules/.bin/self-demo',
  ]);

  const cap = await populateTemplate(wtA, templatesDir, key);
  assert.equal(cap.ok, true, cap.reason);
  assert.equal(cap.workspaces, 1);
  assert.equal(cap.binFiles, 4);

  // Ephemeral dirs must NEVER enter the template.
  assert.equal(existsSync(join(templatesDir, key, 'root', '.t3-setup')), false);
  assert.equal(existsSync(join(templatesDir, key, 'root', '.vite')), false);
  assert.equal(existsSync(join(templatesDir, key, 'root', '.cache')), false);
  assert.equal(existsSync(join(templatesDir, key, 'workspaces', 'apps', 'web', 'node_modules', '.vite')), false);

  // On hardlink mode, template metadata & bins must already be decoupled from wtA's inodes.
  if (cap.mode === 'hardlink') {
    assert.notEqual(
      statSync(join(wtA, 'node_modules', '.modules.yaml')).ino,
      statSync(join(templatesDir, key, 'root', '.modules.yaml')).ino,
      'template .modules.yaml must not share inode with populating worktree',
    );
    assert.notEqual(
      statSync(join(wtA, 'node_modules', '.pnpm', 'lock.yaml')).ino,
      statSync(join(templatesDir, key, 'root', '.pnpm', 'lock.yaml')).ino,
      'template .pnpm/lock.yaml must not share inode with populating worktree',
    );
    assert.equal(
      statSync(join(wtA, 'node_modules', '.pnpm', 'demo@1.0.0', 'node_modules', 'demo', 'index.js')).ino,
      statSync(join(templatesDir, key, 'root', '.pnpm', 'demo@1.0.0', 'node_modules', 'demo', 'index.js')).ino,
      'immutable .pnpm package files should be hardlinked (zero extra disk blocks)',
    );
  }

  // Delete wtA completely BEFORE hydrating wtB to prove zero dependency on the source worktree.
  const wtAReal = realpathSync(wtA);
  rmSync(wtA, { recursive: true, force: true });

  const hyd = await hydrateFromTemplate(wtB, templatesDir, key);
  assert.equal(hyd.ok, true, hyd.reason);
  assert.equal(hyd.workspaces, 1);
  assert.equal(hyd.relocatedBins, 2);

  // .t3-setup marker must stay intact throughout hydration.
  assert.equal(readFileSync(join(wtB, 'node_modules', '.t3-setup', 'setup-running'), 'utf8'), '12345\n');

  // Relative symlinks resolve cleanly inside wtB.
  assert.equal(readlinkSync(join(wtB, 'apps', 'web', 'node_modules', '@fixture', 'core')), '../../../../packages/core');
  assert.equal(realpathSync(join(wtB, 'apps', 'web', 'node_modules', '@fixture', 'core')), realpathSync(join(wtB, 'packages', 'core')));

  // Relocated .bin shims and .pnpm-workspace-state-v1.json point to wtB (never wtA) and stay executable.
  const wtBReal = realpathSync(wtB);
  const rootBin = readFileSync(join(wtB, 'node_modules', '.bin', 'demo'), 'utf8');
  const wsBin = readFileSync(join(wtB, 'apps', 'web', 'node_modules', '.bin', 'demo'), 'utf8');
  assert.ok(!rootBin.includes(wtAReal), 'root .bin shim must not reference deleted source worktree');
  assert.ok(rootBin.includes(`${wtBReal}/node_modules/.pnpm/demo@1.0.0/node_modules`));
  assert.ok(!wsBin.includes(wtAReal), 'workspace .bin shim must not reference deleted source worktree');
  assert.ok(wsBin.includes(`${wtBReal}/node_modules/.pnpm/demo@1.0.0/node_modules`));
  assert.equal(statSync(join(wtB, 'node_modules', '.bin', 'demo')).mode & 0o111, 0o111, 'bin shim remains executable');

  const binRun = spawnSync(join(wtB, 'apps', 'web', 'node_modules', '.bin', 'demo'), [], { encoding: 'utf8' });
  assert.equal(binRun.status, 0, binRun.stderr);
  assert.equal(binRun.stdout.trim(), `${wtBReal}/node_modules/.pnpm/demo@1.0.0/node_modules`);

  const wsState = JSON.parse(readFileSync(join(wtB, 'node_modules', '.pnpm-workspace-state-v1.json'), 'utf8'));
  assert.deepEqual(Object.keys(wsState.projects).sort(), [wtBReal, `${wtBReal}/apps/web`, `${wtBReal}/packages/core`].sort());

  // Binary .bin executables are preserved byte-for-byte and decoupled from template inodes.
  assert.deepEqual(
    readFileSync(join(wtB, 'node_modules', '.bin', 'native-bin')),
    Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x00, 0x01, 0x02, 0x03]),
  );

  // Mutable files & bin shims in wtB must NOT be hardlinked to the template.
  for (const rel of [
    'node_modules/.modules.yaml',
    'node_modules/.pnpm/lock.yaml',
    'node_modules/.pnpm-workspace-state-v1.json',
    'node_modules/.bin/demo',
    'node_modules/.bin/native-bin',
    'node_modules/.pnpm/demo@1.0.0/node_modules/demo/node_modules/.bin/self-demo',
  ]) {
    const tplPath = join(templatesDir, key, 'root', rel.slice('node_modules/'.length));
    assert.notEqual(statSync(join(wtB, rel)).ino, statSync(tplPath).ino, `${rel} must be an unlinked copy`);
    assert.equal(statSync(join(wtB, rel)).nlink, 1, `${rel} must have nlink=1`);
  }
  assert.notEqual(
    statSync(join(wtB, 'apps', 'web', 'node_modules', '.bin', 'demo')).ino,
    statSync(join(templatesDir, key, 'workspaces', 'apps', 'web', 'node_modules', '.bin', 'demo')).ino,
    'workspace .bin/demo must be an unlinked copy',
  );

  // Mutating wtB's .modules.yaml in-place must never touch the template.
  writeFileSync(join(wtB, 'node_modules', '.modules.yaml'), 'mutated: true\n');
  assert.match(readFileSync(join(templatesDir, key, 'root', '.modules.yaml'), 'utf8'), /storeDir: \/tmp\/store/);
});

test('populateTemplate refuses filtered installs and handles concurrent publish races cleanly', async (t) => {
  if (process.platform !== 'linux' && process.platform !== 'darwin') return;
  const root = mkdtempSync(join(tmpdir(), 'setup-worktree-race-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const templatesDir = join(root, 'templates');

  // Filtered install must not poison the template cache.
  const wtFiltered = makeFixtureWorktree(root, 'wt-filtered', { withNodeModules: true });
  writeFileSync(join(wtFiltered, 'node_modules', '.pnpm-workspace-state-v1.json'), JSON.stringify({ projects: {}, filteredInstall: true }));
  const resFiltered = await populateTemplate(wtFiltered, templatesDir, 'f'.repeat(32));
  assert.equal(resFiltered.ok, false);
  assert.equal(resFiltered.reason, 'filtered-install');

  // Concurrent publish race: peer creates finalDir with manifest.json while our cp is running.
  const wtRace = makeFixtureWorktree(root, 'wt-race', { withNodeModules: true });
  const key = 'b'.repeat(32);
  let peerPublished = false;
  const resRace = await populateTemplate(wtRace, templatesDir, key, {
    runCopy: async (cmd, args) => {
      const r = spawnSync(cmd, args, { stdio: 'ignore' });
      if (!peerPublished) {
        peerPublished = true;
        mkdirSync(join(templatesDir, key, 'root'), { recursive: true });
        writeFileSync(join(templatesDir, key, 'manifest.json'), '{"peer":true}\n');
      }
      return { status: r.status ?? 1, stderr: '' };
    },
  });
  assert.equal(resRace.ok, true);
  assert.equal(resRace.skipped, 'race-won-by-peer');
  assert.equal(readFileSync(join(templatesDir, key, 'manifest.json'), 'utf8'), '{"peer":true}\n');
  assert.deepEqual(
    readdirSync(templatesDir).filter((n) => n.startsWith('.tmp-')),
    [],
    'losing racer must clean up its own temp dir',
  );

  // Corrupt existing directory (no manifest.json) is evicted and replaced cleanly.
  const corruptKey = 'c'.repeat(32);
  mkdirSync(join(templatesDir, corruptKey, 'partial'), { recursive: true });
  writeFileSync(join(templatesDir, corruptKey, 'partial', 'junk'), 'broken');
  const resRecovered = await populateTemplate(wtRace, templatesDir, corruptKey);
  assert.equal(resRecovered.ok, true, resRecovered.reason);
  assert.equal(resRecovered.skipped, undefined);
  assert.equal(existsSync(join(templatesDir, corruptKey, 'manifest.json')), true);
});

test('pruneTemplates keeps at most 2 most-recent templates (LRU) and reaps stale temp dirs', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'setup-worktree-prune-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const templatesDir = join(root, 'templates');
  mkdirSync(templatesDir, { recursive: true });

  const makeTpl = (key, tsSec) => {
    const dir = join(templatesDir, key);
    mkdirSync(dir, { recursive: true });
    const manifest = join(dir, 'manifest.json');
    writeFileSync(manifest, `${JSON.stringify({ key })}\n`);
    utimesSync(manifest, tsSec, tsSec);
  };

  makeTpl('key-1', 1_700_000_100);
  makeTpl('key-2', 1_700_000_200);
  makeTpl('key-3', 1_700_000_300);

  // Stale .tmp dir (older than 15m) vs fresh .tmp dir (still in-flight).
  const staleTmp = join(templatesDir, '.tmp-old-123');
  const freshTmp = join(templatesDir, '.tmp-active-456');
  mkdirSync(staleTmp);
  mkdirSync(freshTmp);
  const nowMs = 1_700_002_000_000;
  utimesSync(staleTmp, (nowMs - 30 * 60_000) / 1000, (nowMs - 30 * 60_000) / 1000);
  utimesSync(freshTmp, (nowMs - 60_000) / 1000, (nowMs - 60_000) / 1000);

  const pruned = pruneTemplates(templatesDir, { keep: 2, now: nowMs });
  assert.deepEqual(pruned.kept, ['key-3', 'key-2']);
  assert.deepEqual(pruned.removed, ['key-1']);
  assert.equal(existsSync(join(templatesDir, 'key-1')), false);
  assert.equal(existsSync(staleTmp), false, 'stale temp dir should be reaped');
  assert.equal(existsSync(freshTmp), true, 'fresh in-flight temp dir must not be deleted');

  // Touching key-2 (LRU) and adding key-4 should prune key-3 instead of key-2.
  utimesSync(join(templatesDir, 'key-2', 'manifest.json'), 1_700_000_400, 1_700_000_400);
  makeTpl('key-4', 1_700_000_500);
  const pruned2 = pruneTemplates(templatesDir, { keep: 2, protectedKey: 'key-4', now: nowMs });
  assert.deepEqual(pruned2.kept, ['key-4', 'key-2']);
  assert.deepEqual(pruned2.removed, ['key-3']);
});

test('hydrateFromTemplate falls back cleanly on missing, corrupt, unsafe, and mid-copy errors while preserving .t3-setup', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'setup-worktree-fallback-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const templatesDir = join(root, 'templates');
  mkdirSync(templatesDir, { recursive: true });
  const wt = makeFixtureWorktree(root, 'wt');
  mkdirSync(join(wt, 'node_modules', '.t3-setup'), { recursive: true });
  writeFileSync(join(wt, 'node_modules', '.t3-setup', 'setup-running'), '777\n');

  // 1. Missing template -> miss.
  const miss = await hydrateFromTemplate(wt, templatesDir, '0'.repeat(32));
  assert.equal(miss.ok, false);
  assert.equal(miss.reason, 'miss');

  // 2. Incomplete template (no manifest.json) -> evicted & fallback.
  const incompleteKey = '1'.repeat(32);
  mkdirSync(join(templatesDir, incompleteKey, 'root'), { recursive: true });
  const incomplete = await hydrateFromTemplate(wt, templatesDir, incompleteKey);
  assert.equal(incomplete.ok, false);
  assert.equal(incomplete.reason, 'corrupt-template');
  assert.equal(existsSync(join(templatesDir, incompleteKey)), false, 'corrupt template should be evicted');

  // 3. Unsafe traversal path in manifest -> evicted & fallback.
  const unsafeKey = '2'.repeat(32);
  mkdirSync(join(templatesDir, unsafeKey, 'root'), { recursive: true });
  writeFileSync(join(templatesDir, unsafeKey, 'root', '.modules.yaml'), 'ok\n');
  writeFileSync(
    join(templatesDir, unsafeKey, 'manifest.json'),
    JSON.stringify({
      version: 1,
      key: unsafeKey,
      sourcePaths: ['/orig'],
      workspaceDirs: ['../escape'],
      binFiles: [],
    }),
  );
  const unsafe = await hydrateFromTemplate(wt, templatesDir, unsafeKey);
  assert.equal(unsafe.ok, false);
  assert.equal(unsafe.reason, 'unsafe-manifest-path');
  assert.equal(existsSync(join(templatesDir, unsafeKey)), false);

  // 4. Mid-copy failure -> cleans partial node_modules, preserves .t3-setup, keeps healthy template intact.
  const failKey = '3'.repeat(32);
  mkdirSync(join(templatesDir, failKey, 'root'), { recursive: true });
  mkdirSync(join(templatesDir, failKey, 'workspaces', 'apps', 'web', 'node_modules'), { recursive: true });
  writeFileSync(join(templatesDir, failKey, 'root', '.modules.yaml'), 'ok\n');
  writeFileSync(
    join(templatesDir, failKey, 'manifest.json'),
    JSON.stringify({
      version: 1,
      key: failKey,
      sourcePaths: ['/orig'],
      workspaceDirs: ['apps/web'],
      binFiles: [],
    }),
  );
  let callNum = 0;
  const failedCopy = await hydrateFromTemplate(wt, templatesDir, failKey, {
    platform: 'linux',
    runSync: () => ({ status: 0 }),
    runCopy: async () => {
      callNum++;
      if (callNum === 1) {
        writeFileSync(join(wt, 'node_modules', 'partial-artifact'), 'junk');
        return { status: 0, stderr: '' };
      }
      return { status: 1, stderr: 'ENOSPC' };
    },
  });
  assert.equal(failedCopy.ok, false);
  assert.match(failedCopy.reason, /ENOSPC/);
  assert.equal(existsSync(join(wt, 'node_modules', 'partial-artifact')), false, 'partial hydration must be cleaned');
  assert.equal(readFileSync(join(wt, 'node_modules', '.t3-setup', 'setup-running'), 'utf8'), '777\n');
  assert.equal(existsSync(join(templatesDir, failKey, 'manifest.json')), true, 'worktree-side cp failure must not evict healthy template');
});

test('real offline pnpm workspace round-trip hydrates cleanly with zero source-path leaks', async (t) => {
  if (process.platform !== 'linux' && process.platform !== 'darwin') return;
  if (spawnSync('pnpm', ['--version'], { stdio: 'ignore' }).status !== 0) return;

  const root = mkdtempSync(join(tmpdir(), 'setup-worktree-real-pnpm-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const templatesDir = join(root, 'templates');

  const seedRepo = (dir) => {
    mkdirSync(join(dir, 'packages', 'lib', 'bin'), { recursive: true });
    mkdirSync(join(dir, 'apps', 'cli'), { recursive: true });
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'mini-monorepo', private: true, type: 'module' }, null, 2));
    writeFileSync(join(dir, 'pnpm-workspace.yaml'), "packages:\n  - 'apps/*'\n  - 'packages/*'\n");
    writeFileSync(join(dir, '.npmrc'), 'link-workspace-packages=true\nprefer-workspace-packages=true\n');
    writeFileSync(
      join(dir, 'packages', 'lib', 'package.json'),
      JSON.stringify(
        { name: '@mini/lib', version: '1.0.0', type: 'module', main: 'index.mjs', bin: { 'mini-lib': 'bin/run.mjs' } },
        null,
        2,
      ),
    );
    writeFileSync(join(dir, 'packages', 'lib', 'index.mjs'), 'export const greeting = "hello-from-lib";\n');
    writeFileSync(join(dir, 'packages', 'lib', 'bin', 'run.mjs'), '#!/usr/bin/env node\nconsole.log("bin-ok:" + process.cwd());\n');
    chmodSync(join(dir, 'packages', 'lib', 'bin', 'run.mjs'), 0o755);
    writeFileSync(
      join(dir, 'apps', 'cli', 'package.json'),
      JSON.stringify({ name: '@mini/cli', version: '1.0.0', type: 'module', dependencies: { '@mini/lib': 'workspace:*' } }, null, 2),
    );
    writeFileSync(join(dir, 'apps', 'cli', 'check.mjs'), 'import { greeting } from "@mini/lib";\nconsole.log(greeting);\n');
  };

  const wtA = join(root, 'wt-src');
  const wtB = join(root, 'wt-dst');
  seedRepo(wtA);
  seedRepo(wtB);

  // Generate lockfile once in wtA offline, copy lockfile to wtB, then install wtA with the exact setup flags.
  const lockGen = spawnSync('pnpm', ['install', '--lockfile-only', '--ignore-scripts'], {
    cwd: wtA,
    encoding: 'utf8',
    env: { ...process.env, CI: '1' },
  });
  assert.equal(lockGen.status, 0, lockGen.stderr);
  writeFileSync(join(wtB, 'pnpm-lock.yaml'), readFileSync(join(wtA, 'pnpm-lock.yaml')));

  const installA = spawnSync('pnpm', pnpmInstallArgs({}), {
    cwd: wtA,
    encoding: 'utf8',
    env: { ...process.env, CI: '1' },
  });
  assert.equal(installA.status, 0, installA.stderr);

  const keyA = templateKey(wtA);
  const keyB = templateKey(wtB);
  assert.equal(keyA, keyB);

  const cap = await populateTemplate(wtA, templatesDir, keyA);
  assert.equal(cap.ok, true, cap.reason);

  // Delete wtA completely before hydrating wtB!
  const wtAReal = realpathSync(wtA);
  rmSync(wtA, { recursive: true, force: true });

  const hyd = await hydrateFromTemplate(wtB, templatesDir, keyB);
  assert.equal(hyd.ok, true, hyd.reason);

  // Verify Node ESM import from workspace dependency resolves inside wtB.
  const runImport = spawnSync(process.execPath, ['apps/cli/check.mjs'], { cwd: wtB, encoding: 'utf8' });
  assert.equal(runImport.status, 0, runImport.stderr);
  assert.equal(runImport.stdout.trim(), 'hello-from-lib');

  // Verify every regular file in wtB's node_modules trees contains ZERO references to deleted wtA.
  const scanForLeak = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) scanForLeak(full);
      else if (entry.isFile()) {
        const text = readFileSync(full, 'utf8');
        assert.ok(!text.includes(wtAReal), `leaked source worktree path in ${full}`);
      } else if (entry.isSymbolicLink()) {
        const link = readlinkSync(full);
        assert.ok(!link.startsWith('/'), `unexpected absolute symlink ${full} -> ${link}`);
      }
    }
  };
  scanForLeak(join(wtB, 'node_modules'));
  if (existsSync(join(wtB, 'apps', 'cli', 'node_modules'))) scanForLeak(join(wtB, 'apps', 'cli', 'node_modules'));
  assert.equal(lstatSync(join(wtB, 'apps', 'cli', 'node_modules', '@mini', 'lib')).isSymbolicLink(), true);
});
