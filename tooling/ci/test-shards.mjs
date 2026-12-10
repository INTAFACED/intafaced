#!/usr/bin/env node
/**
 * TEST SHARDS — splits the whole test suite across N parallel jobs on main (and on run-everything PRs).
 *
 * Every workspace with a `test` script belongs to exactly one shard, except the few in SPLIT: each of those runs in
 * pieces, one shard per piece, through vitest's own `--shard=<k>/<m>`, which splits the package's test files so the
 * pieces together run every file once. The other packages are weighed by their measured test seconds in CI
 * (test-seconds.json) and packed largest first into the lightest of the remaining shards, so the split is deterministic
 * and a new package lands in a shard without anyone editing a list. Nothing is skipped: the shards together are the
 * same set `pnpm test` runs.
 *
 *   node tooling/ci/test-shards.mjs --shard 2/16          the turbo filters for shard 2 of 16, one per line
 *   node tooling/ci/test-shards.mjs --vitest-shard 2/16   the piece (`k/m`) shard 2 runs of its one package, or nothing
 *   node tooling/ci/test-shards.mjs --plan 16             every shard with its weight (for reading, not for CI)
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const GROUPS = ['apps', 'services', 'packages', 'tooling'];
const ROOT = fileURLToPath(new URL('../../', import.meta.url));

/**
 * How long each package's tests take in CI, measured (tooling/ci/test-seconds.json, written by test-seconds.mjs from
 * main's runs). The shards are packed by these seconds; a package not measured yet is weighed by its test files at the
 * measured packages' seconds per file. (Failure it prevents: packed by file count, svc-notify, svc-protocol and
 * svc-token each looked light but took 159 to 270 s alone, so their shards ran 210 to 220 s against about 100 for the
 * others; and the pieces of the split packages ran 200 to 285 s. Main runs 47800333767 to 47811734580, 7 Dec 2026, #14466.)
 */
export function readSeconds(root = ROOT) {
  const file = join(root, 'tooling/ci/test-seconds.json');
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).seconds : {};
}

/**
 * The longest a shard's own tests should take. A package slower than this runs in pieces, one shard per piece, through
 * vitest's own `--shard=<k>/<m>`: as many pieces as it takes to bring each under it. Each Tests job also pays about
 * 100 s of setup before its tests, so this keeps a run-everything Tests job near 4 minutes.
 */
export const PIECE_SECONDS = 150;

/**
 * The most measured seconds the whole packages packed into one shard may sum to. They run three at once in their job
 * (`pnpm test --concurrency=3`), so a shard's wall time is less than its sum, but not by three: their vitest workers share
 * the runner's four cores. On 7 Dec 2026 a shard weighed 327 took 230 to 247 s of tests (svc-support and svc-execution,
 * weighed 117 and 78, took 185 and 173 s beside each other; CI run 47869550159, `Tests (3/30)` and `Tests a year ahead
 * (3/30)`), the slowest Tests job of the run, while a piece weighed near PIECE_SECONDS took 170 to 233 s. At one and a
 * half pieces, a whole shard ends with the pieces.
 */
export const WHOLE_SHARD_SECONDS = Math.round(PIECE_SECONDS * 1.5);

/** Packages too slow for one shard, and how many pieces each runs in, from their measured seconds. */
export function splitOf(seconds, limit = PIECE_SECONDS) {
  const out = {};
  for (const [name, s] of Object.entries(seconds)) if (s > limit) out[name] = Math.ceil(s / limit);
  return out;
}

export const SPLIT = splitOf(readSeconds());
const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;
const SKIP_DIRS = new Set(['node_modules', 'dist', '.next', '.turbo', 'coverage']);

function countTestFiles(dir) {
  let n = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) n += countTestFiles(join(dir, e.name));
    } else if (TEST_FILE.test(e.name)) n += 1;
  }
  return n;
}

/**
 * Every workspace that has a `test` script: { name, weight }, the weight its measured seconds (`seconds`), else its test
 * files at the measured packages' seconds per file.
 */
export function testPackages(root = process.cwd(), seconds = readSeconds(root)) {
  const found = [];
  for (const g of GROUPS) {
    if (!existsSync(join(root, g))) continue;
    for (const d of readdirSync(join(root, g)).sort()) {
      const file = join(root, g, d, 'package.json');
      if (!existsSync(file)) continue;
      const pkg = JSON.parse(readFileSync(file, 'utf8'));
      if (!pkg.scripts?.test) continue;
      found.push({ name: pkg.name, files: 1 + countTestFiles(join(root, g, d)) });
    }
  }
  const measured = found.filter((p) => seconds[p.name] !== undefined);
  const perFile =
    measured.reduce((n, p) => n + seconds[p.name], 0) /
      Math.max(
        1,
        measured.reduce((n, p) => n + p.files, 0),
      ) || 1;
  return found.map((p) => ({ name: p.name, weight: seconds[p.name] ?? Math.round(p.files * perFile) }));
}

/**
 * Packages whose tests use none of the Tests job's services (Postgres, Redis, NATS, the chains, the JDK): a shard holding
 * only these starts no service container and skips the test-infra setup, about 27 s of each of its jobs (14 s starting
 * the containers, 13 s of test-infra on main run 48201293167). It still writes the same test environment
 * (tooling/ci/test-env.sh), so turbo's hashes match main's cache, and REQUIRE_POSTGRES and REQUIRE_EVM_CHAIN stay set: a
 * test that starts to probe Postgres or a chain then fails on the missing server, never skips.
 * The Customer app: its vitest suites probed nothing on main run 48201293167 (`Tests (13/34)`, infra-verdict: "Nothing
 * in this run probed Postgres or a chain"), and the only files of it that name the stack's addresses are Playwright
 * journeys (`tests/*.pw.mjs`), which `pnpm test` does not run (project-state#4566).
 */
export const NO_SERVICES = new Set(['@intafaced/customer']);

/** Whether a shard ({ names }) needs the Tests job's services: unless every package of it is in `free`. */
export const needsServices = (shard, free = NO_SERVICES) => shard.names.some((name) => !free.has(name));

/** Longest-processing-time packing: heaviest package first into the lightest shard. Deterministic. */
export function plan(packages, count) {
  const shards = Array.from({ length: count }, () => ({ weight: 0, names: [] }));
  const order = [...packages].sort((a, b) => b.weight - a.weight || a.name.localeCompare(b.name));
  for (const p of order) {
    const lightest = shards.reduce((best, s) => (s.weight < best.weight ? s : best), shards[0]);
    lightest.weight += p.weight;
    lightest.names.push(p.name);
  }
  for (const s of shards) s.names.sort();
  return shards;
}

/**
 * Every shard of a run-everything run, in order: the whole packages packed into the first shards, then one shard per
 * piece of each SPLIT package. A shard is { names, piece }: its packages (turbo filters) and, for a piece, `k/m`.
 */
export function shardList(packages, count, split = SPLIT) {
  const pieces = packages
    .filter((p) => split[p.name])
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((p) => Array.from({ length: split[p.name] }, (_, i) => ({ weight: 0, names: [p.name], piece: `${i + 1}/${split[p.name]}` })));
  const whole = count - pieces.length;
  if (whole < 1) throw new Error(`${count} shards leave none for the packages outside SPLIT (${pieces.length} pieces)`);
  const packed = plan(
    packages.filter((p) => !split[p.name]),
    whole,
  ).map((s) => ({ ...s, piece: null }));
  return [...packed, ...pieces];
}

/**
 * How many shards a run-everything run takes: one per piece of each SPLIT package, and as few for the whole packages as
 * keep each at or under WHOLE_SHARD_SECONDS. Made from the measured seconds, so a refresh of test-seconds.json that moves
 * packages into or out of SPLIT moves the shard count with it. (Failure it prevents: a fixed count of 30 left the whole
 * packages four shards; a refresh that split two more packages would have left them two, of about 820 s each, #14586.)
 */
export function shardCount(packages, split = SPLIT, limit = WHOLE_SHARD_SECONDS) {
  const pieces = Object.entries(split)
    .filter(([name]) => packages.some((p) => p.name === name))
    .reduce((n, [, m]) => n + m, 0);
  const whole = packages.filter((p) => !split[p.name]);
  let n = Math.max(1, Math.ceil(whole.reduce((t, p) => t + p.weight, 0) / limit));
  while (n < whole.length && Math.max(...plan(whole, n).map((s) => s.weight)) > limit) n += 1;
  return pieces + n;
}

/**
 * Problems with a set of shards against the packages `pnpm test` runs: a package in no shard, a whole package in two
 * shards, a split package whose pieces are not exactly 1/m to m/m each once, a piece shard holding more than its one
 * package, or a shard with no package (an empty filter list would run everything). Empty means the shards run every
 * package's tests exactly once.
 */
export function coverage(list, packages) {
  const problems = [];
  const known = new Map(packages.map((p) => [p.name, p]));
  const whole = new Map();
  const pieces = new Map();
  list.forEach((s, i) => {
    if (!s.names.length) problems.push(`shard ${i + 1} has no package`);
    if (s.piece && s.names.length !== 1) problems.push(`shard ${i + 1} runs piece ${s.piece} of ${s.names.length} packages`);
    for (const n of s.names) {
      if (!known.has(n)) problems.push(`${n} has no test script`);
      if (s.piece) pieces.set(n, [...(pieces.get(n) ?? []), s.piece]);
      else whole.set(n, (whole.get(n) ?? 0) + 1);
    }
  });
  for (const name of known.keys()) {
    const w = whole.get(name) ?? 0;
    const p = pieces.get(name) ?? [];
    if (w + p.length === 0) problems.push(`${name} is in no shard`);
    else if (w > 1 || (w && p.length)) problems.push(`${name} runs more than once`);
    else if (p.length) {
      const m = Number(p[0].split('/')[1]);
      const want = Array.from({ length: m }, (_, i) => `${i + 1}/${m}`);
      if (JSON.stringify([...p].sort((a, b) => parseInt(a) - parseInt(b))) !== JSON.stringify(want))
        problems.push(`${name} runs pieces ${p.join(', ')}, not ${want.join(', ')}`);
    }
  }
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.includes('--plan')) {
    const count = Number(args[args.indexOf('--plan') + 1]);
    shardList(testPackages(), count).forEach((s, i) =>
      console.log(`${i + 1}/${count} ${s.piece ? `piece ${s.piece}` : `weight ${s.weight}`}: ${s.names.join(' ')}`),
    );
  } else if (args.includes('--shard') || args.includes('--vitest-shard')) {
    const flag = args.includes('--shard') ? '--shard' : '--vitest-shard';
    const m = /^(\d+)\/(\d+)$/.exec(args[args.indexOf(flag) + 1] ?? '');
    if (!m || Number(m[1]) < 1 || Number(m[1]) > Number(m[2])) {
      console.error(`usage: test-shards.mjs ${flag} <i>/<n>`);
      process.exit(2);
    }
    const all = testPackages();
    const list = shardList(all, Number(m[2]));
    const problems = coverage(list, all);
    // A SPLIT name that matches no package would quietly turn its pieces into whole-package shards.
    for (const name of Object.keys(SPLIT))
      if (!all.some((p) => p.name === name)) problems.push(`${name} is in SPLIT but has no test script`);
    if (problems.length) {
      for (const p of problems) console.error(`::error::the test shards do not run every package once: ${p}`);
      process.exit(1);
    }
    const shard = list[Number(m[1]) - 1];
    if (flag === '--shard') for (const name of shard.names) console.log(name);
    else if (shard.piece) console.log(shard.piece);
  } else {
    console.error('usage: test-shards.mjs --shard <i>/<n> | --vitest-shard <i>/<n> | --plan <n>');
    process.exit(2);
  }
}
