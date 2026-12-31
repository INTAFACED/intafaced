#!/usr/bin/env node
/** The contracts' own tests, with Foundry. Where it isn't installed, as on GitHub's machines, the same version runs in Docker, as this user. */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const own = join(homedir(), '.foundry', 'bin', 'forge');
const forge = process.env.FORGE ?? (existsSync(own) ? own : 'forge');
const here = !spawnSync(forge, ['--version'], { stdio: 'ignore' }).error;
if (!here) mkdirSync(join(root, 'out', 'home'), { recursive: true });
const user = process.getuid ? ['--user', `${process.getuid()}:${process.getgid()}`] : [];
const inDocker = [
  'run',
  '--rm',
  '-v',
  `${join(root, '..')}:/work`,
  '-w',
  '/work/savings-pool',
  '-e',
  'HOME=/work/savings-pool/out/home',
  ...user,
];
const r = here
  ? spawnSync(forge, ['test'], { cwd: root, stdio: 'inherit' })
  : spawnSync('docker', [...inDocker, '--entrypoint', 'forge', 'ghcr.io/foundry-rs/foundry:v1.5.1', 'test'], { stdio: 'inherit' });
if (r.error) console.error(`Foundry did not start (${r.error.code}), and neither did Docker. The contract's tests were NOT run.`);
process.exit(r.error ? 1 : (r.status ?? 1));
