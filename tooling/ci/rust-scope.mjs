#!/usr/bin/env node
/**
 * The cargo arguments that pick the crates the Rust jobs build and test (#12185). Given `rust_crates` from
 * tooling/ci/ci-affected.mjs (rustScope: `workspace`, or the crate folders a change touched), it prints `--workspace`,
 * or one `-p <crate>` for each touched crate and every workspace crate that depends on one of them, directly or
 * through another, by any kind of dependency (a dev-dependency's tests run against it too). The graph is read from
 * `cargo metadata`, never kept by hand. A folder no crate in the graph names, or a choice of every crate, prints
 * `--workspace`: never a silent skip.
 *
 *   node tooling/ci/rust-scope.mjs crates/svc-bank           # -p svc-bank -p svc-ledger
 *   node tooling/ci/rust-scope.mjs workspace                 # --workspace
 */
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { dirname, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const posix = (p) => p.replace(/\\/g, '/');

/** Each workspace crate: its name, its folder, and the folders of the path crates it depends on, all relative to `root`. */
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

/** The cargo arguments for the touched folders `dirs` (or the word `workspace`) on `graph` (crateGraph's shape). */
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

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const scope = process.argv.slice(2).join(' ');
  if (!scope.trim() || scope.trim() === 'workspace') console.log('--workspace');
  else {
    const out = execFileSync('cargo', ['metadata', '--format-version', '1', '--no-deps', '--locked'], {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    const metadata = JSON.parse(out);
    console.log(scopeArgs(scope, crateGraph(metadata, realpathSync(metadata.workspace_root))).join(' '));
  }
}
