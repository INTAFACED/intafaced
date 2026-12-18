#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { packageDirOf } from './workspace-graph.mjs';

const COMPARE = /\.compare\.tsx$/;

export function sliceShard(items, shardSpec) {
  const sorted = [...items].sort();
  if (!shardSpec || shardSpec === '1/1') return sorted;
  const m = /^(\d+)\/(\d+)$/.exec(String(shardSpec).trim());
  if (!m) throw new Error(`invalid TARGETED_SHARD: ${shardSpec}`);
  const idx = Number(m[1]);
  const total = Number(m[2]);
  if (idx < 1 || idx > total) throw new Error(`out-of-range TARGETED_SHARD: ${shardSpec}`);
  return sorted.filter((_, i) => i % total === idx - 1);
}

export function turboTestTaskPrerequisites(names, tasks) {
  const builds = new Set();
  const others = new Set();
  for (const name of names) {
    for (const dep of tasks[`${name}#test`]?.dependsOn ?? []) {
      const [pkg, task] = dep.split('#');
      if (!task) continue;
      if (task === 'build') builds.add(`--filter=${pkg}...`);
      else others.add(dep);
    }
  }
  return { builds: [...builds].sort(), others: [...others].sort() };
}

const runSync = (cmd, args, opts = {}) => {
  console.log('$ ' + [cmd, ...args].join(' ').slice(0, 300));
  const r = spawnSync(cmd, args, { stdio: 'inherit', ...opts });
  return r.status === 0;
};

const runAsync = (cmd, args, { cwd, label } = {}) =>
  new Promise((resolve) => {
    const head = `$ ${cwd ? `(${cwd}) ` : ''}${[cmd, ...args].join(' ').slice(0, 300)}`;
    const out = [];
    const child = spawn(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', (c) => out.push(c));
    child.stderr.on('data', (c) => out.push(c));
    child.on('error', (e) => out.push(Buffer.from(String(e))));
    child.on('close', (code) => {
      console.log(head);
      process.stdout.write(Buffer.concat(out));
      if (code !== 0) console.log(`::error::${label ?? 'targeted command'} failed`);
      resolve(code === 0);
    });
  });

function buildTasksFor(buildDirs) {
  const tasks = [];
  for (const dir of buildDirs) {
    if (!existsSync(`${dir}/package.json`)) continue;
    if (dir === 'apps/customer') {
      tasks.push(() => runAsync('pnpm', ['--filter', `./${dir}`, 'run', 'typecheck'], { label: `${dir} typecheck` }));
      tasks.push(() => runAsync('pnpm', ['--filter', `./${dir}`, 'exec', 'vite', 'build'], { label: `${dir} vite build` }));
    } else {
      tasks.push(() => runAsync('pnpm', ['--filter', `./${dir}`, 'run', 'typecheck'], { label: `${dir} typecheck` }));
    }
  }
  return tasks;
}

async function runPool(tasks, concurrency) {
  let ok = true;
  const queue = [...tasks];
  await Promise.all(
    Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
      while (queue.length) if (!(await queue.shift()())) ok = false;
    }),
  );
  return ok;
}

async function main() {
  const argv = process.argv.slice(2);
  const buildOnly = argv.includes('--build-only');
  const shardArg = argv.includes('--shard') ? argv[argv.indexOf('--shard') + 1] : process.env.TARGETED_SHARD;
  const allTests = JSON.parse(process.env.TARGETED_TESTS || '[]');
  const buildDirs = JSON.parse(process.env.TARGETED_BUILD_DIRS || '[]');

  if (buildOnly) {
    if (!Array.isArray(buildDirs) || buildDirs.length === 0) {
      console.error('::error::run-targeted-tests.mjs --build-only called with empty TARGETED_BUILD_DIRS');
      process.exit(1);
    }
    const depFilters = buildDirs.map((d) => `--filter=./${d}...`);
    if (!runSync('pnpm', ['exec', 'turbo', 'run', 'build', ...depFilters, '--filter=!./apps/*', '--output-logs=errors-only'])) {
      process.exit(1);
    }
    const ok = await runPool(buildTasksFor(buildDirs), 3);
    if (!ok) process.exit(1);
    console.log(`✓ targeted build/typecheck passed (${buildDirs.length} pkg(s): ${buildDirs.join(', ')})`);
    return;
  }

  if (!Array.isArray(allTests) || allTests.length === 0) {
    console.error('::error::run-targeted-tests.mjs called with empty TARGETED_TESTS');
    process.exit(1);
  }
  const tests = sliceShard(allTests, shardArg);
  if (tests.length === 0) {
    console.log(`✓ targeted tests shard ${shardArg}: 0 file(s) assigned`);
    return;
  }

  const pkgs = [...new Set([...tests.map((t) => packageDirOf(t)), ...buildDirs].filter(Boolean))];
  const names = pkgs.filter((d) => existsSync(`${d}/package.json`)).map((d) => JSON.parse(readFileSync(`${d}/package.json`, 'utf8')).name);
  const needs = turboTestTaskPrerequisites(names, JSON.parse(readFileSync('turbo.json', 'utf8')).tasks);
  const filters = [...pkgs.map((d) => `--filter=./${d}...`), ...needs.builds];
  if (
    filters.length &&
    !runSync('pnpm', ['exec', 'turbo', 'run', 'build', ...filters, '--filter=!./apps/*', '--output-logs=errors-only'])
  ) {
    process.exit(1);
  }
  if (needs.others.length && !runSync('pnpm', ['exec', 'turbo', 'run', ...needs.others, '--output-logs=errors-only'])) process.exit(1);

  const groups = new Map();
  for (const t of tests) {
    const pkg = packageDirOf(t);
    if (!pkg) continue;
    const cfg = pkg === 'apps/customer' ? (COMPARE.test(t) ? 'vitest.render.config.ts' : 'vite.config.ts') : '';
    const key = `${pkg}\0${cfg}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }

  const testTasks = [...groups]
    .sort((a, b) => b[1].length - a[1].length)
    .map(([key, list]) => () => {
      const [dir, cfg] = key.split('\0');
      const relFiles = list.filter((f) => existsSync(f)).map((f) => f.slice(dir.length + 1));
      if (!relFiles.length) return Promise.resolve(true);
      const args = ['exec', 'vitest', 'run', ...(cfg ? ['--config', cfg] : []), ...relFiles];
      return runAsync('pnpm', args, { cwd: dir, label: `targeted tests in ${dir}` });
    });

  const ok = await runPool([...buildTasksFor(buildDirs), ...testTasks], 3);
  if (!ok) process.exit(1);
  console.log(
    `✓ targeted tests passed (${tests.length} file(s)${shardArg && shardArg !== '1/1' ? `, shard ${shardArg}` : ''}, ${buildDirs.length} build/typecheck pkg(s))`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) await main();
