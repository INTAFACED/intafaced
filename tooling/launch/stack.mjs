// Starts, watches and stops the containers of a rehearsal. Everything goes through docker compose, as on a real host.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
/** The throwaway chains of a developer's machine: they never belong on a host. */
const NEVER = new Set(['evm', 'evm-reorg', 'seed']);
const files = ['-f', 'docker-compose.apps.yml'];
export const alsoUse = (file) => files.push('-f', file);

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
export const compose = (args, options) => run('docker', ['compose', ...files, ...args], options);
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
    if (broken.length > 0 || Date.now() > until) return [...missing, ...all.filter((one) => !fine(one) || broken.includes(one))];
    await pause(1000);
  }
}
/** One call to the stand-in exchange, from inside its own container: it answers nobody else. */
export async function exchange(path, body) {
  const ask = `const [path, body] = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
    fetch('http://127.0.0.1:7560' + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {})
      .then(async (res) => console.log(JSON.stringify([res.status, await res.json()])))`;
  const [status, answer] = JSON.parse(
    compose(['exec', '-T', 'outside', 'node', '-e', ask], { input: JSON.stringify([path, body ?? null]) }).stdout,
  );
  if (status !== 200) throw new Error(`the stand-in exchange answered ${path} with ${status}: ${JSON.stringify(answer).slice(0, 300)}`);
  return answer;
}
/** Starts them; compose may give up early on one that refuses, and the health says which. */
export async function start(names, seconds) {
  const go = () => compose(['up', '-d', '--no-build', ...names], { quiet: true, allow: true });
  let up = go();
  if (/failed to bind host port/.test(up.text)) {
    console.log(
      `docker could not open a port and tries once more: ${up.text.slice(-400)}\n${run('sudo', ['ss', '-tanp', 'sport = :443'], { quiet: true, allow: true }).text}`,
    );
    await pause(5_000);
    up = go();
  }
  const broken = await healthy(names, seconds);
  if (broken.length > 0 && !up.ok) console.log(up.text.slice(-3000));
  return broken;
}
