// Workspace packages are used from `dist`, which a fresh checkout doesn't have. Tests and typechecks call this first: it builds what the package needs and is missing.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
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

/** Every workspace package that `tasksFor` of `dir` need, directly or through another one, with its folder: from its dependencies and turbo.json. */
export function builtPackagesOf(dir, tasksFor = ['test', 'typecheck']) {
  const found = new Map();
  const visit = (from, own) => {
    const pkg = manifest(from);
    for (const name of Object.keys({ ...pkg.dependencies, ...(own ? pkg.devDependencies : {}) })) {
      const at = join(from, 'node_modules', name);
      if (!name.startsWith('@intafaced/') || found.has(name) || !existsSync(at)) continue;
      found.set(name, realpathSync(at));
      visit(found.get(name), false);
    }
  };
  visit(dir, true);
  const { name: own } = manifest(dir);
  const { tasks } = manifest(REPO, 'turbo.json');
  for (const need of tasksFor.flatMap((task) => tasks[`${own}#${task}`]?.dependsOn ?? [])) {
    if (need === 'build') found.set(own, dir);
    const other = /^@intafaced\/(.+)#build$/.exec(need)?.[1];
    if (other) found.set(`@intafaced/${other}`, join(REPO, 'packages', other));
  }
  return found;
}

const missingBuilds = (dir, tasksFor) =>
  [...builtPackagesOf(dir, tasksFor)]
    .filter(([, at]) => {
      const entry = existsSync(join(at, 'package.json')) && entryOf(manifest(at));
      return entry && entry.includes('dist/') && !existsSync(join(at, entry));
    })
    .map(([name]) => name);

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};

/** One build at a time in a checkout: a test and a typecheck often start together, and neither may read half a build. */
async function locked(work) {
  mkdirSync(dirname(LOCK), { recursive: true });
  for (;;) {
    try {
      mkdirSync(LOCK);
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
    let holder = NaN;
    try {
      holder = Number(readFileSync(join(LOCK, 'pid'), 'utf8'));
    } catch {}
    const age = Date.now() - (statSync(LOCK, { throwIfNoEntry: false })?.mtimeMs ?? 0);
    if (holder ? !alive(holder) : age > 10_000) rmSync(LOCK, { recursive: true, force: true });
    else await sleep(100);
  }
  try {
    writeFileSync(join(LOCK, 'pid'), String(process.pid));
    return await work();
  } finally {
    rmSync(LOCK, { recursive: true, force: true });
  }
}

export async function ensureBuilt(dir, tasksFor = ['test', 'typecheck']) {
  // An image holds only a part of the repository, without turbo.json, and builds it in its own order.
  if (![join(dir, 'package.json'), join(REPO, 'turbo.json')].every((file) => existsSync(file))) return;
  if (!missingBuilds(dir, tasksFor).length && !existsSync(LOCK)) return;
  await locked(() => {
    const missing = missingBuilds(dir, tasksFor);
    if (!missing.length) return;
    console.error(`building ${missing.length} workspace package(s) this checkout doesn't have yet`);
    const turbo = join(REPO, 'node_modules', '.bin', 'turbo');
    const local = localTurboOptions({ cwd: REPO });
    const { status, stdout, stderr } = spawnSync(
      turbo,
      ['run', 'build', '--output-logs=errors-only', ...local.args, ...missing.map((name) => `--filter=${name}`)],
      { cwd: REPO, encoding: 'utf8', env: { ...process.env, ...local.env } },
    );
    if (status !== 0) throw new Error(`the build of ${missing.join(', ')} failed\n${stdout}\n${stderr}`);
  });
}

/** Vitest calls this once before the first test (`globalSetup` in tooling/vitest/budget.mjs). */
export default (project) => ensureBuilt(project?.config?.root ?? process.cwd(), ['test']);
