#!/usr/bin/env node
/**
 * Lists the Rust code in `crates/` that nothing reaches (intafaced #12186): the compiler's own dead-code findings, with
 * every crate's public items counted too. The compiler only judges private items (a library's `pub` item is, to it,
 * reachable from outside), so for each crate this script copies the workspace to a scratch directory, turns the
 * crate's every `pub` into `pub(crate)`, and makes its binary (`src/main.rs`) and its one test binary (`tests/it.rs`)
 * modules of the library's test build, so the roots are exactly what runs: the binary's `main` (and with it every route
 * the server mounts), every `#[test]`, every unit test and every `#[macro_export]` macro. `cargo check` on that copy
 * then reports, as `dead_code` and `unused_imports`, each item no root reaches.
 *
 * Another crate may still reach an item this way: svc-ledger's tests use svc-agents' and svc-bank's clients, and every
 * service uses service-kit. So each finding in a crate others depend on is marked deprecated in a second copy, and a
 * dependent that uses it gets the compiler's deprecation warning: that finding is kept off the list, printed as
 * "kept: used by a dependent".
 *
 *   node tooling/scripts/rust-dead-code.mjs [--crate <name>]... [--json <file>]
 *
 * Prints one line per finding, `<path>:<line> <kind> <name>: <the compiler's words>`, then a count per crate; `--json <file>` also writes
 * both lists there as JSON. Exits 1 when it finds anything, 0 when the crates hold no unreached code, 2 when a copy fails to compile (the
 * rewrite met code it can't make crate-private: the compiler's errors are printed).
 */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** Every `.rs` file under `dir`, recursively. */
function rustFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...rustFiles(p));
    else if (name.endsWith('.rs')) out.push(p);
  }
  return out;
}

/**
 * `pub` turned `pub(crate)`, leaving `pub(...)` as it is. A `pub` inside a string or comment is changed too; that is
 * harmless for a compile that only looks for dead code (a raw string's text is never read).
 */
export function crateLocal(text) {
  return text.replace(/(^|[^A-Za-z0-9_#"'])pub(?=\s)(?!\s*\()/g, '$1pub(crate)');
}

/**
 * A binary's or test root's text as the module `root` of its own library: its own `crate::x` becomes
 * `crate::<root>::x`, the library's `<lib>::x` becomes `crate::x`.
 */
export function asModule(text, lib, root) {
  return text
    .replace(/(^|[^A-Za-z0-9_$])crate::/g, `$1crate::${root}::`)
    .replace(new RegExp(`(^|[^A-Za-z0-9_])(::)?${lib}::`, 'g'), '$1crate::')
    .replace(new RegExp(`^use ${lib};$`, 'gm'), '')
    .replaceAll('env!("CARGO_BIN_EXE_', 'concat!("CARGO_BIN_EXE_'); // set for test binaries only; the path is never run here
}

/** The workspace's member crates (`crates/*` with a Cargo.toml, `crates/vendor` aside). */
function members() {
  return readdirSync(join(ROOT, 'crates'))
    .filter((n) => n !== 'vendor' && existsSync(join(ROOT, 'crates', n, 'Cargo.toml')))
    .sort();
}

function libName(crate) {
  return crate.replaceAll('-', '_');
}

/**
 * A scratch copy of the workspace (sources and manifests, no build output); the repository's other top-level entries
 * are linked, for the files a crate includes from outside `crates/` (`include_str!("../../../docker-compose.apps.yml")`).
 */
function scratchCopy(dir) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  for (const n of readdirSync(ROOT)) {
    if (!['crates', 'target', '.git', 'Cargo.toml', 'Cargo.lock', 'rust-toolchain.toml', 'clippy.toml'].includes(n))
      symlinkSync(join(ROOT, n), join(dir, n));
  }
  for (const f of ['Cargo.toml', 'Cargo.lock', 'rust-toolchain.toml', 'clippy.toml']) cpSync(join(ROOT, f), join(dir, f));
  cpSync(join(ROOT, 'crates'), join(dir, 'crates'), {
    recursive: true,
    filter: (src) => !/\/target(\/|$)/.test(src) && !/\/node_modules(\/|$)/.test(src),
  });
}

/** Rewrites `crate` in the copy at `dir` so its test build's dead-code findings cover its public items. */
function rewrite(dir, crate) {
  const base = join(dir, 'crates', crate);
  const lib = libName(crate);
  for (const f of rustFiles(join(base, 'src'))) writeFileSync(f, crateLocal(readFileSync(f, 'utf8')));
  const tests = existsSync(join(base, 'tests')) ? rustFiles(join(base, 'tests')) : [];
  for (const f of tests) writeFileSync(f, asModule(readFileSync(f, 'utf8'), lib, 'dead_code_test_root'));
  const roots = [];
  if (existsSync(join(base, 'src/main.rs'))) {
    const bin = asModule(readFileSync(join(base, 'src/main.rs'), 'utf8'), lib, 'dead_code_bin_root');
    writeFileSync(join(base, 'src/main.rs'), bin.replace(/^(async )?fn main\(/m, 'pub(crate) $1fn main('));
    roots.push('#[cfg(test)]\n#[path = "main.rs"]\nmod dead_code_bin_root;');
    roots.push('#[cfg(test)]\n#[test]\nfn dead_code_bin_main() {\n    let _ = dead_code_bin_root::main;\n}');
  }
  if (existsSync(join(base, 'tests/it.rs'))) roots.push('#[cfg(test)]\n#[path = "../tests/it.rs"]\nmod dead_code_test_root;');
  const libRs = join(base, 'src/lib.rs');
  writeFileSync(libRs, `${readFileSync(libRs, 'utf8')}\n${roots.join('\n')}\n`);
}

/** Marks each root (a finding a dependent uses) `#[allow(dead_code)]` in the copy at `dir`: the compiler then counts it live. */
function markRoots(dir, roots) {
  const byFile = new Map();
  for (const f of roots) byFile.set(f.path, new Set([...(byFile.get(f.path) ?? []), f.line]));
  for (const [path, lines] of byFile) {
    const text = readFileSync(join(dir, path), 'utf8').split('\n');
    for (const l of lines) text[l - 1] = text[l - 1].replace(/^(\s*)/, '$1#[allow(dead_code, unused_imports)] ');
    writeFileSync(join(dir, path), text.join('\n'));
  }
}

/** The compiler's messages for the crate's library test build in the copy at `dir`. */
function check(dir, crate, target) {
  const r = spawnSync('cargo', ['check', '-p', crate, '--lib', '--profile', 'test', '--message-format=json', '--quiet'], {
    cwd: dir,
    encoding: 'utf8',
    maxBuffer: 1 << 30,
    env: { ...process.env, CARGO_TARGET_DIR: target, RUSTFLAGS: '' },
  });
  const msgs = r.stdout
    .split('\n')
    .filter((l) => l.startsWith('{'))
    .map((l) => JSON.parse(l))
    .filter((m) => m.reason === 'compiler-message' && m.target?.name === libName(crate))
    .map((m) => m.message);
  return { status: r.status, msgs, stderr: r.stderr };
}

const LINT = new Set(['dead_code', 'unused_imports']);

/** Findings from compiler messages: one per span the lint names (one message may name several items). */
function findings(crate, msgs, dir) {
  const out = [];
  for (const m of msgs) {
    if (!LINT.has(m.code?.code)) continue;
    const label = m.message;
    for (const s of m.spans.filter((x) => x.is_primary)) {
      const path = relative(dir, resolve(dir, s.file_name));
      const span = (s.text?.[0]?.text ?? '').slice(s.text?.[0]?.highlight_start - 1, s.text?.[0]?.highlight_end - 1);
      const name = span
        .split('::')
        .at(-1)
        .split(/\s+as\s+/)
        .at(-1); // an import's name is its last segment, or its rename
      out.push({ crate, path, line: s.line_start, kind: m.code.code, message: label, name });
    }
  }
  return out;
}

/** The member crates that name `crate` as a dependency of any kind (svc-ledger's tests name svc-agents and svc-bank). */
function dependents(crate) {
  return members().filter(
    (c) => c !== crate && new RegExp(`^${crate}\\s*=`, 'm').test(readFileSync(join(ROOT, 'crates', c, 'Cargo.toml'), 'utf8')),
  );
}

/**
 * Of `found`, the findings another crate uses: each is marked `#[deprecated(note = "rust-dead-code <n>")]` in a fresh
 * copy (its visibility as written), and the dependents' every target is checked; a `deprecated` warning in a dependent
 * that carries the note names a use. An import (`pub use`) can't be marked, so one a dependent might use through it is
 * kept when its name appears in a dependent's code.
 */
function usedElsewhere(dir, crate, deps, found, target) {
  scratchCopy(dir);
  const used = new Set();
  const byFile = new Map();
  found.forEach((f, i) => byFile.set(f.path, [...(byFile.get(f.path) ?? []), i]));
  const depText = deps
    .flatMap((c) =>
      ['src', 'tests'].filter((d) => existsSync(join(ROOT, 'crates', c, d))).flatMap((d) => rustFiles(join(ROOT, 'crates', c, d))),
    )
    .map((f) => readFileSync(f, 'utf8'))
    .join('\n');
  for (const [path, idx] of byFile) {
    const lines = readFileSync(join(dir, path), 'utf8').split('\n');
    const marked = new Set();
    for (const i of idx) {
      const f = found[i];
      if (f.kind === 'unused_imports') {
        // only a `pub use` reaches another crate
        let at = f.line - 1;
        while (at > 0 && !/^\s*(pub(\([^)]*\))?\s+)?use\b/.test(lines[at])) at--;
        if (/^\s*pub\s+use\b/.test(lines[at]) && new RegExp(`\\b${f.name}\\b`).test(depText)) used.add(i);
        continue;
      }
      if (marked.has(f.line)) continue;
      marked.add(f.line);
      lines[f.line - 1] = lines[f.line - 1].replace(/^(\s*)/, `$1#[deprecated(note = "rust-dead-code ${f.line}:${path}")] `);
    }
    writeFileSync(join(dir, path), lines.join('\n'));
  }
  const args = ['check', '--all-targets', '--message-format=json', '--quiet', ...deps.flatMap((c) => ['-p', c])];
  const r = spawnSync('cargo', args, { cwd: dir, encoding: 'utf8', maxBuffer: 1 << 30, env: { ...process.env, CARGO_TARGET_DIR: target } });
  const notes = new Set();
  for (const l of r.stdout.split('\n')) {
    if (!l.startsWith('{')) continue;
    const m = JSON.parse(l);
    if (m.reason !== 'compiler-message' || m.message.code?.code !== 'deprecated') continue;
    const note = /rust-dead-code (\d+:\S+)/.exec(m.message.message);
    if (note && !m.package_id.includes(`/crates/${crate}#`)) notes.add(note[1]);
  }
  if (r.status !== 0) throw new Error(`${crate}: the marked copy's dependents do not compile\n${r.stderr.slice(-4000)}`);
  found.forEach((f, i) => notes.has(`${f.line}:${f.path}`) && used.add(i));
  return used;
}

function main(argv) {
  const only = [];
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--crate') only.push(argv[++i]);
    else if (argv[i] === '--json') json = argv[++i];
    else throw new Error(`unknown argument ${argv[i]}`);
  }
  const crates = only.length ? only : members();
  const scratch = process.env.RUST_DEAD_CODE_DIR ?? join(tmpdir(), 'rust-dead-code');
  const target = join(scratch, 'target');
  const listed = [];
  const kept = [];
  let failed = false;
  for (const crate of crates) {
    const dir = join(scratch, 'ws');
    const deps = dependents(crate);
    // Rounds: what a dependent uses is a root in the next round (`#[allow(dead_code)]` seeds the compiler's liveness),
    // so what only it calls is live too; the list settles when a round finds no new use.
    const roots = new Map();
    for (;;) {
      scratchCopy(dir);
      rewrite(dir, crate);
      markRoots(dir, [...roots.values()]);
      const { status, msgs, stderr } = check(dir, crate, target);
      if (status !== 0) {
        failed = true;
        for (const m of msgs.filter((x) => x.level === 'error')) process.stderr.write(m.rendered ?? m.message);
        process.stderr.write(`${crate}: the crate-private copy does not compile\n${stderr.slice(-4000)}\n`);
        break;
      }
      const found = findings(crate, msgs, dir).filter((f) => !roots.has(`${f.path}:${f.line}:${f.name}`));
      const used = deps.length && found.length ? usedElsewhere(dir, crate, deps, found, target) : new Set();
      if (used.size === 0) {
        listed.push(...found);
        break;
      }
      found.forEach((f, i) => used.has(i) && roots.set(`${f.path}:${f.line}:${f.name}`, f));
    }
    kept.push(...roots.values());
  }
  if (json) writeFileSync(json, `${JSON.stringify({ listed, kept }, null, 2)}\n`);
  {
    for (const f of listed) console.log(`${f.path}:${f.line} ${f.kind} ${f.name}: ${f.message}`);
    for (const f of kept) console.log(`kept: used by a dependent: ${f.path}:${f.line} ${f.name}`);
    for (const c of crates) console.log(`${c}: ${listed.filter((f) => f.crate === c).length} unreached`);
  }
  return failed ? 2 : listed.length ? 1 : 0;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exitCode = main(process.argv.slice(2));
