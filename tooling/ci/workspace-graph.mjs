#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EDGES_FILE } from './cross-package-reads.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const GROUPS = ['apps', 'services', 'packages', 'tooling'];
const SKIP_DIRS = new Set(['node_modules', 'dist', '.next', '.turbo', 'coverage', 'build', 'target', '.git']);

export function posixPath(p) {
  return String(p || '')
    .replace(/\\/g, '/')
    .replace(/^\.\//, '');
}

export function packageDirOf(file) {
  const m = /^((?:apps|services|packages|tooling)\/[^/]+)\//.exec(posixPath(file));
  return m ? m[1] : null;
}

export function isNonVitestFile(file) {
  const f = posixPath(file);
  return (
    f.endsWith('.md') ||
    f.startsWith('apps/customer/look-baselines/') ||
    f.startsWith('apps/admin/look-baselines/') ||
    (f.endsWith('.pw.mjs') && !f.startsWith('apps/customer/tests/real-app/'))
  );
}

export function loadWorkspace(root = ROOT) {
  const byDir = new Map();
  const byName = new Map();
  for (const group of GROUPS) {
    const base = join(root, group);
    if (!existsSync(base)) continue;
    for (const d of readdirSync(base).sort()) {
      const pj = join(base, d, 'package.json');
      if (!existsSync(pj)) continue;
      const json = JSON.parse(readFileSync(pj, 'utf8'));
      const dir = `${group}/${d}`;
      const deps = new Set();
      for (const k of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
        for (const n of Object.keys(json[k] ?? {})) deps.add(n);
      }
      const pkg = { dir, name: json.name, deps, scripts: json.scripts ?? {}, json };
      byDir.set(dir, pkg);
      byName.set(json.name, pkg);
    }
  }
  const revDeps = new Map();
  for (const pkg of byDir.values()) {
    for (const dep of pkg.deps) {
      const target = byName.get(dep);
      if (target && target.dir !== pkg.dir) {
        if (!revDeps.has(target.dir)) revDeps.set(target.dir, new Set());
        revDeps.get(target.dir).add(pkg.dir);
      }
    }
  }
  return { byDir, byName, revDeps };
}

function* walkTests(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walkTests(p);
    else if (/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(e.name)) yield p;
  }
}

function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');
}

function listTestFiles(root, ws) {
  try {
    const raw = execFileSync('git', ['ls-files', 'apps', 'packages', 'services'], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 64 << 20,
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
    if (raw) {
      const out = [];
      for (const rel of raw.split('\n')) {
        if (!/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(rel)) continue;
        const pkgDir = packageDirOf(rel);
        const pkg = pkgDir ? ws.byDir.get(pkgDir) : null;
        if (!pkg || pkg.dir.startsWith('tooling/')) continue;
        const abs = join(root, rel);
        if (existsSync(abs)) out.push({ pkg, rel, abs });
      }
      return out;
    }
  } catch {}
  const out = [];
  for (const pkg of ws.byDir.values()) {
    if (pkg.dir.startsWith('tooling/')) continue;
    for (const abs of walkTests(join(root, pkg.dir))) {
      out.push({ pkg, rel: posixPath(relative(root, abs)), abs });
    }
  }
  return out;
}

const CODE = /\.[cm]?[jt]sx?$/;
const LOADS = /(?:\bfrom|\bimport)\s*\(?\s*['"](\.{1,2}\/[^'"?]+)/g;
const ENDINGS = ['', '.ts', '.tsx', '.mjs', '.js', '/index.ts', '/index.tsx'];

/**
 * The files outside `dir` that its own code is made of, followed from import to import. Raycast's answers are built from the app's
 * sources and no manifest can say so: a change in the app broke their types and their guard twice, unseen until a run that checked all.
 */
export function sourcesOutside(root, dir) {
  const own = `${posixPath(dir)}/`;
  const list = execFileSync('git', ['ls-files', '--', own], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 });
  const todo = list.split('\n').filter((f) => CODE.test(f) && existsSync(join(root, f)));
  const seen = new Set(todo);
  while (todo.length) {
    const file = todo.pop();
    for (const [, spec] of readFileSync(join(root, file), 'utf8').matchAll(LOADS)) {
      const named = posixPath(relative(root, resolve(root, dirname(file), spec)));
      const found = ENDINGS.map((end) => named + end).find((f) => statSync(join(root, f), { throwIfNoEntry: false })?.isFile());
      if (!found || seen.has(found)) continue;
      seen.add(found);
      if (CODE.test(found)) todo.push(found);
    }
  }
  return [...seen].filter((f) => !f.startsWith(own)).sort();
}

export function scanFileExactCrossReads(root = ROOT, ws = loadWorkspace(root)) {
  const dirs = new Set(ws.byDir.keys());
  const exact = [];
  const scannedPairs = new Set();
  for (const { pkg, rel, abs } of listTestFiles(root, ws)) {
    const rawText = readFileSync(abs, 'utf8');
    if (!rawText.includes('../') && !rawText.includes('apps') && !rawText.includes('services') && !rawText.includes('packages')) {
      continue;
    }
    const text = stripComments(rawText);
    const found = new Set();
    for (const m of text.matchAll(/\b((?:apps|services|packages)\/[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._/@-]+)?)/g)) {
      const raw = m[1].replace(/[.,;:'"`)\]]+$/, '');
      const tPkg = raw.split('/').slice(0, 2).join('/');
      if (!dirs.has(tPkg) || tPkg === pkg.dir) continue;
      if (pkg.deps.has(ws.byDir.get(tPkg).name)) continue;
      found.add(`${tPkg}\0${raw}`);
    }
    for (const m of text.matchAll(/['"`]((?:\.\.\/)+[A-Za-z0-9._/@-]+)['"`]/g)) {
      const up = resolve(root, dirname(rel), m[1]);
      const target = posixPath(relative(root, up));
      const tPkg = target.split('/').slice(0, 2).join('/');
      if (!dirs.has(tPkg) || tPkg === pkg.dir) continue;
      if (pkg.deps.has(ws.byDir.get(tPkg).name)) continue;
      found.add(`${tPkg}\0${target}`);
    }
    for (const m of text.matchAll(
      /['"`](apps|services|packages)['"`]\s*,\s*['"`]([A-Za-z0-9._-]+)['"`](?:\s*,\s*['"`]([A-Za-z0-9._/@-]+)['"`])?/g,
    )) {
      const tPkg = `${m[1]}/${m[2]}`;
      if (!dirs.has(tPkg) || tPkg === pkg.dir) continue;
      if (pkg.deps.has(ws.byDir.get(tPkg).name)) continue;
      const prefix = m[3] ? `${tPkg}/${m[3]}` : tPkg;
      found.add(`${tPkg}\0${prefix}`);
    }
    for (const entry of found) {
      const [targetPkg, targetPrefix] = entry.split('\0');
      scannedPairs.add(`${pkg.dir}\0${targetPkg}`);
      exact.push({ readerPkg: pkg.dir, readerFile: rel, targetPkg, targetPrefix });
    }
  }
  const manualFile = join(root, EDGES_FILE);
  if (existsSync(manualFile)) {
    const { edges: manual = {}, builtFromSources = [] } = JSON.parse(readFileSync(manualFile, 'utf8'));
    for (const readerPkg of builtFromSources) {
      for (const file of sourcesOutside(root, readerPkg)) {
        const targetPkg = packageDirOf(file);
        if (targetPkg) exact.push({ readerPkg, readerFile: null, targetPkg, targetPrefix: file });
      }
    }
    for (const [readerPkg, targets] of Object.entries(manual)) {
      if (!dirs.has(readerPkg)) continue;
      for (const targetPkg of targets) {
        if (!dirs.has(targetPkg) || targetPkg === readerPkg) continue;
        if (scannedPairs.has(`${readerPkg}\0${targetPkg}`)) continue;
        exact.push({ readerPkg, readerFile: null, targetPkg, targetPrefix: targetPkg });
      }
    }
  }
  return exact;
}

export function prefixMatches(file, prefix) {
  const f = posixPath(file);
  const p = posixPath(prefix).replace(/\/$/, '');
  return f === p || f.startsWith(`${p}/`);
}

function edgeMatchesFiles(edge, files) {
  if (!files.some((f) => prefixMatches(f, edge.targetPrefix))) return false;
  if (
    edge.readerFile === 'apps/mobile/scripts/build-wrap.test.mjs' &&
    edge.targetPkg === 'apps/customer' &&
    !files.some((f) => f.startsWith('apps/customer/deployment/') || f === 'apps/customer/vite.config.ts')
  ) {
    return false;
  }
  return true;
}

export function affectedPackagesForTask(
  changedFiles,
  { root = ROOT, ws = loadWorkspace(root), task = 'test', crossReads = null, extraDirs = [] } = {},
) {
  const files = (changedFiles || []).map(posixPath).filter(Boolean);
  const directSeeds = new Set();
  const readerDirs = new Set(extraDirs.map(posixPath));
  const exactReaderFiles = new Set();

  for (const f of files) {
    if (isNonVitestFile(f)) continue;
    const dir = packageDirOf(f);
    if (dir && ws.byDir.has(dir)) directSeeds.add(dir);
  }
  const reads = crossReads ?? scanFileExactCrossReads(root, ws);
  const vitestFiles = files.filter((f) => !isNonVitestFile(f));
  for (const edge of reads) {
    if (!edgeMatchesFiles(edge, vitestFiles)) continue;
    if (edge.readerFile) exactReaderFiles.add(edge.readerFile);
    readerDirs.add(edge.readerPkg);
  }
  const reached = new Set(directSeeds);
  const queue = [...directSeeds];
  while (queue.length) {
    const cur = queue.shift();
    for (const dep of ws.revDeps.get(cur) ?? []) {
      if (!reached.has(dep)) {
        reached.add(dep);
        queue.push(dep);
      }
    }
  }
  for (const dir of readerDirs) {
    if (ws.byDir.has(dir)) reached.add(dir);
  }

  const packages = [...reached]
    .map((dir) => ws.byDir.get(dir))
    .filter((p) => p && p.scripts?.[task])
    .map((p) => p.name)
    .sort();

  return {
    packages,
    dirs: [...reached].sort(),
    exactReaderFiles: [...exactReaderFiles].sort(),
  };
}

export function exactCrossReadEdgesForFiles(changedFiles, crossReads) {
  const files = (changedFiles || []).map(posixPath).filter(Boolean);
  const out = {};
  for (const edge of crossReads) {
    if (!edgeMatchesFiles(edge, files)) continue;
    out[edge.readerPkg] = [...new Set([...(out[edge.readerPkg] ?? []), edge.targetPrefix])];
  }
  return out;
}
