#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

function rustFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...rustFiles(p));
    else if (name.endsWith('.rs')) out.push(p);
  }
  return out;
}

export function crateLocal(text) {
  return text.replace(/(^|[^A-Za-z0-9_#"'])pub(?=\s)(?!\s*\()/g, '$1pub(crate)');
}

export function asModule(text, lib, root) {
  return text
    .replace(/(^|[^A-Za-z0-9_$])crate::/g, `$1crate::${root}::`)
    .replace(new RegExp(`(^|[^A-Za-z0-9_])(::)?${lib}::`, 'g'), '$1crate::')
    .replace(new RegExp(`^use ${lib};$`, 'gm'), '')
    .replaceAll('env!("CARGO_BIN_EXE_', 'concat!("CARGO_BIN_EXE_');
}

function members() {
  return readdirSync(join(ROOT, 'crates'))
    .filter((n) => n !== 'vendor' && existsSync(join(ROOT, 'crates', n, 'Cargo.toml')))
    .sort();
}

function libName(crate) {
  return crate.replaceAll('-', '_');
}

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

function markRoots(dir, roots) {
  const byFile = new Map();
  for (const f of roots) byFile.set(f.path, new Set([...(byFile.get(f.path) ?? []), f.line]));
  for (const [path, lines] of byFile) {
    const text = readFileSync(join(dir, path), 'utf8').split('\n');
    for (const l of lines) text[l - 1] = text[l - 1].replace(/^(\s*)/, '$1#[allow(dead_code, unused_imports)] ');
    writeFileSync(join(dir, path), text.join('\n'));
  }
}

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
        .at(-1);
      out.push({ crate, path, line: s.line_start, kind: m.code.code, message: label, name });
    }
  }
  return out;
}

function dependents(crate) {
  return members().filter(
    (c) => c !== crate && new RegExp(`^${crate}\\s*=`, 'm').test(readFileSync(join(ROOT, 'crates', c, 'Cargo.toml'), 'utf8')),
  );
}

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
