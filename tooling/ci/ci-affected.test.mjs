import test from 'node:test';
import nodeAssert from 'node:assert/strict';
import { AHEAD_JOB_FILES, classify, rustCrates, reachesLook, sealNeeded } from './ci-affected.mjs';
import { existsSync } from 'node:fs';

const assert = (cond, msg) => nodeAssert.ok(cond, msg);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const none = { full: false, affected: false };

test('classify: a change that reaches Rust runs the Rust job, and Rust files alone run no TypeScript tests', () => {
  const cases = [
    { files: ['crates/svc-tax/src/lib.rs'], expected: { full: false, affected: false, rust: true } },
    { files: ['crates/svc-tax/Cargo.toml'], expected: { full: false, affected: false, rust: true } },
    { files: ['Cargo.toml'], expected: { full: false, affected: false, rust: true } },
    { files: ['Cargo.lock'], expected: { full: false, affected: false, rust: true } },
    { files: ['rust-toolchain.toml'], expected: { full: false, affected: false, rust: true } },
    { files: ['clippy.toml'], expected: { full: false, affected: false, rust: true } },
    { files: ['.cargo/config.toml'], expected: { full: false, affected: false, rust: true } },
    { files: ['crates/svc-tax/src/lib.rs', 'services/svc-tax/src/a.ts'], expected: { full: false, affected: true, rust: true } },
    { files: ['services/svc-x/src/main.rs'], expected: { full: false, affected: true, rust: true } },
    { files: ['.github/workflows/ci.yml'], expected: { full: true, affected: false, rust: true } },
    { files: ['package.json'], expected: { full: true, affected: false, rust: true } },
    { files: ['tooling/ci/rust-scope.mjs'], expected: { full: true, affected: false, rust: true } },
    { files: ['services/svc-tax/package.json'], expected: { full: false, affected: true, rust: true } },
    { files: ['services/svc-tax/src/a.ts'], expected: { full: false, affected: true, rust: true } },
    { files: ['services/svc-tax/src/wire-replay.golden.json'], expected: { full: false, affected: true, rust: true } },
    { files: ['services/svc-taxes/src/a.ts'], expected: { full: false, affected: true, rust: false } },
    { files: ['services/svc-pay/src/a.ts'], expected: { full: false, affected: true, rust: false } },
    { files: ['services/svc-bank/src/a.ts'], expected: { full: false, affected: true, rust: true } },
    { files: ['packages/contracts/procedures/svc-tax.schema.json'], expected: { full: false, affected: true, rust: true } },
    { files: ['packages/contracts/procedures/svc-academy.schema.json'], expected: { full: false, affected: true, rust: true } },
    { files: ['packages/contracts/procedures/svc-market.schema.json'], expected: { full: false, affected: true, rust: false } },
    { files: ['packages/ledger-client/src/gate/caller-allowlist.ts'], expected: { full: true, affected: false, rust: true } },
    { files: ['packages/ledger-client/src/recipes/deposit.ts'], expected: { full: true, affected: false, rust: true } },
    { files: ['packages/ledger-client/package.json'], expected: { full: true, affected: false, rust: false } },
    { files: ['packages/contracts/procedures/svc-taxes.schema.json'], expected: { full: false, affected: true, rust: false } },
    { files: ['packages/events/src/catalog.ts'], expected: { full: true, affected: false, rust: true } },
    { files: ['tooling/infra/prometheus.yaml'], expected: { full: true, affected: false, rust: true } },
    { files: ['docs/adr/2026-09-18-matching-shared-conformance.md'], expected: { full: false, affected: false, rust: true } },
    { files: ['packages/exchange-contract/src/schemas.ts'], expected: { full: false, affected: true, rust: true } },
    { files: ['tooling/ci/gates.mjs'], expected: { full: true, affected: false, rust: false } },
    { files: ['docs/x.md'], expected: { full: false, affected: false, rust: false } },
    { files: ['vendor/x/y.ts'], expected: { full: true, affected: false, rust: false } },
  ];
  for (const c of cases) {
    const got = classify(c.files, { reach: null });
    assert(same(got, c.expected), `classify(${JSON.stringify(c.files)}) => ${JSON.stringify(got)} expected ${JSON.stringify(c.expected)}`);
  }
  assert(classify(['docs/x.md'], { forceFull: true }).rust === true, 'a run-everything run runs the Rust job');
  for (const file of AHEAD_JOB_FILES) {
    assert(existsSync(new URL(`../../${file}`, import.meta.url)), `${file} exists`);
    for (const reach of [null, undefined])
      assert(same(classify([file], { reach }), { full: true, affected: false, rust: true }), `${file} runs the year-ahead jobs`);
  }
  assert(rustCrates().includes('svc-tax'), 'the crates are read from crates/');
  assert(classify(['services/svc-bank/src/a.ts'], { crates: ['svc-bank'] }).rust === true, 'a new crate needs no list edit');
});

test('seal: the required jobs a classification needs', () => {
  const ok = { changes: 'success', gates: 'success', build: 'success' };
  assert(sealNeeded(none, ok).length === 0, 'docs only needs no test job');
  assert(sealNeeded({ full: false, affected: true }, { ...ok, 'tests-full': 'success' }).length === 0, 'affected run green');
  assert(
    sealNeeded({ full: false, affected: true }, { ...ok, 'tests-full': 'skipped' }).length === 1,
    'skipped test job is a failure when tests were needed',
  );
  assert(sealNeeded({ full: true, affected: false }, { ...ok, 'tests-full': 'failure' }).length === 1, 'full run red');
  assert(sealNeeded({ full: true, affected: false }, { ...ok, build: 'failure', 'tests-full': 'success' }).length === 1, 'build red');
  const rules = { full: false, affected: false, rules: true };
  assert(sealNeeded(rules, { ...ok, rules: 'success' }).length === 0, 'Rules from main green');
  for (const r of ['failure', 'skipped', undefined])
    assert(
      sealNeeded(rules, { ...ok, rules: r }).length === 1,
      `Rules from main ${r ?? 'missing'} fails a pull request (project-state#4413)`,
    );
  assert(
    sealNeeded(none, { ...ok, rules: 'skipped' }).length === 0,
    'a run that is no pull request (a push to main) runs none of the guards',
  );
  assert(sealNeeded(none, { ...ok, rules: 'failure' }).length === 1, 'a Rules from main job that ran red stays red');
  const rust = { full: false, affected: false, rust: true };
  assert(sealNeeded(rust, { ...ok, rust: 'success' }).length === 0, 'Rust job green');
  assert(sealNeeded(rust, { ...ok, rust: 'failure' }).length === 1, 'Rust job red');
  assert(sealNeeded(rust, { ...ok, rust: 'skipped' }).length === 1, 'a skipped Rust job is a failure when the change reaches Rust');
  assert(sealNeeded(rust, ok).length === 1, 'a missing Rust job is a failure when the change reaches Rust');
  assert(sealNeeded(none, { ...ok, rust: 'skipped' }).length === 0, 'a change that reaches no Rust needs no Rust job');
  const look = { full: false, affected: true, look: true };
  assert(sealNeeded(look, { ...ok, 'tests-full': 'success', look: 'success' }).length === 0, 'look gate green');
  assert(sealNeeded(look, { ...ok, 'tests-full': 'success', look: 'failure' }).length === 1, 'look gate red');
  assert(
    sealNeeded(look, { ...ok, 'tests-full': 'success', look: 'skipped' }).length === 1,
    'a skipped look gate is a failure when the change draws a room',
  );
  assert(sealNeeded(none, { ...ok, look: 'skipped' }).length === 0, 'a change that draws no room needs no look gate');
  assert(sealNeeded(none, { ...ok, 'tests-full': 'failure' }).length === 1, 'a test job that ran red is red when no tests were asked');
  assert(sealNeeded(none, { ...ok, 'tests-full': 'cancelled' }).length === 1, 'a cancelled test job is red when no tests were asked');
  assert(sealNeeded(none, { ...ok, rust: 'failure' }).length === 1, 'a Rust job that ran red is red when no Rust was asked');
  assert(sealNeeded(none, { ...ok, look: 'failure' }).length === 1, 'a look gate that ran red is red when no look was asked');
  assert(sealNeeded(none, { ...ok, 'tests-full': 'success', rust: 'success' }).length === 0, 'extra green jobs are fine');
});

test('reachesLook: a change a Customer room or the kit draws, or the gate itself (#9325)', () => {
  assert(reachesLook(['apps/customer/src/features/pay/screen/index.tsx']), 'a Customer room');
  assert(reachesLook(['packages/ui/src/lit/tokens.ts']), 'the kit');
  assert(reachesLook(['tooling/ci/look-gate/policy.mjs']), 'the gate');
  assert(reachesLook(['.github/workflows/look-pr.yml']), 'its workflow');
  assert(!reachesLook(['apps/customer/README.md']), 'a doc draws nothing');
  assert(!reachesLook(['services/svc-pay/src/x.ts', 'apps/admin/src/a.tsx']), 'a service or the console is not a Customer room');
});
