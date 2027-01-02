#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runForgeWithRetry } from './forge-retry.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const required = process.env.CI === 'true' || process.env.CI === '1' || process.env.REQUIRE_FORGE === '1';
const image = 'ghcr.io/foundry-rs/foundry:v1.5.1';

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

// CI names a folder to keep forge's build in. Forge compares each source's hash and compiles what changed; every test still runs.
// The container runs as this user, so that the kept files stay ours to read, write and keep.
const kept = process.env.CONTRACTS_CACHE ? join(process.env.CONTRACTS_CACHE, 'forge') : null;
if (kept) mkdirSync(kept, { recursive: true });
const keep = kept ? ['-v', `${kept}:/kept`, '--user', `${process.getuid()}:${process.getgid()}`, '-e', 'HOME=/tmp'] : [];
const [out, cache] = kept ? ['/kept/out', '/kept/cache'] : ['/tmp/intafaced-forge-out', '/tmp/intafaced-forge-cache'];

const docker = runForgeWithRetry(
  () =>
    run('docker', [
      'run',
      '--rm',
      '-v',
      `${root}:/work`,
      ...keep,
      '-w',
      '/work',
      image,
      `forge test --fuzz-runs 64 --out ${out} --cache-path ${cache}`,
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
