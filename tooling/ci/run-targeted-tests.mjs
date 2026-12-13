#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { packageDirOf } from './workspace-graph.mjs';

const COMPARE = /\.compare\.tsx$/;

const tests = JSON.parse(process.env.TARGETED_TESTS || '[]');
const buildDirs = JSON.parse(process.env.TARGETED_BUILD_DIRS || '[]');

if (!Array.isArray(tests) || tests.length === 0) {
  console.error('::error::run-targeted-tests.mjs called with empty TARGETED_TESTS');
  process.exit(1);
}

const run = (cmd, args, opts = {}) => {
  console.log('$ ' + [cmd, ...args].join(' ').slice(0, 300));
  const r = spawnSync(cmd, args, { stdio: 'inherit', ...opts });
  return r.status === 0;
};

let ok = true;
const pkgs = [...new Set(tests.map((t) => packageDirOf(t)).filter(Boolean))];
const filters = pkgs.map((d) => `--filter=./${d}...`);
if (filters.length && !run('pnpm', ['exec', 'turbo', 'run', 'build', ...filters, '--filter=!./apps/*', '--output-logs=errors-only'])) {
  process.exit(1);
}
for (const dir of buildDirs) {
  if (!existsSync(`${dir}/package.json`)) continue;
  const script = dir === 'apps/customer' ? 'build' : 'typecheck';
  if (!run('pnpm', ['--filter', `./${dir}`, 'run', script])) ok = false;
}
const groups = new Map();
for (const t of tests) {
  const pkg = packageDirOf(t);
  if (!pkg) continue;
  const cfg = pkg === 'apps/customer' ? (COMPARE.test(t) ? 'vitest.render.config.ts' : 'vite.config.ts') : '';
  const key = `${pkg}\0${cfg}`;
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push(t);
}

const CONCURRENCY = 3;
const runGroup = ([key, list]) =>
  new Promise((resolve) => {
    const [dir, cfg] = key.split('\0');
    const relFiles = list.filter((f) => existsSync(f)).map((f) => f.slice(dir.length + 1));
    if (!relFiles.length) return resolve(true);
    const args = ['exec', 'vitest', 'run', ...(cfg ? ['--config', cfg] : []), ...relFiles];
    const head = '$ (' + dir + ') ' + ['pnpm', ...args].join(' ').slice(0, 300);
    const out = [];
    const child = spawn('pnpm', args, { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', (c) => out.push(c));
    child.stderr.on('data', (c) => out.push(c));
    child.on('error', (e) => out.push(Buffer.from(String(e))));
    child.on('close', (code) => {
      console.log(head);
      process.stdout.write(Buffer.concat(out));
      if (code !== 0) console.log(`::error::targeted tests failed in ${dir}`);
      resolve(code === 0);
    });
  });
const queue = [...groups].sort((a, b) => b[1].length - a[1].length);
await Promise.all(
  Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
    while (queue.length) if (!(await runGroup(queue.shift()))) ok = false;
  }),
);

if (!ok) process.exit(1);
console.log(`✓ targeted tests passed (${tests.length} file(s), ${buildDirs.length} build/typecheck pkg(s))`);
