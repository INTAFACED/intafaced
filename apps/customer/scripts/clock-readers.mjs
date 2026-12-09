#!/usr/bin/env node
/**
 * The Customer test files that read the real clock: the only ones the year-ahead run takes (clock-reads-setup.mjs says
 * why and holds the list true; vite.config.ts and vitest.render.config.ts read it when INTAFACED_CLOCK_AHEAD=1).
 *
 *   node apps/customer/scripts/clock-readers.mjs --write       run both test configs once and write the list from what read the clock
 *   node apps/customer/scripts/clock-readers.mjs --add <file>  add one file (package-relative), as the failing run names it
 *
 * A listed file that no longer reads the clock costs only its year-ahead run; `--write` drops it.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// From the path string, not `new URL(...)`: a test environment's own URL (happy-dom's) is not a file URL to node.
const HERE = dirname(fileURLToPath(import.meta.url));
export const PACKAGE_ROOT = resolve(HERE, '..');
const LIST = join(HERE, 'clock-readers.json');
const AHEAD_ENV = 'INTAFACED_CLOCK_AHEAD';
const RENDER = /\.compare\.tsx$/;
// The tests beside the real-app journeys (tests/) run a year ahead whole, so the list never names a journey file.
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

/** True in the year-ahead run (ci.yml sets INTAFACED_CLOCK_AHEAD=1 there). */
export function clockAhead(env = process.env) {
  return env[AHEAD_ENV] === '1';
}

/** The year-ahead run's files for one config: the render recording's (`render`) or every other (`app`). */
export function aheadFiles(kind) {
  if (kind === 'render') return readers().filter((f) => RENDER.test(f));
  return [...readers().filter((f) => !RENDER.test(f)), WHOLE];
}

/**
 * A config's test settings for the clock: in the year-ahead run only its listed files and `also` (none is a pass, not an
 * error); in every other run the clock watch (clock-reads-setup.mjs).
 */
export function clockTests(kind, env = process.env, also = []) {
  if (clockAhead(env)) return { include: [...new Set([...aheadFiles(kind), ...also])], passWithNoTests: true };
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
  for (const config of ['vite.config.ts', 'vitest.render.config.ts']) {
    const r = spawnSync('npx', ['vitest', 'run', '--config', config, '--reporter=dot'], {
      cwd: PACKAGE_ROOT,
      stdio: 'inherit',
      // Every file isolated (tooling/vitest/shared-modules.mjs): with modules shared, a module that reads the clock as it
      // loads is read once, by whichever file loads it first, and the list would miss the others.
      env: { ...process.env, INTAFACED_CLOCK_READS: out, INTAFACED_SHARED_MODULES: '0' },
    });
    if (r.status !== 0) {
      rmSync(dir, { recursive: true, force: true });
      throw new Error(`vitest --config ${config} failed (exit ${r.status}): the list is written only from a green run`);
    }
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
