import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PARTS, SPLIT, crateGraph, partArgs, scopeArgs } from './rust-scope.mjs';
import { rustScope } from './ci-affected.mjs';

// The workspace's shape on 2 Dec 2026: every crate depends on service-kit, service-kit on the vendored tiny_http, and
// svc-ledger's tests on svc-agents and svc-bank (dev-dependencies).
const metadata = {
  workspace_root: '/w',
  workspace_members: ['kit', 'bank', 'agents', 'ledger', 'tax'],
  packages: [
    {
      id: 'kit',
      name: 'service-kit',
      manifest_path: '/w/crates/service-kit/Cargo.toml',
      dependencies: [{ name: 'tiny_http', path: '/w/crates/vendor/tiny_http' }, { name: 'serde' }],
    },
    {
      id: 'bank',
      name: 'svc-bank',
      manifest_path: '/w/crates/svc-bank/Cargo.toml',
      dependencies: [{ name: 'service-kit', path: '/w/crates/service-kit' }],
    },
    {
      id: 'agents',
      name: 'svc-agents',
      manifest_path: '/w/crates/svc-agents/Cargo.toml',
      dependencies: [{ name: 'service-kit', path: '/w/crates/service-kit' }],
    },
    {
      id: 'ledger',
      name: 'svc-ledger',
      manifest_path: '/w/crates/svc-ledger/Cargo.toml',
      dependencies: [
        { name: 'service-kit', path: '/w/crates/service-kit' },
        { name: 'svc-bank', path: '/w/crates/svc-bank', kind: 'dev' },
        { name: 'svc-agents', path: '/w/crates/svc-agents', kind: 'dev' },
      ],
    },
    {
      id: 'tax',
      name: 'svc-tax',
      manifest_path: '/w/crates/svc-tax/Cargo.toml',
      dependencies: [{ name: 'service-kit', path: '/w/crates/service-kit' }],
    },
  ],
};
const graph = crateGraph(metadata);
const args = (files) =>
  scopeArgs(rustScope(files, { crates: ['service-kit', 'svc-bank', 'svc-agents', 'svc-ledger', 'svc-tax'] }), graph).join(' ');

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
    'tooling/ci/clock-ahead.sh',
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
    const got = PARTS.flatMap((p) => names(partArgs(p, args, graph))).sort();
    assert.deepEqual(got, want, `scope '${scope}'`);
  }
  assert.deepEqual(partArgs('svc-bank', ['--workspace'], graph), ['-p', 'svc-bank']);
  assert.deepEqual(partArgs('rest', ['--workspace'], graph), ['-p', 'service-kit', '-p', 'svc-tax'], 'never --workspace');
  assert.deepEqual(partArgs('svc-bank', ['-p', 'svc-tax'], graph), [], 'a part with no crate in scope tests nothing');
  assert.deepEqual(partArgs('rest', ['-p', 'svc-bank', '-p', 'svc-ledger'], graph), []);
  assert.throws(() => partArgs('svc-gone', ['--workspace'], graph), /no part svc-gone/);
  const renamed = graph.map((c) => (c.name === 'svc-agents' ? { ...c, name: 'svc-agent' } : c));
  assert.throws(() => partArgs('rest', ['--workspace'], renamed), /SPLIT names svc-agents/, 'a renamed crate is never dropped silently');
});

test("ci.yml's Rust matrices run every part, and the Rust job is green only when every part is", () => {
  const ci = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const ahead = readFileSync(new URL('../../.github/workflows/year-ahead.yml', import.meta.url), 'utf8');
  const jobIn = (text, id) => text.split(`\n  ${id}:\n`)[1]?.split(/\n  [a-z-]+:\n/)[0] ?? '';
  const job = (id) => jobIn(ci, id);
  // The year-ahead Rust tests run nightly on every crate (year-ahead.yml, #14664): no crates named, the whole workspace.
  for (const [id, text, crates] of [
    ['rust-parts', ci, ' \\$RUST_CRATES'],
    ['rust', ahead, ''],
  ]) {
    assert.match(jobIn(text, id), new RegExp(`\\n {8}part: \\[${PARTS.join(', ')}\\]\\n`), `${id} lists PARTS`);
    assert.match(
      jobIn(text, id),
      new RegExp(`part=\\$\\(node tooling/ci/rust-scope\\.mjs --part "\\$PART"${crates}\\)`),
      `${id} reads its part`,
    );
    assert.match(jobIn(text, id), /fail-fast: false/, `${id}: one red part does not cancel the others`);
  }
  assert.match(job('rust'), /needs: \[changes, rust-parts\]/);
  assert.match(job('rust'), /\[ "\$PARTS" = success \] \|\| /, 'the Rust job fails unless every part succeeded');
  assert.equal(SPLIT.length + 1, PARTS.length);
});
