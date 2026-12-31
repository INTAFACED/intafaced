#!/usr/bin/env node
// `build` compiles and writes artifacts/. `test` runs the contract tests and fails if those files are out of date.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const name = process.platform === 'win32' ? 'forge.exe' : 'forge';
const own = join(homedir(), '.foundry', 'bin', name);
const forge = process.env.FORGE ?? (existsSync(own) ? own : name);
// Where Foundry isn't installed, as on GitHub's machines, the same version runs in Docker, as this user, so that its files stay ours.
const IMAGE = 'ghcr.io/foundry-rs/foundry:v1.5.1';
const here = !spawnSync(forge, ['--version'], { stdio: 'ignore' }).error;
const home = join(root, 'cache', 'home');
if (!here) mkdirSync(home, { recursive: true });
const user = process.getuid ? ['--user', `${process.getuid()}:${process.getgid()}`] : [];
const inDocker = [
  'run',
  '--rm',
  '-v',
  `${root}:/work`,
  '-w',
  '/work',
  '-e',
  'HOME=/work/cache/home',
  ...user,
  '--entrypoint',
  'forge',
  IMAGE,
];

function run(...args) {
  const r = here
    ? spawnSync(forge, args, { cwd: root, stdio: 'inherit' })
    : spawnSync('docker', [...inDocker, ...args], { stdio: 'inherit' });
  if (r.error) {
    console.error(`Foundry did not start (${r.error.code}), and neither did Docker. The contract tests were NOT run.`);
    process.exit(1);
  }
  if (r.status !== 0) process.exit(r.status ?? 1);
}

run('build', '--skip', 'test');
const texts = ['RepeatOrder', 'StopOrder', 'TestFeed', 'TestMarket'].map((contract) => {
  const built = JSON.parse(readFileSync(join(root, 'forge-out', `${contract}.sol`, `${contract}.json`), 'utf8'));
  const local = contract.startsWith('Test') ? { code: built.deployedBytecode.object } : {};
  const text = JSON.stringify({ solc: '0.8.28', abi: built.abi, bytecode: built.bytecode.object, ...local }, null, 2);
  return [join(root, 'artifacts', `${contract}.json`), `${text}\n`];
});
if (process.argv[2] === 'build') {
  for (const [file, text] of texts) writeFileSync(file, text);
  console.log(`wrote ${texts.length} files to artifacts/`);
} else {
  for (const [file, text] of texts)
    if (!existsSync(file) || readFileSync(file, 'utf8').replaceAll('\r\n', '\n') !== text) {
      console.error(`${file} is out of date: run contracts:build and commit it.`);
      process.exit(1);
    }
  run('test', ...process.argv.slice(3));
}
