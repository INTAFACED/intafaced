#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import { pathToFileURL } from 'node:url';
import { importTargets, moduleKeys } from './journey-reach-map.mjs';

const APP = 'apps/customer';
const BROWSER_CHECKS = '.github/workflows/customer-money-browser.yml';
const CODE = /\.(?:[cm]?[jt]sx?|css|json|html)$/;
const TEST = /\.(?:test|spec|compare)\.[cm]?[jt]sx?$/;
const BROWSER_SPEC = /\.pw\.mjs$/;
const COMPARE = /\.compare\.tsx$/;
const READS_FOLDERS = /\b(?:readdir|readdirSync|globSync|execFileSync|execSync|spawnSync)\b|import\.meta\.glob/;
const PACKAGE = /^((?:apps|packages|services)\/[^/]+)\//;
const WORKSPACE = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\bmock\s*\(\s*)(['"])(@intafaced\/[^'"\n]+)\1/g;
const MOCKED = /\bvi\.(?:mock|doMock|importActual)\s*(?:<[^(]*>)?\(\s*(['"])(\.[^'"\n]+)\1/g;

export const packageOf = (f) => PACKAGE.exec(f)?.[1] ?? null;

export function exportsOf(dir, json) {
  const first = (v) => (typeof v === 'string' ? v : v ? (first(v.import) ?? first(v.default) ?? first(v.types)) : null);
  const out = new Map();
  for (const [k, v] of Object.entries(json.exports ?? { '.': json.main ?? './dist/index.js' })) {
    const p = first(v);
    if (p) out.set(json.name + k.slice(1), posix.join(dir, p.replace(/^\.\/dist\//, './src/').replace(/(?:\.d)?\.(?:js|ts)$/, '')));
  }
  return out;
}

export function importGraph({ files, read }) {
  const byKey = new Map();
  for (const f of files) if (CODE.test(f)) for (const k of moduleKeys(f)) byKey.set(k, [...(byKey.get(k) ?? []), f]);
  const named = new Map();
  const roots = new Map();
  for (const f of files)
    if (/^(?:apps|packages|services)\/[^/]+\/package\.json$/.test(f)) {
      const json = JSON.parse(read(f));
      roots.set(json.name, posix.dirname(f));
      for (const [k, v] of exportsOf(posix.dirname(f), json)) named.set(k, v);
    }
  const importers = new Map();
  const add = (to, from) => importers.set(to, (importers.get(to) ?? new Set()).add(from));
  const readers = [];
  for (const f of files) {
    if (!packageOf(f) || !/\.(?:[cm]?[jt]sx?|css)$/.test(f)) continue;
    const text = read(f) ?? '';
    const paths = [...importTargets(text, f), ...[...text.matchAll(MOCKED)].map((m) => posix.join(posix.dirname(f), m[2]))];
    for (const p of paths) for (const t of byKey.get(p) ?? []) add(t, f);
    for (const [, , name] of text.matchAll(WORKSPACE)) {
      const source = byKey.get(named.get(name));
      const root = roots.get(name.split('/').slice(0, 2).join('/'));
      if (source) for (const t of source) add(t, f);
      else if (root) add(root, f);
    }
    if (READS_FOLDERS.test(text) && /test|compare/.test(posix.basename(f))) readers.push(f);
  }
  return { importers, readers };
}

export function reach({ importers, readers }, changed) {
  const seen = new Set();
  for (const f of changed) {
    const dir = packageOf(f);
    if (!dir || f.endsWith('.md') || BROWSER_SPEC.test(f)) continue;
    for (const g of [f, dir, ...readers.filter((r) => packageOf(r) === dir)]) seen.add(g);
  }
  for (const f of seen) for (const g of importers.get(f) ?? []) seen.add(g);
  return seen;
}

export function bothReach({ files, graph, change, newer, packages }) {
  const [a, b] = [reach(graph, change), reach(graph, newer)];
  const both = files.filter((f) => a.has(f) && b.has(f) && packages.includes(packageOf(f)));
  const draws = (list) => list.some((f) => packages.includes(packageOf(f)) && !TEST.test(f) && !BROWSER_SPEC.test(f) && CODE.test(f));
  const specs = (list, other) =>
    draws(other) ? list.filter((f) => BROWSER_SPEC.test(f) && f.startsWith(APP + '/src/') && files.includes(f)) : [];
  return {
    tests: both.filter((f) => TEST.test(f)),
    types: packages.filter((p) => both.some((f) => packageOf(f) === p && /\.tsx?$/.test(f))),
    specs: [...new Set([...specs(change, newer), ...specs(newer, change)])].sort(),
  };
}

export function browserRuns(specs, workflow) {
  const configs = [...workflow.matchAll(/--config (\S+\.playwright\.config\.mjs)/g)].map((m) => m[1]);
  const runs = new Map();
  for (const s of specs) {
    const near = configs
      .filter((c) => s.startsWith(posix.dirname(c) + '/'))
      .sort((x, y) => posix.dirname(y).length - posix.dirname(x).length);
    for (const c of near.filter((x) => posix.dirname(x) === posix.dirname(near[0]))) runs.set(c, [...(runs.get(c) ?? []), s]);
  }
  return [...runs].map(([config, list]) => ({ config, specs: list }));
}

export function vitestFailures(report, root) {
  return report.testResults.flatMap((t) => {
    const file = posix.relative(root, t.name);
    const failed = t.assertionResults.filter((x) => x.status === 'failed').map((x) => file + ' > ' + x.fullName);
    return failed.length || t.status !== 'failed' ? failed : [file];
  });
}

export function browserFailures(report) {
  const walk = (s, at) => [
    ...(s.specs ?? []).filter((x) => !x.ok).map((x) => at + ' > ' + x.title),
    ...(s.suites ?? []).flatMap((x) => walk(x, at)),
  ];
  return [...report.suites.flatMap((s) => walk(s, s.file)), ...(report.errors ?? []).map((e) => String(e.message).split('\n')[0])];
}

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 2 ** 28 });
const lines = (text) => text.split('\n').filter(Boolean);

function run(cmd, args, opts = {}) {
  console.log('\n$ ' + [cmd, ...args].join(' ').slice(0, 400));
  return spawnSync(cmd, args, { stdio: 'inherit', ...opts, env: { ...process.env, ...opts.env } }).status === 0;
}

function report(name, read, go) {
  const out = join(mkdtempSync(join(tmpdir(), 'merged-')), 'report.json');
  if (go(out)) return [];
  const failed = existsSync(out) ? read(JSON.parse(readFileSync(out, 'utf8'))) : [];
  return failed.length ? failed : [`${name} failed and named no test`];
}

function failures({ tests, types, browser }) {
  const out = [];
  for (const dir of types) if (!run('pnpm', ['--filter', './' + dir, 'run', 'typecheck'])) out.push(dir + ' does not typecheck');
  const groups = new Map();
  for (const t of tests) {
    const key = packageOf(t) + (COMPARE.test(t) ? ' vitest.render.config.ts' : '');
    groups.set(key, [...(groups.get(key) ?? []), t]);
  }
  for (const [key, list] of groups) {
    const [dir, config] = key.split(' ');
    const files = list.filter((t) => existsSync(t)).map((t) => t.slice(dir.length + 1));
    if (!files.length) continue;
    const args = [
      'exec',
      'vitest',
      'run',
      ...(config ? ['--config', config] : []),
      '--passWithNoTests',
      '--reporter=default',
      '--reporter=json',
    ];
    out.push(
      ...report(
        `vitest in ${dir}`,
        (r) => vitestFailures(r, process.cwd()),
        (file) => run('pnpm', [...args, '--outputFile.json=' + file, ...files], { cwd: dir }),
      ),
    );
  }
  for (const { config, specs } of browser) {
    const there = specs.filter((s) => existsSync(s));
    if (!there.length) continue;
    const args = ['exec', 'playwright', 'test', '--config', config, '--pass-with-no-tests', '--reporter=list,json', ...there];
    out.push(...report(config, browserFailures, (file) => run('pnpm', args, { env: { PLAYWRIGHT_JSON_OUTPUT_NAME: file } })));
  }
  return out;
}

function selected(base) {
  const diff = (from, to) => lines(git('diff', '--name-only', '--no-renames', from, to));
  const change = diff('HEAD^1', 'HEAD');
  const newer = diff(base, 'HEAD^1');
  const files = lines(git('ls-files', 'apps', 'packages', 'services'));
  const graph = importGraph({ files, read: (f) => readFileSync(f, 'utf8') });
  const deps = Object.keys(JSON.parse(readFileSync(APP + '/package.json', 'utf8')).dependencies).filter((d) => d.startsWith('@intafaced/'));
  const packages = [APP, ...deps.map((d) => 'packages/' + d.split('/')[1])];
  const { specs, ...rest } = bothReach({ files, graph, change, newer, packages });
  return { ...rest, browser: browserRuns(specs, readFileSync(BROWSER_CHECKS, 'utf8')), packages };
}

function main() {
  const [mode, base] = process.argv.slice(2);
  const s = selected(base);
  const specs = s.browser.flatMap((b) => b.specs);
  if (mode === 'pick') {
    const any = s.tests.length + s.types.length + specs.length > 0;
    console.log(`main moved from ${base} to ${git('rev-parse', 'HEAD^1').trim()} since this change was tested`);
    console.log(
      `both reach ${s.tests.length} test files, ${specs.length} browser specs and the types of ${s.types.join(', ') || 'nothing'}`,
    );
    appendFileSync(process.env.GITHUB_OUTPUT, `any=${any}\nbrowser=${specs.length > 0}\n`);
    return;
  }
  const found = failures(s);
  if (!found.length) return console.log('\nthe change and main as it is now pass together');
  console.log(`\n${found.length} failed together; the same on main alone:`);
  git('checkout', '--quiet', '--detach', '--force', 'HEAD^1');
  const ready =
    run('pnpm', ['install', '--frozen-lockfile', '--prefer-offline']) &&
    run('pnpm', ['exec', 'turbo', 'run', 'build', '--filter=!./apps/*', '--output-logs=errors-only']);
  const about = (t, f) => f.startsWith(t) || t.endsWith(f.split(' > ')[0]);
  const named = (list) => list.filter((t) => found.some((f) => about(t, f)));
  const onMain = ready
    ? failures({ tests: named(s.tests), types: named(s.types), browser: s.browser.map((b) => ({ ...b, specs: named(b.specs) })) })
    : [];
  const picked = [...s.tests, ...s.types, ...specs];
  const excused = (f) => onMain.includes(f) && picked.some((t) => about(t, f));
  const ours = found.filter((f) => !excused(f));
  for (const f of found.filter(excused)) console.log(`::notice title=Main fails this alone::${f}`);
  for (const f of ours.slice(0, 10))
    console.log(
      `::error title=Breaks beside main::${f}: fails on this change merged onto main and not on main alone; merge origin/main, fix it and push`,
    );
  if (ours.length) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) main();
