#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { allEdges, namesFile, pathReadEdges, thereIn } from './cross-package-reads.mjs';
import { reachesLook } from './look-paths.mjs';
import { building } from './phase.mjs';
import { SPLIT, WHOLE_SHARD_SECONDS, needsEvm, needsServices, shardCount, shardList, testPackages } from './test-shards.mjs';
import {
  affectedPackagesForTask,
  exactCrossReadEdgesForFiles,
  isNonVitestFile,
  loadWorkspace,
  scanFileExactCrossReads,
} from './workspace-graph.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

// A change to one of these can move any package's tests.
export const FULL_TRIGGERS = [
  '.github/actions/node/',
  '.github/actions/node-modules/',
  '.github/actions/test-infra/',
  '.github/workflows/ci.yml',
  'tooling/ci/ci-affected.mjs',
  'tooling/ci/services.sh',
  'tooling/ci/test-env.sh',
  'tooling/ci/test-shards.mjs',
  'tooling/ci/test-typecheck.mjs',
  'tooling/infra/',
  'tooling/scripts/tsc.mjs',
  'tooling/vitest/',
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'turbo.json',
  'tsconfig.base.json',
  'packages/events/',
  'packages/ledger-client/',
  'packages/config/',
  'packages/auth/',
];

export const GATE_FILES = [
  'AGENTS.md',
  'CLAUDE.md',
  '.cursor/',
  '.agents/',
  '.claude/',
  'docs/agents/',
  'docs/CODEOWNERS',
  'tooling/',
  '.github/',
];
const GATE_BASENAMES = new Set(['AGENTS.md', 'CLAUDE.md', 'SKILL.md']);

const PRODUCT_DIRS = /^(apps|services|packages)\//;

// The packages whose tests read these files of ours outside the packages: they name one, or a tooling script that does.
export function outsideReaders(files, root = ROOT) {
  if (!files.length) return {};
  const scripts = execFileSync('git', ['ls-files', 'tooling'], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 })
    .split('\n')
    .filter((f) => /\.(?:m?js|sh)$/.test(f) && !f.includes('.test.'))
    .map((f) => [f, readFileSync(`${root}/${f}`, 'utf8')]);
  const isThere = thereIn(root);
  const read = new Set(files);
  for (const f of read) for (const [script, text] of scripts) if (namesFile(text, f, script, isThere, false)) read.add(script);
  return Object.fromEntries(Object.keys(pathReadEdges([...read], root, isThere)).map((reader) => [reader, files]));
}
const isOutside = (f) => !PRODUCT_DIRS.test(f) && !isRustFile(f) && (/^(?:tooling|\.github)\//.test(f) || isGateFile(f));
const outside = (files) => files.map(posix).filter((f) => isOutside(f) && !FULL_TRIGGERS.some((t) => matchesPrefix(f, t)));

// The app's own folder. Everything else in the app reaches it only through the door (app/next-door.ts, held by next/wall.test.ts), so
// until the launch a change in there waits for its own tests alone (project-state decision PR #5549), and for those of the other
// packages that read what it changes (readerShards): without them #20992, #22106 and #22119 turned main red for 39 runs.
const NEXT_FRONT = 'apps/customer/src/next/';
export const NEXT_SHARDS = [1, 2, 3, 4, 5].map((i) => `next ${i}/5`);
export const onlyNextFront = (files, early = building) =>
  early && files.some((f) => f.startsWith(NEXT_FRONT)) && files.every((f) => f.startsWith(NEXT_FRONT) || f.endsWith('.md'));

const RUST_ROOT_FILES = new Set(['Cargo.lock', 'rust-toolchain.toml', 'clippy.toml', 'rustfmt.toml', 'deny.toml']);
export const isRustFile = (file) => {
  const f = posix(file);
  return (
    f.endsWith('.rs') ||
    f === 'Cargo.toml' ||
    f.endsWith('/Cargo.toml') ||
    RUST_ROOT_FILES.has(f) ||
    f.startsWith('crates/') ||
    f.startsWith('.cargo/')
  );
};
let _rustCrates;
export function rustCrates(root = ROOT) {
  if (root === ROOT && _rustCrates) return _rustCrates;
  const names = new Set();
  let readDirOk = false;
  try {
    for (const d of readdirSync(`${root}/crates`, { withFileTypes: true })) if (d.isDirectory()) names.add(d.name);
    readDirOk = true;
  } catch (e) {
    if (e?.code !== 'ENOENT') throw e;
  }
  // If crates/ is absent on disk (e.g. a sparse checkout without /crates/*/Cargo.toml), read tracked crates from git's
  // index and fail closed if git cannot answer (never silently cache an empty list).
  if (!readDirOk && existsSync(`${root}/.git`)) {
    for (const f of execFileSync('git', ['ls-files', '-z', '--', 'crates'], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 64 << 20,
    }).split('\0')) {
      const name = /^crates\/([^/]+)\//.exec(f)?.[1];
      if (name) names.add(name);
    }
  }
  const sorted = [...names].sort();
  if (root === ROOT) _rustCrates = sorted;
  return sorted;
}
const RUST_READS = new Set([
  'docker-compose.apps.yml',
  'packages/events/src/catalog.ts',
  'tooling/infra/prometheus.yaml',
  'packages/exchange-contract/src/schemas.ts',
  '.env.example',
  'packages/config/src/jurisdiction.ts',
  'tooling/profiles/test-owner-values/bank.json',
  'packages/contracts/procedures/svc-bank.schema.json',
  'packages/config/src/local-test-guard.ts',
  'packages/contracts/src/service-keys.ts',
  'packages/contracts/src/bank-ops-procedures.ts',
]);
const RUST_READS_UNDER = ['packages/ledger-client/src/'];
const RECORDS_FILE = /^packages\/[^/]+\/procedures\/([^/]+)\.schema\.json$/;
export const reachesRust = (file, crates = rustCrates()) =>
  isRustFile(file) ||
  RUST_READS.has(posix(file)) ||
  RUST_READS_UNDER.some((dir) => posix(file).startsWith(dir)) ||
  crates.includes(RECORDS_FILE.exec(posix(file))?.[1] ?? '') ||
  crates.some((name) => posix(file).startsWith(`services/${name}/`));
const RUST_JOB_FILES = ['.github/workflows/ci.yml', 'package.json', 'tooling/ci/rust-scope.mjs'];
const CRATE_DIR = /^(crates\/(?:vendor\/)?[^/]+)\//;
export function rustScope(files, { forceFull = false, crates = rustCrates() } = {}) {
  const list = (files || []).map(posix).filter(Boolean);
  if (forceFull) return 'workspace';
  const dirs = new Set();
  for (const f of list) {
    if (!reachesRust(f, crates) && !RUST_JOB_FILES.includes(f)) continue;
    const dir = CRATE_DIR.exec(f)?.[1];
    if (!dir || dir === 'crates/vendor' || dir === 'crates/service-kit') return 'workspace';
    dirs.add(dir);
  }
  return [...dirs].sort().join(' ');
}

function posix(p) {
  return String(p || '')
    .replace(/\\/g, '/')
    .replace(/^\.\//, '');
}

function matchesPrefix(file, prefix) {
  const f = posix(file);
  const p = posix(prefix);
  if (p.endsWith('/')) return f === p.slice(0, -1) || f.startsWith(p);
  return f === p || f.startsWith(`${p}/`);
}

export const isGateFile = (file) => GATE_FILES.some((g) => matchesPrefix(file, g)) || GATE_BASENAMES.has(posix(file).split('/').pop());

const isDoc = (file) => file.startsWith('docs/') || file.endsWith('.md');

export const readEdges = (files = []) => mergeEdges(allEdges(), outsideReaders(outside(files)));

export function mergeEdges(a, b) {
  const out = {};
  for (const src of [a, b])
    for (const [reader, reads] of Object.entries(src)) out[reader] = [...new Set([...(out[reader] ?? []), ...reads])];
  return out;
}

export function classify(files, { forceFull = false, crates = rustCrates(), readers } = {}) {
  if (forceFull) return { full: true, affected: false, rust: true };
  const list = (files || []).map(posix).filter(Boolean);
  const rust = list.some((f) => reachesRust(f, crates) || RUST_JOB_FILES.includes(f));
  const ours = new Set(outside(list));
  let affected = false;
  for (const file of list) {
    if (ours.has(file) || isDoc(file) || isNonVitestFile(file)) continue;
    if (FULL_TRIGGERS.some((t) => matchesPrefix(file, t))) return { full: true, affected: false, rust };
    if (PRODUCT_DIRS.test(file)) affected = true;
    else if (!isRustFile(file)) return { full: true, affected: false, rust };
  }
  if (!affected && ours.size > 0) affected = Object.keys(readers ?? outsideReaders([...ours])).length > 0;
  return { full: false, affected, rust };
}

export function affectedFilters(files, edges = readEdges(), base = 'origin/main') {
  const list = (files || []).map(posix).filter(Boolean);
  const filters = [`...[${base}]`];
  for (const [reader, reads] of Object.entries(edges)) {
    if (reads.some((dir) => list.some((f) => matchesPrefix(f, dir)))) filters.push(`./${reader}`);
  }
  return filters;
}

export function buildFilters(files, edges = readEdges(), base = 'origin/main') {
  const filters = affectedFilters(files, edges, base);
  const out = new Set(filters);
  // A changed file outside the packages has nothing to build, and turbo stops at one this change deletes.
  const ours = new Set(outside(files));
  for (const [reader, reads] of Object.entries(edges)) {
    if (!filters.includes(`./${reader}`)) continue;
    for (const dir of reads) if (!ours.has(dir)) out.add(`./${dir}`);
  }
  return [...out];
}

export function runsEverything(env) {
  return env.GITHUB_REF === 'refs/heads/main' && env.GITHUB_EVENT_NAME === 'push' && !env.MAIN_BASE;
}

let _shardList;
function getShardList() {
  if (!_shardList) {
    const pkgs = testPackages(ROOT);
    _shardList = shardList(pkgs, shardCount(pkgs));
  }
  return _shardList;
}
export const SHARD_COUNT = (() => {
  try {
    return shardCount(testPackages(ROOT));
  } catch {
    return 0;
  }
})();

const secondsOf = (names) =>
  testPackages(ROOT)
    .filter((p) => names.includes(p.name))
    .reduce((n, p) => n + p.weight, 0);

export function shardMatrix(flags, tested = [], list = getShardList()) {
  const all = list.map((_, i) => `${i + 1}/${list.length}`);
  if (flags.full) return all;
  if (!flags.affected) return ['changed'];
  if (tested !== null && !tested.some((name) => SPLIT[name]) && secondsOf(tested) <= WHOLE_SHARD_SECONDS) return ['changed'];
  if (tested === null || tested.some((name) => !list.some((s) => s.names.includes(name)))) return all;
  const wanted = new Set(tested);
  return all.filter((_, i) => list[i].names.some((name) => wanted.has(name)));
}

/** The jobs that hold the tests of the other packages a change inside the app's own folder reaches. */
export function readerShards(tested, list = getShardList()) {
  const readers = tested.filter((name) => name !== '@intafaced/customer');
  return list.flatMap((s, i) => (s.names.some((name) => readers.includes(name)) ? [`${i + 1}/${list.length}`] : []));
}

/** The packages whose tests a change reaches, or null when that is every one. */
export function packagesReached(files) {
  const flags = classify(files);
  if (flags.full) return null;
  if (!flags.affected) return [];
  return affectedPackagesForTask(files, { task: 'test', extraDirs: Object.keys(outsideReaders(outside(files))) }).packages;
}

export function testedPackages(filters, run = (args) => execFileSync('pnpm', args, { encoding: 'utf8', maxBuffer: 64 << 20 })) {
  try {
    const dry = JSON.parse(run(['-s', 'turbo', 'run', 'test', '--dry-run=json', ...filters.map((f) => `--filter=${f}`)]));
    const names = dry.tasks.filter((t) => t.task === 'test' && t.command && t.command !== '<NONEXISTENT>').map((t) => t.package);
    return [...new Set(names)].sort();
  } catch {
    return null;
  }
}

export function builtPackages(filters, run = (args) => execFileSync('pnpm', args, { encoding: 'utf8', maxBuffer: 64 << 20 })) {
  try {
    const dry = JSON.parse(run(['-s', 'turbo', 'run', 'build', '--dry-run=json', ...filters.map((f) => `--filter=${f}`)]));
    const names = dry.tasks.filter((t) => t.task === 'build' && t.command && t.command !== '<NONEXISTENT>').map((t) => t.package);
    return [...new Set(names)].sort();
  } catch {
    return null;
  }
}

const isNonRuntimeTest = (f) =>
  /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(f) ||
  f.endsWith('.pw.mjs') ||
  /^apps\/customer\/(?:vitest(?:\.[^/]+)?\.config\.[cm]?[jt]s|look-baselines\/)/.test(f);

export const customerBuildFiles = (files) => (files || []).filter((f) => !isNonRuntimeTest(f));

export function buildsCustomer(flags, built) {
  if (flags.full) return true;
  if (!flags.affected) return false;
  if (built === null) return true;
  return built.includes('@intafaced/customer');
}

export { reachesLook };

export function diffBase(run = (args) => execFileSync('git', args, { encoding: 'utf8' }), base = baseRef()) {
  try {
    const sha = run(['merge-base', base, 'HEAD']).trim();
    return /^[0-9a-f]{40}$/.test(sha) ? sha : base;
  } catch {
    return base;
  }
}

export function baseRef(env = process.env) {
  if (env.MAIN_BASE) return env.MAIN_BASE;
  return env.GITHUB_BASE_REF ? `origin/${env.GITHUB_BASE_REF}` : 'origin/main';
}

export function bareShards(matrix, list = getShardList(), tested = null) {
  return matrix.filter((id) => {
    if (NEXT_SHARDS.includes(id)) return true;
    const m = /^(\d+)\/(\d+)$/.exec(id);
    if (m === null) return Array.isArray(tested) && tested.length > 0 && !needsServices({ names: tested });
    return Number(m[2]) === list.length && !needsServices(list[Number(m[1]) - 1]);
  });
}

// `tested`: what the one job of a small change tests, or null when nobody could say.
export function evmShards(matrix, list = getShardList(), tested = null) {
  return matrix.filter((id) => {
    if (NEXT_SHARDS.includes(id)) return false;
    const m = /^(\d+)\/(\d+)$/.exec(id);
    if (m === null) return tested === null || needsEvm({ names: tested });
    return Number(m[2]) !== list.length || needsEvm(list[Number(m[1]) - 1]);
  });
}

function gitChangedFiles() {
  const base = baseRef();
  try {
    const out = execFileSync('git', ['diff', '--name-only', '--no-renames', `${base}...HEAD`], { encoding: 'utf8' });
    return out
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
  } catch {
    const out = execFileSync('git', ['diff', '--name-only', '--no-renames', `${base}`], { encoding: 'utf8' });
    return out
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
  }
}

function githubOutput(flags, tested = [], nextOnly = false) {
  const lines = Object.entries(flags).map(([k, v]) => `${k}=${v ? 'true' : 'false'}`);
  const dest = process.env.GITHUB_OUTPUT;
  if (dest) writeFileSync(dest, `${lines.join('\n')}\n`, { flag: 'a' });
  for (const line of lines) console.log(line);
  if (tested === null) console.log('turbo could not list the tested packages: all the shards run');
  else if (tested.length) console.log(`tested packages (${tested.length}): ${tested.join(' ')}`);
  const matrix = nextOnly ? [...NEXT_SHARDS, ...readerShards(tested)] : shardMatrix(flags, tested);
  const shards = `shards=${JSON.stringify(matrix)}`;
  const bare = `bare=${JSON.stringify(bareShards(matrix, undefined, tested))}`;
  const evm = `evm=${JSON.stringify(evmShards(matrix, undefined, tested))}`;
  if (dest) writeFileSync(dest, `${shards}\n${bare}\n${evm}\n`, { flag: 'a' });
  console.log(shards);
  console.log(bare);
  console.log(evm);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const filesIdx = args.indexOf('--files');
  let files;
  let forceFull = runsEverything(process.env);
  if (filesIdx >= 0) files = args.slice(filesIdx + 1);
  else files = gitChangedFiles();
  if (args.includes('--filters') || args.includes('--build-filters')) {
    const ws = loadWorkspace();
    const crossReads = scanFileExactCrossReads(undefined, ws);
    const exactEdges = mergeEdges(exactCrossReadEdgesForFiles(files, crossReads), outsideReaders(outside(files)));
    const list = args.includes('--build-filters')
      ? buildFilters(files, exactEdges, diffBase())
      : affectedFilters(files, exactEdges, diffBase());
    for (const f of list) console.log(f);
    process.exit(0);
  }
  const flags = classify(files, { forceFull });
  const rustCratesLine = `rust_crates=${flags.rust ? rustScope(files, { forceFull }) : ''}`;
  if (args.includes('--github-output') && process.env.GITHUB_OUTPUT)
    writeFileSync(process.env.GITHUB_OUTPUT, `${rustCratesLine}\n`, { flag: 'a' });
  if (args.includes('--github-output')) {
    const ws = loadWorkspace();
    const crossReads = scanFileExactCrossReads(undefined, ws);
    const tEdges = outsideReaders(outside(files));
    const extraDirs = Object.entries(tEdges)
      .filter(([, reads]) => reads.some((dir) => files.some((f) => matchesPrefix(f, dir))))
      .map(([reader]) => reader);
    const customerFiles = customerBuildFiles(files);
    const built =
      flags.affected && !flags.full ? affectedPackagesForTask(customerFiles, { ws, task: 'build', crossReads, extraDirs }).packages : [];
    const tested =
      flags.affected && !flags.full ? affectedPackagesForTask(files, { ws, task: 'test', crossReads, extraDirs }).packages : [];
    flags.customer = buildsCustomer(flags, built);
    githubOutput(flags, tested, process.env.GITHUB_EVENT_NAME === 'pull_request' && onlyNextFront(files));
    console.log(rustCratesLine);
  } else console.log(JSON.stringify({ files, flags, rust_crates: rustCratesLine.slice('rust_crates='.length) }, null, 2));
}
