#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { reachesRust, rustCrates } from './ci-affected.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const posix = (p) => p.replace(/\\/g, '/');

export function crateGraph(metadata, root = metadata.workspace_root) {
  const members = new Set(metadata.workspace_members);
  const rel = (p) => posix(relative(root, p));
  return metadata.packages
    .filter((p) => members.has(p.id))
    .map((p) => ({
      name: p.name,
      dir: rel(dirname(p.manifest_path)),
      deps: p.dependencies.filter((d) => d.path).map((d) => rel(d.path)),
    }));
}

export function scopeArgs(scope, graph) {
  const dirs = String(scope ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!dirs.length || dirs.includes('workspace')) return ['--workspace'];
  const known = new Set(graph.flatMap((c) => [c.dir, ...c.deps]));
  if (dirs.some((d) => !known.has(d))) return ['--workspace'];
  const picked = new Set(dirs);
  for (let grew = true; grew;) {
    grew = false;
    for (const c of graph)
      if (!picked.has(c.dir) && c.deps.some((d) => picked.has(d))) {
        picked.add(c.dir);
        grew = true;
      }
  }
  const names = graph
    .filter((c) => picked.has(c.dir))
    .map((c) => c.name)
    .sort();
  if (names.length === graph.length) return ['--workspace'];
  return names.flatMap((n) => ['-p', n]);
}

export const SPLIT = ['svc-bank', 'svc-ledger'];
export const SHARDS = { 'svc-bank': 3, 'svc-ledger': 4 };
/**
 * Seconds on GitHub of the integration tests that take more than five, each a search that keeps all four cores busy. So they are dealt out
 * by what they take. All the others are alike, about an eighth of a second each. A name that is gone, or not here, only makes the parts uneven.
 */
export const SECONDS = {
  'invariants::a_book_of_accepted_posts_conserves_every_asset_and_keeps_every_balance_in_its_sign': 8,
  'invariants::a_retried_post_matches_its_booking_exactly_when_it_moves_the_same_money': 10,
  'invariants::every_own_funds_post_a_recipe_builds_can_be_reversed_by_an_operator': 9,
  'invariants::every_post_a_recipe_builds_from_inputs_it_accepts_is_a_valid_post': 9,
  'invariants::the_chain_hash_changes_with_every_field_and_only_with_one': 8,
  'invariants_pg::the_book_a_concurrent_search_writes_reconciles_verifies_and_matches_its_model': 21,
};
const OTHERS = 1 / 8;
export const PARTS = [...SPLIT, 'rest'];
export const CI_PARTS = [...SPLIT.flatMap((c) => (SHARDS[c] ? Array.from({ length: SHARDS[c] }, (_, i) => `${c}-${i + 1}`) : [c])), 'rest'];
const ALL_PARTS = new Set([...PARTS, ...CI_PARTS]);

export function partInfo(part) {
  if (!ALL_PARTS.has(part)) throw new Error(`rust-scope: no part ${part}; the parts are ${CI_PARTS.join(', ')}`);
  if (part === 'rest') return { crate: null, shard: 1, shards: 1, cacheGroup: 'rest', saveCache: true };
  const m = /^(.+)-(\d+)$/.exec(part);
  if (m && SHARDS[m[1]]) {
    const shard = Number(m[2]);
    return { crate: m[1], shard, shards: SHARDS[m[1]], cacheGroup: m[1], saveCache: shard === 1 };
  }
  return { crate: part, shard: 1, shards: 1, cacheGroup: part, saveCache: true };
}

export function partArgs(part, args, graph) {
  const info = partInfo(part);
  const all = graph.map((c) => c.name);
  const gone = SPLIT.filter((n) => !all.includes(n));
  if (gone.length) throw new Error(`rust-scope: SPLIT names ${gone.join(', ')}, which the workspace does not hold`);
  const inScope = args.includes('--workspace') ? all : args.filter((a, i) => args[i - 1] === '-p');
  return inScope
    .filter((n) => (info.crate === null ? !SPLIT.includes(n) : n === info.crate))
    .sort()
    .flatMap((n) => ['-p', n]);
}

/** The parts that test something in this scope: a machine for each of the others only set itself up. */
export const partsWithTests = (args, graph) => CI_PARTS.filter((part) => partArgs(part, args, graph).length > 0);

export function parseListedTests(output) {
  const names = new Set();
  for (const raw of String(output ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    if (line.endsWith(': test')) names.add(line.slice(0, -': test'.length));
  }
  return [...names].sort();
}

/** This part's tests: the longest goes first, and each to the part that has the least to do so far. */
export function shardSlice(tests, shard, shards, seconds = SECONDS) {
  if (!Number.isInteger(shard) || !Number.isInteger(shards) || shard < 1 || shard > shards)
    throw new Error(`rust-scope: invalid shard ${shard}/${shards}`);
  const takes = (test) => seconds[test] ?? OTHERS;
  const parts = Array.from({ length: shards }, () => ({ tests: [], sum: 0 }));
  for (const test of [...tests].sort((a, b) => takes(b) - takes(a))) {
    const least = parts.reduce((a, b) => (b.sum < a.sum ? b : a));
    least.tests.push(test);
    least.sum += takes(test);
  }
  return parts[shard - 1].tests.sort();
}

export function integrationTargets(metadata, crate) {
  const pkg = metadata.packages.find((p) => p.name === crate);
  if (!pkg) throw new Error(`rust-scope: crate ${crate} missing from cargo metadata`);
  return (pkg.targets ?? [])
    .filter((t) => Array.isArray(t.kind) && t.kind.includes('test'))
    .map((t) => t.name)
    .sort();
}

function readMetadata() {
  const out = execFileSync('cargo', ['metadata', '--format-version', '1', '--no-deps', '--locked'], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return JSON.parse(out);
}

function lockHash() {
  const h = createHash('sha256');
  for (const f of ['Cargo.lock', 'rust-toolchain.toml']) h.update(readFileSync(join(ROOT, f)));
  return h.digest('hex').slice(0, 16);
}

function runCommand(prefix, args) {
  const [cmd, ...rest] = [...prefix, ...args];
  execFileSync(cmd, rest, { cwd: ROOT, stdio: 'inherit' });
}

function runPart(argv) {
  let part = null;
  let noFailFast = false;
  let prefix = [];
  let i = 0;
  for (; i < argv.length; i++) {
    if (argv[i] === '--') {
      i++;
      break;
    }
    if (argv[i] === '--no-fail-fast') noFailFast = true;
    else if (argv[i] === '--prefix') prefix = argv[++i].split(/\s+/).filter(Boolean);
    else if (!part) part = argv[i];
    else break;
  }
  const pkgArgs = argv.slice(i).filter(Boolean);
  if (!pkgArgs.length) return;
  const info = partInfo(part);
  const extra = noFailFast ? ['--no-fail-fast'] : [];
  if (info.shards === 1) {
    runCommand(prefix, ['cargo', 'test', ...pkgArgs, '--locked', ...extra]);
    return;
  }
  const metadata = readMetadata();
  const targets = integrationTargets(metadata, info.crate);
  if (targets.length !== 1 || targets[0] !== 'it')
    throw new Error(`rust-scope: expected only integration test target 'it' for ${info.crate}, found [${targets.join(', ')}]`);
  if (info.shard === 1) {
    const pkg = metadata.packages.find((p) => p.name === info.crate);
    const hasLib = (pkg.targets ?? []).some((t) => Array.isArray(t.kind) && t.kind.includes('lib'));
    const hasBin = (pkg.targets ?? []).some((t) => Array.isArray(t.kind) && t.kind.includes('bin'));
    const unitFlags = [...(hasLib ? ['--lib'] : []), ...(hasBin ? ['--bins'] : [])];
    if (unitFlags.length) runCommand(prefix, ['cargo', 'test', '-p', info.crate, '--locked', ...unitFlags, ...extra]);
    if (hasLib) runCommand(prefix, ['cargo', 'test', '-p', info.crate, '--locked', '--doc', ...extra]);
  }
  const listed = execFileSync('cargo', ['test', '-p', info.crate, '--locked', '--test', 'it', '--', '--list', '--format', 'terse'], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  const all = parseListedTests(listed);
  if (!all.length) throw new Error(`rust-scope: no integration tests listed for ${info.crate}`);
  const mine = shardSlice(all, info.shard, info.shards);
  console.log(`rust-scope: ${part} running ${mine.length} of ${all.length} integration test(s) for ${info.crate}`);
  const CHUNK = 500;
  for (let off = 0; off < mine.length; off += CHUNK) {
    runCommand(prefix, [
      'cargo',
      'test',
      '-p',
      info.crate,
      '--locked',
      '--test',
      'it',
      ...extra,
      '--',
      '--exact',
      ...mine.slice(off, off + CHUNK),
    ]);
  }
}

export const BASE_MTIME_SEC = 1_700_000_000;
const CACHE_MANIFEST_REL = 'target/debug/.cache-file-hashes.json';

function maxMtimeSec(dir) {
  if (!existsSync(dir)) return 0;
  let max = 0;
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const full = join(d, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.isFile()) {
        const s = statSync(full).mtimeMs / 1000;
        if (s > max) max = s;
      }
    }
  };
  walk(dir);
  return max;
}

export function syncRustMtimes({
  root = ROOT,
  files,
  manifestPath = join(root, CACHE_MANIFEST_REL),
  fingerprintDir = join(root, 'target/debug/.fingerprint'),
  nowSec = Math.ceil(Date.now() / 1000),
} = {}) {
  const hasManifest = existsSync(manifestPath);
  const hasFingerprints = existsSync(fingerprintDir) && readdirSync(fingerprintDir).length > 0;
  let prev = null;
  if (hasManifest) {
    try {
      prev = JSON.parse(readFileSync(manifestPath, 'utf8'));
    } catch {
      prev = null;
    }
  }
  const failClosed = hasFingerprints && !prev;
  const targetMax = hasFingerprints ? Math.ceil(maxMtimeSec(fingerprintDir)) : 0;
  const freshMtime = Math.max(nowSec, targetMax) + 2;
  const next = {};
  let unchanged = 0;
  let changed = 0;
  let deleted = 0;

  for (const rel of files) {
    const full = join(root, rel);
    if (!existsSync(full)) continue;
    const sha = createHash('sha256').update(readFileSync(full)).digest('hex');
    if (failClosed) {
      utimesSync(full, freshMtime, freshMtime);
      next[rel] = { sha, mtime: freshMtime };
      changed++;
    } else if (!prev) {
      utimesSync(full, BASE_MTIME_SEC, BASE_MTIME_SEC);
      next[rel] = { sha, mtime: BASE_MTIME_SEC };
      unchanged++;
    } else if (prev[rel] && prev[rel].sha === sha && Number.isFinite(prev[rel].mtime)) {
      utimesSync(full, prev[rel].mtime, prev[rel].mtime);
      next[rel] = { sha, mtime: prev[rel].mtime };
      unchanged++;
    } else {
      utimesSync(full, freshMtime, freshMtime);
      next[rel] = { sha, mtime: freshMtime };
      changed++;
    }
  }

  if (prev) {
    const touchedManifests = new Set();
    for (const rel of Object.keys(prev)) {
      if (rel in next) continue;
      deleted++;
      const m = /^(crates\/(?:vendor\/)?[^/]+)\//.exec(rel);
      if (m) touchedManifests.add(`${m[1]}/Cargo.toml`);
      touchedManifests.add('Cargo.toml');
    }
    for (const rel of touchedManifests) {
      const full = join(root, rel);
      if (existsSync(full)) {
        utimesSync(full, freshMtime, freshMtime);
        if (next[rel]) next[rel].mtime = freshMtime;
      }
    }
  }

  mkdirSync(dirname(manifestPath), { recursive: true });
  writeFileSync(manifestPath, JSON.stringify(next));
  return { unchanged, changed, deleted, failClosed, total: Object.keys(next).length };
}

function trackedRustInputs(root = ROOT) {
  const crates = rustCrates(root);
  const out = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return out
    .split(/\r?\n/)
    .filter((f) => f && reachesRust(f, crates))
    .sort();
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const argv = process.argv.slice(2);
  if (argv[0] === '--run-part') runPart(argv.slice(1));
  else if (argv[0] === '--sync-mtimes') {
    const r = syncRustMtimes({ root: ROOT, files: trackedRustInputs(ROOT) });
    console.log(
      `rust-scope: synced mtimes for ${r.total} Rust input(s) (${r.unchanged} unchanged, ${r.changed} changed, ${r.deleted} deleted${r.failClosed ? ', fail-closed' : ''})`,
    );
  } else if (argv[0] === '--cache-meta') {
    const cacheGroup = argv[1] === 'check' ? 'check' : partInfo(argv[1]).cacheGroup;
    const saveCache = argv[1] === 'check' ? true : partInfo(argv[1]).saveCache;
    const os = process.env.RUNNER_OS || process.platform;
    // The crates' own tree, never the commit: a copy for every merge filled GitHub's 10 GB, and the parts whose copy it threw
    // out compiled from scratch (project-state decision PR #5549).
    const crates = execFileSync('git', ['rev-parse', 'HEAD:crates'], { cwd: ROOT, encoding: 'utf8' }).trim();
    const hash = lockHash();
    console.log(`cache_group=${cacheGroup}`);
    console.log(`save_cache=${saveCache}`);
    console.log(`cache_key=rust-main-v2-${os}-${cacheGroup}-${hash}-${crates}`);
    console.log(`cache_restore=rust-main-v2-${os}-${cacheGroup}-${hash}-`);
  } else if (argv[0] === '--parts') {
    const metadata = readMetadata();
    const graph = crateGraph(metadata, realpathSync(metadata.workspace_root));
    console.log(JSON.stringify(partsWithTests(scopeArgs(argv.slice(1).join(' '), graph), graph)));
  } else {
    const part = argv[0] === '--part' ? argv[1] : undefined;
    const scope = (part === undefined ? argv : argv.slice(2)).join(' ');
    if (part === undefined && (!scope.trim() || scope.trim() === 'workspace')) console.log('--workspace');
    else {
      const metadata = readMetadata();
      const graph = crateGraph(metadata, realpathSync(metadata.workspace_root));
      const args = scopeArgs(scope, graph);
      console.log((part === undefined ? args : partArgs(part, args, graph)).join(' '));
    }
  }
}
