import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  CI_PARTS,
  PARTS,
  SHARDS,
  SPLIT,
  crateGraph,
  integrationTargets,
  parseListedTests,
  partArgs,
  partInfo,
  scopeArgs,
  shardSlice,
} from './rust-scope.mjs';
import { rustScope } from './ci-affected.mjs';

const metadata = {
  workspace_root: '/w',
  workspace_members: ['kit', 'bank', 'agents', 'ledger', 'academy', 'tax'],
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
      id: 'agents',
      name: 'svc-agents',
      manifest_path: '/w/crates/svc-agents/Cargo.toml',
      dependencies: [{ name: 'service-kit', path: '/w/crates/service-kit' }],
      targets: [
        { name: 'svc-agents', kind: ['lib'] },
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
        { name: 'svc-agents', path: '/w/crates/svc-agents', kind: 'dev' },
      ],
      targets: [
        { name: 'svc-ledger', kind: ['lib'] },
        { name: 'it', kind: ['test'] },
      ],
    },
    {
      id: 'academy',
      name: 'svc-academy',
      manifest_path: '/w/crates/svc-academy/Cargo.toml',
      dependencies: [{ name: 'service-kit', path: '/w/crates/service-kit' }],
      targets: [
        { name: 'svc-academy', kind: ['lib'] },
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
const args = (files) =>
  scopeArgs(rustScope(files, { crates: ['service-kit', 'svc-bank', 'svc-agents', 'svc-ledger', 'svc-academy', 'svc-tax'] }), graph).join(
    ' ',
  );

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
    assert.deepEqual(PARTS.flatMap((p) => names(partArgs(p, args, graph))).sort(), want, `PARTS scope '${scope}'`);
    const got = [...new Set(CI_PARTS.flatMap((p) => names(partArgs(p, args, graph))))].sort();
    assert.deepEqual(got, want, `CI_PARTS scope '${scope}'`);
    for (const c of want) {
      const owners = CI_PARTS.filter((p) => names(partArgs(p, args, graph)).includes(c));
      assert.equal(owners.length, SHARDS[c] ?? 1, `${c} owned by its exact shard count`);
    }
  }
  assert.deepEqual(partArgs('svc-bank-1', ['--workspace'], graph), ['-p', 'svc-bank']);
  assert.deepEqual(partArgs('svc-bank-3', ['--workspace'], graph), ['-p', 'svc-bank']);
  assert.deepEqual(partArgs('svc-academy', ['--workspace'], graph), ['-p', 'svc-academy']);
  assert.deepEqual(partArgs('rest', ['--workspace'], graph), ['-p', 'service-kit', '-p', 'svc-tax'], 'never --workspace');
  assert.deepEqual(partArgs('svc-bank-1', ['-p', 'svc-tax'], graph), [], 'a part with no crate in scope tests nothing');
  assert.deepEqual(partArgs('rest', ['-p', 'svc-bank', '-p', 'svc-ledger'], graph), []);
  assert.throws(() => partArgs('svc-gone', ['--workspace'], graph), /no part svc-gone/);
  const renamed = graph.map((c) => (c.name === 'svc-agents' ? { ...c, name: 'svc-agent' } : c));
  assert.throws(() => partArgs('rest', ['--workspace'], renamed), /SPLIT names svc-agents/, 'a renamed crate is never dropped silently');

  assert.deepEqual(partInfo('svc-bank-1'), { crate: 'svc-bank', shard: 1, shards: 3, cacheGroup: 'svc-bank', saveCache: true });
  assert.deepEqual(partInfo('svc-bank-2'), { crate: 'svc-bank', shard: 2, shards: 3, cacheGroup: 'svc-bank', saveCache: false });
  assert.deepEqual(partInfo('svc-academy'), { crate: 'svc-academy', shard: 1, shards: 1, cacheGroup: 'svc-academy', saveCache: true });
  assert.deepEqual(partInfo('rest'), { crate: null, shard: 1, shards: 1, cacheGroup: 'rest', saveCache: true });

  const sample = parseListedTests('b::t2: test\na::t1: test\na::t2: test\nc::t1: test\n4 tests, 0 benchmarks\nignored: benchmark\n');
  assert.deepEqual(sample, ['a::t1', 'a::t2', 'b::t2', 'c::t1']);
  for (const n of [2, 3]) {
    const slices = Array.from({ length: n }, (_, i) => shardSlice(sample, i + 1, n));
    assert.deepEqual(slices.flat().sort(), sample, `${n}-way shard union equals full test set`);
    assert.equal(new Set(slices.flat()).size, sample.length, `${n}-way shards have zero overlap`);
  }
  assert.deepEqual(integrationTargets(metadata, 'svc-bank'), ['it']);
});

test("ci.yml's Rust matrices run every part, and the Rust job is green only when every part is", () => {
  const ci = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const ahead = readFileSync(new URL('../../.github/workflows/year-ahead.yml', import.meta.url), 'utf8');
  const jobIn = (text, id) => text.split(`\n  ${id}:\n`)[1]?.split(/\n  [a-z-]+:\n/)[0] ?? '';
  const job = (id) => jobIn(ci, id);
  for (const [id, text, crates, list] of [
    ['rust-parts', ci, ' \\$RUST_CRATES', CI_PARTS],
    ['rust', ahead, '', PARTS],
  ]) {
    assert.match(jobIn(text, id), new RegExp(`\\n {8}part: \\[${list.join(', ')}\\]\\n`), `${id} lists parts`);
    assert.match(
      jobIn(text, id),
      new RegExp(`part=\\$\\(node tooling/ci/rust-scope\\.mjs --part "\\$PART"${crates}\\)`),
      `${id} reads its part`,
    );
    assert.match(jobIn(text, id), /fail-fast: false/, `${id}: one red part does not cancel the others`);
  }
  assert.match(job('rust-parts'), /--run-part "\$PART"/, 'rust-parts executes sharded parts via rust-scope.mjs');
  assert.match(job('rust-check'), /cargo fmt --all --check && cargo clippy \$RUST_SCOPE/, 'rust-check runs fmt and clippy');
  assert.match(job('rust'), /needs: \[changes, rust-parts, rust-check\]/);
  assert.match(
    job('rust'),
    /\[ "\$PARTS" = success \] && \[ "\$CHECK" = success \] \|\| /,
    'the Rust job fails unless parts and check succeeded',
  );
  assert.equal(SPLIT.length + 1, PARTS.length);
  const expectedCiParts = SPLIT.reduce((n, c) => n + (SHARDS[c] ?? 1), 0) + 1;
  assert.equal(CI_PARTS.length, expectedCiParts);
});
