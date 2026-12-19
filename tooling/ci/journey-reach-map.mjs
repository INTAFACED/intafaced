#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isMainRun, manifestsAt, moneyCodeDirs, rootInputs, stepOf, testPassed } from './journey-verdict.mjs';
import { runGh } from './api-budget.mjs';
import { slotPorts } from '../scripts/local-test-facts.mjs';

export const REACH_MAP_MODE = 'reach';
export const MONEY_SERVICES = ['services/svc-ledger'];
export const MAP_VERSION = 1;
export const MIN_RUNS = 3;
export const STALE_RUNS = 24;
export const MAP_FILE = fileURLToPath(new URL('./journey-reach-map.json', import.meta.url));
const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const REPO = 'INTAFACED/intafaced';
const JOURNEYS_FILE = 'real-app-journeys.yml';
const REAL_APP = 'apps/customer/tests/real-app';
const JOURNEY_FILE = /^J-[a-z][a-z0-9]*(?:-[a-z][a-z0-9]*)*-\d+(?:-[a-z0-9-]+)?\.pw\.mjs$/;
const SERVICE_DIR = /^services\/svc-[a-z0-9-]+$/;
const PACKAGE_DIR = /^packages\/[a-z0-9-]+$/;
const CUSTOMER_SRC = /^apps\/customer\/src\/[A-Za-z0-9._@/-]+$/;
const SERVICE_SOURCE = /^services\/svc-[a-z0-9-]+\/src\/[A-Za-z0-9._@/-]+$/;
const ADMIN_APP = 'apps/admin';
export const CONSOLE_PORTS = new Set([0, 1, 2, 3].flatMap((slot) => [slotPorts(slot).stack.admin, slotPorts(slot).stack['team-tls']]));
export function appsOf(record) {
  const out = new Set();
  for (const k of record?.http ?? []) if (CONSOLE_PORTS.has(Number(String(k).split(' ')[0]))) out.add(ADMIN_APP);
  return out;
}

export const SUBSCRIBES = /\.subscribe\s*\(|\bconsumers\.get\s*\(|\bpullSubscribe\s*\(/;

export function serviceDir(name, services) {
  let n = String(name).replace(/^migrate-/, '');
  for (;;) {
    if (services.has(`services/svc-${n}`)) return `services/svc-${n}`;
    const cut = n.replace(/-[^-]*$/, '');
    if (cut === n) return null;
    n = cut;
  }
}

export function sourceOwner(p) {
  const s = String(p);
  if (CUSTOMER_SRC.test(s)) return { customer: s };
  const m = /^(packages\/[a-z0-9-]+)\//.exec(s);
  return m ? { package: m[1] } : null;
}

export function reportRecords(report) {
  const out = [];
  const walk = (s) => {
    for (const sp of s.specs ?? [])
      for (const t of sp.tests ?? [])
        for (const r of t.results ?? [])
          for (const a of r.attachments ?? []) {
            if (a?.name !== 'journey-reach' || typeof a.body !== 'string') continue;
            try {
              const rec = JSON.parse(Buffer.from(a.body, 'base64').toString('utf8'));
              if (rec?.v === 2 && typeof rec.file === 'string') out.push(rec);
            } catch {}
          }
    for (const c of s.suites ?? []) walk(c);
  };
  for (const s of report?.suites ?? []) walk(s);
  return out;
}

export function reportFiles(report) {
  const ran = new Set();
  const walk = (s, file) => {
    const here = s.file ?? file;
    for (const sp of s.specs ?? []) {
      const f = String(sp.file ?? here ?? '')
        .split('/')
        .pop();
      if (JOURNEY_FILE.test(f)) ran.add(f);
    }
    for (const c of s.suites ?? []) walk(c, here);
  };
  for (const s of report?.suites ?? []) walk(s, s.file);
  return ran;
}

export function reportTests(report) {
  const out = new Map();
  const walk = (s, file, titles) => {
    const here = s.file ?? file;
    const path = s.title && !JOURNEY_FILE.test(String(s.title).split('/').pop()) ? [...titles, s.title] : titles;
    for (const sp of s.specs ?? []) {
      const f = String(sp.file ?? here ?? '')
        .split('/')
        .pop();
      if (!JOURNEY_FILE.test(f)) continue;
      const o = out.get(f) ?? out.set(f, { broken: false, tests: new Map() }).get(f);
      const tests = sp.tests ?? [];
      if (!tests.length) o.broken = true;
      for (const t of tests) {
        const project = t.projectName ?? '';
        const key = JSON.stringify([...path, sp.title ?? '', project]);
        const had = o.tests.get(key);
        o.tests.set(key, {
          passed: (had?.passed ?? true) && testPassed(t),
          skipped: (had?.skipped ?? true) && t.status === 'skipped',
          step: stepOf(sp.title),
          project,
        });
      }
    }
    for (const c of s.suites ?? []) walk(c, here, path);
  };
  for (const s of report?.suites ?? []) walk(s, s.file, []);
  return out;
}

export function unbuiltSteps(baseline) {
  const seen = new Map();
  const dupes = new Set();
  for (const e of baseline?.steps ?? []) seen.has(e.step) ? dupes.add(e.step) : seen.set(e.step, e);
  const not = new Set((baseline?.notBaselined ?? []).map((e) => e.step));
  const out = new Map();
  for (const [step, e] of seen)
    if (e.state === 'unbuilt' && !dupes.has(step) && !not.has(step) && typeof e.file === 'string') out.set(step, e.file.split('/').pop());
  return out;
}

export function speaksFor(whole, f, unbuilt = new Map()) {
  const held = whole.map((r) => (r.files.has(f) ? r.tests.get(f) : null));
  const everyRun = whole.length >= MIN_RUNS && held.every(Boolean);
  const persistent = (key) => everyRun && held.every((o) => o.tests.get(key)?.passed === false);
  return held.map((o) => {
    if (!o || o.broken) return false;
    const after = new Set();
    for (const [key, t] of o.tests) {
      if (t.passed) continue;
      const isUnbuilt = !!t.step && unbuilt.get(t.step) === f;
      if (!persistent(key) || !(isUnbuilt || (!t.step && !t.skipped) || (t.skipped && after.has(t.project)))) return false;
      if (isUnbuilt) after.add(t.project);
    }
    return true;
  });
}

export function runReach(records, services) {
  const table = {};
  for (const r of records) for (const [chunk, srcs] of Object.entries(r.table ?? {})) table[chunk] = srcs;
  const by = {};
  for (const r of records) {
    const f = String(r.file);
    const o = (by[f] ??= {
      services: new Set(),
      packages: new Set(),
      customer: new Set(),
      code: new Set(),
      apps: new Set(),
      incomplete: new Set(),
      due: false,
      after: false,
    });
    for (const i of r.incomplete ?? []) o.incomplete.add(String(i));
    if (r.afterAllDue) o.due = true;
    if (r.afterAll) o.after = true;
    for (const s of [...(r.active ?? []), ...(r.served ?? []).map((x) => String(x).split(' ')[0])]) {
      const d = serviceDir(s, services);
      if (d) o.services.add(d);
    }
    const sources = [...Object.keys(r.sources ?? {}), ...(r.chunks ?? []).flatMap((c) => table[c] ?? [])];
    for (const s of sources) {
      const own = sourceOwner(s);
      if (own?.customer) o.customer.add(own.customer);
      if (own?.package) o.packages.add(own.package);
    }
    for (const c of r.code ?? []) if (SERVICE_SOURCE.test(String(c))) o.code.add(String(c));
    for (const a of appsOf(r)) o.apps.add(a);
  }
  const out = {};
  for (const [f, o] of Object.entries(by)) {
    if (o.incomplete.size) out[f] = { full: `its record is incomplete (${[...o.incomplete].sort().join(', ')})` };
    else if (o.due && !o.after) out[f] = { full: 'its afterAll record never came, so its record is partial' };
    else out[f] = { services: o.services, packages: o.packages, customer: o.customer, code: o.code, apps: o.apps };
  }
  return out;
}

export function workspace(root = ROOT) {
  const dirs = [];
  for (const g of ['apps', 'services', 'packages'])
    for (const d of existsSync(join(root, g)) ? readdirSync(join(root, g)) : [])
      if (existsSync(join(root, g, d, 'package.json'))) dirs.push(`${g}/${d}`);
  const pkg = Object.fromEntries(dirs.map((d) => [d, JSON.parse(readFileSync(join(root, d, 'package.json'), 'utf8'))]));
  const byName = Object.fromEntries(dirs.map((d) => [pkg[d].name, d]));
  const deps = Object.fromEntries(
    dirs.map((d) => [
      d,
      Object.keys({ ...pkg[d].dependencies, ...pkg[d].devDependencies, ...pkg[d].peerDependencies, ...pkg[d].optionalDependencies })
        .map((n) => byName[n])
        .filter(Boolean),
    ]),
  );
  return { dirs, byName, deps };
}

export function dependentPackages({ dirs, deps }) {
  const pkgs = dirs.filter((d) => PACKAGE_DIR.test(d));
  const out = {};
  for (const p of pkgs) {
    const seen = new Set();
    const queue = [p];
    while (queue.length) {
      const x = queue.shift();
      for (const d of pkgs) if (d !== p && deps[d].includes(x) && !seen.has(d)) seen.add(d) && queue.push(d);
    }
    out[p] = [...seen].sort();
  }
  return out;
}

export function consumersOf({ dirs, deps }) {
  const out = {};
  for (const p of dirs.filter((d) => PACKAGE_DIR.test(d))) {
    const seen = new Set();
    const queue = [p];
    while (queue.length) {
      const x = queue.shift();
      for (const d of dirs) if (deps[d].includes(x) && !seen.has(d)) seen.add(d) && queue.push(d);
    }
    out[p] = [...seen].filter((d) => !PACKAGE_DIR.test(d)).sort();
  }
  return out;
}

export function harnessImports(root = ROOT, ws = workspace(root)) {
  const queue = execFileSync('git', ['ls-files', 'tooling/scripts', REAL_APP], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  })
    .split('\n')
    .filter((f) => SCRIPT.test(f) && !/\.(test|spec)\./.test(f));
  const seen = new Set(queue);
  const found = new Set();
  while (queue.length) {
    const f = queue.shift();
    let text;
    try {
      text = readFileSync(join(root, f), 'utf8');
    } catch {
      continue;
    }
    for (const m of text.matchAll(/(?:\bfrom\s+|\bimport\s*\(\s*|\bimport\s+)['"]([^'"]+)['"]/g)) {
      const spec = m[1];
      const named = /^(@[a-z0-9-]+\/[a-z0-9-]+)/.exec(spec)?.[1];
      if (named && ws.byName[named]) found.add(ws.byName[named]);
      if (!spec.startsWith('.')) continue;
      const to = resolveImport(root, posix.normalize(posix.join(posix.dirname(f), spec)));
      if (!to || to.startsWith('..')) continue;
      const pkg = /^packages\/[a-z0-9-]+/.exec(to)?.[0];
      if (pkg && ws.dirs.includes(pkg)) found.add(pkg);
      else if (/^(apps|services)\//.test(to)) found.add(to);
      if (!pkg && !seen.has(to)) seen.add(to) && queue.push(to);
    }
  }
  const pkgs = [...found].filter((d) => PACKAGE_DIR.test(d));
  while (pkgs.length) for (const d of ws.deps[pkgs.shift()] ?? []) if (!found.has(d)) found.add(d) && pkgs.push(d);
  return [...found].sort();
}

const SCRIPT = /\.(m?[jt]s|cjs|tsx?|jsx)$/;
function resolveImport(root, p) {
  const tries = [
    p,
    ...['.ts', '.tsx', '.mjs', '.js', '.jsx'].map((e) => p + e),
    ...['ts', 'tsx', 'mjs', 'js'].map((e) => `${p}/index.${e}`),
  ];
  if (/\.js$/.test(p)) tries.push(p.replace(/\.js$/, '.ts'), p.replace(/\.js$/, '.tsx'));
  for (const t of tries)
    try {
      if (statSync(join(root, t)).isFile()) return t;
    } catch {}
  return null;
}

const CUSTOMER_DIR = 'apps/customer/src/';
export const isTest = (f) =>
  /\.(test|spec|test-util|testkit)\.[cm]?[jt]sx?$/.test(f) ||
  (f.startsWith(CUSTOMER_DIR) && /(\.pw\.mjs|playwright\.config\.[cm]?[jt]s)$/.test(f)) ||
  RUST_TEST.test(f);
export const RUST_TEST = /^crates\/[^/]+\/(?:tests|benches|examples)\//;
const GRAPH_FILE = /\.(?:[cm]?[jt]sx?|mts|cts|css|html?)$/;
export function headWanted(map, paths) {
  const ps = [...new Set([...paths].map(String))];
  if (!map?.importers || !ps.some((p) => p.startsWith(CUSTOMER_DIR) && !map.customer?.[p]?.length)) return null;
  const unknown = ps.filter(
    (p) => p.startsWith(CUSTOMER_DIR) && !isTest(p) && !Object.hasOwn(map.customer ?? {}, p) && !Object.hasOwn(map.importers, p),
  );
  const dirs = new Set();
  for (const u of unknown) {
    dirs.add(posix.dirname(u));
    if (posix.basename(u).startsWith('index.')) dirs.add(posix.dirname(posix.dirname(u)));
  }
  return { texts: ps.filter((p) => GRAPH_FILE.test(p)), unknown, dirs: [...dirs].sort() };
}

export function patchText(patch, side) {
  const hunks = String(patch)
    .split(/^@@.*$/m)
    .slice(1)
    .map((h) =>
      h
        .split('\n')
        .filter((l) => l.startsWith(' ') || l.startsWith(side))
        .map((l) => l.slice(1))
        .join('\n'),
    );
  const quoted = [...String(patch).matchAll(/(['"`])([^'"`\n]+)\1/g)].map((m) => `import ${m[1]}${m[2]}${m[1]}`);
  return `${[...hunks, ...quoted].join('\n;\n')}\n;\n`;
}

export async function sinceMap(map, mergeBase, compare) {
  const from = map?.runs?.[0]?.head;
  const SHA = /^[0-9a-f]{40}$/;
  if (!SHA.test(String(from)) || !SHA.test(String(mergeBase))) throw new Error('no commits to compare');
  const out = new Map();
  if (from === mergeBase) return out;
  let c = await compare(from, mergeBase);
  const ahead = c?.status !== 'behind';
  if (!ahead) c = await compare(mergeBase, from);
  if (!['ahead', 'identical'].includes(c?.status) || !Array.isArray(c.files) || c.files.length >= 300)
    throw new Error("main's changes since the map couldn't be listed whole");
  const graph = (p) => typeof p === 'string' && /^(apps|packages|services|tooling)\//.test(p) && GRAPH_FILE.test(p) && !isTest(p);
  const put = (p, t) => {
    if (graph(p) && !out.has(p)) out.set(p, t);
  };
  for (const f of c.files) {
    const told = typeof f?.patch === 'string' && f.patch !== '' && !['renamed', 'copied'].includes(f?.status);
    if (ahead) {
      put(f?.filename, f?.status === 'removed' ? null : told ? patchText(f.patch, '+') : undefined);
      if (f?.status === 'renamed') put(f?.previous_filename, null);
    } else {
      if (f?.status === 'renamed') put(f?.filename, null);
      put(f?.previous_filename ?? f?.filename, f?.status === 'added' ? null : told ? patchText(f.patch, '-') : undefined);
    }
  }
  return out;
}

export async function readHead(map, want, { read, list, mergeBase, atBase, compare }) {
  const since = await sinceMap(map, mergeBase, compare);
  const texts = new Map();
  for (const p of want.texts) texts.set(p, await read(p));
  for (const [p, t] of since) if (!texts.has(p)) texts.set(p, t === undefined ? await read(p) : t);
  const dirs = new Map();
  for (const d of want.dirs) dirs.set(d, new Set(await list(d)));
  const based = new Set(since.keys());
  for (const u of want.unknown) if (await atBase(u)) based.add(u);
  return { texts, dirs, based };
}

const RESOLVED = ['.ts', '.tsx', '.mts', '.js', '.jsx', '.mjs', '.cjs', '.json'];
const COMPUTED_LOAD = /import\.meta\.glob|\bimport\s*\(\s*(?!['"\s])|\brequire\.context\s*\(/;

/**
 * The repository paths a file's text names to load: import and export specifiers, dynamic imports, require, `new URL()`,
 * a style sheet's @import and url(), a page's src and href. Each resolved against the file (`/x` from the customer
 * app's root), without its query or hash; a package name is left out. A path named in a comment counts too: more
 * importers, never fewer.
 */
export function importTargets(text, file) {
  const specs = [];
  for (const m of String(text).matchAll(
    /(?:\bfrom\s*|\bimport\s*\(\s*(?:\/\*[^*]*\*\/\s*)?|\bimport\s+|\brequire\s*\(\s*|\bnew\s+URL\s*\(\s*|@import\s+(?:url\(\s*)?|\burl\(\s*|\b(?:src|href)\s*=\s*)(['"`])([^'"`\n]+)\1/g,
  ))
    specs.push(m[2]);
  for (const m of String(text).matchAll(/\burl\(\s*([^'"`)\s]+)\s*\)/g)) specs.push(m[1]);
  const out = new Set();
  for (const raw of specs) {
    const s = raw.split(/[?#]/)[0];
    let p = null;
    if (/^\.\.?(\/|$)/.test(s)) p = posix.normalize(posix.join(posix.dirname(file), s));
    else if (s.startsWith('/') && file.startsWith('apps/customer/')) p = posix.normalize(`apps/customer${s}`);
    if (p && !p.startsWith('..')) out.add(p.replace(/\/$/, ''));
  }
  return [...out];
}

export function moduleKeys(f) {
  const keys = [f];
  const ext = posix.extname(f);
  if (RESOLVED.includes(ext)) {
    const base = f.slice(0, -ext.length);
    keys.push(base);
    if (posix.basename(base) === 'index') keys.push(posix.dirname(base));
    if (ext === '.ts' || ext === '.tsx') keys.push(`${base}.js`, `${base}.jsx`);
    if (ext === '.mts') keys.push(`${base}.mjs`);
  }
  return keys;
}

const nodeRoot = (f) =>
  f.startsWith('tooling/scripts/') ||
  f.startsWith(`${REAL_APP}/`) ||
  (f.startsWith('apps/customer/') && !f.startsWith(CUSTOMER_DIR) && !f.startsWith('apps/customer/tests/') && !/\.html?$/.test(f));
const NODE_LOAD = /\b(?:import|require)\s*\(\s*(?!['"\s])|\brunnerImport\b|\bssrLoadModule\b|\bcreateRequire\b/;

export function nodeTargets(text, file) {
  const out = new Set(importTargets(text, file));
  let any = false;
  if (NODE_LOAD.test(String(text))) {
    const quoted = [...String(text).matchAll(/(['"`])([^'"`\n]*)\1/g)].map((m) => m[2].split(/[?#]/)[0]);
    any = /customer['"`]\s*,\s*['"`]src['"`]/.test(String(text));
    for (const s of quoted) {
      const at = s.indexOf(CUSTOMER_DIR);
      if (/^\.\.?\//.test(s)) out.add(posix.normalize(posix.join(posix.dirname(file), s)));
      else if (at >= 0) out.add(posix.normalize(s.slice(at)));
      else if (file.startsWith('apps/customer/') && /^\/?src\//.test(s)) out.add(posix.normalize(`apps/customer/${s.replace(/^\//, '')}`));
      else if (!/\s/.test(s) && !/^(apps|packages|services|tooling|crates)\//.test(s) && /\/src(\/|$)/.test(s)) any = true;
    }
  }
  return { targets: [...out].filter((p) => !p.startsWith('..')).map((p) => p.replace(/\/$/, '')), any };
}

const SCREENS = `${CUSTOMER_DIR}app/screens.ts`;

function lazyScreens(registry, byKey, text) {
  const all = (t) => new Set(importTargets(t, SCREENS).flatMap((p) => byKey.get(p) ?? []));
  const eager = all(registry.replace(/=>\s*import\(\s*(['"])[^'"\n]+\1\s*\)/g, ''));
  return [...all(registry)].filter((f) => !eager.has(f) && /^export default (?:async )?function\b/m.test(text(f) ?? '')).sort();
}

function mayOpen(screen, { texts, based }) {
  const folder = posix.dirname(screen);
  const id = folder
    .slice(CUSTOMER_DIR.length)
    .replace(/^(?:screens|features)\//, '')
    .replace(/\/screen(?=\/|$)/, '');
  const named = new RegExp(`['"\`](?!\\.)[^'"\`\\s]*\\b${id}(?![\\w-])`);
  return [...texts].some(
    ([g, t]) =>
      (g.startsWith(`${CUSTOMER_DIR}app/`) && !g.endsWith('.css') && !isTest(g)) ||
      (based.has(g) && !g.startsWith(`${folder}/`) && named.test(t ?? '')),
  );
}

function blobs(git, at, files) {
  const out = git(['cat-file', '--batch'], Buffer.from(files.map((f) => `${at}:${f}\n`).join('')));
  const texts = new Map();
  let i = 0;
  for (const f of files) {
    const nl = out.indexOf(10, i);
    const head = /^[0-9a-f]{40} (\w+) (\d+)$/.exec(out.toString('utf8', i, nl));
    i = nl + 1;
    if (!head) continue;
    if (head[1] === 'blob') texts.set(f, out.toString('utf8', i, i + Number(head[2])));
    i += Number(head[2]) + 1;
  }
  return (f) => texts.get(f);
}

export function customerImporters(root = ROOT, at = null) {
  const git = (args, input) =>
    execFileSync('git', args, { cwd: root, input, encoding: input ? 'buffer' : 'utf8', maxBuffer: 1024 * 2 ** 20 });
  const all = (
    at
      ? git(['ls-tree', '-r', '--name-only', at, '--', 'apps', 'packages', 'services', 'tooling'])
      : git(['ls-files', 'apps', 'packages', 'services', 'tooling'])
  )
    .split('\n')
    .filter(Boolean);
  const read = at
    ? blobs(
        git,
        at,
        all.filter((f) => GRAPH_FILE.test(f) && !isTest(f)),
      )
    : (f) => readFileSync(join(root, f), 'utf8');
  const targets = all.filter((f) => f.startsWith(CUSTOMER_DIR) && !isTest(f));
  const byKey = new Map();
  for (const t of targets) for (const k of moduleKeys(t)) byKey.set(k, [...(byKey.get(k) ?? []), t]);
  const importers = new Map(targets.map((t) => [t, new Set()]));
  const loads = new Map();
  const computed = [];
  for (const f of all) {
    if (!GRAPH_FILE.test(f) || isTest(f)) continue;
    let text;
    try {
      text = read(f);
    } catch {
      continue;
    }
    if (typeof text !== 'string') continue;
    const node = nodeRoot(f) ? nodeTargets(text, f) : { targets: importTargets(text, f), any: false };
    const to = new Set(node.targets.flatMap((p) => byKey.get(p) ?? []));
    if (node.any || (nodeRoot(f) && node.targets.some((p) => `${p}/`.startsWith(CUSTOMER_DIR) && !byKey.has(p))))
      for (const t of targets) to.add(t);
    if (f.startsWith(CUSTOMER_DIR) && COMPUTED_LOAD.test(text)) {
      computed.push(f);
      for (const t of targets) to.add(t);
    }
    to.delete(f);
    loads.set(f, to);
    for (const t of to) importers.get(t).add(f);
  }
  const queue = [...loads.keys()].filter(nodeRoot);
  const built = new Set();
  while (queue.length)
    for (const t of loads.get(queue.shift()) ?? []) {
      if (built.has(t)) continue;
      built.add(t);
      queue.push(t);
    }
  const registry = targets.includes(SCREENS) ? read(SCREENS) : '';
  return {
    screens: lazyScreens(registry, byKey, read),
    importers: Object.fromEntries([...importers].sort(([a], [b]) => (a < b ? -1 : 1)).map(([t, s]) => [t, [...s].sort()])),
    built: [...built].sort(),
    computed: computed.sort(),
  };
}

export async function subscribesVia(path, read, cap = 400) {
  const svc = /^(services\/svc-[a-z0-9-]+)\//.exec(String(path))?.[1];
  const texts = new Map();
  const get = async (p) => {
    if (!texts.has(p)) {
      if (texts.size >= cap) throw new Error('too many files');
      const t = await read(p);
      texts.set(p, typeof t === 'string' ? t : null);
    }
    return texts.get(p);
  };
  const done = new Set();
  const queue = [String(path)];
  try {
    while (queue.length) {
      const p = queue.shift();
      if (done.has(p)) continue;
      done.add(p);
      const t = await get(p);
      if (t === null) continue;
      if (SUBSCRIBES.test(t)) return true;
      if (!svc) continue;
      for (const m of t.matchAll(/(?:\bfrom|\bimport)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g)) {
        const to = posix.normalize(posix.join(posix.dirname(p), m[1]));
        if (!to.startsWith(`${svc}/`)) continue;
        const stem = to.replace(/\.[cm]?jsx?$/, '');
        const tries = /\.[cm]?[jt]sx?$/.test(to)
          ? [`${stem}.ts`, `${stem}.tsx`, `${stem}.mts`, to]
          : [`${to}.ts`, `${to}.tsx`, `${to}/index.ts`, `${to}.js`];
        for (const c of tries)
          if ((await get(c)) !== null) {
            queue.push(c);
            break;
          }
      }
    }
  } catch {
    return true;
  }
  return false;
}

export function subscribers(root = ROOT) {
  const files = execFileSync('git', ['ls-files', 'services'], { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
    .split('\n')
    .filter((f) => /\/src\/.*\.[cm]?[jt]sx?$/.test(f) && !/\.(test|spec)\./.test(f));
  const out = new Set();
  for (const f of files) if (SUBSCRIBES.test(readFileSync(join(root, f), 'utf8'))) out.add(f.split('/').slice(0, 2).join('/'));
  return [...out].sort();
}

export function buildMap({
  runs,
  services,
  consumers,
  dependents = {},
  harness,
  subscribers: subs,
  money,
  importers = null,
  built = [],
  computed = [],
  screens = [],
  graph = null,
  baseline = null,
  minRuns = MIN_RUNS,
}) {
  const unbuilt = unbuiltSteps(baseline);
  const whole = [];
  const skipped = [];
  for (const r of runs) {
    const ran = reportFiles(r.report);
    const records = reportRecords(r.report);
    const lost = [...r.files].filter((f) => !ran.has(f));
    if (!records.length) skipped.push(`${r.id}: no journey-reach records (before the recorder)`);
    else if (lost.length) skipped.push(`${r.id}: its report lacks ${lost.length} journey file(s) at its head (a lost shard)`);
    else whole.push({ ...r, ran, records, tests: reportTests(r.report) });
    if (whole.length === minRuns) break;
  }
  const base = { v: MAP_VERSION, runs: whole.map(({ id, head, created }) => ({ id, head, created })), skipped };
  const busLogged = whole.length > 0 && whole.every((r) => r.records.every((x) => x.bus === true));
  if (whole.length < Math.max(minRuns, 1))
    return {
      ...base,
      mode: 'full',
      why: `built from ${whole.length} whole main run(s) holding records; it needs ${minRuns}, so every product change runs the full suite`,
    };
  if (graph) ({ importers, built, computed, screens = [] } = graph(whole[0].head));
  const journeys = [...whole[0].files].sort();
  const reach = whole.map((r) => runReach(r.records, services));
  const full = {};
  const index = new Map(journeys.map((f, i) => [f, i]));
  const services_ = {};
  const packages = {};
  const customer = {};
  const serviceFiles = {};
  const apps = {};
  for (const f of journeys) {
    let why = null;
    let clean = 0;
    const union = { services: new Set(), packages: new Set(), customer: new Set(), code: new Set(), apps: new Set() };
    const counts = speaksFor(whole, f, unbuilt);
    whole.forEach((r, i) => {
      if (why || !r.files.has(f)) return;
      const x = reach[i][f];
      if (!x) why = `run ${r.id} holds no record of it`;
      else if (x.full) why = `run ${r.id}: ${x.full}`;
      else if (!counts[i]) return;
      else {
        clean += 1;
        for (const k of Object.keys(union)) for (const v of x[k] ?? []) union[k].add(v);
      }
    });
    if (!why && !clean)
      why =
        "no run the map is built from speaks for it: in each, a spec held no test, or a test didn't pass that is not an unbuilt step of main's baseline (or skipped after one) or a test with no step title, red in every run, all of which hold the file";
    if (why) {
      full[f] = why;
      continue;
    }
    const i = index.get(f);
    for (const d of union.services) (services_[d] ??= []).push(i);
    for (const d of union.packages) (packages[d] ??= []).push(i);
    for (const d of union.customer) (customer[d] ??= []).push(i);
    for (const d of union.code) (serviceFiles[d] ??= []).push(i);
    for (const d of union.apps) (apps[d] ??= []).push(i);
  }
  const sorted = (o) =>
    Object.fromEntries(
      Object.keys(o)
        .sort()
        .map((k) => [k, o[k]]),
    );
  return {
    ...base,
    mode: 'reach',
    journeys,
    full: sorted(full),
    services: sorted(services_),
    packages: sorted(packages),
    customer: sorted(customer),
    ...(Object.keys(serviceFiles).length ? { serviceFiles: sorted(serviceFiles) } : {}),
    ...(Object.keys(apps).length ? { apps: sorted(apps) } : {}),
    consumers: sorted(consumers),
    dependents: sorted(dependents),
    harness: [...harness].sort(),
    subscribers: [...subs].sort(),
    money: [...new Set([...(money ?? []), ...MONEY_SERVICES])].sort(),
    ...(busLogged ? { busLogged: true } : {}),
    ...(whole[0].night?.length ? { night: [...whole[0].night].sort() } : {}),
    ...(importers
      ? {
          importers: sorted(Object.fromEntries(Object.entries(importers).filter(([f]) => !Object.hasOwn(customer, f)))),
          built: [...built].sort(),
          computed: [...computed].sort(),
          screens: screens.filter((f) => !Object.hasOwn(customer, f)).sort(),
        }
      : {}),
  };
}

export function loadMap(file = MAP_FILE) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

export function runsBehind(map, runs, repo = REPO) {
  const newest = map?.runs?.[0];
  const at = Date.parse(newest?.created ?? '');
  if (!Number.isFinite(at) || !Array.isArray(runs)) return null;
  if (!runs.some((r) => Date.parse(r?.created_at) <= at)) return null;
  return runs.filter(
    (r) =>
      isMainRun(r, repo) &&
      r.status === 'completed' &&
      !['cancelled', 'skipped'].includes(r.conclusion) &&
      Date.parse(r.created_at) > at &&
      r.id !== newest.id,
  ).length;
}

export const MAP_WORKFLOW = 'journey-reach-map.yml';
export const MAP_ARTIFACT = 'journey-reach-map';
export const MAP_STARTER = 'github-actions[bot]';

export function mapBuilds(runs, { before = Infinity, repo = REPO } = {}) {
  return (runs ?? [])
    .filter(
      (r) =>
        r?.status === 'completed' &&
        r?.conclusion === 'success' &&
        r?.head_branch === 'main' &&
        r?.head_repository?.full_name === repo &&
        (r?.event === 'workflow_run' || (r?.event === 'workflow_dispatch' && r?.actor?.login === MAP_STARTER)) &&
        String(r?.path ?? '').endsWith(`/${MAP_WORKFLOW}`) &&
        Date.parse(r?.created_at) <= before,
    )
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}

export const mapBuild = (runs, opts) => mapBuilds(runs, opts)[0] ?? null;

export async function onMain(sha, { get, repo = REPO }) {
  if (!/^[0-9a-f]{40}$/i.test(String(sha ?? ''))) return false;
  const status = (await get(`/repos/${repo}/compare/${sha}...refs/heads/main?per_page=1`))?.status;
  return status === 'identical' || status === 'ahead';
}

const usable = (m) =>
  m?.v === MAP_VERSION &&
  m?.mode === 'reach' &&
  Array.isArray(m?.runs) &&
  m.runs.length >= MIN_RUNS &&
  Number.isFinite(Date.parse(m.runs[0]?.created)) &&
  Array.isArray(m?.journeys) &&
  m.journeys.length > 0;

export function newerMap(built, committed) {
  if (!usable(built)) return committed;
  if (!usable(committed)) return built;
  return Date.parse(built.runs[0].created) > Date.parse(committed.runs[0].created) ? built : committed;
}

export async function builtMap({ get, raw, before = Date.now(), repo = REPO }) {
  try {
    const runs = (await get(`/repos/${repo}/actions/workflows/${MAP_WORKFLOW}/runs?branch=main&status=success&per_page=100`))
      ?.workflow_runs;
    let run = null;
    for (const r of mapBuilds(runs, { before, repo })) {
      if (r.event === 'workflow_run' || (await onMain(r.head_sha, { get, repo }))) {
        run = r;
        break;
      }
    }
    if (!run) return null;
    const art = ((await get(`/repos/${repo}/actions/runs/${run.id}/artifacts?name=${MAP_ARTIFACT}`))?.artifacts ?? []).find(
      (a) => a?.name === MAP_ARTIFACT && !a?.expired,
    );
    if (!art) return null;
    const dir = mkdtempSync(join(tmpdir(), 'reach-map-'));
    try {
      const zip = join(dir, 'a.zip');
      writeFileSync(zip, await raw(`/repos/${repo}/actions/artifacts/${art.id}/zip`));
      return JSON.parse(execFileSync('unzip', ['-p', zip, 'journey-reach-map.json'], { encoding: 'utf8', maxBuffer: 64 * 2 ** 20 }));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  } catch {
    return null;
  }
}

export function mapProblem(map, behind, mode = REACH_MAP_MODE) {
  if (mode !== 'reach') return `the touched-journeys map is switched off (REACH_MAP_MODE is '${mode}')`;
  if (!map) return 'the touched-journeys map is missing or unreadable';
  if (map.v !== MAP_VERSION) return `the touched-journeys map is version ${map.v}, not ${MAP_VERSION}`;
  if (map.mode !== 'reach') return `the touched-journeys map is full (${map.why ?? 'no reason given'})`;
  if (!Array.isArray(map.runs) || map.runs.length < MIN_RUNS) return `the touched-journeys map holds fewer than ${MIN_RUNS} runs`;
  if (!Array.isArray(map.journeys) || !map.journeys.length) return 'the touched-journeys map lists no journeys';
  if (behind === null || behind === undefined || !Number.isFinite(behind))
    return "how many main runs came after the touched-journeys map's newest run couldn't be read";
  if (behind > STALE_RUNS)
    return `the touched-journeys map is stale: ${behind} finished main runs came after its newest run (more than ${STALE_RUNS})`;
  return null;
}

function loadersReach(map, path, head) {
  const why = 'no journey was recorded running this customer source file';
  if (!map.importers || typeof map.importers !== 'object') return { full: why };
  const { texts, based, dirs } = head ?? {};
  if (!(texts instanceof Map) || !(based instanceof Set) || !(dirs instanceof Map))
    return { full: `${why}, and the files that load it at the head couldn't be read` };
  const known = (f) => Object.hasOwn(map.customer ?? {}, f) || Object.hasOwn(map.importers, f);
  const inNode = new Set([...(map.harness ?? []), ...(map.built ?? [])].flatMap((h) => moduleKeys(h)));
  const nodeRuns = (g) => inNode.has(g) || (map.harness ?? []).some((h) => g.startsWith(`${h}/`)) || nodeRoot(g);
  for (const [g, t] of texts) {
    if (typeof t !== 'string' || !nodeRuns(g)) continue;
    const node = nodeTargets(t, g);
    if (node.any) return { full: `${why}, and ${g}, which runs in Node, builds a path it may load a customer file by` };
    const to = node.targets.find((x) => x.startsWith(CUSTOMER_DIR) && !inNode.has(x));
    if (to) return { full: `${why}, and ${g}, which runs in Node, loads ${to}, which the map doesn't hold as run there` };
  }
  const stem = (n) => (RESOLVED.includes(posix.extname(n)) ? n.slice(0, -posix.extname(n).length) : null);
  const out = new Set();
  const seen = new Set();
  const queue = [path];
  while (queue.length) {
    const f = queue.shift();
    if (seen.has(f)) continue;
    seen.add(f);
    if (map.built?.includes(f)) return { full: `${why}, and Node code (the journey harness or the app's build) runs ${f}` };
    if (map.harness?.includes(f)) return { full: `${why}, and the journey harness imports ${f}` };
    const keys = new Set(moduleKeys(f));
    if (!known(f)) {
      if (!texts.has(f) || based.has(f)) return { full: `${f} is newer than the map, so the files on main that load it are unknown` };
      const s = stem(posix.basename(f));
      const dir = dirs.get(posix.dirname(f));
      if (s !== null) {
        if (!(dir instanceof Set)) return { full: `${why}, and ${posix.dirname(f)} couldn't be listed at the head` };
        const twin = [...dir].find((n) => n !== posix.basename(f) && (n === s || stem(n) === s));
        const up = s === 'index' ? dirs.get(posix.dirname(posix.dirname(f))) : null;
        if (s === 'index' && !(up instanceof Set)) return { full: `${why}, and the folder above ${f} couldn't be listed at the head` };
        const upTwin = up ? [...up].find((n) => stem(n) === posix.basename(posix.dirname(f))) : null;
        if (twin || upTwin)
          return { full: `${f} is new and shares its import name with ${twin ?? upTwin}, so an unchanged import may now load it` };
      }
    }
    const from = new Set(map.importers[f] ?? []);
    for (const g of map.computed ?? []) if (g !== f) from.add(g);
    for (const [g, t] of texts) {
      if (typeof t !== 'string' || g === f) continue;
      if (importTargets(t, g).some((p) => keys.has(p)) || (g.startsWith(CUSTOMER_DIR) && COMPUTED_LOAD.test(t))) from.add(g);
    }
    const loaders = [...from].filter((g) => !isTest(g));
    if (!loaders.length) return { full: `${why}, and nothing but tests loads ${f} (an entry, or a file outside the app)` };
    for (const g of loaders) {
      if (g === SCREENS && map.screens?.includes(f) && !mayOpen(f, head)) continue;
      if (!g.startsWith(CUSTOMER_DIR) || /\.html?$/.test(g)) return { full: `${why}, and ${g} loads ${f}, which no record covers` };
      if (map.built?.includes(g))
        return { full: `${why}, and Node code (the journey harness or the app's build) runs ${g}, which loads it` };
      if (map.harness?.includes(g)) return { full: `${why}, and the journey harness runs ${g}, which loads it` };
      const js = map.customer?.[g];
      if (js?.length) for (const j of js) out.add(j);
      else queue.push(g);
    }
  }
  return out.size ? { journeys: [...out].sort((a, b) => a - b) } : { full: why };
}

export function pathReach(map, path, subscribesHere = false, head = null) {
  const p = String(path);
  const pkgOf = /^(packages\/[a-z0-9-]+)\//.exec(p)?.[1];
  if (map.harness?.includes(p) || (pkgOf && map.harness?.includes(pkgOf))) return { full: 'the journey harness imports it' };
  const svc = /^(services\/svc-[a-z0-9-]+)\//.exec(p)?.[1];
  if (svc) {
    if (subscribesHere)
      return {
        full: 'it subscribes to bus events, itself or through a file it imports, and a new subscription runs where no record shows',
      };
    if (map.subscribers?.includes(svc) && map.busLogged !== true)
      return { full: `${svc} subscribes to bus events, and a handler that logs nothing is recorded nowhere` };
    const js = map.services?.[svc];
    return js?.length ? { journeys: js } : { full: `no journey was recorded reaching ${svc}` };
  }
  if (p.startsWith('apps/customer/src/')) {
    const js = map.customer?.[p];
    return js?.length ? { journeys: js } : loadersReach(map, p, head);
  }
  const pkg = /^(packages\/[a-z0-9-]+)\//.exec(p)?.[1];
  if (pkg) {
    const cons = map.consumers?.[pkg];
    if (!cons) return { full: `the map doesn't know ${pkg}` };
    const unrecorded = cons.filter((d) => d !== 'apps/customer' && !SERVICE_DIR.test(d) && !map.apps?.[d]?.length);
    if (unrecorded.length) return { full: `${unrecorded.join(', ')} depend(s) on ${pkg}, and no record covers them` };
    const out = new Set(map.packages?.[pkg] ?? []);
    if (cons.includes('apps/customer') && !map.packages?.[pkg])
      return { full: `the customer app depends on ${pkg}, and no record shows where its built code runs` };
    for (const d of cons) {
      if (map.subscribers?.includes(d) && map.busLogged !== true) return { full: `${d} depends on ${pkg} and subscribes to bus events` };
      for (const j of map.services?.[d] ?? []) out.add(j);
      for (const j of map.apps?.[d] ?? []) out.add(j);
    }
    return out.size ? { journeys: [...out] } : { full: `no journey was recorded reaching ${pkg}` };
  }
  if (p.startsWith(`${ADMIN_APP}/`)) {
    const js = map.apps?.[ADMIN_APP];
    return js?.length ? { journeys: js } : { full: 'the admin app, which no record covers' };
  }
  return { full: 'a product path the map does not cover' };
}

export function fileReach(map, path) {
  const p = String(path);
  const own = CUSTOMER_SRC.test(p) ? map?.customer?.[p] : SERVICE_SOURCE.test(p) ? map?.serviceFiles?.[p] : null;
  return Array.isArray(own) ? own : [];
}

export function alwaysRun(map, atHead) {
  const known = new Set(map?.journeys ?? []);
  return [...Object.keys(map?.full ?? {}).filter((f) => atHead.has(f)), ...[...atHead].filter((f) => !known.has(f))];
}

export function reachSelect({ map, paths, behind, atHead, subscribes = () => false, head = null, mode = REACH_MAP_MODE }) {
  const problem = mapProblem(map, behind, mode);
  if (problem) return { mode: 'full', why: problem };
  if (!(atHead instanceof Set)) return { mode: 'full', why: "the journey files at the head couldn't be listed" };
  const picked = new Set();
  const because = [];
  for (const p of paths) {
    let r;
    try {
      r = pathReach(map, p, subscribes(p), head);
    } catch (e) {
      r = { full: `its reach couldn't be worked out (${e.message})` };
    }
    if (r.full) return { mode: 'full', why: `${p}: ${r.full}` };
    for (const i of r.journeys) picked.add(map.journeys[i]);
    because.push(`${p}: ${r.journeys.length} journey file(s) reach it`);
  }
  const always = alwaysRun(map, atHead);
  for (const f of always) picked.add(f);
  const files = [...picked].filter((f) => atHead.has(f)).sort();
  if (files.length >= atHead.size) return { mode: 'full', why: 'the recorded reach of what it changes holds every journey' };
  if (always.length) because.push(`${always.length} journey file(s) the map can't speak for run with every change`);
  return { mode: 'files', files, because };
}

const gh = (args) => runGh(args);

export const filesAt = (sha, root = ROOT) =>
  new Set(
    execFileSync('git', ['ls-tree', '--name-only', `${sha}:${REAL_APP}`], { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
      .split('\n')
      .filter((f) => JOURNEY_FILE.test(f)),
  );

export function candidates(list, { ids, until, repo = REPO } = {}) {
  const at = until ? Date.parse(until.created_at) : Infinity;
  return (list ?? [])
    .filter((r) => isMainRun(r, repo) && r.status === 'completed' && !['cancelled', 'skipped'].includes(r.conclusion))
    .filter((r) => !ids || ids.includes(String(r.id)))
    .filter((r) => Date.parse(r.created_at) <= at)
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}

function mainCandidates(ids, until) {
  let upTo = null;
  let window = '';
  if (until) {
    upTo = JSON.parse(gh(['api', `repos/${REPO}/actions/runs/${Number(until)}`]));
    if (!String(upTo.path ?? '').endsWith(`/${JOURNEYS_FILE}`) || !candidates([upTo], { repo: REPO }).length)
      throw new Error(`run ${until} is not one of main's finished full ${JOURNEYS_FILE} runs`);
    window = `&created=${encodeURIComponent(`<=${upTo.created_at}`)}`;
  }
  const list = JSON.parse(
    gh(['api', `repos/${REPO}/actions/workflows/${JOURNEYS_FILE}/runs?branch=main&status=completed&per_page=60${window}`]),
  );
  return candidates(list.workflow_runs, { ids, until: upTo });
}

function downloadReport(id) {
  const dir = mkdtempSync(join(tmpdir(), 'reach-map-'));
  try {
    gh(['run', 'download', String(id), '-R', REPO, '-n', 'real-app-journeys', '-D', dir]);
    const night = join(dir, 'night.json');
    return {
      report: JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8')),
      night: existsSync(night) ? Object.keys(JSON.parse(readFileSync(night, 'utf8')).files) : [],
    };
  } catch {
    return null;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const WORKSPACE_KEYS = new Set(['consumers', 'dependents', 'harness', 'subscribers', 'money']);

export const mapText = (map) => `${JSON.stringify(map)}\n`;

export function workspaceInputs(root = ROOT) {
  const ws = workspace(root);
  return {
    services: new Set(ws.dirs.filter((d) => SERVICE_DIR.test(d))),
    consumers: consumersOf(ws),
    dependents: dependentPackages(ws),
    harness: harnessImports(root, ws),
    subscribers: subscribers(root),
    money: [...moneyCodeDirs(manifestsAt(root))],
  };
}

function buildFromMain({ ids, until, root = ROOT } = {}) {
  const inputs = workspaceInputs(root);
  const runs = [];
  let whole = 0;
  for (const r of mainCandidates(ids, until)) {
    let files;
    try {
      execFileSync('git', ['cat-file', '-e', `${r.head_sha}^{commit}`], { cwd: ROOT, stdio: 'ignore' });
      files = filesAt(r.head_sha);
    } catch {
      console.error(`run ${r.id}: its head ${r.head_sha} isn't fetched here; passed over`);
      continue;
    }
    const { report, night } = downloadReport(r.id) ?? {};
    if (!report) {
      console.error(`run ${r.id}: its report couldn't be downloaded; passed over`);
      continue;
    }
    runs.push({ id: r.id, head: r.head_sha, created: r.created_at, report, files, night });
    const records = reportRecords(report).length;
    if (records === 0) break;
    const ran = reportFiles(report);
    if ([...files].every((f) => ran.has(f)) && ++whole === MIN_RUNS) break;
  }
  return buildMap({
    runs,
    ...inputs,
    graph: (sha) => customerImporters(ROOT, sha),
    baseline: rootInputs(ROOT).baseline,
  });
}

export function verifyMap(text, rebuild) {
  let map;
  try {
    map = JSON.parse(text);
  } catch {
    return { ok: false, why: 'the map is not JSON' };
  }
  const until = map?.runs?.[0]?.id;
  if (!Number.isInteger(until)) return { ok: false, why: 'the map names no run, so it cannot be rebuilt' };
  let built;
  try {
    built = rebuild(until);
  } catch (e) {
    return { ok: false, why: `the map couldn't be rebuilt (${String(e?.message ?? e).split('\n')[0]})` };
  }
  if (built === text) return { ok: true };
  let other = null;
  try {
    other = JSON.parse(built);
  } catch {}
  const keys = other
    ? [...new Set([...Object.keys(map), ...Object.keys(other)])].filter((k) => JSON.stringify(map[k]) !== JSON.stringify(other[k]))
    : [];
  const named = keys.filter((k) => Object.hasOwn(other ?? {}, k));
  const extra = keys.length - named.length;
  const list = [...named, ...(extra ? [`${extra} key(s) main's builder never writes`] : [])].join(', ');
  return {
    ok: false,
    why: keys.length
      ? `the map differs from the one built from main's runs up to run ${until} in: ${list}${
          keys.every((k) => WORKSPACE_KEYS.has(k)) ? " (only what main's code holds: main moved since it was built, so rebuild it)" : ''
        }`
      : `the map is not byte for byte the one built from main's runs up to run ${until} (its layout differs)`,
  };
}

function main() {
  const [cmd, ...args] = process.argv.slice(2);
  const opt = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
  if (cmd === 'show') {
    const map = loadMap(opt('--map') ?? MAP_FILE);
    if (!map) return console.log('no map');
    console.log(`mode ${map.mode}${map.why ? ` (${map.why})` : ''}; runs ${(map.runs ?? []).map((r) => r.id).join(', ') || 'none'}`);
    if (map.mode === 'reach')
      console.log(
        `${map.journeys.length} journeys, ${Object.keys(map.full).length} full; ${Object.keys(map.services).length} services, ${Object.keys(map.packages).length} packages, ${Object.keys(map.customer).length} customer files`,
      );
    for (const s of map.skipped ?? []) console.log(`  passed over: ${s}`);
    return;
  }
  if (cmd === 'verify') {
    const file = opt('--map') ?? MAP_FILE;
    const root = opt('--workspace') ? resolve(opt('--workspace')) : ROOT;
    const r = verifyMap(readFileSync(file, 'utf8'), (until) => mapText(buildFromMain({ until, root })));
    console.log(r.ok ? `ok: ${file} is the map main's builder builds from the runs it names` : `FAIL: ${r.why}`);
    if (!r.ok) process.exitCode = 1;
    return;
  }
  if (cmd !== 'build') {
    console.error(
      'usage: journey-reach-map.mjs build [--runs <id,id,id>] [--until <run id>] [--out <file>] | verify [--map <file>] [--workspace <checkout>] | show [--map <file>]',
    );
    process.exit(2);
  }
  const map = buildFromMain({ ids: opt('--runs')?.split(',').filter(Boolean), until: opt('--until') });
  writeFileSync(opt('--out') ?? MAP_FILE, mapText(map));
  console.log(
    map.mode === 'reach' ? `map built from runs ${map.runs.map((r) => r.id).join(', ')}` : `refused: ${map.why}; the map written is full`,
  );
  for (const s of map.skipped) console.log(`  passed over: ${s}`);
  if (map.mode !== 'reach') process.exitCode = 3;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) main();
