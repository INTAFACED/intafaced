#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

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

export const SPLIT = ['svc-bank', 'svc-ledger', 'svc-agents', 'svc-academy'];
export const SHARDS = { 'svc-bank': 3, 'svc-ledger': 2, 'svc-agents': 2 };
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

export function parseListedTests(output) {
  const names = new Set();
  for (const raw of String(output ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    if (line.endsWith(': test')) names.add(line.slice(0, -': test'.length));
  }
  return [...names].sort();
}

export function shardSlice(tests, shard, shards) {
  if (!Number.isInteger(shard) || !Number.isInteger(shards) || shard < 1 || shard > shards)
    throw new Error(`rust-scope: invalid shard ${shard}/${shards}`);
  return tests.filter((_, i) => i % shards === shard - 1);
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

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const argv = process.argv.slice(2);
  if (argv[0] === '--run-part') runPart(argv.slice(1));
  else if (argv[0] === '--cache-meta') {
    const info = partInfo(argv[1]);
    const os = process.env.RUNNER_OS || process.platform;
    const sha = process.env.GITHUB_SHA || 'local';
    const hash = lockHash();
    console.log(`cache_group=${info.cacheGroup}`);
    console.log(`save_cache=${info.saveCache}`);
    console.log(`cache_key=rust-main-${os}-${info.cacheGroup}-${hash}-${sha}`);
    console.log(`cache_restore=rust-main-${os}-${info.cacheGroup}-${hash}-`);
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
