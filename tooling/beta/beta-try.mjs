#!/usr/bin/env node
/**
 * A link to try a change before it is merged. On the beta's box:
 *
 *   node tooling/beta/beta-try.mjs [<branch> | <absolute path of a worktree>]     without one: the worktree you are in
 *
 * It takes a pushed branch of this repository, puts the version the beta runs under it, builds the screens on the beta's own
 * settings and prints one line with the link. beta-front.mjs shows that build to whoever opens the link and to nobody else. The
 * services stay the beta's own, so a change in one works only after the merge, and the line says so. The same branch keeps its link.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs, stripVTControlCharacters } from 'node:util';
import { buildCommand } from '../scripts/build-scope.mjs';
import { PUBLIC_ORIGIN, TRY_DAYS, readTry } from './beta-front.mjs';
import { depsHash } from './beta-host.mjs';

const SELF = fileURLToPath(import.meta.url);
const LIVE = path.join(os.homedir(), '.intafaced', 'beta');
const TRIES = path.join(LIVE, 'tries');
const MOST = 8;
const DEFAULT_WORKER_CAP = '2';
const WORKER_CAP_VARS = ['PNPM_MAX_WORKERS', 'ROLLDOWN_WORKER_THREADS', 'RAYON_NUM_THREADS', 'TOKIO_WORKER_THREADS', 'GOMAXPROCS'];

/** Clean minimal env for preview builds: keeps zero secrets while preserving shared caches and worker caps (project-state#5643). */
export function buildEnv(env = process.env, home = os.homedir()) {
  const out = {
    PATH: env.PATH ?? '',
    HOME: home,
    LANG: 'en_US.UTF-8',
    TURBO_CACHE_DIR: env.TURBO_CACHE_DIR?.trim() || path.join(home, '.cache', 'intafaced', 'turbo'),
  };
  for (const key of WORKER_CAP_VARS) out[key] = env[key]?.trim() || DEFAULT_WORKER_CAP;
  if (env.SCCACHE_DIR?.trim()) out.SCCACHE_DIR = env.SCCACHE_DIR.trim();
  return out;
}

const ENV = buildEnv();
const DEFAULT_WORKSPACE_GROUPS = ['apps', 'services', 'packages', 'tooling'];
const DEP_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'];
const STRIPPED_SEED_ENTRIES = ['.cache', '.beta-try', '.beta-try-lock'];

export const BUILD_SLOTS = 2;
export const LOCK_BUSY_CODE = 75;
export const TEST_MONEY_MARKER = 'data-money-mode="test"';

export function slotPaths(triesDir, slot) {
  return {
    slot,
    lock: path.join(triesDir, `.lock-${slot}`),
    build: path.join(triesDir, `.build-${slot}`),
    next: path.join(triesDir, `.next-${slot}`),
    old: path.join(triesDir, `.old-${slot}`),
    log: path.join(triesDir, `last-${slot}.log`),
    branchRef: `refs/beta-try/slot-${slot}/branch`,
    mainRef: `refs/beta-try/slot-${slot}/main`,
  };
}

/** Acquires the first free slot without blocking; waits on slot 0 only when all slots are busy. */
export function runInBuildSlot(triesDir, { slots = BUILD_SLOTS, waitSeconds = 900, tryLock, waitLock }) {
  for (let slot = 0; slot < slots; slot += 1) {
    const status = tryLock(slot, slotPaths(triesDir, slot));
    if (status !== LOCK_BUSY_CODE) return { slot, status, waited: false };
  }
  const status = waitLock(0, slotPaths(triesDir, 0), waitSeconds);
  return { slot: 0, status, waited: true };
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function workspaceGroups(rootDir) {
  const wsFile = path.join(rootDir, 'pnpm-workspace.yaml');
  if (!fs.existsSync(wsFile)) return DEFAULT_WORKSPACE_GROUPS;
  try {
    const groups = [];
    let inPackages = false;
    for (const raw of fs.readFileSync(wsFile, 'utf8').split('\n')) {
      const line = raw.replace(/#.*$/, '');
      if (/^\s*packages\s*:/.test(line)) {
        inPackages = true;
        continue;
      }
      if (inPackages && /^\S/.test(line) && line.trim()) inPackages = false;
      if (!inPackages) continue;
      const m = /^\s*-\s*['"]?([^'"]+?)['"]?\s*$/.exec(line);
      if (!m) continue;
      const pattern = m[1].trim().replace(/\/+$/, '');
      if (pattern.startsWith('!')) continue;
      if (pattern.endsWith('/*')) groups.push(pattern.slice(0, -2));
    }
    return groups.length ? [...new Set(groups)] : DEFAULT_WORKSPACE_GROUPS;
  } catch {
    return DEFAULT_WORKSPACE_GROUPS;
  }
}

/**
 * Dynamically resolves `@intafaced/customer`'s transitive workspace dependency directories from `package.json`
 * manifests (returns `null` when the entry manifest cannot be read so callers fall back safely).
 */
export function customerWorkspaceDeps(rootDir, { entryDir = 'apps/customer' } = {}) {
  const entryPkg = readJson(path.join(rootDir, entryDir, 'package.json'));
  if (!entryPkg || typeof entryPkg !== 'object') return null;

  const byName = new Map();
  for (const group of workspaceGroups(rootDir)) {
    const groupDir = path.join(rootDir, group);
    if (!fs.existsSync(groupDir)) continue;
    for (const entry of fs.readdirSync(groupDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const pkg = readJson(path.join(groupDir, entry.name, 'package.json'));
      if (typeof pkg?.name === 'string' && pkg.name) {
        byName.set(pkg.name, { dir: `${group}/${entry.name}`, pkg });
      }
    }
  }

  const normalizedEntry = entryDir.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const visited = new Set(typeof entryPkg.name === 'string' ? [entryPkg.name] : []);
  const depDirs = new Set();
  const visit = (pkg) => {
    for (const field of DEP_FIELDS) {
      const deps = pkg[field];
      if (!deps || typeof deps !== 'object') continue;
      for (const [depName, spec] of Object.entries(deps)) {
        const isWorkspace = (typeof spec === 'string' && spec.startsWith('workspace:')) || depName.startsWith('@intafaced/');
        if (!isWorkspace || visited.has(depName)) continue;
        const target = byName.get(depName);
        if (!target) return false;
        visited.add(depName);
        if (target.dir !== normalizedEntry) depDirs.add(target.dir);
        if (!visit(target.pkg)) return false;
      }
    }
    return true;
  };

  if (!visit(entryPkg)) return null;
  return [...depDirs].sort();
}

/**
 * Computes a deterministic stamp covering only `@intafaced/customer`'s transitive workspace deps,
 * `pnpm-lock.yaml`, and `tsconfig.base.json` (falling back to all `packages` if discovery fails).
 */
export function customerDepsStamp(rootDir, { depDirs = customerWorkspaceDeps(rootDir), revParse } = {}) {
  const dirs = Array.isArray(depDirs) ? depDirs : ['packages'];
  const relPaths = [...dirs, 'pnpm-lock.yaml'];
  if (fs.existsSync(path.join(rootDir, 'tsconfig.base.json'))) relPaths.push('tsconfig.base.json');
  const specs = relPaths.map((rel) => `HEAD:${rel}`);
  const resolve =
    revParse ??
    ((args) => {
      const r = spawnSync('git', ['rev-parse', ...args], { cwd: rootDir, encoding: 'utf8' });
      if (r.status !== 0) throw new Error((r.stderr ?? '').trim() || `git rev-parse exited ${r.status}`);
      return (r.stdout ?? '').trim().split('\n').filter(Boolean);
    });
  const oids = resolve(specs);
  if (!Array.isArray(oids) || oids.length !== specs.length || oids.some((oid) => !oid)) {
    throw new Error(`unexpected rev-parse output for customer deps (${oids?.length ?? 0} of ${specs.length})`);
  }
  return specs.map((spec, i) => `${spec}=${oids[i]}`).join('\n');
}

/** Verifies built `main` outputs exist for customer workspace deps that define a `build` script. */
export function customerDepOutputsReady(rootDir, depDirs) {
  if (!Array.isArray(depDirs)) return true;
  for (const rel of depDirs) {
    const pkg = readJson(path.join(rootDir, rel, 'package.json'));
    if (!pkg?.scripts?.build || typeof pkg.main !== 'string') continue;
    if (!fs.existsSync(path.join(rootDir, rel, pkg.main))) return false;
  }
  return true;
}

export function shouldRebuildCustomerDeps(rootDir, { stampFile, wantStamp, depDirs }) {
  if (!wantStamp || !fs.existsSync(stampFile)) return true;
  try {
    if (fs.readFileSync(stampFile, 'utf8').trim() !== wantStamp.trim()) return true;
  } catch {
    return true;
  }
  return !customerDepOutputsReady(rootDir, depDirs);
}

/**
 * Seeds an empty build slot's `node_modules` from the beta checkout ONLY when copy-on-write
 * (`cp --reflink=always -a` on Linux btrfs/xfs, `cp -cR` on macOS APFS) is supported.
 * Never creates hardlinks to the live checkout; falls back cleanly to `installIfChanged` when CoW is unsupported.
 */
export function seedNodeModules(targetDir, seedDir, { spawn = spawnSync, platform = process.platform } = {}) {
  const dest = path.join(targetDir, 'node_modules');
  if (fs.existsSync(path.join(dest, '.modules.yaml'))) return { seeded: false, mode: null, reason: 'already-present' };
  const src = path.join(seedDir, 'node_modules');
  if (!fs.existsSync(path.join(src, '.modules.yaml'))) return { seeded: false, mode: null, reason: 'no-seed' };

  const tmp = path.join(targetDir, '.node_modules.seed');
  fs.rmSync(tmp, { recursive: true, force: true });

  const cowArgs = platform === 'darwin' ? ['-cR', src, tmp] : ['--reflink=always', '-a', src, tmp];
  const mode = platform === 'darwin' ? 'clonefile' : 'reflink';
  if (spawn('cp', cowArgs, { encoding: 'utf8' }).status !== 0) {
    fs.rmSync(tmp, { recursive: true, force: true });
    return { seeded: false, mode: null, reason: 'cow-unsupported' };
  }

  try {
    for (const rel of STRIPPED_SEED_ENTRIES) fs.rmSync(path.join(tmp, rel), { recursive: true, force: true });
    fs.rmSync(dest, { recursive: true, force: true });
    fs.renameSync(tmp, dest);
    return { seeded: true, mode, reason: null };
  } catch {
    fs.rmSync(tmp, { recursive: true, force: true });
    return { seeded: false, mode: null, reason: 'finalize-failed' };
  }
}

export function viteBinFor(buildDir, { existsSync = fs.existsSync } = {}) {
  const candidate = path.join(buildDir, 'apps', 'customer', 'node_modules', 'vite', 'bin', 'vite.js');
  return existsSync(candidate) ? candidate : null;
}

/**
 * Builds the throwaway preview via direct `vite.js build` (falling back to pnpm if missing) with
 * `LOCAL_STACK_FAST_FRONT=1` and pinned `VITE_MONEY=test` so `.env*` files cannot override TEST mode.
 */
export function customerBuildSpec(buildDir, outDir, { env = ENV, existsSync = fs.existsSync, execPath = process.execPath } = {}) {
  if ((env.VITE_MONEY ?? '').trim() === 'real') throw new Error('beta-try never builds with VITE_MONEY=real');
  const buildEnv = {
    ...env,
    VITE_MONEY: 'test',
    LOCAL_STACK_FAST_FRONT: '1',
    VITE_CONFIG_NATIVE_IGNORE_WARNING: 'true',
  };
  const viteBin = viteBinFor(buildDir, { existsSync });
  if (viteBin) {
    return {
      direct: true,
      cmd: execPath,
      args: [viteBin, 'build', `--outDir=${outDir}`, '--emptyOutDir'],
      cwd: path.join(buildDir, 'apps', 'customer'),
      env: buildEnv,
    };
  }
  return {
    direct: false,
    cmd: 'pnpm',
    args: ['--filter', '@intafaced/customer', 'run', 'build', `--outDir=${outDir}`, '--emptyOutDir'],
    cwd: buildDir,
    env: buildEnv,
  };
}

export function assertTestMoneyPage(siteDir) {
  for (const [file, label] of [
    ['index.html', 'page'],
    ['walk-away.html', 'walk-away page'],
    ['pay.html', 'page to pay by a link'],
  ]) {
    const full = path.join(siteDir, file);
    // A branch from before that page has none.
    if (file === 'pay.html' && !fs.existsSync(full)) continue;
    if (!fs.existsSync(full)) throw new Error(`error: its ${label} (${file}) is missing`);
    if (!fs.readFileSync(full, 'utf8').includes(TEST_MONEY_MARKER)) throw new Error(`error: its ${label} doesn't say TEST money`);
  }
}

function makeRunner(slotInfo) {
  function run(cmd, args, { cwd = slotInfo.build, env = ENV, ok = [0] } = {}) {
    const began = Date.now();
    const r = spawnSync(cmd, args, { cwd, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    const text = stripVTControlCharacters(`${r.stdout ?? ''}${r.stderr ?? ''}`);
    fs.appendFileSync(slotInfo.log, `$ ${cmd} ${args.join(' ')}\n${text}[${r.status}, ${((Date.now() - began) / 1000).toFixed(1)} s]\n`);
    if (ok.includes(r.status)) return { status: r.status, out: (r.stdout ?? '').trim() };
    const lines = text.split('\n').filter((l) => l.trim());
    const first = lines.findIndex((l) => /\berror\b/i.test(l));
    const why = first < 0 ? lines.slice(-1) : lines.slice(first, first + 3);
    throw new Error(why.join(' ').replace(/\s+/g, ' ').trim().slice(0, 300) || `${cmd} exited ${r.status}`);
  }
  const git = (...args) =>
    run('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'user.name=beta-try', '-c', 'user.email=beta-try@localhost', ...args]).out;
  const gitSays = (...args) => run('git', args, { ok: [0, 1] }).status === 0;
  /** Beside the desks testers use, and behind them: the same share of the box as the beta's own build. */
  function runScoped(cmd, args, { cwd = slotInfo.build, env = ENV } = {}) {
    const [wrappedCmd, wrappedArgs] = buildCommand('timeout', ['300', cmd, ...args], {
      env: { ...process.env, LOCAL_STACK_BUILD_SCOPE: 'low' },
    });
    return run(wrappedCmd, wrappedArgs, { cwd, env });
  }
  const pnpm = (...args) => runScoped('pnpm', args);
  return { run, git, gitSays, runScoped, pnpm };
}

/** The branch a worktree is on, only when what lies there is what was pushed: a preview shows nothing that isn't on GitHub. */
function pushedBranch(cwd, run) {
  const at = (...args) => run('git', args, { cwd }).out;
  const branch = at('rev-parse', '--abbrev-ref', 'HEAD');
  const [there] = at('ls-remote', 'origin', `refs/heads/${branch}`).split('\t');
  if (branch === 'HEAD' || there !== at('rev-parse', 'HEAD') || at('status', '--porcelain')) throw new Error('commit and push it first');
  return branch;
}

/** Runs `pnpm install` only when the dependency inputs changed or `node_modules` is missing. */
export function installIfChanged(dir, { runInstall }) {
  const lockStamp = path.join(dir, 'node_modules', '.beta-try-lock');
  const modulesFile = path.join(dir, 'node_modules', '.modules.yaml');
  const want = depsHash(dir);
  if (want && fs.existsSync(modulesFile)) {
    try {
      if (fs.readFileSync(lockStamp, 'utf8').trim() === want) return false;
    } catch {}
  }
  fs.rmSync(lockStamp, { force: true });
  runInstall();
  if (want && fs.existsSync(modulesFile)) {
    fs.mkdirSync(path.dirname(lockStamp), { recursive: true });
    fs.writeFileSync(lockStamp, `${want}\n`);
  }
  return true;
}

/** A build space whose repository is there too. One copied from another machine still names the old place, and git refuses everything in it. */
export function standsHere(dir) {
  try {
    const at = /^gitdir: (.+)$/m.exec(fs.readFileSync(path.join(dir, '.git'), 'utf8'))?.[1];
    return !!at && fs.existsSync(path.resolve(dir, at.trim()));
  } catch {
    return false;
  }
}

function build(branch, beta, slotInfo, runner) {
  const { run, git, gitSays, runScoped, pnpm } = runner;
  if (!standsHere(slotInfo.build)) {
    fs.rmSync(slotInfo.build, { recursive: true, force: true });
    run('flock', ['-w', '60', path.join(TRIES, '.meta.lock'), 'git', 'worktree', 'add', '--force', '--detach', '--quiet', slotInfo.build], {
      cwd: path.dirname(SELF),
    });
  }
  // Per-slot refs + empty refmap: concurrent build slots never contend on refs, nor touch main's ref.
  git(
    'fetch',
    '--quiet',
    '--no-tags',
    '--refmap=',
    'origin',
    `+refs/heads/${branch}:${slotInfo.branchRef}`,
    `+refs/heads/main:${slotInfo.mainRef}`,
  );
  git('checkout', '--quiet', '--force', '--detach', slotInfo.branchRef);
  const notes = [];
  if (!gitSays('merge-base', '--is-ancestor', beta, 'HEAD')) {
    try {
      git('merge', '--quiet', '--no-edit', beta);
    } catch {
      git('reset', '--quiet', '--hard', slotInfo.branchRef);
      notes.push("it conflicts with the beta's version, so this is the branch as it was written");
    }
  }
  const changed = git('diff', '--name-only', `${slotInfo.mainRef}...${slotInfo.branchRef}`);
  const services = [...new Set(changed.match(/^(?:services|crates)\/[^/]+/gm) ?? [])];
  if (services.length) notes.push(`its change in ${services.map((s) => s.split('/')[1]).join(', ')} works only after the merge`);

  const seeded = seedNodeModules(slotInfo.build, path.join(LIVE, 'checkout'));
  if (seeded.seeded) fs.appendFileSync(slotInfo.log, `# node_modules seeded (${seeded.mode})\n`);
  const installed = installIfChanged(slotInfo.build, {
    runInstall: () => pnpm('install', '--prefer-offline', '--frozen-lockfile', '--ignore-scripts'),
  });
  fs.appendFileSync(slotInfo.log, `# pnpm install ${installed ? 'ran' : 'skipped (dependencies unchanged)'}\n`);

  const stampFile = path.join(slotInfo.build, 'node_modules', '.beta-try');
  const depDirs = customerWorkspaceDeps(slotInfo.build);
  const packagesStamp = customerDepsStamp(slotInfo.build, {
    depDirs,
    revParse: (specs) =>
      git('rev-parse', ...specs)
        .split('\n')
        .filter(Boolean),
  });
  const rebuildDeps = shouldRebuildCustomerDeps(slotInfo.build, { stampFile, wantStamp: packagesStamp, depDirs });
  if (rebuildDeps) {
    fs.rmSync(stampFile, { force: true });
    // Restore unchanged workspace packages from the shared TURBO_CACHE_DIR instead of rebuilding every dependency (project-state#5643).
    runScoped(path.join(slotInfo.build, 'node_modules', '.bin', 'turbo'), [
      'run',
      'build',
      '--concurrency=2',
      '--filter=@intafaced/customer^...',
    ]);
    fs.mkdirSync(path.dirname(stampFile), { recursive: true });
    fs.writeFileSync(stampFile, `${packagesStamp}\n`);
  }
  fs.appendFileSync(slotInfo.log, `# customer workspace deps build ${rebuildDeps ? 'ran' : 'skipped (customer deps unchanged)'}\n`);

  fs.rmSync(slotInfo.next, { recursive: true, force: true });
  const siteDir = path.join(slotInfo.next, 'site');
  const buildSpec = customerBuildSpec(slotInfo.build, siteDir);
  fs.appendFileSync(slotInfo.log, `# customer build: ${buildSpec.direct ? 'direct-vite' : 'pnpm-fallback'} (LOCAL_STACK_FAST_FRONT=1)\n`);
  runScoped(buildSpec.cmd, buildSpec.args, { cwd: buildSpec.cwd, env: buildSpec.env });
  assertTestMoneyPage(siteDir);
  return { sha: git('rev-parse', slotInfo.branchRef), notes };
}

function keptIn(liveDir) {
  const triesDir = path.join(liveDir, 'tries');
  return fs
    .readdirSync(triesDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
    .map((d) => ({ name: d.name, ...readTry(liveDir, d.name) }))
    .sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? '')));
}

const PUB_META = '.beta-try-pub.json';

export function publishTry(
  liveDir,
  { branch, sha, nextDir, oldDir, startedAt = Date.now(), most = MOST, now = new Date(), renameSync = fs.renameSync },
) {
  const triesDir = path.join(liveDir, 'tries');
  const slug =
    branch
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+/, '')
      .slice(0, 50)
      .replace(/-+$/, '') || 'try';
  // The end nobody can guess: the branch's name is public.
  const existing = keptIn(liveDir).find((t) => t.branch === branch);
  const name = existing?.name ?? `${slug}-${randomBytes(4).toString('hex')}`;
  const targetDir = path.join(triesDir, name);

  if (existing) {
    const prior = readJson(path.join(targetDir, PUB_META));
    if (Number.isFinite(startedAt) && Number.isFinite(prior?.startedAt) && prior.startedAt > startedAt) {
      fs.rmSync(nextDir, { recursive: true, force: true });
      return { name, skippedStale: true };
    }
  }

  fs.writeFileSync(path.join(nextDir, 'try.json'), `${JSON.stringify({ branch, sha, at: now.toISOString() })}\n`);
  fs.writeFileSync(path.join(nextDir, PUB_META), `${JSON.stringify({ startedAt, sha })}\n`);
  fs.rmSync(oldDir, { recursive: true, force: true });
  const hadExisting = fs.existsSync(targetDir);
  if (hadExisting) renameSync(targetDir, oldDir);
  try {
    renameSync(nextDir, targetDir);
  } catch (err) {
    if (hadExisting && fs.existsSync(oldDir) && !fs.existsSync(targetDir)) {
      try {
        fs.renameSync(oldDir, targetDir);
      } catch {}
    }
    throw err;
  }
  const over = keptIn(liveDir).filter((t, i) => !t.at || i >= most);
  fs.rmSync(oldDir, { recursive: true, force: true });
  for (const gone of over.map((t) => t.name)) fs.rmSync(path.join(triesDir, gone), { recursive: true, force: true });
  return { name, skippedStale: false };
}

function publishLocked(slotInfo, branch, sha, startedAt) {
  const r = spawnSync(
    'flock',
    [
      '-w',
      '60',
      path.join(TRIES, '.publish.lock'),
      process.execPath,
      SELF,
      '--publish',
      `--slot=${slotInfo.slot}`,
      `--branch=${branch}`,
      `--sha=${sha}`,
      `--started-at=${startedAt}`,
    ],
    { encoding: 'utf8' },
  );
  if (r.status !== 0) throw new Error((r.stderr ?? '').trim() || `publish exited ${r.status}`);
  return JSON.parse((r.stdout ?? '').trim());
}

function parseSlotIndex(raw) {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n >= BUILD_SLOTS) throw new Error(`invalid build slot: ${raw}`);
  return n;
}

if (process.argv[1] && path.resolve(process.argv[1]) === SELF) {
  const { values: asked, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      locked: { type: 'boolean' },
      slot: { type: 'string' },
      publish: { type: 'boolean' },
      branch: { type: 'string' },
      sha: { type: 'string' },
      'started-at': { type: 'string' },
    },
  });
  if (asked.publish) {
    const slotInfo = slotPaths(TRIES, parseSlotIndex(asked.slot ?? '0'));
    const startedAt = asked['started-at'] !== undefined ? Number(asked['started-at']) : Date.now();
    const published = publishTry(LIVE, {
      branch: asked.branch ?? '',
      sha: asked.sha ?? '',
      nextDir: slotInfo.next,
      oldDir: slotInfo.old,
      startedAt,
    });
    process.stdout.write(`${JSON.stringify(published)}\n`);
    process.exit(0);
  }
  const [arg = process.cwd()] = positionals;
  if (asked.slot === undefined && !asked.locked) {
    // Bounded 2-slot pool: take a free slot immediately, or wait on slot 0 when both are busy.
    fs.mkdirSync(TRIES, { recursive: true, mode: 0o700 });
    const { status } = runInBuildSlot(TRIES, {
      tryLock: (slot, info) =>
        spawnSync('flock', ['-E', String(LOCK_BUSY_CODE), '-n', info.lock, process.execPath, SELF, `--slot=${slot}`, '--', arg], {
          stdio: 'inherit',
        }).status ?? 1,
      waitLock: (slot, info, waitSeconds) =>
        spawnSync('flock', ['-w', String(waitSeconds), info.lock, process.execPath, SELF, `--slot=${slot}`, '--', arg], {
          stdio: 'inherit',
        }).status ?? 1,
    });
    process.exit(status);
  }
  const slotInfo = slotPaths(TRIES, parseSlotIndex(asked.slot ?? '0'));
  try {
    const began = Date.now();
    fs.mkdirSync(TRIES, { recursive: true, mode: 0o700 });
    fs.writeFileSync(slotInfo.log, '');
    const runner = makeRunner(slotInfo);
    const beta = JSON.parse(fs.readFileSync(path.join(LIVE, 'status.json'), 'utf8')).sha;
    const branch = path.isAbsolute(arg) ? pushedBranch(arg, runner.run) : arg;
    const { sha, notes } = build(branch, beta, slotInfo, runner);
    const { name, skippedStale } = publishLocked(slotInfo, branch, sha, began);
    if (skippedStale) notes.push('a newer build of this branch is already published, kept it');
    const facts = [
      `${branch} at ${sha.slice(0, 9)}`,
      `made in ${Math.round((Date.now() - began) / 1000)} s`,
      `gone in ${TRY_DAYS} days`,
      ...notes,
    ];
    console.log(`${PUBLIC_ORIGIN}/?try=${name}  (${facts.join('; ')})`);
  } catch (err) {
    console.error(`no preview: ${err.message}  (all of it: ${slotInfo.log}; the beta and older previews are untouched)`);
    process.exitCode = 1;
  }
}
