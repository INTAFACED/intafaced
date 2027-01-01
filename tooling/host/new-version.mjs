#!/usr/bin/env node
// Brings a new version to a host while people use it, and is the only way to do that:
//   node tooling/infra/new-version.mjs [--env-file .env] [-f docker-compose.apps.yml] [-f more.yml]
// The new images already carry the names that docker-compose.apps.yml gives them (docker compose build, or docker tag). First the
// database steps, then one service at a time, each only once the one before is healthy: whoever is in the middle of something waits
// for that one service to start, seconds, and never for all of them. One that doesn't come up gets its old image back, and nothing
// after it moves. `docker compose up` for everything at once keeps everybody waiting until the last one is there.
import { spawnSync } from 'node:child_process';

const WAIT_MS = 120_000;
const given = process.argv.slice(2);
const options = given.includes('-f') ? given : ['-f', 'docker-compose.apps.yml', ...given];
const docker = (args, { may = false } = {}) => {
  const out = spawnSync('docker', args, { encoding: 'utf8', maxBuffer: 64 << 20 });
  if (out.status !== 0 && !may) throw new Error(`docker ${args.join(' ')} ended with ${out.status}: ${out.stderr.slice(-2000)}`);
  return out.stdout.trim();
};
const compose = (...args) => docker(['compose', ...options, ...args]);
const pause = (ms) => new Promise((go) => setTimeout(go, ms));

const { services } = JSON.parse(compose('config', '--format', 'json'));
const idOf = (name) => compose('ps', '-aq', name).split('\n')[0];
const stateOf = (name) => {
  const [one] = JSON.parse(docker(['inspect', idOf(name)]));
  return {
    status: one.State.Status,
    health: one.State.Health?.Status ?? null,
    exit: one.State.ExitCode,
    image: one.Image,
    falls: one.RestartCount,
  };
};
/** Only what runs here already: a new version doesn't add a service by itself, and the databases and the bus have no version of ours. */
const running = new Set(compose('ps', '-a', '--services').split('\n'));
const ours = Object.keys(services).filter((name) => running.has(name) && (services[name].image ?? '').startsWith('intafaced/'));
const jobs = ours.filter((name) => /migrate$|streams$/.test(name));
const lasting = ours.filter((name) => !jobs.includes(name));

/** Puts the image that has its name now into the running service, and waits until it answers. */
async function swap(name) {
  compose('up', '-d', '--no-deps', '--no-build', name);
  for (const until = Date.now() + WAIT_MS; Date.now() < until; await pause(250)) {
    const { status, health, falls } = stateOf(name);
    if (status === 'running' && (health === null || health === 'healthy')) return true;
    if (health === 'unhealthy' || falls >= 3) return false;
  }
  return false;
}

const sick = lasting.filter((name) => {
  const { status, health } = stateOf(name);
  return status !== 'running' || (health !== null && health !== 'healthy');
});
if (sick.length > 0) {
  console.error(`nothing was changed: ${sick.join(', ')} is not healthy, and a new version comes only to a host where everything is`);
  process.exit(1);
}
for (const name of jobs) {
  compose('up', '--no-deps', '--no-build', '--force-recreate', name);
  const { exit } = stateOf(name);
  if (exit === 0) continue;
  console.error(`no service was changed: ${name} ended with ${exit}`);
  process.exit(1);
}
for (const name of lasting) {
  const { image: old } = stateOf(name);
  const from = Date.now();
  if (docker(['image', 'inspect', '--format', '{{.Id}}', services[name].image]) === old) continue;
  if (await swap(name)) {
    console.log(`${name} is the new version after ${((Date.now() - from) / 1000).toFixed(1)} s`);
    continue;
  }
  console.error(docker(['logs', '--tail', '40', idOf(name)], { may: true }));
  docker(['tag', old, services[name].image]);
  const back = await swap(name);
  console.error(
    `${name} did not come up as the new version. ${back ? 'It runs as the old one again' : 'The old one does not come up either'}, and nothing after it was changed`,
  );
  process.exit(1);
}
