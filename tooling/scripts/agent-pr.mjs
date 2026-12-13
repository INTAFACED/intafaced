#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

let args = process.argv.slice(2);
// External: pnpm pr -- --title …  leaves a leading "--" that gh rejects as unknown.
while (args[0] === '--') args = args.slice(1);
const ghArgs = args[0] === 'create' ? args.slice(1) : args;
const r = spawnSync('gh', ['pr', 'create', ...ghArgs], {
  cwd: ROOT,
  env: process.env,
  stdio: 'inherit',
});
process.exit(r.status === null ? 1 : r.status);
