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
const BUILD = path.join(TRIES, '.build');
const NEXT = path.join(TRIES, '.next');
const LOG = path.join(TRIES, 'last.log');
const MOST = 8;
const BRANCH = 'refs/beta-try/branch';
const MAIN = 'refs/beta-try/main';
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

function run(cmd, args, { cwd = BUILD, env = ENV, ok = [0] } = {}) {
  const began = Date.now();
  const r = spawnSync(cmd, args, { cwd, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const text = stripVTControlCharacters(`${r.stdout ?? ''}${r.stderr ?? ''}`);
  fs.appendFileSync(LOG, `$ ${cmd} ${args.join(' ')}\n${text}[${r.status}, ${((Date.now() - began) / 1000).toFixed(1)} s]\n`);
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
function pnpm(...args) {
  const [cmd, all] = buildCommand('timeout', ['300', 'pnpm', ...args], { env: { ...process.env, LOCAL_STACK_BUILD_SCOPE: 'low' } });
  return run(cmd, all, { env: ENV });
}

/** The branch a worktree is on, only when what lies there is what was pushed: a preview shows nothing that isn't on GitHub. */
function pushedBranch(cwd) {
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

function build(branch, beta) {
  if (!fs.existsSync(path.join(BUILD, '.git')))
    run('git', ['worktree', 'add', '--force', '--detach', '--quiet', BUILD], { cwd: path.dirname(SELF) });
  // an empty refmap: main's own ref belongs to every worktree here, and two that move it in the same second refuse each other
  git('fetch', '--quiet', '--no-tags', '--refmap=', 'origin', `+refs/heads/${branch}:${BRANCH}`, `+refs/heads/main:${MAIN}`);
  git('checkout', '--quiet', '--force', '--detach', BRANCH);
  const notes = [];
  if (!gitSays('merge-base', '--is-ancestor', beta, 'HEAD')) {
    try {
      git('merge', '--quiet', '--no-edit', beta);
    } catch {
      git('reset', '--quiet', '--hard', BRANCH);
      notes.push("it conflicts with the beta's version, so this is the branch as it was written");
    }
  }
  const changed = git('diff', '--name-only', `${MAIN}...${BRANCH}`);
  const services = [...new Set(changed.match(/^(?:services|crates)\/[^/]+/gm) ?? [])];
  if (services.length) notes.push(`its change in ${services.map((s) => s.split('/')[1]).join(', ')} works only after the merge`);

  const stamp = path.join(BUILD, 'node_modules', '.beta-try');
  const packages = git('rev-parse', 'HEAD:packages', 'HEAD:pnpm-lock.yaml');
  const installed = installIfChanged(BUILD, {
    runInstall: () => pnpm('install', '--prefer-offline', '--frozen-lockfile', '--ignore-scripts'),
  });
  fs.appendFileSync(LOG, `# pnpm install ${installed ? 'ran' : 'skipped (dependencies unchanged)'}\n`);
  if (!fs.existsSync(stamp) || fs.readFileSync(stamp, 'utf8') !== packages) {
    fs.rmSync(stamp, { force: true });
    // Restore unchanged workspace packages from the shared TURBO_CACHE_DIR instead of rebuilding every dependency (project-state#5643).
    pnpm('exec', 'turbo', 'run', 'build', '--concurrency=2', '--filter=@intafaced/customer^...');
    fs.writeFileSync(stamp, packages);
  }
  fs.rmSync(NEXT, { recursive: true, force: true });
  pnpm('--filter', '@intafaced/customer', 'run', 'build', `--outDir=${path.join(NEXT, 'site')}`, '--emptyOutDir');
  if (!fs.readFileSync(path.join(NEXT, 'site', 'index.html'), 'utf8').includes('data-money-mode="test"'))
    throw new Error("error: its page doesn't say TEST money");
  return { sha: git('rev-parse', BRANCH), notes };
}

const kept = () =>
  fs
    .readdirSync(TRIES, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
    .map((d) => ({ name: d.name, ...readTry(LIVE, d.name) }))
    .sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? '')));

function publish(branch, sha) {
  const slug =
    branch
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+/, '')
      .slice(0, 50)
      .replace(/-+$/, '') || 'try';
  // The end nobody can guess: the branch's name is public.
  const name = kept().find((t) => t.branch === branch)?.name ?? `${slug}-${randomBytes(4).toString('hex')}`;
  fs.writeFileSync(path.join(NEXT, 'try.json'), `${JSON.stringify({ branch, sha, at: new Date().toISOString() })}\n`);
  fs.rmSync(path.join(TRIES, '.old'), { recursive: true, force: true });
  if (fs.existsSync(path.join(TRIES, name))) fs.renameSync(path.join(TRIES, name), path.join(TRIES, '.old'));
  fs.renameSync(NEXT, path.join(TRIES, name));
  const over = kept().filter((t, i) => !t.at || i >= MOST);
  for (const gone of ['.old', ...over.map((t) => t.name)]) fs.rmSync(path.join(TRIES, gone), { recursive: true, force: true });
  return name;
}

if (process.argv[1] && path.resolve(process.argv[1]) === SELF) {
  const { values: asked, positionals } = parseArgs({
    allowPositionals: true,
    options: { locked: { type: 'boolean' } },
  });
  const [arg = process.cwd()] = positionals;
  if (!asked.locked) {
    // One build at a time: a second one waits its turn, and the box keeps its breath.
    fs.mkdirSync(TRIES, { recursive: true, mode: 0o700 });
    process.exit(
      spawnSync('flock', ['-w', '900', path.join(TRIES, '.lock'), process.execPath, SELF, arg, '--locked'], { stdio: 'inherit' }).status ??
        1,
    );
  }
  try {
    const began = Date.now();
    fs.writeFileSync(LOG, '');
    const beta = JSON.parse(fs.readFileSync(path.join(LIVE, 'status.json'), 'utf8')).sha;
    const branch = path.isAbsolute(arg) ? pushedBranch(arg) : arg;
    const { sha, notes } = build(branch, beta);
    const name = publish(branch, sha);
    const facts = [
      `${branch} at ${sha.slice(0, 9)}`,
      `made in ${Math.round((Date.now() - began) / 1000)} s`,
      `gone in ${TRY_DAYS} days`,
      ...notes,
    ];
    console.log(`${PUBLIC_ORIGIN}/?try=${name}  (${facts.join('; ')})`);
  } catch (err) {
    console.error(`no preview: ${err.message}  (all of it: ${LOG}; the beta and older previews are untouched)`);
    process.exitCode = 1;
  }
}
