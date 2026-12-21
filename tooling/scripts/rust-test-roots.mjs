#!/usr/bin/env node
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isEntry } from './is-entry.mjs';

export const ROOT_FILE = 'it.rs';
const MODULE = /^[a-z_][a-z0-9_]*$/;

export function testFiles(testsDir) {
  if (!existsSync(testsDir)) return [];
  const found = [];
  for (const e of readdirSync(testsDir, { withFileTypes: true })) {
    if (e.isFile() && e.name.endsWith('.rs') && e.name !== ROOT_FILE) found.push([e.name.slice(0, -'.rs'.length), e.name]);
    else if (e.isDirectory() && existsSync(join(testsDir, e.name, 'main.rs'))) found.push([e.name, `${e.name}/main.rs`]);
  }
  return found.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

export function helperDirs(testsDir) {
  if (!existsSync(testsDir)) return [];
  return readdirSync(testsDir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(join(testsDir, e.name, 'mod.rs')) && !existsSync(join(testsDir, e.name, 'main.rs')))
    .map((e) => e.name)
    .sort();
}

export function rootSource(files, helpers = []) {
  const bad = files.filter(([m]) => !MODULE.test(m));
  if (bad.length > 0) throw new Error(`not a Rust module name, rename it: ${bad.map(([, p]) => p).join(', ')}`);
  return [
    "//! The crate's one test binary (`autotests = false` in Cargo.toml): every other `tests/*.rs` and `tests/*/main.rs` is a",
    '//! module here, so a test build links one binary, not one per file (intafaced#9589). Written by',
    "//! `node tooling/scripts/rust-test-roots.mjs`; do not edit by hand. One file's tests: `--test it -- <file>::`.",
    '',
    ...files.flatMap(([m, p]) => [`#[path = "${p}"]`, `mod ${m};`]),
    '',
    ...(helpers.length > 0 ? ['// The helpers the files share: `use crate::<helper>;`, never a `mod` of their own.'] : []),
    ...helpers.map((h) => `mod ${h};`),
    ...(helpers.length > 0 ? [''] : []),
    '/// A `tests/*.rs` or `tests/*/main.rs` file this root does not list would never run.',
    '#[test]',
    'fn every_test_file_is_listed() {',
    '    let root = include_str!("it.rs");',
    '    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests");',
    '    let mut unlisted = Vec::new();',
    '    for entry in std::fs::read_dir(dir).unwrap() {',
    '        let entry = entry.unwrap();',
    '        let name = entry.file_name().into_string().unwrap();',
    '        let module = if entry.path().join("main.rs").is_file() {',
    '            Some(name.as_str())',
    '        } else {',
    '            name.strip_suffix(".rs").filter(|stem| *stem != "it")',
    '        };',
    '        if let Some(module) = module',
    '            && !root.contains(&format!("\\nmod {module};\\n"))',
    '        {',
    '            unlisted.push(name);',
    '        }',
    '    }',
    '    assert!(',
    '        unlisted.is_empty(),',
    '        "tests/it.rs does not list {unlisted:?}, so they never run: run `node tooling/scripts/rust-test-roots.mjs`"',
    '    );',
    '}',
    '',
  ].join('\n');
}

const TEST_ENTRY = '[[test]]\nname = "it"\npath = "tests/it.rs"\n';

export function manifestSource(text) {
  let out = text;
  if (!/^autotests = false$/m.test(out)) {
    const pkg = out.indexOf('[package]\n');
    if (pkg < 0) throw new Error('no [package] section');
    const next = out.slice(pkg + 1).search(/^\[/m);
    const end = next < 0 ? out.length : pkg + 1 + next;
    const head = out.slice(0, end).replace(/\n*$/, '\n');
    out = `${head}autotests = false\n\n${out.slice(end)}`;
  }
  if (!out.includes(TEST_ENTRY)) out = `${out.replace(/\n*$/, '\n')}\n${TEST_ENTRY}`;
  return out;
}

export function plan(repo) {
  const crates = join(repo, 'crates');
  const out = [];
  for (const entry of readdirSync(crates, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory() || entry.name === 'vendor') continue;
    const dir = join(crates, entry.name);
    const files = testFiles(join(dir, 'tests'));
    if (files.length === 0) continue;
    out.push([join(dir, 'tests', ROOT_FILE), rootSource(files, helperDirs(join(dir, 'tests')))]);
    const manifest = join(dir, 'Cargo.toml');
    out.push([manifest, manifestSource(readFileSync(manifest, 'utf8'))]);
  }
  return out;
}

if (isEntry(import.meta.url)) {
  const check = process.argv.includes('--check');
  const stale = [];
  for (const [path, want] of plan(process.cwd())) {
    const have = existsSync(path) ? readFileSync(path, 'utf8') : null;
    if (have === want) continue;
    if (check) stale.push(path);
    else writeFileSync(path, want);
  }
  if (stale.length > 0) {
    console.error(`stale: ${stale.join(', ')}\nrun \`node tooling/scripts/rust-test-roots.mjs\``);
    process.exit(1);
  }
}
