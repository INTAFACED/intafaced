#!/usr/bin/env node
/**
 * Every vitest run of a package, each in turn, all of them, failing when any failed: a package whose tests take more
 * than one config (apps/customer: its app config, then the rendered-output recording).
 *
 *   node ../../tooling/vitest/run-all.mjs <config> [<config> ...] [<other vitest arguments>]
 *
 * Each argument naming a config file (`*config.ts`, `.mts`, `.js`, `.mjs`) is one `vitest run --config <it>`; every
 * other argument goes to each run. `a && b` stopped at the first red run, so a failure in one left the next one's tests
 * unrun on that commit, and the Tests job could not tell what else was red (tooling/ci/base-failures.mjs counts a
 * package's runs, and reads one this way as all of them run).
 *
 * The runs go side by side: the first prints as it goes, each other one prints whole when it ends, so no two runs'
 * lines mix in the log (tooling/ci/test-seconds.mjs reads each run's `Duration`). One after another, a Customer piece
 * ran its app files (about 90 s on 3 workers), then one rendered-output recording alone on one core (about 55 s): the
 * slowest Tests jobs of main's runs on 8 Dec (run 48112037674, `Tests (11/34)`: 91 s, then 60 s; project-state#4566).
 */
import { spawn } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const CONFIG = /config\.[cm]?[jt]s$/;

/** The runs one command line asks for: [{ config, args }], and the arguments every run takes. */
export function plan(argv) {
  const configs = argv.filter((a) => CONFIG.test(a));
  const rest = argv.filter((a) => !CONFIG.test(a));
  if (!configs.length) throw new Error('run-all.mjs: name at least one vitest config');
  return configs.map((config) => ['run', '--config', config, ...rest]);
}

/** Starts one vitest run: resolves to { why, out }, `why` its failure line (null when it passed) and `out` what it
 *  printed, kept back unless `live`, which prints as it goes. */
function run(args, live) {
  return new Promise((done) => {
    const out = [];
    let why;
    const c = spawn('vitest', args, { stdio: live ? 'inherit' : ['inherit', 'pipe', 'pipe'], shell: process.platform === 'win32' });
    if (!live) for (const s of [c.stdout, c.stderr]) s.on('data', (d) => out.push(d));
    c.on('error', (e) => (why ??= e.message));
    c.on('close', (code, signal) => {
      why ??= code === 0 ? null : `exit ${code ?? signal}`;
      done({ why: why === null ? null : `vitest ${args.join(' ')} (${why})`, out: Buffer.concat(out) });
    });
  });
}

async function main() {
  const runs = plan(process.argv.slice(2));
  const red = [];
  const started = runs.map((args, i) => run(args, i === 0));
  // In order: each kept-back run prints once the runs before it have, so each run's lines stay together.
  for (const r of started) {
    const { why, out } = await r;
    process.stdout.write(out);
    if (why) red.push(why);
  }
  if (red.length) {
    console.error(`run-all.mjs: ${red.length} of ${runs.length} vitest runs failed:\n  ${red.join('\n  ')}`);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) main();
