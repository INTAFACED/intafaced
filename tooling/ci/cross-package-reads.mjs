#!/usr/bin/env node
import { readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, relative, sep, dirname, resolve, posix } from 'node:path';
import { execFileSync } from 'node:child_process';
import { isEntry } from '../scripts/is-entry.mjs';

const ROOT = process.cwd();
const WORKSPACE_GLOBS = ['apps', 'services', 'packages'];
const SKIP_DIRS = new Set(['node_modules', 'dist', '.next', '.turbo', 'coverage', 'build', 'target', '.git']);
export const EDGES_FILE = 'tooling/ci/test-read-edges.json';
const TEST_FILE = /\.(?:test|spec)\.(?:[cm]?[jt]sx?)$/;

/** @returns {Map<string, {dir:string, name:string, deps:Set<string>, scripts:Record<string,string>}>} keyed by dir (posix, repo-relative) */
export function loadPackages(root = ROOT) {
  const out = new Map();
  for (const group of WORKSPACE_GLOBS) {
    const base = join(root, group);
    if (!existsSync(base)) continue;
    for (const d of readdirSync(base)) {
      const pj = join(base, d, 'package.json');
      if (!existsSync(pj)) continue;
      const json = JSON.parse(readFileSync(pj, 'utf8'));
      const deps = new Set();
      for (const k of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
        for (const n of Object.keys(json[k] ?? {})) deps.add(n);
      }
      out.set(`${group}/${d}`, { dir: `${group}/${d}`, name: json.name, deps, scripts: json.scripts ?? {} });
    }
  }
  return out;
}

function* walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (TEST_FILE.test(e.name)) yield p;
  }
}

export function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');
}

export function referencedDirs(text, fileDir, own, dirs) {
  const hit = new Set();
  for (const m of text.matchAll(/\b(apps|services|packages)\/([A-Za-z0-9._-]+)(?=[/'"`\s)\]]|$)/g)) {
    const d = `${m[1]}/${m[2]}`;
    if (dirs.has(d)) hit.add(d);
  }
  for (const m of text.matchAll(/['"`](apps|services|packages)['"`]\s*,\s*['"`]([A-Za-z0-9._-]+)['"`]/g)) {
    const d = `${m[1]}/${m[2]}`;
    if (dirs.has(d)) hit.add(d);
  }
  for (const m of text.matchAll(/['"`]((?:\.\.\/)+)([A-Za-z0-9._-]+)(?:\/([A-Za-z0-9._-]+))?/g)) {
    const up = resolve(ROOT, fileDir, m[1]);
    const rel = relative(ROOT, up).split(sep).join('/');
    for (const cand of [`${rel}/${m[2]}`.replace(/^\//, ''), rel && m[3] ? `${rel}/${m[2]}/${m[3]}` : null]) {
      if (cand && dirs.has(cand)) hit.add(cand);
    }
    if (['apps', 'services', 'packages'].includes(rel.split('/')[0]) && rel.split('/').length === 1) {
      const d = `${rel}/${m[2]}`;
      if (dirs.has(d)) hit.add(d);
    }
  }
  hit.delete(own);
  return hit;
}

export function loadEdges(root = ROOT) {
  const path = join(root, EDGES_FILE);
  return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')).edges ?? {}) : {};
}

export function scan(root = ROOT, { ignoreDeclared = false } = {}) {
  const pkgs = loadPackages(root);
  const dirs = new Set(pkgs.keys());
  const edges = loadEdges(root);
  const problems = [];
  for (const [reader, reads] of Object.entries(edges)) {
    for (const d of [reader, ...reads]) {
      if (!dirs.has(d)) problems.push({ file: EDGES_FILE, owner: reader, reads: d, dir: d, stale: true });
    }
  }
  let files = 0;
  for (const pkg of pkgs.values()) {
    const base = join(root, pkg.dir);
    for (const file of walk(base)) {
      files++;
      const rel = relative(root, file).split(sep).join('/');
      const text = stripComments(readFileSync(file, 'utf8'));
      for (const d of referencedDirs(text, dirname(rel), pkg.dir, dirs)) {
        const other = pkgs.get(d);
        if (pkg.deps.has(other.name) || (!ignoreDeclared && (edges[pkg.dir] ?? []).includes(d))) continue;
        problems.push({ file: rel, owner: pkg.name, reads: other.name, dir: d });
      }
    }
  }
  return { problems, files, packages: pkgs.size };
}

export function detectedEdges(root = ROOT) {
  const out = {};
  for (const p of scan(root, { ignoreDeclared: true }).problems) {
    if (p.stale) continue;
    const reader = p.file.split('/').slice(0, 2).join('/');
    if (!(out[reader] ??= []).includes(p.dir)) out[reader].push(p.dir);
  }
  return out;
}

const COMMENT_LINE = /^\s*(?:\/\/|\/?\*|#)/;

/**
 * Whether a text of ours (at `at`) can mean this file. When unsure it says yes: a test too many costs a minute, one too few a fault.
 * No is only what surely means something else: a name in a comment or inside a longer one (`index.js` in `index.json`), one behind the
 * name of another folder, and a relative one that leads to a file that is there (`isThere`). `bare`: a name without any folder counts too.
 */
export function namesFile(text, file, at, isThere, bare = true) {
  const [name, folder] = file.split('/').reverse();
  for (let i = text.indexOf(name); i >= 0; i = text.indexOf(name, i + 1)) {
    if (/[\w-]/.test(text[i + name.length] ?? '') || /[\w.-]/.test(text[i - 1] ?? '')) continue;
    if (COMMENT_LINE.test(text.slice(text.lastIndexOf('\n', i) + 1, i))) continue;
    let start = i;
    while (/[\w.@/-]/.test(text[start - 1] ?? '')) start -= 1;
    // What a shell variable stands for nobody knows here.
    const dir = text[start - 1] === '$' ? text.slice(start, i).replace(/^\w+/, '') : text.slice(start, i);
    if (!bare && !dir) continue;
    // A path from the root is one inside a container, where our folders have other names.
    if (dir.startsWith('/') && /['"`\s]/.test(text[start - 1] ?? '')) return true;
    const last = dir.split('/').filter(Boolean).at(-1) ?? '..';
    if (/^\.\.?\//.test(dir)) {
      const target = posix.join(posix.dirname(at), dir, name);
      if (target === file) return true;
      if (isThere(target)) continue;
    }
    if (/^\.+$/.test(last) || last === folder) return true;
  }
  return false;
}

/** Of a checkout, also a sparse one. TypeScript is imported by the name it is compiled to. */
export function thereIn(root = ROOT) {
  const files = new Set(execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 }).split('\n'));
  return (path) => [path, path.replace(/js$/, 'ts'), path.replace(/js$/, 'tsx')].some((p) => files.has(p));
}

export function pathReadEdges(paths, root = ROOT, isThere = thereIn(root)) {
  const out = {};
  for (const pkg of loadPackages(root).values()) {
    for (const file of walk(join(root, pkg.dir))) {
      const text = stripComments(readFileSync(file, 'utf8'));
      const at = relative(root, file).split(sep).join('/');
      for (const path of paths) if (namesFile(text, path, at, isThere) && !(out[pkg.dir] ??= []).includes(path)) out[pkg.dir].push(path);
    }
  }
  return out;
}

export function allEdges(root = ROOT) {
  const out = {};
  for (const src of [loadEdges(root), detectedEdges(root)])
    for (const [reader, reads] of Object.entries(src)) out[reader] = [...new Set([...(out[reader] ?? []), ...reads])];
  return out;
}

export const TURBO_FILE = 'turbo.json';
export const CACHED_TASKS = ['typecheck', 'build'];
export const IGNORED_SEGMENTS = ['node_modules', 'dist', '.next', '.turbo', 'coverage'];
const IGNORED_INPUTS = [`!$TURBO_ROOT$/**/{${IGNORED_SEGMENTS.join(',')}}/**`, '!$TURBO_ROOT$/**/*.tsbuildinfo'];
const REL_PATH = /(?:\.\.\/)+[A-Za-z0-9._@/-]*/g;

function looseJson(text) {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j;
    } else if (c === '/' && text[i + 1] === '/') i = text.indexOf('\n', i) === -1 ? text.length : text.indexOf('\n', i) - 1;
    else if (c === '/' && text[i + 1] === '*') i = text.indexOf('*/', i + 2) === -1 ? text.length : text.indexOf('*/', i + 2) + 1;
    else out += c;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'));
}

function globRegex(glob) {
  const g = glob.replace(/^\.\//, '').replace(/\/$/, '');
  let re = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*' && g[i + 1] === '*') {
      re += g[i + 2] === '/' ? '(?:.*/)?' : '.*';
      i += g[i + 2] === '/' ? 2 : 1;
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}(?:/.*)?$`);
}

export function buildCompilesTests(root, pkg) {
  const tsconfig = join(root, pkg.dir, 'tsconfig.json');
  if (!existsSync(tsconfig)) return true;
  const exclude = (looseJson(readFileSync(tsconfig, 'utf8')).exclude ?? []).map(globRegex);
  for (const file of walk(join(root, pkg.dir))) {
    const rel = relative(join(root, pkg.dir), file).split(sep).join('/');
    if (!exclude.some((re) => re.test(rel))) return true;
  }
  return false;
}

export function scriptReads(root, pkg, dirs, globalDeps = []) {
  const reads = Object.fromEntries(CACHED_TASKS.map((t) => [t, new Set()]));
  const unhashed = [];
  const tsconfigs = readdirSync(join(root, pkg.dir))
    .filter((f) => /^tsconfig.*\.json$/.test(f))
    .map((f) => readFileSync(join(root, pkg.dir, f), 'utf8'))
    .join('\n');
  for (const task of CACHED_TASKS) {
    if (!pkg.scripts[task]) continue;
    for (const m of `${pkg.scripts[task]}\n${tsconfigs}`.matchAll(REL_PATH)) {
      const target = posix.normalize(`${pkg.dir}/${m[0]}`).replace(/\/$/, '');
      if (target === '.' || target.startsWith('..') || WORKSPACE_GLOBS.includes(target)) continue;
      const dir = [...dirs].find((d) => target === d || target.startsWith(`${d}/`));
      if (dir) {
        if (dir !== pkg.dir) reads[task].add(dir);
      } else if (!globalDeps.includes(target)) unhashed.push({ task, path: target });
    }
  }
  return { reads, unhashed };
}

const CODE_FILE = /\.(?:[cm]?[jt]sx?|json)$/;
const IMPORT_SPEC = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)['"`]((?:\.\.?\/)+[^'"`\s]+)['"`]/g;
const REFERENCE_PATH = /^\s*\/\/\/\s*<reference\s+path\s*=\s*['"]([^'"\s]+)['"]/gm;

function* walkCode(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walkCode(p);
    else if (CODE_FILE.test(e.name)) yield p;
  }
}

function inTsconfig(cfg, rel) {
  const include = (cfg.include ?? (cfg.files ? [] : ['**/*'])).map(globRegex);
  const exclude = (cfg.exclude ?? []).map(globRegex);
  return ((cfg.files ?? []).includes(rel) || include.some((re) => re.test(rel))) && !exclude.some((re) => re.test(rel));
}

export function outsideImports(root, pkg, dirs, globalDeps = []) {
  const out = Object.fromEntries(CACHED_TASKS.map((t) => [t, new Set()]));
  const reads = Object.fromEntries(CACHED_TASKS.map((t) => [t, new Set()]));
  const cfgs = readdirSync(join(root, pkg.dir))
    .filter((f) => /^tsconfig.*\.json$/.test(f))
    .map((f) => ({ f, cfg: looseJson(readFileSync(join(root, pkg.dir, f), 'utf8')) }));
  const workspaceDir = (t) => [...dirs].find((d) => t === d || t.startsWith(`${d}/`));
  const follow = (fromFile, text, into, seen, pkgDirs, fromOutside) => {
    // `./x.mjs?fresh=1` loads the file x.mjs once more, and turbo.json takes a path, not a question.
    const specs = [...stripComments(text).matchAll(IMPORT_SPEC), ...text.matchAll(REFERENCE_PATH)].map((m) => m[1].split('?')[0]);
    for (const spec of specs) {
      const target = posix.normalize(posix.join(posix.dirname(fromFile), spec));
      if (target.startsWith('..') || target.split('/').includes('node_modules')) continue;
      const ws = workspaceDir(target);
      if (ws) {
        if (fromOutside && ws !== pkg.dir) pkgDirs.add(ws);
        continue;
      }
      if (globalDeps.includes(target)) continue;
      const ext = posix.extname(target);
      if (ext && !/^\.[cm]?[jt]sx?$/.test(ext)) {
        into.add(`$TURBO_ROOT$/${target}`);
        continue;
      }
      const stem = ext ? target.slice(0, -ext.length) : target;
      into.add(`$TURBO_ROOT$/${stem}.*`);
      if (!ext) into.add(`$TURBO_ROOT$/${stem}/**`);
      if (seen.has(stem)) continue;
      seen.add(stem);
      const base = join(root, posix.dirname(stem));
      if (!existsSync(base)) continue;
      for (const f of readdirSync(base)) {
        if (!f.startsWith(`${posix.basename(stem)}.`) || !CODE_FILE.test(f)) continue;
        const rel = posix.join(posix.dirname(stem), f);
        follow(rel, readFileSync(join(root, rel), 'utf8'), into, seen, pkgDirs, true);
      }
    }
  };
  for (const file of walkCode(join(root, pkg.dir))) {
    const inPkg = relative(join(root, pkg.dir), file).split(sep).join('/');
    const tasks = cfgs.length
      ? CACHED_TASKS.filter((t) => cfgs.some(({ f, cfg }) => (t === 'typecheck' || f === 'tsconfig.json') && inTsconfig(cfg, inPkg)))
      : CACHED_TASKS;
    if (!tasks.length) continue;
    const found = new Set();
    const back = new Set();
    follow(`${pkg.dir}/${inPkg}`, readFileSync(file, 'utf8'), found, new Set(), back, false);
    for (const t of tasks) {
      for (const i of found) out[t].add(i);
      for (const d of back) reads[t].add(d);
    }
  }
  return { inputs: out, reads };
}

export function turboReadInputs(root = ROOT) {
  const pkgs = loadPackages(root);
  const dirs = new Set(pkgs.keys());
  const byName = new Map([...pkgs.values()].map((p) => [p.name, p.dir]));
  const turbo = JSON.parse(readFileSync(join(root, TURBO_FILE), 'utf8'));
  const closure = (dir) => {
    const seen = new Set();
    const stack = [dir];
    while (stack.length) {
      for (const n of pkgs.get(stack.pop()).deps) {
        const d = byName.get(n);
        if (d && !seen.has(d)) {
          seen.add(d);
          stack.push(d);
        }
      }
    }
    return seen;
  };
  const testReads = allEdges(root);
  const entries = {};
  const unhashed = [];
  for (const pkg of [...pkgs.values()].sort((a, b) => a.name.localeCompare(b.name))) {
    const scripts = scriptReads(root, pkg, dirs, turbo.globalDependencies ?? []);
    const outside = outsideImports(root, pkg, dirs, turbo.globalDependencies ?? []);
    unhashed.push(...scripts.unhashed.map((u) => ({ ...u, owner: pkg.name })));
    for (const task of CACHED_TASKS) {
      if (!pkg.scripts[task]) continue;
      const reads = new Set([...scripts.reads[task], ...outside.reads[task]]);
      if (task === 'typecheck' || buildCompilesTests(root, pkg)) for (const d of testReads[pkg.dir] ?? []) reads.add(d);
      const own = closure(pkg.dir).add(pkg.dir);
      const extra = new Set();
      for (const d of reads) for (const x of [d, ...closure(d)]) if (!own.has(x)) extra.add(x);
      if (!extra.size && !outside.inputs[task].size) continue;
      const { inputs = ['$TURBO_DEFAULT$'], dependsOn = [], ...generic } = turbo.tasks[task];
      const built = [...extra]
        .filter((d) => d.startsWith('packages/') && pkgs.get(d)?.scripts.build)
        .map((d) => `${pkgs.get(d).name}#build`);
      entries[`${pkg.name}#${task}`] = {
        ...generic,
        dependsOn: [...dependsOn, ...built.sort()],
        inputs: [
          ...inputs,
          ...[...extra].sort().map((d) => `$TURBO_ROOT$/${d}/**`),
          ...[...outside.inputs[task]].sort(),
          ...IGNORED_INPUTS,
        ],
      };
    }
  }
  return { entries, unhashed, turbo };
}

const OWNED_KEY = new RegExp(`#(?:${CACHED_TASKS.join('|')})$`);

export function checkTurbo(root = ROOT, { tracked } = {}) {
  const { entries, unhashed, turbo } = turboReadInputs(root);
  const problems = [];
  const have = Object.fromEntries(Object.entries(turbo.tasks).filter(([k]) => OWNED_KEY.test(k)));
  for (const key of new Set([...Object.keys(entries), ...Object.keys(have)])) {
    if (!have[key])
      problems.push(`${key} is missing: its hash leaves out ${entries[key].inputs.filter((i) => i.startsWith('$TURBO_ROOT$')).join(', ')}`);
    else if (!entries[key]) problems.push(`${key} is in turbo.json but reads nothing outside its own dependencies`);
    else if (JSON.stringify(have[key]) !== JSON.stringify(entries[key])) problems.push(`${key} differs from what its reads need`);
  }
  for (const u of unhashed) problems.push(`${u.owner} ${u.task} names ${u.path}, which no package or globalDependencies entry covers`);
  const files = tracked ?? trackedFiles(root);
  const leftOut = files.filter(
    (f) =>
      f.endsWith('.tsbuildinfo') ||
      f
        .split('/')
        .slice(0, -1)
        .some((s) => IGNORED_SEGMENTS.includes(s)),
  );
  for (const f of leftOut) problems.push(`${f} is tracked but the generated inputs leave it out (IGNORED_SEGMENTS)`);
  return { problems, entries, turbo };
}

function trackedFiles(root) {
  return execFileSync('git', ['ls-files', '-z', '--', ...WORKSPACE_GLOBS], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 })
    .split('\0')
    .filter(Boolean);
}

export function writeTurbo(root = ROOT) {
  const { entries, turbo } = turboReadInputs(root);
  const kept = Object.fromEntries(Object.entries(turbo.tasks).filter(([k]) => !OWNED_KEY.test(k)));
  turbo.tasks = { ...kept, ...entries };
  writeFileSync(join(root, TURBO_FILE), `${JSON.stringify(turbo, null, 2)}\n`);
  return Object.keys(entries).length;
}

if (isEntry(import.meta.url)) {
  if (process.argv.includes('--write-turbo')) {
    console.log(`✓ ${TURBO_FILE}: ${writeTurbo()} generated <package>#<task> entries written; run prettier on it`);
    process.exit(0);
  }
  const { problems, files, packages } = scan();
  if (files === 0) {
    console.error(
      '\n✖ cross-package-reads — scope is EMPTY: no test file found in any workspace package. A scan of nothing is not a pass.\n',
    );
    process.exit(1);
  }
  const stale = problems.filter((p) => p.stale);
  const undeclared = problems.filter((p) => !p.stale);
  if (undeclared.length) {
    console.log(
      `ℹ cross-package-reads — ${undeclared.length} read(s) not in ${EDGES_FILE}; the selection adds them itself, no action needed:`,
    );
    for (const p of undeclared) console.log(`  ${p.file} reads ${p.reads} (${p.dir})`);
  }
  if (stale.length) {
    console.error(`\n✖ CROSS-PACKAGE READ SCAN FAILED — ${stale.length} stale edge(s) in ${EDGES_FILE}\n`);
    for (const p of stale) console.error(`  ${p.file}\n    → names ${p.dir}, which is not a workspace package\n`);
    process.exit(1);
  }
  const turbo = checkTurbo();
  if (turbo.problems.length) {
    console.error(
      `\n✖ CROSS-PACKAGE READ SCAN FAILED — turbo's cache key would miss ${turbo.problems.length} read(s); a cached pass could hide a red\n`,
    );
    for (const p of turbo.problems) console.error(`  ${p}`);
    console.error(`\n  Fix: node tooling/ci/cross-package-reads.mjs --write-turbo && node_modules/.bin/prettier --write ${TURBO_FILE}\n`);
    process.exit(1);
  }
  console.log(
    `✓ cross-package-reads clean — ${files} test file(s) across ${packages} package(s); ${TURBO_FILE} covers every read (${Object.keys(turbo.entries).length} entries)`,
  );
}
