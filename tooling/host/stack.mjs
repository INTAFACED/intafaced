// Starts, watches and stops the containers of a host. Everything goes through docker compose, with the files that were written down
// when the host was made (.env.d/host.json).
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
/** What only a developer's machine or the beta needs. The alarm (tooling/alarm) looks for itself, so nothing here waits for a dashboard. */
export const NEVER = new Set(['evm', 'evm-reorg', 'seed', 'grafana', 'tempo', 'otel-collector', 'prometheus', 'pg-backup']);
export const WRITTEN = `${ROOT}/.env.d/host.json`;
/** What this machine is: `{ as, site, commit, files }`. Null: nothing was made here yet. */
export const host = () => (existsSync(WRITTEN) ? JSON.parse(readFileSync(WRITTEN, 'utf8')) : null);
export const files = () => ['docker-compose.apps.yml', ...(host()?.files ?? [])].flatMap((file) => ['-f', file]);

export const pause = (ms) => new Promise((done) => setTimeout(done, ms));
export function run(command, args, { input, quiet = false, allow = false } = {}) {
  const out = spawnSync(command, args, {
    cwd: ROOT,
    input,
    encoding: 'utf8',
    maxBuffer: 256 << 20,
    stdio: quiet || input ? 'pipe' : ['ignore', 'inherit', 'inherit'],
  });
  if (out.status !== 0 && !allow)
    throw new Error(`${command} ${args.slice(0, 6).join(' ')} ended with ${out.status}: ${(out.stderr ?? '').slice(-4000)}`);
  return { ok: out.status === 0, text: `${out.stdout ?? ''}${out.stderr ?? ''}`, stdout: out.stdout ?? '' };
}
export const compose = (args, options) => run('docker', ['compose', ...files(), ...args], options);
export const read = (...args) => compose(args, { quiet: true }).stdout;
export const services = () =>
  read('config', '--services')
    .split('\n')
    .filter((name) => name && !NEVER.has(name));

/** One line per container: `{ name, state, health, exit, restarts }`. */
export function containers() {
  const ids = read('ps', '-aq').split('\n').filter(Boolean);
  if (ids.length === 0) return [];
  return JSON.parse(run('docker', ['inspect', ...ids], { quiet: true }).stdout).map((one) => ({
    name: one.Config.Labels['com.docker.compose.service'],
    state: one.State.Status,
    health: one.State.Health?.Status ?? null,
    exit: one.State.ExitCode,
    restarts: one.RestartCount,
  }));
}
const fine = (one) =>
  (one.state === 'running' && (one.health === null || one.health === 'healthy')) || (one.state === 'exited' && one.exit === 0);
const bad = (one) => one.restarts >= 3 || one.health === 'unhealthy' || one.state === 'dead' || (one.state === 'exited' && one.exit !== 0);

/** Its last log lines, with anything that could be a key or a password struck out. */
export const said = (name, lines = 30) =>
  compose(['logs', '--no-color', '--no-log-prefix', '--tail', String(lines), name], { quiet: true, allow: true })
    .text.replace(/[0-9a-fA-F]{24,}/g, '<hex>')
    .replace(/:\/\/[^/@ ]*@/g, '://<login>@');

/**
 * Waits until every one of `names` runs healthy or, for a job, ended well. Returns those that did not. One that stops again
 * and again has failed at a first start; after a crash (`patient`) it may, until what it needs is back.
 */
export async function healthy(names, seconds = 300, { patient = false } = {}) {
  const until = Date.now() + seconds * 1000;
  for (;;) {
    const all = containers().filter((one) => names.includes(one.name));
    const missing = names.filter((name) => !all.some((one) => one.name === name)).map((name) => ({ name, state: 'never started' }));
    const broken = patient && Date.now() < until ? [] : all.filter(bad);
    if (missing.length === 0 && all.every(fine)) return [];
    // Who is still coming up is waited for, or a door that stays shut on purpose would hide how the others are.
    const coming = all.some((one) => one.state === 'running' && one.health === 'starting' && !bad(one));
    if ((broken.length > 0 && !coming) || Date.now() > until)
      return [...missing, ...all.filter((one) => !fine(one) || broken.includes(one))];
    await pause(1000);
  }
}
/** Starts them; compose may give up early on one that refuses, and the health says which. */
export async function start(names, seconds) {
  const up = compose(['up', '-d', '--no-build', ...names], { quiet: true, allow: true });
  const broken = await healthy(names, seconds);
  if (broken.length > 0 && !up.ok) console.log(up.text.slice(-3000));
  return broken;
}
