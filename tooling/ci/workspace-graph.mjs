#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, posix, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EDGES_FILE } from './cross-package-reads.mjs';
import { importTargets, moduleKeys } from './journey-reach-map.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const GROUPS = ['apps', 'services', 'packages', 'tooling'];
const SKIP_DIRS = new Set(['node_modules', 'dist', '.next', '.turbo', 'coverage', 'build', 'target', '.git']);
const TEST_FILE = /\.(?:test|spec|compare)\.[cm]?[jt]sx?$/;
const CODE_FILE = /\.(?:[cm]?[jt]sx?|css|json|html)$/;
const REAL_APP_DIR = 'apps/customer/tests/real-app';
const WORKSPACE_IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\bmock\s*\(\s*)(['"])(@intafaced\/[^'"\n]+)\1/g;
const MOCKED_REL = /\bvi\.(?:mock|doMock|importActual)\s*(?:<[^(]*>)?\(\s*(['"])(\.[^'"\n]+)\1/g;
const FOLDER_READER_RE = /\b(?:readdir|readdirSync|globSync|execFileSync|execSync|spawnSync)\b|import\.meta\.glob/;
const PACKAGE_CONFIG_RE = /(?:^|\/)(?:package\.json|tsconfig[^/]*\.json|vite\.config\.[^/]+|vitest\.[^/]*config\.[^/]+)$/;
const SETUP_FILE_RE = /(?:^|\/)(?:vitest\.setup|setupTests|test-setup|test-helpers|test-db|global-setup)\.[^/]+$/;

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
    const manual = JSON.parse(readFileSync(manualFile, 'utf8')).edges ?? {};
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

function exportsOf(dir, json) {
  const first = (v) => (typeof v === 'string' ? v : v ? (first(v.import) ?? first(v.default) ?? first(v.types)) : null);
  const out = new Map();
  for (const [k, v] of Object.entries(json.exports ?? { '.': json.main ?? './dist/index.js' })) {
    const p = first(v);
    if (p) out.set(json.name + k.slice(1), posix.join(dir, p.replace(/^\.\/dist\//, './src/').replace(/(?:\.d)?\.(?:js|ts)$/, '')));
  }
  return out;
}

export function scopeFilesForGraph(allFiles, scopeDirs) {
  const dirs = new Set(scopeDirs);
  return allFiles.filter((f) => {
    if (/^(?:apps|packages|services)\/[^/]+\/package\.json$/.test(f)) return true;
    const pkg = packageDirOf(f);
    return pkg !== null && dirs.has(pkg);
  });
}

export function buildRepoImportGraph({ files, read }) {
  const byKey = new Map();
  const pkgTests = new Map();
  for (const f of files) {
    if (CODE_FILE.test(f)) {
      for (const k of moduleKeys(f)) {
        let arr = byKey.get(k);
        if (!arr) byKey.set(k, (arr = []));
        arr.push(f);
      }
    }
    const pkg = packageDirOf(f);
    if (pkg && TEST_FILE.test(f) && !isNonVitestFile(f)) {
      let set = pkgTests.get(pkg);
      if (!set) pkgTests.set(pkg, (set = new Set()));
      set.add(f);
    }
  }
  const named = new Map();
  const roots = new Map();
  for (const f of files) {
    if (/^(?:apps|packages|services)\/[^/]+\/package\.json$/.test(f)) {
      const json = JSON.parse(read(f));
      roots.set(json.name, posix.dirname(f));
      for (const [k, v] of exportsOf(posix.dirname(f), json)) named.set(k, v);
    }
  }
  const importers = new Map();
  const add = (to, from) => {
    let set = importers.get(to);
    if (!set) importers.set(to, (set = new Set()));
    set.add(from);
  };
  const readers = [];
  for (const f of files) {
    const pkg = packageDirOf(f);
    if (!pkg || pkg.startsWith('tooling/') || !/\.(?:[cm]?[jt]sx?|css)$/.test(f)) continue;
    if (f.endsWith('.pw.mjs')) continue;
    const text = read(f) ?? '';
    const isTest = TEST_FILE.test(f);
    const paths = importTargets(text, f);
    if (text.includes('vi.')) {
      for (const m of text.matchAll(MOCKED_REL)) paths.push(posix.join(posix.dirname(f), m[2]));
    }
    for (const p of paths) for (const t of byKey.get(p) ?? []) add(t, f);
    if (text.includes('@intafaced/')) {
      for (const [, , name] of text.matchAll(WORKSPACE_IMPORT)) {
        const source = byKey.get(named.get(name));
        const root = roots.get(name.split('/').slice(0, 2).join('/'));
        if (source) for (const t of source) add(t, f);
        else if (root) add(root, f);
      }
    }
    if (isTest && f.startsWith(`${REAL_APP_DIR}/`)) {
      for (const m of text.matchAll(/['"`](J-[A-Za-z0-9._-]+\.pw\.mjs)['"`]/g)) add(`${REAL_APP_DIR}/${m[1]}`, f);
    }
    if (isTest && FOLDER_READER_RE.test(text)) {
      const mentionsAppRoot =
        /['"`]\.\.\/(?:\.\.\/)*src['"`]|join\([^)]*['"`]src['"`]\)|['"`]apps\/customer['"`]|['"`]render-record['"`]/.test(text);
      const featMatch = /^(apps\/customer\/src\/features\/[^/]+)\//.exec(f);
      const scopeDir = f.startsWith(`${REAL_APP_DIR}/`) ? REAL_APP_DIR : !mentionsAppRoot && featMatch ? featMatch[1] : pkg;
      readers.push({ file: f, pkg, scopeDir });
    }
  }
  return { importers, readers, pkgTests };
}

export function reachTests(graph, changedFiles, { crossReads = [], ignoreFiles = null, readerFiles = null } = {}) {
  const list = (changedFiles || []).map(posixPath).filter(Boolean);
  const vitestChanged = list.filter((f) => !isNonVitestFile(f) && !(ignoreFiles && ignoreFiles.has(f)));
  if (!vitestChanged.length) return { fallback: false, tests: [], packages: [] };

  const seen = new Set();
  const touchedPkgs = new Set();

  const seedProduct = (f) => {
    if (PACKAGE_CONFIG_RE.test(f) || SETUP_FILE_RE.test(f)) {
      return `config/setup file changed: ${f}`;
    }
    const pkg = packageDirOf(f);
    if (!pkg || pkg.startsWith('tooling/')) {
      return `non-product file in Vitest scope: ${f}`;
    }
    touchedPkgs.add(pkg);
    seen.add(f);
    if (f.startsWith(`${REAL_APP_DIR}/`) && (f.endsWith('.pw.mjs') || /\/(?:futures-desk|venue(?:-[a-z-]+)?)\.mjs$/.test(f))) {
      seen.add('apps/customer/scripts/futures-selectors.test.mjs');
    }
    if (!TEST_FILE.test(f)) {
      for (const r of graph.readers) {
        if (f.startsWith(`${r.scopeDir}/`)) seen.add(r.file);
      }
    }
    return null;
  };

  for (const f of vitestChanged) {
    const mapped = readerFiles?.[f];
    if (Array.isArray(mapped) && mapped.length > 0) {
      for (const rf of mapped) {
        const err = seedProduct(rf);
        if (err) return { fallback: true, reason: err, tests: [], packages: [] };
      }
      continue;
    }
    const err = seedProduct(f);
    if (err) return { fallback: true, reason: err, tests: [], packages: [] };
  }
  for (const edge of crossReads) {
    if (!edgeMatchesFiles(edge, vitestChanged)) continue;
    if (edge.readerFile) {
      seen.add(edge.readerFile);
    } else {
      for (const t of graph.pkgTests?.get(edge.readerPkg) ?? []) seen.add(t);
    }
  }
  for (const f of seen) {
    for (const imp of graph.importers.get(f) ?? []) seen.add(imp);
  }

  const tests = [...seen].filter((f) => TEST_FILE.test(f) && !isNonVitestFile(f)).sort();
  return { fallback: false, tests, packages: [...touchedPkgs].sort() };
}

export function affectedToolingTests(changedFiles, root = ROOT, { maxTargeted = 80 } = {}) {
  const files = (changedFiles || []).map(posixPath).filter(Boolean);
  if (!files.length) return { mode: 'skip', files: [] };
  const globalRoot = new Set([
    'package.json',
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
    'turbo.json',
    'tsconfig.base.json',
    '.oxlintrc.json',
    '.node-version',
  ]);
  const isGatesEntry = (f) => f.endsWith('/gates.mjs');
  if (files.some((f) => globalRoot.has(f) || f === 'tooling/scripts/tooling-tests.mjs' || isGatesEntry(f))) {
    return { mode: 'full', files: [] };
  }

  const allTests = execFileSync('git', ['ls-files', 'tooling/**/*.test.mjs'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  })
    .split('\n')
    .filter(Boolean)
    .filter(
      (f) =>
        f !== 'tooling/scripts/gate-tools.test.mjs' &&
        f !== 'tooling/preview/outreach/fixture.test.mjs' &&
        f !== 'tooling/lint/deep-entries.test.mjs',
    );
  const toolingChanges = files.filter(
    (f) =>
      f.startsWith('tooling/') ||
      f.startsWith('.github/') ||
      f.startsWith('.claude/') ||
      f === 'AGENTS.md' ||
      f === 'CLAUDE.md' ||
      f === 'docs/roadmap/journeys.json' ||
      f === 'docs/roadmap/slices.json' ||
      f === 'docs/runbooks/journey-baseline.json' ||
      f === 'docker-compose.yml' ||
      f === 'docker-compose.apps.yml' ||
      f === '.env.example',
  );
  const touchesRealApp = files.some((f) => f.startsWith(`${REAL_APP_DIR}/`));
  if (!toolingChanges.length && !touchesRealApp) {
    return { mode: 'skip', files: [] };
  }
  const selected = new Set();
  const allToolingCode = execFileSync('git', ['ls-files', 'tooling/**/*.mjs', 'tooling/**/*.js', 'tooling/**/*.cjs'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  })
    .split('\n')
    .filter(Boolean);
  const allToolingSet = new Set(allToolingCode);
  const allTestsSet = new Set(allTests);
  const revTooling = new Map();
  const addEdge = (target, from) => {
    let s = revTooling.get(target);
    if (!s) revTooling.set(target, (s = new Set()));
    s.add(from);
  };
  const ES_IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)['"`](\.\.?\/[^'"`\n]+)['"`]/g;
  const ABS_REF = /['"`]((?:tooling|\.github)\/[A-Za-z0-9._/@-]+\.[a-z0-9]+)['"`]/g;
  for (const f of allToolingCode) {
    const txt = readFileSync(join(root, f), 'utf8');
    if (
      touchesRealApp &&
      allTestsSet.has(f) &&
      txt.includes('Before a push: runs from .githooks/pre-push when the push changes a journey file')
    ) {
      selected.add(f);
    }
    const dir = posix.dirname(f);
    for (const m of txt.matchAll(ES_IMPORT)) {
      const target = posix.normalize(posix.join(dir, m[1]));
      addEdge(target, f);
      if (!target.endsWith('.mjs') && allToolingSet.has(`${target}.mjs`)) addEdge(`${target}.mjs`, f);
    }
    if (allTestsSet.has(f) || !isGatesEntry(f)) {
      for (const m of txt.matchAll(ABS_REF)) {
        if (allTestsSet.has(f) || toolingChanges.includes(m[1])) addEdge(m[1], f);
      }
    }
    for (const changed of toolingChanges) {
      if (isGatesEntry(f)) continue;
      if (changed.endsWith('.md')) {
        if (f === 'tooling/ci/closure-reuse.mjs' || f === 'tooling/ci/workspace-graph.mjs') continue;
        const parentDir = posix.dirname(changed);
        if (allTestsSet.has(f)) {
          if (txt.includes(changed) || (parentDir.includes('/') && txt.includes(parentDir))) addEdge(changed, f);
        } else if (
          /\breadFileSync\b|\bread\s*\(/.test(txt) &&
          (txt.includes(`'${changed}'`) || txt.includes(`"${changed}"`) || txt.includes(`\`${changed}\``))
        ) {
          addEdge(changed, f);
        }
        continue;
      }
      if (posix.dirname(changed) === dir && txt.includes(posix.basename(changed))) addEdge(changed, f);
      else if (txt.includes(changed)) addEdge(changed, f);
    }
  }
  const seen = new Set(toolingChanges);
  const q = [...toolingChanges];
  while (q.length) {
    const cur = q.shift();
    if (allTestsSet.has(cur)) selected.add(cur);
    for (const next of revTooling.get(cur) ?? []) {
      if (!seen.has(next)) {
        seen.add(next);
        q.push(next);
      }
    }
  }
  if (selected.size === 0) return { mode: 'skip', files: [] };
  if (selected.size > maxTargeted) return { mode: 'full', files: [] };
  return { mode: 'targeted', files: [...selected].sort() };
}
