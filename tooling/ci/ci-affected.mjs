#!/usr/bin/env node
/**
 * CI affected-path classifier.
 *
 * A pull request runs the tests of what it changed, not the whole suite:
 *   full     — a change on the run-everything list (events, ledger-client, config, auth, lockfile, turbo and
 *              tsconfig, tooling, workflows, gate files) or any path outside the product dirs;
 *   affected — turbo runs the changed packages, their dependents and the readers listed in
 *              tooling/ci/test-read-edges.json (`--filters` prints the turbo filters);
 *              A lint rule or a gate's baseline file (isGateOnlyTooling) runs only the product tests that read it, and
 *              so does a change that reaches no journey (narrowed).
 *   neither  — docs only, or gate-only tooling no product test reads; the seal then needs no test job.
 * Apart from those, `rust` says whether CI's Rust job runs (format, clippy, tests: `pnpm rust:check`): a change to a
 * Rust file (isRustFile), to a TypeScript service a crate replaces (its code and the recorded answers the crate's tests
 * read: rustCrates), to what defines that job, and every run-everything run. A change to Rust files alone runs no
 * TypeScript tests. `rust_crates` (rustScope) says which crates that job builds and tests.
 *
 *   node tooling/ci/ci-affected.mjs --files services/svc-protocol/src/x.ts
 *   node tooling/ci/ci-affected.mjs --github-output
 *   node tooling/ci/ci-affected.mjs --filters
 *   node tooling/ci/ci-affected.mjs --seal
 *
 * `push:main` classifies what changed since main's newest green CI run (MAIN_BASE, tooling/ci/main-base.mjs), and as full
 * when there is none, on the day's first run, or after a red full run (project-state#4566).
 */
import { execFileSync } from 'node:child_process';
import { readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { allEdges, pathReadEdges } from './cross-package-reads.mjs';
import { journeyTouch } from './journey-touch.mjs';
import { reachesLook } from './look-paths.mjs';
import { SPLIT, needsServices, shardCount, shardList, testPackages } from './test-shards.mjs';
import { checkoutTree, covers, reachOf, readersOf } from './tooling-reach.mjs';

/** Run-everything list: a change here can break a consumer in any package, so the whole suite runs. */
export const FULL_TRIGGERS = [
  'tooling/',
  '.github/',
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'turbo.json',
  'tsconfig.base.json',
  // Not packages/contracts/: its dependents are turbo's to pick, and the readers of its files the read scan's.
  'packages/events/',
  // Imported by dozens of services (27 workspaces depend on ledger-client, 33 on config).
  'packages/ledger-client/',
  'packages/config/',
  'packages/auth/',
];

/** Agent-rule and gate files are never docs-only, even though most of them are Markdown. */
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

/**
 * Tooling only the Doctrine gates job judges, which runs on every pull request: the lint rules (`tooling/lint/`, whose
 * own tests are tooling tests) and a gate's baseline file (`tooling/ci/*baseline*.json`, read by its gate). A change
 * there runs the product tests that read it (GATE_ONLY_READS through pathReadEdges: packages/config's copy-rule test
 * reads tooling/lint/), never the whole suite. Before this, 26 bug fixes a day took all sixteen shards only for deleting
 * lines from tooling/ci/conflict-keys-baseline.json, which no unit test reads (project-state#3379).
 */
export const GATE_ONLY_TOOLING = ['tooling/lint/'];
const BASELINE = /^tooling\/ci\/[^/]*baseline[^/]*\.json$/;
export const isGateOnlyTooling = (file) => BASELINE.test(posix(file)) || GATE_ONLY_TOOLING.some((d) => matchesPrefix(file, d));
/** The paths a product test may read that isGateOnlyTooling covers: the lint folder and today's baseline files. */
function gateOnlyReads(root = fileURLToPath(new URL('../..', import.meta.url))) {
  const baselines = readdirSync(`${root}/tooling/ci`)
    .filter((n) => BASELINE.test(`tooling/ci/${n}`))
    .map((n) => `tooling/ci/${n}`);
  return [...GATE_ONLY_TOOLING, ...baselines];
}

/**
 * The files of a change that reaches no journey whose tests are their readers' alone: tooling, .github and agent-rule
 * files (the run-everything list's `tooling/` and `.github/`, and the gate files) that no unit-test job runs or reads
 * (tooling-reach.mjs `tests`, scanned from the tree judged: ci.yml and what its test jobs execute, turbo's inputs, a
 * tooling workspace package). A change qualifies when it holds no product or Rust path and journey-touch.mjs picks no
 * journeys for it (journeyTouch `none` with the same scan's `journeys`: every path is one no journeys run executes or
 * reads, or tooling no journeys run reaches); anything else, or a tree that can't be scanned, keeps today's rules, so a
 * pull request that touches product code, the stack or a journey keeps its tests. Each narrowed file runs the tests of
 * the app, service and package folders whose files read it (tooling-reach.mjs readersOf), never the whole suite.
 * `tree`: the tree judged (this checkout's by default; the seal's, the head commit's); `reach`: its answer, given
 * (null: unscanned) or scanned only when the change could narrow. (Failure it prevents: in the 24 hours to 22 Nov 2026
 * 01:00 UTC, 32 of 179 merged pull requests touched no product path, and every one ran all sixteen unit-test shards on
 * every push, up to 9 minutes, for tooling no product test reads.)
 */
export function narrowed(files, { reach, tree } = {}) {
  const list = (files || []).map(posix).filter(Boolean);
  const candidates = narrowCandidates(list);
  if (!candidates.length) return [];
  if (reach === undefined) reach = reachOf(tree ?? rootTree());
  if (!reach) return [];
  if (journeyTouch(list, undefined, null, null, reach.journeys).mode !== 'none') return [];
  return candidates.filter((f) => !covers(reach.tests, f));
}

/** The files narrowed could take before any scan: none when the change holds a product or Rust path. A caller with no
 *  tree at hand (the seal) builds one only when this is not empty. */
export function narrowCandidates(files) {
  const list = (files || []).map(posix).filter(Boolean);
  if (!list.length || list.some((f) => PRODUCT_DIRS.test(f) || isRustFile(f))) return [];
  return list.filter(
    (f) =>
      !isGateOnlyTooling(f) &&
      (isGateFile(f) || FULL_TRIGGERS.some((t) => matchesPrefix(f, t))) &&
      (f.startsWith('tooling/') || f.startsWith('.github/') || isGateFile(f)),
  );
}

// This checkout's tree, listed once (null: it can't be listed, so nothing narrows).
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

/** Rust's own files: the code, every crate's manifest, the lock file, and the workspace's toolchain and lint config. */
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
/**
 * The crates in `crates/`, each named after the TypeScript service it replaces. While a crate is built beside its
 * TypeScript service, it is tested against that service's recorded answers, so a change there runs the Rust job before
 * main does; once it replaced the service (`crates/svc-tax`), the answers live in the crate's own fixtures. Read from
 * the folder, never kept by hand.
 */
export function rustCrates(root = fileURLToPath(new URL('../..', import.meta.url))) {
  try {
    return readdirSync(`${root}/crates`, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
  } catch {
    return [];
  }
}
/**
 * Files outside `crates/` that the crates' tests read (`include_str!`): the compose file that starts svc-tax
 * (crates/svc-tax/tests/boot.rs), and each crate's own records, `packages/<package>/procedures/<crate>.schema.json`
 * (crates/svc-tax/tests/procedure_samples.rs, refusal_coverage.rs; crates/svc-academy/tests/procedure_records.rs). Another
 * service's records reach no crate, so a change to them runs no Rust job.
 */
const RUST_READS = new Set([
  'docker-compose.apps.yml',
  // crates/svc-matching/tests/bus.rs: each engine event's subject is the one the catalog declares.
  'packages/events/src/catalog.ts',
  // crates/svc-matching/tests/boot.rs: the scrape job that reads matching's /metrics.
  'tooling/infra/prometheus.yaml',
  // crates/svc-matching/tests/ported_f_conformance.rs: the shared-conformance ADR and exchange-contract's enums.
  'docs/adr/2026-09-18-matching-shared-conformance.md',
  'packages/exchange-contract/src/schemas.ts',
  // crates/svc-agents/tests/boot.rs: the compose pins' env names are the ones .env.example documents.
  '.env.example',
  // crates/svc-bank: the jurisdiction list its account details check (src/partner_account/account_details.rs), and the
  // TEST owner values and published schema its global send test reads (tests/global_sim_db.rs).
  'packages/config/src/jurisdiction.ts',
  'tooling/profiles/test-owner-values/bank.json',
  'packages/contracts/procedures/svc-bank.schema.json',
  // crates/svc-dex/tests/boot.rs: the local-test refusal code is the one packages/config publishes.
  'packages/config/src/local-test-guard.ts',
]);
/** Source the Rust ledger's recorded tables come from (crates/svc-ledger/scripts/record-posting.mjs, checked in the Rust job). */
const RUST_READS_UNDER = ['packages/ledger-client/src/'];
const RECORDS_FILE = /^packages\/[^/]+\/procedures\/([^/]+)\.schema\.json$/;
/** A file the Rust job judges: a Rust file, a file the crates' tests read, or anything in a TypeScript service a crate replaces. */
export const reachesRust = (file, crates = rustCrates()) =>
  isRustFile(file) ||
  RUST_READS.has(posix(file)) ||
  RUST_READS_UNDER.some((dir) => posix(file).startsWith(dir)) ||
  crates.includes(RECORDS_FILE.exec(posix(file))?.[1] ?? '') ||
  crates.some((name) => posix(file).startsWith(`services/${name}/`));
/** What defines the Rust jobs (their steps, the `rust:check` script, and rust-scope.mjs's parts): a change to one runs them too. */
const RUST_JOB_FILES = ['.github/workflows/ci.yml', 'package.json', 'tooling/ci/rust-scope.mjs'];
/** What the year-ahead run takes (year-ahead.yml, nightly on main since #14664): the clock script, its compiled shift and
 *  the year-ahead Postgres. A change to one runs every Tests shard and Rust part here, and year-ahead.yml on its pull
 *  request, so it is proven on its own head; narrowed alone, a change to clock-ahead.sh ran only its tooling test (#12089). */
export const AHEAD_JOB_FILES = ['tooling/ci/clock-ahead.sh', 'tooling/ci/clock-shift.c', 'tooling/ci/postgres-ahead.sh'];
/**
 * Which crates the Rust jobs build and test (#12185): `workspace`, or the crate folders the change touched
 * (`crates/<crate>`, `crates/vendor/<crate>`), which tooling/ci/rust-scope.mjs widens to every crate that depends on
 * them, read from `cargo metadata`. Only a file inside one crate's folder narrows: crates/service-kit (every crate
 * depends on it), the lock file, the workspace's own config, a file the crates read from outside crates/, the job's own
 * definition and every run-everything run test the whole workspace, as main always does.
 */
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

/** True for a gate file: the agent rules, the CI and tooling directories, the workflows. */
export const isGateFile = (file) => GATE_FILES.some((g) => matchesPrefix(file, g)) || GATE_BASENAMES.has(posix(file).split('/').pop());

const isDoc = (file) => file.startsWith('docs/') || file.endsWith('.md');

/**
 * `edges` is tooling/ci/test-read-edges.json: tests in <reader> read files of each listed package. turbo's
 * dependents graph cannot see those reads, so the reader is selected whenever a package it reads changes.
 */
export function readEdges(files = [], { tree } = {}) {
  // Reads the scan finds count too, so a test that reads another package needs no edge-list entry to be selected. The
  // same function feeds turbo.json's generated inputs (cross-package-reads.mjs turboReadInputs), so the two agree. The
  // reads of gate-only tooling are added here only: a test reads them when it runs, which no typecheck or build hashes.
  // So are the readers of a change's narrowed files (narrowed), when it has any.
  const own = narrowed(files, { tree });
  return mergeEdges(mergeEdges(allEdges(), pathReadEdges(gateOnlyReads())), own.length ? readersOf(own, tree ?? rootTree()) : {});
}

export function mergeEdges(a, b) {
  const out = {};
  for (const src of [a, b])
    for (const [reader, reads] of Object.entries(src)) out[reader] = [...new Set([...(out[reader] ?? []), ...reads])];
  return out;
}

/**
 * full     — run every test (run-everything list, gate files, anything outside the product dirs, push to main).
 * affected — run the tests of the changed packages, their dependents, and the readers of what they changed.
 * Neither  — nothing to test (docs only, gate-only tooling no test reads, or narrowed files no test reads); the seal
 *            then needs no test job.
 * `edges` (readEdges' shape) says who reads gate-only tooling; read from the tree when one changed and none is given.
 * `tree` is the tree judged (narrowed; this checkout's by default); `reach` (tooling-reach.mjs reachOf's shape, null:
 * unscanned) and `readers` (readersOf's shape) stand in for its answers.
 */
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
      if (Object.values(edges).some((reads) => reads.some((d) => matchesPrefix(file, d)))) affected = true;
      continue;
    }
    // A change that reaches no journey: this file runs its readers' tests alone (narrowed).
    if (narrow.has(file)) {
      readers ??= readersOf([...narrow], tree ?? rootTree());
      if (Object.values(readers).some((reads) => reads.includes(file))) affected = true;
      continue;
    }
    if (isGateFile(file)) return { full: true, affected: false, rust };
    if (isDoc(file)) continue;
    if (FULL_TRIGGERS.some((t) => matchesPrefix(file, t))) return { full: true, affected: false, rust };
    if (isRustFile(file) && !PRODUCT_DIRS.test(file)) continue; // the Rust job tests it
    if (PRODUCT_DIRS.test(file)) affected = true;
    else return { full: true, affected: false, rust }; // unknown root path: run everything, never a silent skip
  }
  return { full: false, affected, rust };
}

/** turbo filters for an affected run: changed packages plus dependents, plus the readers of changed packages. */
export function affectedFilters(files, edges = readEdges(), base = 'origin/main') {
  const list = (files || []).map(posix).filter(Boolean);
  const filters = [`...[${base}]`];
  for (const [reader, reads] of Object.entries(edges)) {
    if (reads.some((dir) => list.some((f) => matchesPrefix(f, dir)))) filters.push(`./${reader}`);
  }
  return filters;
}

/**
 * Build filters: the affected filters plus every package a selected reader reads. A reader's own build can type its
 * tests too (apps/admin's next build does), and those tests import the read packages' sources, so their dependencies
 * must be built even when no declared dependency leads there. Tests keep using affectedFilters.
 */
export function buildFilters(files, edges = readEdges(), base = 'origin/main') {
  const filters = affectedFilters(files, edges, base);
  const out = new Set(filters);
  for (const [reader, reads] of Object.entries(edges)) {
    if (!filters.includes(`./${reader}`)) continue;
    for (const dir of reads) out.add(`./${dir}`);
  }
  return [...out];
}

/** A run that tests everything whatever changed: a push to main that main-base.mjs gave no base (MAIN_BASE). */
export function runsEverything(env) {
  return env.GITHUB_REF === 'refs/heads/main' && env.GITHUB_EVENT_NAME === 'push' && !env.MAIN_BASE;
}

// One shard per piece of each SPLIT package, and as many for the whole packages as keep each near WHOLE_SHARD_SECONDS
// (test-shards.mjs shardCount, by the measured seconds in test-seconds.json; #14466, #14586). Read from this checkout's
// own files, so the seal, which runs from main, holds a pull request to main's count.
const TEST_PACKAGES = testPackages(fileURLToPath(new URL('../..', import.meta.url)));
export const SHARD_COUNT = shardCount(TEST_PACKAGES);
const SHARD_LIST = shardList(TEST_PACKAGES, SHARD_COUNT);

/** The package whose Foundry fuzz and deploy check run in the shard that tests it, and always in the `changed` job. */
const PROTOCOL = '@intafaced/svc-protocol';

/**
 * The test job's matrix. A run-everything run is split SHARD_COUNT ways (tooling/ci/test-shards.mjs: the whole packages in
 * the first shards, then one shard per piece of each package in its SPLIT); an affected run is one job, `changed`,
 * unless it is wide: its tests include a SPLIT package (one too slow for one job). A wide run takes the shards that hold
 * a package it tests, every piece of a SPLIT one among them, and the shard holding svc-protocol, whose Foundry checks
 * the `changed` job always runs: every test the `changed` job would, numbered as in a run-everything run. When turbo
 * could not say which packages it tests (`tested` null), or names one in no shard, it takes all the shards. The seal
 * reads the matrix as one job: it is green only when every shard is.
 * (Failures it prevents: on 14 Nov 2026 every `changed` job whose packages held a SPLIT one took 17 to 37 minutes, runs
 * 43594422205, 43586760106, 43599805754 and 43616068781, against 1.8 to 6.5 for the others and 6.3 to 8.8 minutes wall
 * time for all sixteen shards. Then on 8 Dec a wide run of four packages, main run 48093287363, started all 34 shards
 * twice, now and a year ahead, where 11 held what it tested: about 24 runner-minutes of setup and unrelated tests
 * each time, project-state#4566.)
 */
export function shardMatrix(flags, tested = [], list = SHARD_LIST) {
  const all = list.map((_, i) => `${i + 1}/${list.length}`);
  if (flags.full) return all;
  if (!flags.affected) return ['changed'];
  if (tested !== null && !tested.some((name) => SPLIT[name])) return ['changed'];
  if (tested === null || tested.some((name) => !list.some((s) => s.names.includes(name)))) return all;
  const wanted = new Set([...tested, PROTOCOL]);
  return all.filter((_, i) => list[i].names.some((name) => wanted.has(name)));
}

/**
 * The packages an affected run's `pnpm test` runs, by turbo's own dry run over the same filters; null when turbo cannot
 * say, which shardMatrix reads as wide (more tests, never fewer).
 */
export function testedPackages(filters, run = (args) => execFileSync('pnpm', args, { encoding: 'utf8', maxBuffer: 64 << 20 })) {
  try {
    const dry = JSON.parse(run(['-s', 'turbo', 'run', 'test', '--dry-run=json', ...filters.map((f) => `--filter=${f}`)]));
    const names = dry.tasks.filter((t) => t.task === 'test' && t.command && t.command !== '<NONEXISTENT>').map((t) => t.package);
    return [...new Set(names)].sort();
  } catch {
    return null;
  }
}

/** What a pull request's look gate runs on (look-paths.mjs). The seal then needs its pass, as for the Rust job. */
export { reachesLook };

export function sealNeeded(flags, results) {
  const problems = [];
  const always = ['changes', 'gates', 'build'];
  for (const name of always) {
    const r = results[name];
    // A push to main whose pull request's CI passed this exact tree builds nothing (main-reuse.mjs): skipped, not missing.
    if (name === 'build' && flags.reused && r === 'skipped') continue;
    if (r !== 'success') problems.push(`${name} was ${r || 'missing'} (required)`);
  }
  // A skipped test job counts as a failure unless the classifier said there was nothing to test.
  const testsNeeded = flags.full || flags.affected;
  if (testsNeeded && results['tests-full'] !== 'success') {
    problems.push(`tests-full was ${results['tests-full'] || 'missing'} (${flags.full ? 'full run' : 'affected run'} required)`);
  }
  // The Rust job, when the change reaches Rust: skipped or missing is a failure then, as for the tests.
  if (flags.rust && results.rust !== 'success') problems.push(`rust was ${results.rust || 'missing'} (the change reaches Rust)`);
  // The look gate, when a pull request changes what a Customer room draws: skipped or missing is a failure then.
  if (flags.look && results.look !== 'success') problems.push(`look was ${results.look || 'missing'} (the change draws a Customer room)`);
  // The guards that judge a pull request by main's rules (ci.yml's Rules from main job, project-state#4413), on every pull
  // request: skipped or missing is a failure then. A run made before ci.yml had the job has none: merge origin/main and push.
  if (flags.rules && results.rules !== 'success')
    problems.push(
      `rules was ${results.rules || 'missing'} (main's rules judge every pull request${results.rules ? '' : ': merge origin/main and push, so CI runs the Rules from main job'})`,
    );
  // A job that ran and did not succeed is red whatever this classification says. The run's own `changes` job may judge
  // a different tree (the pull request merged onto main) and ask for tests this one doesn't; a red there must never
  // pass. (The CI review on 21b74e6e, 22 Nov 2026: a reader main gained after the branch point.)
  const ranRed = (r) => r !== undefined && r !== 'success' && r !== 'skipped';
  for (const [name, needed] of [
    ['tests-full', testsNeeded],
    ['rust', flags.rust],
    ['look', flags.look],
    ['rules', flags.rules],
  ]) {
    if (!needed && ranRed(results[name])) problems.push(`${name} ran and was ${results[name]} (a job that ran red stays red)`);
  }
  return problems;
}

/**
 * The commit turbo compares against (`...[<base>]`): where this head branched from the base branch, not the base
 * branch's tip. A re-run of an old pull_request run checks out that run's merge commit while `fetch-depth: 0` fetches
 * today's main, so `...[origin/main]` also selected every package main changed since: on 30 Oct, #6834's head selects
 * 37 packages against today's main and 19 against its merge-base, and its re-runs hung or failed (#6831, #6832, #6834).
 * Falls back to the branch tip when git cannot say.
 */
export function diffBase(run = (args) => execFileSync('git', args, { encoding: 'utf8' }), base = baseRef()) {
  try {
    const sha = run(['merge-base', base, 'HEAD']).trim();
    return /^[0-9a-f]{40}$/.test(sha) ? sha : base;
  } catch {
    return base;
  }
}

/** The base branch a pull request merges into, as a remote ref (origin/main outside a pull request). */
export function baseRef(env = process.env) {
  if (env.MAIN_BASE) return env.MAIN_BASE; // a push to main: its newest green run's commit (main-base.mjs)
  return env.GITHUB_BASE_REF ? `origin/${env.GITHUB_BASE_REF}` : 'origin/main';
}

/**
 * The numbered shards of `matrix` that need no services (test-shards.mjs NO_SERVICES): ci.yml's Tests job starts no
 * service container and skips test-infra for these. `changed` always gets them.
 */
export function bareShards(matrix, list = SHARD_LIST) {
  return matrix.filter((id) => {
    const m = /^(\d+)\/(\d+)$/.exec(id);
    return m !== null && Number(m[2]) === list.length && !needsServices(list[Number(m[1]) - 1]);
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
  if (dest) writeFileSync(dest, `${shards}\n${bare}\n`, { flag: 'a' });
  console.log(shards);
  console.log(bare);
}

function runSeal() {
  const flags = {
    full: process.env.FULL === 'true',
    affected: process.env.AFFECTED === 'true',
    rust: process.env.RUST === 'true',
    look: process.env.LOOK === 'true',
    rules: process.env.RULES === 'true',
    reused: Boolean(process.env.REUSED),
  };
  const results = {
    changes: process.env.CHANGES,
    gates: process.env.GATES,
    rules: process.env.RULES_RESULT,
    build: process.env.BUILD,
    'tests-full': process.env.T_FULL,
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
  if (args.includes('--filters')) {
    for (const f of affectedFilters(files, readEdges(files), diffBase())) console.log(f);
    process.exit(0);
  }
  if (args.includes('--build-filters')) {
    for (const f of buildFilters(files, readEdges(files), diffBase())) console.log(f);
    process.exit(0);
  }
  const flags = classify(files, { forceFull });
  // Written whether or not the Rust jobs run; they read it only when they do.
  const rustCratesLine = `rust_crates=${flags.rust ? rustScope(files, { forceFull }) : ''}`;
  if (args.includes('--github-output') && process.env.GITHUB_OUTPUT)
    writeFileSync(process.env.GITHUB_OUTPUT, `${rustCratesLine}\n`, { flag: 'a' });
  // Only a pull request's run: main's look is the daily look gate.
  flags.look = process.env.GITHUB_EVENT_NAME === 'pull_request' && reachesLook(files);
  if (args.includes('--github-output')) {
    githubOutput(flags, flags.affected && !flags.full ? testedPackages(affectedFilters(files, readEdges(files), diffBase())) : []);
    console.log(rustCratesLine);
  } else console.log(JSON.stringify({ files, flags, rust_crates: rustCratesLine.slice('rust_crates='.length) }, null, 2));
}
