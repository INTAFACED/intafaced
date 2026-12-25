import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isEntry } from '../scripts/is-entry.mjs';
import { localJobs } from '../scripts/local-jobs.mjs';

const DEFAULT_CHILD_CONCURRENCY = 2;
const DEFAULT_NETWORK_CONCURRENCY = 4;

const COMPONENT_BINARIES = {
  rustfmt: 'rustfmt',
  clippy: 'cargo-clippy',
};

export function pnpmInstallArgs(env = process.env) {
  const childConcurrency = localJobs(env) ?? DEFAULT_CHILD_CONCURRENCY;
  return [
    'install',
    '--frozen-lockfile',
    '--prefer-offline',
    '--ignore-scripts',
    `--child-concurrency=${childConcurrency}`,
    `--network-concurrency=${DEFAULT_NETWORK_CONCURRENCY}`,
  ];
}

/** Caps pnpm's internal worker-thread pool (which ignores --child-concurrency) while preserving an explicit PNPM_MAX_WORKERS override. */
export function pnpmInstallEnv(env = process.env) {
  return {
    ...env,
    CI: '1',
    PNPM_MAX_WORKERS: env.PNPM_MAX_WORKERS || String(localJobs(env) ?? DEFAULT_CHILD_CONCURRENCY),
  };
}

export function parseRustToolchain(toml) {
  const stripped = toml.replace(/#[^\n]*/g, '');
  const channel = /^\s*channel\s*=\s*["']([^"']+)["']/m.exec(stripped)?.[1] ?? null;
  if (!channel) return null;
  const rawComponents = /^\s*components\s*=\s*\[([^\]]*)\]/m.exec(stripped)?.[1] ?? '';
  const components = [...rawComponents.matchAll(/["']([^"']+)["']/g)].map((m) => m[1]);
  return { channel, components };
}

/** True when rustup already holds the channel and components pinned in rust-toolchain.toml, so setup can skip spawning rustup. */
export function pinnedRustToolchainInstalled(worktree, env = process.env) {
  const toolchainFile = join(worktree, 'rust-toolchain.toml');
  if (!existsSync(toolchainFile)) return false;
  const pinned = parseRustToolchain(readFileSync(toolchainFile, 'utf8'));
  if (!pinned) return false;
  const requiredBins = ['rustc'];
  for (const component of pinned.components) {
    const bin = COMPONENT_BINARIES[component];
    if (!bin) return false;
    requiredBins.push(bin);
  }
  const rustupHome = env.RUSTUP_HOME || join(homedir(), '.rustup');
  const toolchainsDir = join(rustupHome, 'toolchains');
  if (!existsSync(toolchainsDir)) return false;
  const ext = process.platform === 'win32' ? '.exe' : '';
  let entries;
  try {
    entries = readdirSync(toolchainsDir);
  } catch {
    return false;
  }
  return entries.some(
    (entry) =>
      (entry === pinned.channel || entry.startsWith(`${pinned.channel}-`)) &&
      requiredBins.every((bin) => existsSync(join(toolchainsDir, entry, 'bin', `${bin}${ext}`))),
  );
}

/** Sets core.hooksPath only when not already `.githooks`, avoiding `.git/config.lock` contention across concurrent worktrees. */
export function ensureHooksPath(cwd, runSync = spawnSync) {
  const current = runSync('git', ['config', '--get', 'core.hooksPath'], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  if (current.status === 0 && current.stdout.trim() === '.githooks') return false;
  runSync('git', ['config', 'core.hooksPath', '.githooks'], { cwd, stdio: 'ignore' });
  return true;
}

const GIT_WORKTREE_PERF_SETTINGS = [
  ['core.untrackedCache', 'true'],
  ['feature.manyFiles', 'true'],
  // Concurrent searches already run in parallel across worktrees.
  ['grep.threads', '1'],
];

/** Enables Git worktree performance settings once when unset, preserving explicit values and avoiding `.git/config.lock` contention. */
export function ensureGitWorktreePerf(cwd, runSync = spawnSync) {
  const applied = [];
  for (const [key, value] of GIT_WORKTREE_PERF_SETTINGS) {
    const current = runSync('git', ['config', '--get', key], { cwd, stdio: 'ignore' });
    if (current.error || (current.status !== 0 && current.status !== 1)) return applied;
    if (current.status === 0) continue;
    const write = runSync('git', ['config', key, value], { cwd, stdio: 'ignore' });
    if (write.status === 0) applied.push(key);
  }
  return applied;
}

async function main() {
  const worktree = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const dir = join(worktree, 'node_modules', '.t3-setup');
  const running = join(dir, 'setup-running');
  const done = join(dir, 'setup-done');
  const failed = join(dir, 'setup-failed');
  rmSync(done, { force: true });
  rmSync(failed, { force: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(running, `${process.pid}\n`);

  let detail = '';
  process.on('uncaughtExceptionMonitor', (e) => {
    detail = e.stack ?? String(e);
  });
  process.on('exit', (code) => {
    if (code === 0) writeFileSync(done, '');
    else writeFileSync(failed, `Setup exited with code ${code}.\n${detail}\n`);
    rmSync(running, { force: true });
  });
  let child;
  let cancelled;
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(sig, () => {
      cancelled = sig;
      if (child) child.kill(sig);
      else process.exit(1);
    });
  }

  child = spawn('nice', ['-n', '10', 'pnpm', ...pnpmInstallArgs()], {
    cwd: worktree,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: pnpmInstallEnv(),
  });
  let tail = '';
  for (const [from, to] of [
    [child.stdout, process.stdout],
    [child.stderr, process.stderr],
  ]) {
    from.setEncoding('utf8');
    from.on('data', (s) => {
      to.write(s);
      tail = (tail + s).slice(-8000);
    });
  }
  const status = await new Promise((resolve) => {
    child.on('error', (e) => {
      tail += String(e);
      resolve(1);
    });
    child.on('close', resolve);
  });
  child = undefined;
  if (status !== 0 || cancelled) {
    detail = cancelled ? `Cancelled by ${cancelled}.` : tail.trimEnd().split('\n').slice(-30).join('\n');
    process.exit(status || 1);
  }

  // Because pnpm runs with --ignore-scripts, apply the root prepare hook's core.hooksPath once if unset.
  ensureHooksPath(worktree);
  ensureGitWorktreePerf(worktree);

  if (!pinnedRustToolchainInstalled(worktree)) {
    const rustup = spawnSync('rustup', ['toolchain', 'install'], { cwd: worktree, stdio: ['ignore', 'inherit', 'inherit'] });
    if (rustup.error)
      console.warn(
        "rustup is missing, so the Rust toolchain is not installed. Run: curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain none && rustup toolchain install",
      );
    else if (rustup.status !== 0)
      console.warn(`rustup toolchain install exited ${rustup.status}; pnpm rust:check installs it on first use.`);
  }
}

if (isEntry(import.meta.url)) await main();
