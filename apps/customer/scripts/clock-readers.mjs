#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const PACKAGE_ROOT = resolve(HERE, '..');
const LIST = join(HERE, 'clock-readers.json');
const AHEAD_ENV = 'INTAFACED_CLOCK_AHEAD';
const WHOLE = 'tests/**/*.test.*';
const IN_WHOLE = /^tests\//;

function readers() {
  return JSON.parse(readFileSync(LIST, 'utf8')).files;
}

let cache;
export function listed(file) {
  cache ??= new Set(readers());
  return IN_WHOLE.test(file) || cache.has(file);
}

export function clockAhead(env = process.env) {
  return env[AHEAD_ENV] === '1';
}

export function aheadFiles() {
  return [...readers(), WHOLE];
}

export function clockTests(env = process.env) {
  if (clockAhead(env)) return { include: aheadFiles(), passWithNoTests: true };
  return { setupFiles: [join(HERE, 'clock-reads-setup.mjs')] };
}

function save(files) {
  const sorted = [...new Set(files)].filter((f) => !IN_WHOLE.test(f)).sort();
  writeFileSync(
    LIST,
    `${JSON.stringify({ about: 'Written by scripts/clock-readers.mjs: the test files that read the real clock.', files: sorted }, null, 2)}\n`,
  );
  return sorted.length;
}

function write() {
  const dir = mkdtempSync(join(tmpdir(), 'clock-readers-'));
  const out = join(dir, 'reads.jsonl');
  writeFileSync(out, '');
  const r = spawnSync('npx', ['vitest', 'run', '--reporter=dot'], {
    cwd: PACKAGE_ROOT,
    stdio: 'inherit',
    env: { ...process.env, INTAFACED_CLOCK_READS: out },
  });
  if (r.status !== 0) {
    rmSync(dir, { recursive: true, force: true });
    throw new Error(`vitest failed (exit ${r.status}): the list is written only from a green run`);
  }
  const files = readFileSync(out, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l).file);
  rmSync(dir, { recursive: true, force: true });
  console.log(`${save(files)} test files read the clock`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [flag, file] = process.argv.slice(2);
  if (flag === '--write') write();
  else if (flag === '--add' && file) {
    if (!existsSync(join(PACKAGE_ROOT, file))) throw new Error(`${file} is not a file under apps/customer`);
    console.log(`${save([...readers(), file])} test files listed`);
  } else {
    console.error('usage: clock-readers.mjs --write | --add <package-relative test file>');
    process.exit(2);
  }
}
