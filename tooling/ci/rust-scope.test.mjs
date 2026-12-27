import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BASE_MTIME_SEC,
  CI_PARTS,
  PARTS,
  SECONDS,
  SHARDS,
  crateGraph,
  integrationTargets,
  parseListedTests,
  partArgs,
  partInfo,
  partsWithTests,
  scopeArgs,
  shardSlice,
  syncRustMtimes,
} from './rust-scope.mjs';
import { rustScope } from './ci-affected.mjs';

const metadata = {
  workspace_root: '/w',
  workspace_members: ['kit', 'bank', 'ledger', 'tax'],
  packages: [
    {
      id: 'kit',
      name: 'service-kit',
      manifest_path: '/w/crates/service-kit/Cargo.toml',
      dependencies: [{ name: 'tiny_http', path: '/w/crates/vendor/tiny_http' }, { name: 'serde' }],
      targets: [
        { name: 'service-kit', kind: ['lib'] },
        { name: 'it', kind: ['test'] },
      ],
    },
    {
      id: 'bank',
      name: 'svc-bank',
      manifest_path: '/w/crates/svc-bank/Cargo.toml',
      dependencies: [{ name: 'service-kit', path: '/w/crates/service-kit' }],
      targets: [
        { name: 'svc-bank', kind: ['lib'] },
        { name: 'it', kind: ['test'] },
      ],
    },
    {
      id: 'ledger',
      name: 'svc-ledger',
      manifest_path: '/w/crates/svc-ledger/Cargo.toml',
      dependencies: [
        { name: 'service-kit', path: '/w/crates/service-kit' },
        { name: 'svc-bank', path: '/w/crates/svc-bank', kind: 'dev' },
      ],
      targets: [
        { name: 'svc-ledger', kind: ['lib'] },
        { name: 'it', kind: ['test'] },
      ],
    },
    {
      id: 'tax',
      name: 'svc-tax',
      manifest_path: '/w/crates/svc-tax/Cargo.toml',
      dependencies: [{ name: 'service-kit', path: '/w/crates/service-kit' }],
      targets: [
        { name: 'svc-tax', kind: ['lib'] },
        { name: 'it', kind: ['test'] },
      ],
    },
  ],
};
const graph = crateGraph(metadata);
const args = (files) => scopeArgs(rustScope(files, { crates: ['service-kit', 'svc-bank', 'svc-ledger', 'svc-tax'] }), graph).join(' ');

test('a change to one crate builds and tests it and every crate that depends on it', () => {
  assert.equal(args(['crates/svc-tax/src/lib.rs']), '-p svc-tax');
  assert.equal(args(['crates/svc-bank/src/lib.rs']), '-p svc-bank -p svc-ledger', 'a dev-dependency counts: its tests run against it');
  assert.equal(args(['crates/svc-ledger/tests/it.rs', 'crates/svc-tax/Cargo.toml']), '-p svc-ledger -p svc-tax');
  assert.equal(
    args(['crates/svc-bank/src/lib.rs', 'docs/x.md', 'apps/customer/src/a.ts']),
    '-p svc-bank -p svc-ledger',
    'a change that reaches no Rust adds nothing',
  );
});

test('service-kit, the lock file, the workspace config and anything outside a crate run the whole workspace', () => {
  for (const file of [
    'crates/service-kit/src/lib.rs',
    'crates/vendor/tiny_http/src/lib.rs',
    'Cargo.lock',
    'Cargo.toml',
    'rust-toolchain.toml',
    'clippy.toml',
    '.cargo/config.toml',
    'services/svc-bank/src/a.ts',
    'packages/contracts/procedures/svc-tax.schema.json',
    'docker-compose.apps.yml',
    '.github/workflows/ci.yml',
    'package.json',
    'crates/README.md',
  ])
    assert.equal(args(['crates/svc-tax/src/lib.rs', file]), '--workspace', file);
  assert.equal(rustScope(['crates/svc-tax/src/lib.rs'], { forceFull: true }), 'workspace', 'a run-everything run');
});

test('a change that reaches no Rust names no crate, and the expansion never narrows to nothing', () => {
  assert.equal(rustScope(['docs/x.md', 'apps/customer/src/a.ts']), '');
  assert.deepEqual(scopeArgs('', graph), ['--workspace']);
  assert.deepEqual(scopeArgs('crates/svc-gone', graph), ['--workspace'], 'a folder the graph does not know');
  assert.deepEqual(scopeArgs('crates/vendor/tiny_http', graph), ['--workspace'], 'every crate depends on it');
});

const names = (args) => args.filter((a, i) => args[i - 1] === '-p');

test('the parts split the scope: each crate in it is tested by exactly one part, and a part outside it tests nothing', () => {
  for (const scope of ['', 'crates/svc-tax', 'crates/svc-bank', 'crates/svc-ledger crates/svc-tax', 'crates/service-kit']) {
    const args = scopeArgs(scope, graph);
    const want = args.includes('--workspace') ? graph.map((c) => c.name).sort() : names(args).sort();
    assert.deepEqual(PARTS.flatMap((p) => names(partArgs(p, args, graph))).sort(), want, `PARTS scope '${scope}'`);
    const got = [...new Set(CI_PARTS.flatMap((p) => names(partArgs(p, args, graph))))].sort();
    assert.deepEqual(got, want, `CI_PARTS scope '${scope}'`);
    for (const c of want) {
      const owners = CI_PARTS.filter((p) => names(partArgs(p, args, graph)).includes(c));
      assert.equal(owners.length, SHARDS[c] ?? 1, `${c} owned by its exact shard count`);
    }
  }
  assert.deepEqual(partArgs('svc-ledger-1', ['--workspace'], graph), ['-p', 'svc-ledger']);
  assert.deepEqual(partArgs('svc-ledger-2', ['--workspace'], graph), ['-p', 'svc-ledger']);
  assert.deepEqual(partArgs('rest', ['--workspace'], graph), ['-p', 'service-kit', '-p', 'svc-tax'], 'never --workspace');
  // Catches: a part left out that holds a test of the change, now that only the parts with one get a machine.
  assert.deepEqual(partsWithTests(['--workspace'], graph), CI_PARTS);
  assert.deepEqual(partsWithTests(scopeArgs('crates/svc-tax', graph), graph), ['rest']);
  assert.deepEqual(partsWithTests(scopeArgs('crates/svc-bank', graph), graph), [
    'svc-bank-1',
    'svc-bank-2',
    'svc-bank-3',
    'svc-ledger-1',
    'svc-ledger-2',
    'svc-ledger-3',
    'svc-ledger-4',
  ]);
  assert.deepEqual(partArgs('svc-ledger-1', ['-p', 'svc-tax'], graph), [], 'a part with no crate in scope tests nothing');
  assert.deepEqual(partArgs('rest', ['-p', 'svc-bank', '-p', 'svc-ledger'], graph), []);
  assert.throws(() => partArgs('svc-gone', ['--workspace'], graph), /no part svc-gone/);
  const renamed = graph.map((c) => (c.name === 'svc-bank' ? { ...c, name: 'svc-banks' } : c));
  assert.throws(() => partArgs('rest', ['--workspace'], renamed), /SPLIT names svc-bank/, 'a renamed crate is never dropped silently');

  assert.deepEqual(partInfo('svc-ledger-1'), {
    crate: 'svc-ledger',
    shard: 1,
    shards: SHARDS['svc-ledger'],
    cacheGroup: 'svc-ledger',
    saveCache: true,
  });
  assert.deepEqual(partInfo('svc-ledger-2'), {
    crate: 'svc-ledger',
    shard: 2,
    shards: SHARDS['svc-ledger'],
    cacheGroup: 'svc-ledger',
    saveCache: false,
  });
  assert.deepEqual(partInfo('rest'), { crate: null, shard: 1, shards: 1, cacheGroup: 'rest', saveCache: true });

  const sample = parseListedTests('b::t2: test\na::t1: test\na::t2: test\nc::t1: test\n4 tests, 0 benchmarks\nignored: benchmark\n');
  assert.deepEqual(sample, ['a::t1', 'a::t2', 'b::t2', 'c::t1']);
  for (const n of [2, 3]) {
    const slices = Array.from({ length: n }, (_, i) => shardSlice(sample, i + 1, n));
    assert.deepEqual(slices.flat().sort(), sample, `${n}-way shard union equals full test set`);
    assert.equal(new Set(slices.flat()).size, sample.length, `${n}-way shards have zero overlap`);
  }
  // The long searches are dealt out by what they take, and every test still belongs to exactly one part.
  const ledger = [...Object.keys(SECONDS), ...Array.from({ length: 260 }, (_, i) => `posting_pg::t${i}`)];
  const parts = [1, 2, 3].map((n) => shardSlice(ledger, n, 3));
  assert.deepEqual(parts.flat().sort(), [...ledger].sort());
  const long = parts.map((tests) => tests.reduce((sum, t) => sum + (SECONDS[t] ?? 1 / 8), 0));
  assert.ok(Math.max(...long) - Math.min(...long) <= 1, `the parts take ${long.join(', ')} s`);
  assert.deepEqual(integrationTargets(metadata, 'svc-bank'), ['it']);
});

// Catches: syncRustMtimes failing to invalidate Cargo on a 1-bit same-length edit, deleted file, or unmanifested legacy cache.
test('syncRustMtimes restores exact mtimes for unchanged files and fails closed on edits, deletes, and legacy caches', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rust-scope-mtime-'));
  try {
    mkdirSync(join(dir, 'crates/svc-a/src'), { recursive: true });
    mkdirSync(join(dir, 'target/debug/.fingerprint'), { recursive: true });
    const manifest = join(dir, 'target/debug/.cache-file-hashes.json');
    const fpDir = join(dir, 'target/debug/.fingerprint');
    writeFileSync(join(dir, 'Cargo.toml'), '[workspace]\n');
    writeFileSync(join(dir, 'crates/svc-a/Cargo.toml'), '[package]\nname="a"\n');
    writeFileSync(join(dir, 'crates/svc-a/src/lib.rs'), 'pub fn f() -> u32 { 1 }\n');
    const files = ['Cargo.toml', 'crates/svc-a/Cargo.toml', 'crates/svc-a/src/lib.rs'];

    const cold = syncRustMtimes({ root: dir, files, manifestPath: manifest, fingerprintDir: fpDir, nowSec: 1_800_000_000 });
    assert.equal(cold.failClosed, false);
    assert.equal(cold.unchanged, 3);
    assert.equal(Math.trunc(statSync(join(dir, 'crates/svc-a/src/lib.rs')).mtimeMs / 1000), BASE_MTIME_SEC);

    writeFileSync(join(fpDir, 'a.json'), '{}');

    writeFileSync(join(dir, 'crates/svc-a/src/lib.rs'), 'pub fn f() -> u32 { 1 }\n');
    const unchanged = syncRustMtimes({ root: dir, files, manifestPath: manifest, fingerprintDir: fpDir, nowSec: 1_800_000_100 });
    assert.equal(unchanged.unchanged, 3);
    assert.equal(unchanged.changed, 0);
    assert.equal(Math.trunc(statSync(join(dir, 'crates/svc-a/src/lib.rs')).mtimeMs / 1000), BASE_MTIME_SEC);

    writeFileSync(join(dir, 'crates/svc-a/src/lib.rs'), 'pub fn f() -> u32 { 2 }\n');
    const edited = syncRustMtimes({ root: dir, files, manifestPath: manifest, fingerprintDir: fpDir, nowSec: 1_800_000_200 });
    assert.equal(edited.changed, 1);
    assert.ok(statSync(join(dir, 'crates/svc-a/src/lib.rs')).mtimeMs / 1000 >= 1_800_000_202);

    const removed = syncRustMtimes({
      root: dir,
      files: ['Cargo.toml', 'crates/svc-a/Cargo.toml'],
      manifestPath: manifest,
      fingerprintDir: fpDir,
      nowSec: 1_800_000_300,
    });
    assert.equal(removed.deleted, 1);
    assert.ok(statSync(join(dir, 'crates/svc-a/Cargo.toml')).mtimeMs / 1000 >= 1_800_000_302);

    rmSync(manifest);
    const legacy = syncRustMtimes({ root: dir, files, manifestPath: manifest, fingerprintDir: fpDir, nowSec: 1_800_000_400 });
    assert.equal(legacy.failClosed, true);
    assert.equal(legacy.changed, 3);
    assert.ok(statSync(join(dir, 'Cargo.toml')).mtimeMs / 1000 >= 1_800_000_402);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Catches: the ledger's and the bank's tests left out while every job reads green, because the list of parts could not be made.
test('a run stops when nobody can say which Rust parts hold a test of the change', () => {
  const ci = readFileSync(fileURLToPath(new URL('../../.github/workflows/ci.yml', import.meta.url)), 'utf8');
  const step = /name: Which Rust parts hold a test of this change\n[^]*?\n {8}run: \|\n((?: {10}.*\n)+)/.exec(ci)[1];
  const dir = mkdtempSync(join(tmpdir(), 'rust-parts-'));
  try {
    const run = (node) => {
      writeFileSync(join(dir, 'node'), `#!/bin/sh\n${node}\n`, { mode: 0o755 });
      const env = { ...process.env, PATH: `${dir}:${process.env.PATH}`, GITHUB_OUTPUT: join(dir, 'out'), RUST_CRATES: 'crates/svc-ledger' };
      return spawnSync('bash', ['-e', '-c', step], { env, encoding: 'utf8' }).status;
    };
    for (const broken of ['exit 1', 'true', 'echo "[]"']) assert.notEqual(run(broken), 0, broken);
    assert.equal(run(`echo '["rest","svc-ledger-1"]'`), 0);
    assert.equal(readFileSync(join(dir, 'out'), 'utf8'), 'parts=["rest","svc-ledger-1"]\n');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
