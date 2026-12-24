#!/usr/bin/env node
/**
 * A link to try a change before it is merged. On the beta's box:
 *
 *   node tooling/beta/beta-try.mjs [<branch> | <absolute path of a worktree>] [--front next|everyone|today]     without one: the worktree you are in
 *
 * It takes a pushed branch of this repository, puts the version the beta runs under it, builds the screens on the beta's own
 * settings and prints one line with the link. beta-front.mjs shows that build to whoever opens the link and to nobody else. The
 * services stay the beta's own, so a change in one works only after the merge, and the line says so. The same branch keeps its link.
 *
 * A branch that changes the new screens (NEXT_SCREENS) opens them, for whoever has the link and nobody else (project-state decision
 * PR #5554). `--front` chooses by hand, for a change beside them that only one of the two fronts shows. `everyone` also shows the new screens before
 * somebody signs in, as the beta would with LOCAL_STACK_NEXT_FRONT=everyone; that setting itself stays as it is.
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

const SELF = fileURLToPath(import.meta.url);
const LIVE = path.join(os.homedir(), '.intafaced', 'beta');
const TRIES = path.join(LIVE, 'tries');
const BUILD = path.join(TRIES, '.build');
const NEXT = path.join(TRIES, '.next');
const LOG = path.join(TRIES, 'last.log');
const MOST = 8;
const NEXT_SCREENS = 'apps/customer/src/next/';
const BRANCH = 'refs/beta-try/branch';
const MAIN = 'refs/beta-try/main';
const ENV = { PATH: process.env.PATH, HOME: os.homedir(), LANG: 'en_US.UTF-8' };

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
  return run(cmd, all, { env: { ...ENV, INTAFACED_BETA_VOLT_ONLY: '1' } });
}

/** The branch a worktree is on, only when what lies there is what was pushed: a preview shows nothing that isn't on GitHub. */
function pushedBranch(cwd) {
  const at = (...args) => run('git', args, { cwd }).out;
  const branch = at('rev-parse', '--abbrev-ref', 'HEAD');
  const [there] = at('ls-remote', 'origin', `refs/heads/${branch}`).split('\t');
  if (branch === 'HEAD' || there !== at('rev-parse', 'HEAD') || at('status', '--porcelain')) throw new Error('commit and push it first');
  return branch;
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
  pnpm('install', '--prefer-offline', '--frozen-lockfile', '--ignore-scripts');
  if (!fs.existsSync(stamp) || fs.readFileSync(stamp, 'utf8') !== packages) {
    fs.rmSync(stamp, { force: true });
    pnpm('--filter', '@intafaced/customer^...', 'build');
    fs.writeFileSync(stamp, packages);
  }
  fs.rmSync(NEXT, { recursive: true, force: true });
  pnpm('--filter', '@intafaced/customer', 'run', 'build', `--outDir=${path.join(NEXT, 'site')}`, '--emptyOutDir');
  if (!fs.readFileSync(path.join(NEXT, 'site', 'index.html'), 'utf8').includes('data-money-mode="test"'))
    throw new Error("error: its page doesn't say TEST money");
  return { sha: git('rev-parse', BRANCH), notes, next: changed.split('\n').some((file) => file.startsWith(NEXT_SCREENS)) };
}

const kept = () =>
  fs
    .readdirSync(TRIES, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
    .map((d) => ({ name: d.name, ...readTry(LIVE, d.name) }))
    .sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? '')));

function publish(branch, sha, front) {
  const slug =
    branch
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+/, '')
      .slice(0, 50)
      .replace(/-+$/, '') || 'try';
  // The end nobody can guess: the branch's name is public.
  const name = kept().find((t) => t.branch === branch)?.name ?? `${slug}-${randomBytes(4).toString('hex')}`;
  fs.writeFileSync(path.join(NEXT, 'try.json'), `${JSON.stringify({ branch, sha, front, at: new Date().toISOString() })}\n`);
  fs.rmSync(path.join(TRIES, '.old'), { recursive: true, force: true });
  if (fs.existsSync(path.join(TRIES, name))) fs.renameSync(path.join(TRIES, name), path.join(TRIES, '.old'));
  fs.renameSync(NEXT, path.join(TRIES, name));
  const over = kept().filter((t, i) => !t.at || i >= MOST);
  for (const gone of ['.old', ...over.map((t) => t.name)]) fs.rmSync(path.join(TRIES, gone), { recursive: true, force: true });
  return name;
}

const { values: asked, positionals } = parseArgs({
  allowPositionals: true,
  options: { front: { type: 'string' }, locked: { type: 'boolean' } },
});
const [arg = process.cwd()] = positionals;
if (![undefined, 'next', 'everyone', 'today'].includes(asked.front)) throw new Error('--front next, --front everyone, or --front today');
if (!asked.locked) {
  // One build at a time: a second one waits its turn, and the box keeps its breath.
  fs.mkdirSync(TRIES, { recursive: true, mode: 0o700 });
  process.exit(
    spawnSync(
      'flock',
      ['-w', '900', path.join(TRIES, '.lock'), process.execPath, SELF, arg, '--locked', ...(asked.front ? ['--front', asked.front] : [])],
      { stdio: 'inherit' },
    ).status ?? 1,
  );
}
try {
  const began = Date.now();
  fs.writeFileSync(LOG, '');
  const beta = JSON.parse(fs.readFileSync(path.join(LIVE, 'status.json'), 'utf8')).sha;
  const branch = path.isAbsolute(arg) ? pushedBranch(arg) : arg;
  const { sha, notes, next } = build(branch, beta);
  const front = asked.front ?? (next ? 'next' : undefined);
  const name = publish(branch, sha, front);
  const facts = [
    `${branch} at ${sha.slice(0, 9)}`,
    ...(front
      ? [{ next: 'opens the new screens', everyone: 'opens the new screens, also before signing in' }[front] ?? "opens today's screens"]
      : []),
    `made in ${Math.round((Date.now() - began) / 1000)} s`,
    `gone in ${TRY_DAYS} days`,
    ...notes,
  ];
  console.log(`${PUBLIC_ORIGIN}/?try=${name}  (${facts.join('; ')})`);
} catch (err) {
  console.error(`no preview: ${err.message}  (all of it: ${LOG}; the beta and older previews are untouched)`);
  process.exitCode = 1;
}
