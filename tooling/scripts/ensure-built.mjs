// Workspace packages are used from `dist`, which a fresh checkout doesn't have. Tests and typechecks call this first: it builds what the package needs and is missing.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { localJobs } from './local-jobs.mjs';

const REPO = fileURLToPath(new URL('../..', import.meta.url));
const LOCK = join(REPO, 'node_modules', '.cache', 'ensure-built');
const DEFAULT_LOCAL_TURBO_CONCURRENCY = 2;

const gitCommonDir = (cwd) => {
  const r = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  return r.status === 0 ? r.stdout.trim() || null : null;
};

/** Local turbo flags and env: cap task concurrency and share one filesystem cache across every worktree of the clone. */
export function localTurboOptions({ cwd = REPO, env = process.env } = {}) {
  if (env.CI) return { args: [], env: {} };
  const args = [];
  if (!env.TURBO_CONCURRENCY) {
    const concurrency = localJobs(env) ?? DEFAULT_LOCAL_TURBO_CONCURRENCY;
    args.push(`--concurrency=${concurrency}`);
  }
  const extraEnv = {};
  if (!env.TURBO_CACHE_DIR) {
    const commonDir = gitCommonDir(cwd);
    if (commonDir) extraEnv.TURBO_CACHE_DIR = join(commonDir, 'intafaced-turbo-cache');
  }
  return { args, env: extraEnv };
}
const manifest = (dir, file = 'package.json') => JSON.parse(readFileSync(join(dir, file), 'utf8'));
const entryOf = (pkg) => {
  const main = pkg.exports?.['.'] ?? pkg.main;
  return typeof main === 'string' ? main : (main?.types ?? main?.default);
};

export const ENSURE_BUILT_DONE_ENV = 'INTAFACED_ENSURE_BUILT_DONE';

/** True when `dir` declares a `dist/` entrypoint that has not been built yet. */
export function isBuildMissing(dir) {
  return existsSync(join(dir, 'package.json')) && missingEntry(dir, manifest(dir));
}

function missingEntry(dir, pkg) {
  const entry = entryOf(pkg);
  return Boolean(entry && entry.includes('dist/') && !existsSync(join(dir, entry)));
}

/** Every workspace package that `tasksFor` of `dir` need, directly or through another one, with its folder: from its dependencies and turbo.json. */
export function builtPackagesOf(dir, tasksFor = ['test', 'typecheck'], repo = REPO) {
  return scanPackages(dir, tasksFor, repo);
}

function scanPackages(dir, tasksFor, repo, manifests) {
  const found = new Map();
  const canonical = (p) => (existsSync(p) ? realpathSync(p) : p);
  const visit = (from, own) => {
    const pkg = manifests?.get(from) ?? manifest(from);
    manifests?.set(from, pkg);
    for (const name of Object.keys({ ...pkg.dependencies, ...(own ? pkg.devDependencies : {}) })) {
      const at = join(from, 'node_modules', name);
      if (!name.startsWith('@intafaced/') || found.has(name) || !existsSync(at)) continue;
      found.set(name, realpathSync(at));
      visit(found.get(name), false);
    }
    return pkg.name;
  };
  const own = visit(dir, true);
  const turboPath = join(repo, 'turbo.json');
  const { tasks = {} } = existsSync(turboPath) ? manifest(repo, 'turbo.json') : {};
  for (const need of tasksFor.flatMap((task) => tasks[`${own}#${task}`]?.dependsOn ?? [])) {
    if (need === 'build') found.set(own, canonical(dir));
    const other = /^@intafaced\/(.+)#build$/.exec(need)?.[1];
    if (other) {
      const otherDir = canonical(join(repo, 'packages', other));
      if (!found.has(`@intafaced/${other}`)) {
        found.set(`@intafaced/${other}`, otherDir);
        if (existsSync(join(otherDir, 'package.json'))) visit(otherDir, false);
      }
    }
  }
  return found;
}

function missingBuilds(dir, tasksFor, repo) {
  // Reuse manifests only within this scan. After waiting for the lock, read everything afresh.
  const manifests = new Map();
  const missing = [];
  for (const [name, at] of scanPackages(dir, tasksFor, repo, manifests)) {
    const pkg = manifests.get(at);
    if (pkg ? missingEntry(at, pkg) : isBuildMissing(at)) missing.push(name);
  }
  return missing;
}

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};

/**
 * Whether the beta runs from this checkout. On 25 December a type check there built what it missed, under the services that were
 * running, and the beta restarted without a new version.
 */
export const runsTheBeta = (repo, home = homedir()) => {
  const beta = join(home, '.intafaced', 'beta', 'checkout');
  return existsSync(beta) && existsSync(repo) && realpathSync(repo) === realpathSync(beta);
};

/** One build at a time in a checkout: a test and a typecheck often start together, and neither may read half a build. */
async function locked(work, lockPath = LOCK) {
  mkdirSync(dirname(lockPath), { recursive: true });
  for (;;) {
    try {
      mkdirSync(lockPath);
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
    let holder = NaN;
    try {
      holder = Number(readFileSync(join(lockPath, 'pid'), 'utf8'));
    } catch {}
    const age = Date.now() - (statSync(lockPath, { throwIfNoEntry: false })?.mtimeMs ?? 0);
    if (holder ? !alive(holder) : age > 10_000) rmSync(lockPath, { recursive: true, force: true });
    else await sleep(100);
  }
  try {
    writeFileSync(join(lockPath, 'pid'), String(process.pid));
    return await work();
  } finally {
    rmSync(lockPath, { recursive: true, force: true });
  }
}

// A second checkout can restore the first one's outputs, but only after Turbo has
// finished writing them. Wait only for that build, then let all the checkouts
// restore together. Turbo still decides which inputs match and runs in each one.
export async function withBuildCache(repo, targets, env, build, waitMs = 15_000) {
  const cache = env.TURBO_CACHE_DIR;
  if (env.CI || env.TURBO_HASH || !cache || !isAbsolute(cache)) return build();
  const head = spawnSync('git', ['rev-parse', '--verify', 'HEAD:packages'], { cwd: repo, encoding: 'utf8' });
  if (head.status !== 0) return build();
  const key = createHash('sha256')
    .update(JSON.stringify([head.stdout, ...[...targets].sort()]))
    .digest('hex');
  const turn = join(cache, `.intafaced-build-${key}`);
  try {
    mkdirSync(cache, { recursive: true });
    mkdirSync(turn);
  } catch (e) {
    if (e.code === 'EEXIST') {
      const until = performance.now() + waitMs;
      try {
        while (performance.now() < until) {
          const lock = statSync(turn, { throwIfNoEntry: false });
          if (!lock) break;
          if (Date.now() - lock.mtimeMs > 120_000) {
            rmdirSync(turn); // Only an empty directory from an interrupted build.
            break;
          }
          await sleep(100);
        }
      } catch {} // A read-only cache or a race cannot prevent a build.
    }
    return build();
  }
  try {
    return await build();
  } finally {
    try {
      rmdirSync(turn);
    } catch {}
  }
}

export async function ensureBuilt(dir, tasksFor = ['test', 'typecheck'], { env = process.env, repo = REPO, home = homedir() } = {}) {
  if (env[ENSURE_BUILT_DONE_ENV] === '1') return;
  // An image holds only a part of the repository, without turbo.json, and builds it in its own order.
  if (![join(dir, 'package.json'), join(repo, 'turbo.json')].every((file) => existsSync(file))) return;
  const lockPath = repo === REPO ? LOCK : join(repo, 'node_modules', '.cache', 'ensure-built');
  const absent = missingBuilds(dir, tasksFor, repo);
  if (!absent.length && !existsSync(lockPath)) return;
  if (absent.length && runsTheBeta(repo, home))
    throw new Error(`The beta runs from this checkout, so ${absent.join(', ')} can't be built here. Run this in a worktree of your own.`);
  await locked(() => {
    const missing = missingBuilds(dir, tasksFor, repo);
    if (!missing.length) return;
    console.error(`building ${missing.length} workspace package(s) this checkout doesn't have yet`);
    const turbo = join(repo, 'node_modules', '.bin', 'turbo');
    const local = localTurboOptions({ cwd: repo, env });
    const buildEnv = { ...env, ...local.env };
    return withBuildCache(repo, missing, buildEnv, () => {
      const { status, stdout, stderr } = spawnSync(
        turbo,
        ['run', 'build', '--output-logs=errors-only', ...local.args, ...missing.map((name) => `--filter=${name}`)],
        { cwd: repo, encoding: 'utf8', env: buildEnv },
      );
      if (status !== 0) throw new Error(`the build of ${missing.join(', ')} failed\n${stdout}\n${stderr}`);
    });
  }, lockPath);
}

/** Vitest calls this once before the first test (`globalSetup` in tooling/vitest/budget.mjs). */
export default (project) => ensureBuilt(project?.config?.root ?? process.cwd(), ['test']);
