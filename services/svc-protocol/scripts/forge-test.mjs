#!/usr/bin/env node
/**
 * S-A8 — run Foundry fuzz tests without replacing solc-js as the compiler.
 *
 * CI uses the same foundry image as anvil (`ghcr.io/foundry-rs/foundry:v1.5.1`).
 * A laptop without Docker or forge skips unless CI / REQUIRE_FORGE is set.
 * A run that breaks on forge's solc download before any test ran is retried (scripts/forge-retry.mjs).
 */
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runForgeWithRetry } from './forge-retry.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const required = process.env.CI === 'true' || process.env.CI === '1' || process.env.REQUIRE_FORGE === '1';
const image = 'ghcr.io/foundry-rs/foundry:v1.5.1';

/** Runs a command, echoing its output as it was, and returns its status and combined output. */
function run(cmd, args) {
  const r = spawnSync(cmd, args, {
    cwd: root,
    stdio: ['inherit', 'pipe', 'pipe'],
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  if (r.stdout) process.stdout.write(r.stdout);
  if (r.stderr) process.stderr.write(r.stderr);
  return { status: r.status, error: r.error, output: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

const retry = {
  sleep: (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms),
  log: (line) => console.error(line),
};

const forge = runForgeWithRetry(() => run('forge', ['test', '--fuzz-runs', '64']), retry);
if (!forge.error) process.exit(forge.status ?? 1);
if (forge.error.code !== 'ENOENT' && required) process.exit(1);

const docker = runForgeWithRetry(
  () =>
    run('docker', [
      'run',
      '--rm',
      '-v',
      `${root}:/work`,
      '-w',
      '/work',
      image,
      'forge test --fuzz-runs 64 --out /tmp/intafaced-forge-out --cache-path /tmp/intafaced-forge-cache',
    ]),
  retry,
);
if (docker.status === 0) process.exit(0);

if (!required) {
  console.log('forge tests skipped (no forge on PATH, docker unavailable). CI runs them.');
  process.exit(0);
}

console.error('REQUIRE_FORGE/CI: forge tests must run (install forge or Docker).');
process.exit(docker.status === null ? 1 : docker.status);
