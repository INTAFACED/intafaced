#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const CONFIG = /config\.[cm]?[jt]s$/;

export function plan(argv) {
  const configs = argv.filter((a) => CONFIG.test(a));
  const rest = argv.filter((a) => !CONFIG.test(a));
  if (!configs.length) throw new Error('run-all.mjs: name at least one vitest config');
  return configs.map((config) => ['run', '--config', config, ...rest]);
}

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
