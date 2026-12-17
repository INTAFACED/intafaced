#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { allEdges, pathReadEdges } from './cross-package-reads.mjs';
import { reachesLook } from './look-paths.mjs';
import { SPLIT, needsEvm, needsJava, needsServices, shardCount, shardList, testPackages } from './test-shards.mjs';
import { checkoutTree, covers, reachOf, readersOf } from './tooling-reach.mjs';
import {
  affectedPackagesForTask,
  exactCrossReadEdgesForFiles,
  isNonVitestFile,
  loadWorkspace,
  scanFileExactCrossReads,
} from './workspace-graph.mjs';

export const FULL_TRIGGERS = [
  'tooling/',
  '.github/',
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

export const GATE_ONLY_TOOLING = ['tooling/lint/', 'tooling/ci/ceilings.json', 'tooling/ci/proven-steps.json', 'tooling/ci/look-paths.mjs'];
const BASELINE = /^tooling\/ci\/[^/]*baseline[^/]*\.json$/;
const LINT_ALLOWLIST = /^tooling\/lint\/oxlint-plugin-garden\/legacy-[^/]+-allowlist\.json$/;
export const isLintAllowlistJson = (file) => LINT_ALLOWLIST.test(posix(file));
export const isGateOnlyTooling = (file) => BASELINE.test(posix(file)) || GATE_ONLY_TOOLING.some((d) => matchesPrefix(file, d));
const matchesGateRead = (file, dir) => (isLintAllowlistJson(file) && posix(dir) === 'tooling/lint/' ? false : matchesPrefix(file, dir));
function gateOnlyReads(root = fileURLToPath(new URL('../..', import.meta.url))) {
  const baselines = readdirSync(`${root}/tooling/ci`)
    .filter((n) => BASELINE.test(`tooling/ci/${n}`))
    .map((n) => `tooling/ci/${n}`);
  return [...GATE_ONLY_TOOLING, ...baselines];
}

export function narrowed(files, { reach, tree } = {}) {
  const list = (files || []).map(posix).filter(Boolean);
  const candidates = narrowCandidates(list);
  if (!candidates.length) return [];
  if (reach === undefined) reach = reachOf(tree ?? rootTree());
  if (!reach) return [];
  return candidates.filter((f) => !covers(reach.tests, f));
}

export function narrowCandidates(files) {
  const list = (files || []).map(posix).filter(Boolean);
  if (!list.length) return [];
  return list.filter(
    (f) =>
      !PRODUCT_DIRS.test(f) &&
      !isRustFile(f) &&
      !isGateOnlyTooling(f) &&
      (isGateFile(f) || FULL_TRIGGERS.some((t) => matchesPrefix(f, t))) &&
      (f.startsWith('tooling/') || f.startsWith('.github/') || isGateFile(f)),
  );
}

let ownTree;
function rootTree() {
  if (ownTree === undefined)
    try {
      ownTree = checkoutTree(fileURLToPath(new URL('../..', import.meta.url)));
    } catch {
      ownTree = null;
    }
  return ownTree;
}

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
export function rustCrates(root = fileURLToPath(new URL('../..', import.meta.url))) {
  try {
    return readdirSync(`${root}/crates`, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
  } catch {
    return [];
  }
}
const RUST_READS = new Set([
  'docker-compose.apps.yml',
  'packages/events/src/catalog.ts',
  'tooling/infra/prometheus.yaml',
  'docs/adr/2026-09-18-matching-shared-conformance.md',
  'packages/exchange-contract/src/schemas.ts',
  '.env.example',
  'packages/config/src/jurisdiction.ts',
  'tooling/profiles/test-owner-values/bank.json',
  'packages/contracts/procedures/svc-bank.schema.json',
  'packages/config/src/local-test-guard.ts',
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
export const AHEAD_JOB_FILES = ['tooling/ci/clock-ahead.sh', 'tooling/ci/clock-shift.c', 'tooling/ci/postgres-ahead.sh'];
const CRATE_DIR = /^(crates\/(?:vendor\/)?[^/]+)\//;
export function rustScope(files, { forceFull = false, crates = rustCrates() } = {}) {
  const list = (files || []).map(posix).filter(Boolean);
  if (forceFull || list.some((f) => AHEAD_JOB_FILES.includes(f))) return 'workspace';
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

function toolingReadEdges(files = [], { tree } = {}) {
  const own = narrowed(files, { tree });
  return mergeEdges(pathReadEdges(gateOnlyReads()), own.length ? readersOf(own, tree ?? rootTree()) : {});
}

export function readEdges(files = [], { tree } = {}) {
  return mergeEdges(allEdges(), toolingReadEdges(files, { tree }));
}

export function mergeEdges(a, b) {
  const out = {};
  for (const src of [a, b])
    for (const [reader, reads] of Object.entries(src)) out[reader] = [...new Set([...(out[reader] ?? []), ...reads])];
  return out;
}

export function classify(files, { forceFull = false, crates = rustCrates(), edges, reach, readers, tree } = {}) {
  if (forceFull) return { full: true, affected: false, rust: true };
  const list = (files || []).map(posix).filter(Boolean);
  if (list.some((f) => AHEAD_JOB_FILES.includes(f))) return { full: true, affected: false, rust: true };
  const rust = list.some((f) => reachesRust(f, crates) || RUST_JOB_FILES.includes(f));
  const narrow = new Set(narrowed(list, { reach, tree }));
  let affected = false;
  for (const file of list) {
    if (isGateOnlyTooling(file)) {
      edges ??= readEdges([], { tree });
      if (Object.values(edges).some((reads) => reads.some((d) => matchesGateRead(file, d)))) affected = true;
      continue;
    }
    if (narrow.has(file)) {
      readers ??= readersOf([...narrow], tree ?? rootTree());
      if (Object.values(readers).some((reads) => reads.includes(file))) affected = true;
      continue;
    }
    if (isGateFile(file)) return { full: true, affected: false, rust };
    if (isDoc(file)) continue;
    if (isNonVitestFile(file)) continue;
    if (FULL_TRIGGERS.some((t) => matchesPrefix(file, t))) return { full: true, affected: false, rust };
    if (isRustFile(file) && !PRODUCT_DIRS.test(file)) continue;
    if (PRODUCT_DIRS.test(file)) affected = true;
    else return { full: true, affected: false, rust };
  }
  return { full: false, affected, rust };
}

export function affectedFilters(files, edges = readEdges(), base = 'origin/main') {
  const list = (files || []).map(posix).filter(Boolean);
  const filters = [`...[${base}]`];
  for (const [reader, reads] of Object.entries(edges)) {
    if (reads.some((dir) => list.some((f) => matchesGateRead(f, dir)))) filters.push(`./${reader}`);
  }
  return filters;
}

export function buildFilters(files, edges = readEdges(), base = 'origin/main') {
  const filters = affectedFilters(files, edges, base);
  const out = new Set(filters);
  for (const [reader, reads] of Object.entries(edges)) {
    if (!filters.includes(`./${reader}`)) continue;
    for (const dir of reads) out.add(`./${dir}`);
  }
  return [...out];
}

export function runsEverything(env) {
  return env.GITHUB_REF === 'refs/heads/main' && env.GITHUB_EVENT_NAME === 'push' && !env.MAIN_BASE;
}

let _shardList;
function getShardList() {
  if (!_shardList) {
    const pkgs = testPackages(fileURLToPath(new URL('../..', import.meta.url)));
    _shardList = shardList(pkgs, shardCount(pkgs));
  }
  return _shardList;
}
export const SHARD_COUNT = (() => {
  try {
    return shardCount(testPackages(fileURLToPath(new URL('../..', import.meta.url))));
  } catch {
    return 0;
  }
})();

export function shardMatrix(flags, tested = [], list = getShardList()) {
  const all = list.map((_, i) => `${i + 1}/${list.length}`);
  if (flags.full) return all;
  if (!flags.affected) return ['changed'];
  if (tested !== null && !tested.some((name) => SPLIT[name])) return ['changed'];
  if (tested === null || tested.some((name) => !list.some((s) => s.names.includes(name)))) return all;
  const wanted = new Set(tested);
  return all.filter((_, i) => list[i].names.some((name) => wanted.has(name)));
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
  /\.(?:test|spec|compare)\.[cm]?[jt]sx?$/.test(f) ||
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

export function sealNeeded(flags, results) {
  const problems = [];
  const always = ['changes', 'gates', 'build'];
  for (const name of always) {
    const r = results[name];
    if (name === 'build' && (flags.reused || flags.buildSkipped) && r === 'skipped') continue;
    if (r !== 'success') problems.push(`${name} was ${r || 'missing'} (required)`);
  }
  if (flags.buildTargeted && !flags.reused && results['build-targeted'] !== 'success') {
    problems.push(`build-targeted was ${results['build-targeted'] || 'missing'} (targeted build/typecheck required)`);
  }
  const testsNeeded = flags.full || flags.affected;
  if (testsNeeded && !flags.targetedTests && results['tests-full'] !== 'success') {
    problems.push(`tests-full was ${results['tests-full'] || 'missing'} (${flags.full ? 'full run' : 'affected run'} required)`);
  }
  if (flags.targetedTests && !flags.targetedInline && results['tests-targeted'] !== 'success') {
    problems.push(`tests-targeted was ${results['tests-targeted'] || 'missing'} (targeted interaction/affected run required)`);
  }
  if (flags.rust && results.rust !== 'success') problems.push(`rust was ${results.rust || 'missing'} (the change reaches Rust)`);
  if (flags.look && results.look !== 'success') problems.push(`look was ${results.look || 'missing'} (the change draws a Customer room)`);
  if (flags.toolingTests && !flags.gatesReused && !flags.toolingSkipped && results['tooling-tests'] !== 'success')
    problems.push(`tooling-tests was ${results['tooling-tests'] || 'missing'} (every tooling test shard is required)`);
  if (flags.toolingTargeted && !flags.toolingInline && results['tooling-targeted'] !== 'success')
    problems.push(`tooling-targeted was ${results['tooling-targeted'] || 'missing'} (targeted tooling tests required)`);
  if (flags.rules && results.rules !== 'success')
    problems.push(
      `rules was ${results.rules || 'missing'} (main's rules judge every pull request${results.rules ? '' : ': merge origin/main and push, so CI runs the Rules from main job'})`,
    );
  const ranRed = (r) => r !== undefined && r !== 'success' && r !== 'skipped';
  for (const [name, needed] of [
    ['build-targeted', Boolean(flags.buildTargeted && !flags.reused)],
    ['tests-full', testsNeeded && !flags.targetedTests],
    ['tests-targeted', Boolean(flags.targetedTests && !flags.targetedInline)],
    ['tooling-targeted', Boolean(flags.toolingTargeted && !flags.toolingInline)],
    ['rust', flags.rust],
    ['look', flags.look],
    ['rules', flags.rules],
  ]) {
    if (!needed && ranRed(results[name])) problems.push(`${name} ran and was ${results[name]} (a job that ran red stays red)`);
  }
  return problems;
}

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

export function bareShards(matrix, list = getShardList()) {
  return matrix.filter((id) => {
    const m = /^(\d+)\/(\d+)$/.exec(id);
    return m !== null && Number(m[2]) === list.length && !needsServices(list[Number(m[1]) - 1]);
  });
}

export function evmShards(matrix, list = getShardList()) {
  return matrix.filter((id) => {
    const m = /^(\d+)\/(\d+)$/.exec(id);
    return m === null || Number(m[2]) !== list.length || needsEvm(list[Number(m[1]) - 1]);
  });
}

export function javaShards(matrix, list = getShardList()) {
  return matrix.filter((id) => {
    const m = /^(\d+)\/(\d+)$/.exec(id);
    return m === null || Number(m[2]) !== list.length || needsJava(list[Number(m[1]) - 1]);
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

function githubOutput(flags, tested = []) {
  const lines = Object.entries(flags).map(([k, v]) => `${k}=${v ? 'true' : 'false'}`);
  const dest = process.env.GITHUB_OUTPUT;
  if (dest) writeFileSync(dest, `${lines.join('\n')}\n`, { flag: 'a' });
  for (const line of lines) console.log(line);
  if (tested === null) console.log('turbo could not list the tested packages: all the shards run');
  else if (tested.length) console.log(`tested packages (${tested.length}): ${tested.join(' ')}`);
  const matrix = shardMatrix(flags, tested);
  const shards = `shards=${JSON.stringify(matrix)}`;
  const bare = `bare=${JSON.stringify(bareShards(matrix))}`;
  const evm = `evm=${JSON.stringify(evmShards(matrix))}`;
  const java = `java=${JSON.stringify(javaShards(matrix))}`;
  if (dest) writeFileSync(dest, `${shards}\n${bare}\n${evm}\n${java}\n`, { flag: 'a' });
  console.log(shards);
  console.log(bare);
  console.log(evm);
  console.log(java);
}

function runSeal() {
  const flags = {
    full: process.env.FULL === 'true',
    affected: process.env.AFFECTED === 'true',
    rust: process.env.RUST === 'true',
    look: process.env.LOOK === 'true',
    rules: process.env.RULES === 'true',
    toolingTests: Boolean(process.env.TOOLING_TESTS),
    toolingSkipped: process.env.TOOLING_MODE === 'skip' || process.env.TOOLING_MODE === 'targeted',
    toolingTargeted: process.env.TOOLING_MODE === 'targeted',
    toolingInline: process.env.TOOLING_INLINE === 'true',
    targetedInline: process.env.TARGETED_INLINE === 'true',
    targetedTests: process.env.TESTS_MODE === 'targeted',
    buildTargeted: process.env.BUILD_MODE === 'targeted',
    buildSkipped: process.env.BUILD_MODE === 'reuse' || process.env.BUILD_MODE === 'none' || process.env.BUILD_MODE === 'targeted',
    reused: Boolean(process.env.REUSED),
    gatesReused: Boolean(process.env.GATES_REUSED),
  };
  const results = {
    changes: process.env.CHANGES,
    gates: process.env.GATES,
    'tooling-tests': process.env.TOOLING_TESTS,
    'tooling-targeted': process.env.TOOLING_TARGETED,
    rules: process.env.RULES_RESULT,
    build: process.env.BUILD,
    'build-targeted': process.env.BUILD_TARGETED,
    'tests-full': process.env.T_FULL,
    'tests-targeted': process.env.T_TARGETED,
    rust: process.env.RUST_RESULT,
    look: process.env.LOOK_RESULT,
  };
  const problems = sealNeeded(flags, results);
  if (problems.length) {
    console.error('✖ CI merge seal failed:');
    for (const p of problems) {
      console.error(`  - ${p}`);
      console.error(`::error title=CI merge seal::${p}`);
    }
    process.exit(1);
  }
  for (const [what, run] of [
    ['the tests', process.env.REUSED],
    ['the Doctrine gates', process.env.GATES_REUSED],
  ])
    if (run) console.log(`${what}: pull request CI run ${run} passed this exact tree (tooling/ci/main-reuse.mjs)`);
  console.log('✓ CI merge seal: required jobs succeeded');
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const args = process.argv.slice(2);
  if (args.includes('--seal')) {
    runSeal();
    process.exit(0);
  }

  const filesIdx = args.indexOf('--files');
  let files;
  let forceFull = runsEverything(process.env);
  if (filesIdx >= 0) files = args.slice(filesIdx + 1);
  else files = gitChangedFiles();
  if (args.includes('--filters') || args.includes('--build-filters')) {
    const ws = loadWorkspace();
    const crossReads = scanFileExactCrossReads(undefined, ws);
    const exactEdges = mergeEdges(exactCrossReadEdgesForFiles(files, crossReads), toolingReadEdges(files));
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
  flags.look = process.env.GITHUB_EVENT_NAME === 'pull_request' && reachesLook(files);
  if (args.includes('--github-output')) {
    const ws = loadWorkspace();
    const crossReads = scanFileExactCrossReads(undefined, ws);
    const tEdges = toolingReadEdges(files);
    const extraDirs = Object.entries(tEdges)
      .filter(([, reads]) => reads.some((dir) => files.some((f) => matchesPrefix(f, dir))))
      .map(([reader]) => reader);
    const customerFiles = customerBuildFiles(files);
    const built =
      flags.affected && !flags.full ? affectedPackagesForTask(customerFiles, { ws, task: 'build', crossReads, extraDirs }).packages : [];
    const tested =
      flags.affected && !flags.full ? affectedPackagesForTask(files, { ws, task: 'test', crossReads, extraDirs }).packages : [];
    flags.customer = buildsCustomer(flags, built);
    githubOutput(flags, tested);
    console.log(rustCratesLine);
  } else console.log(JSON.stringify({ files, flags, rust_crates: rustCratesLine.slice('rust_crates='.length) }, null, 2));
}
