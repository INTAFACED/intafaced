#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, matchesGlob, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

export const BASELINE = 'tooling/ci/suites-wired-baseline.json';
const FIX =
  'run it in a workflow step (`pnpm exec playwright test --config <its config>`, as the harness steps in ' +
  '.github/workflows/customer-money-browser.yml do) or delete it: a suite no workflow runs goes stale unseen (project-state#4687)';
const VALUED = new Set([
  '--config',
  '-c',
  '--project',
  '--grep',
  '-g',
  '--grep-invert',
  '--shard',
  '--trace',
  '--reporter',
  '--workers',
  '-j',
]);
const DYNAMIC = /[$`{}&|;<>]/;

export function runLines(text) {
  const out = [];
  for (const m of text.matchAll(/playwright test\b([^\n#]*)/g)) {
    const words = m[1].trim().split(/\s+/).filter(Boolean);
    let config = null;
    const filters = [];
    for (let i = 0; i < words.length; i++) {
      const [flag, inline] = words[i].split('=');
      if (VALUED.has(flag)) {
        const value = inline ?? words[++i];
        if (flag === '--config' || flag === '-c') config = value;
      } else if (!words[i].startsWith('-') && !DYNAMIC.test(words[i])) filters.push(words[i]);
    }
    if (config && !DYNAMIC.test(config)) out.push({ config, filters });
  }
  return out;
}

export function workflowRuns(root) {
  const dir = join(root, '.github', 'workflows');
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => /\.ya?ml$/.test(f))
    .flatMap((f) => runLines(readFileSync(join(dir, f), 'utf8')).map((r) => ({ ...r, workflow: f })));
}

export async function listed(root, { config, filters }, all) {
  const at = join(root, config);
  const c = (await import(pathToFileURL(at).href)).default;
  const testDir = resolve(dirname(at), c.testDir ?? '.');
  const globs = [c.testMatch ?? '**/*.@(spec|test).?(c|m)[jt]s?(x)']
    .flat()
    .map((p) => (typeof p !== 'string' || p.startsWith('**/') ? p : `**/${p}`));
  const res = filters.map((f) => new RegExp(f, 'i'));
  return all.filter((f) => {
    const path = join(root, f);
    if (!path.startsWith(testDir + sep)) return false;
    if (!globs.some((g) => (typeof g === 'string' ? matchesGlob(path, g) : g.test(path)))) return false;
    return res.length === 0 || res.some((re) => re.test(path));
  });
}

export function suites(root) {
  try {
    const out = execFileSync('git', ['ls-files', '*.pw.mjs', '*.pw.ts', '*.pw.js'], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 1 << 28,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return out.split('\n').filter((f) => f && !f.includes('/fixtures/'));
  } catch {
    return [];
  }
}

export function judge({ all, wired, baseline, broken }) {
  const problems = broken.map((b) => `${b.workflow} runs \`playwright test --config ${b.config}\`, which cannot be read: ${b.why}`);
  const unwired = all.filter((f) => !wired.has(f));
  for (const f of unwired) if (!baseline.includes(f)) problems.push(`${f} runs in no workflow: ${FIX}`);
  for (const f of baseline)
    if (!unwired.includes(f)) problems.push(`${BASELINE} lists ${f}, which a workflow runs now or which is gone: delete its line`);
  return { problems, unwired };
}

export async function check(root = process.cwd()) {
  const all = suites(root);
  const runs = workflowRuns(root);
  const wired = new Set();
  const broken = [];
  for (const run of runs) {
    try {
      const files = await listed(root, run, all);
      if (files.length === 0) broken.push({ ...run, why: 'it runs no suite' });
      for (const f of files) wired.add(f);
    } catch (e) {
      broken.push({ ...run, why: String(e.message).split('\n')[0] });
    }
  }
  const baseline = existsSync(join(root, BASELINE)) ? JSON.parse(readFileSync(join(root, BASELINE), 'utf8')).unwired : [];
  return { ...judge({ all, wired, baseline, broken }), suites: all.length, runs: runs.length };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.env.LOCAL_STACK_SLOT ??= '0';
  const { problems, unwired, suites: n, runs } = await check();
  if (n === 0 || runs === 0) {
    console.error(`suites-wired: ${n} Playwright suites, ${runs} workflow runs of one: nothing was checked, refused.`);
    process.exit(1);
  }
  if (process.argv.includes('--write')) {
    const about = 'Playwright suites no workflow runs (tooling/ci/suites-wired.mjs, project-state#4687). This list only shrinks.';
    writeFileSync(BASELINE, JSON.stringify({ about, unwired }, null, 2) + '\n');
    console.log(`${BASELINE}: ${unwired.length} suites`);
  } else if (problems.length) {
    console.error(problems.join('\n'));
    process.exit(1);
  } else
    console.log(`suites-wired: ${n - unwired.length} of ${n} Playwright suites run in a workflow; ${unwired.length} wait in ${BASELINE}`);
}
