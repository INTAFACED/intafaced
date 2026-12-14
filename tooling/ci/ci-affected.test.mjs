import test from 'node:test';
import nodeAssert from 'node:assert/strict';
import {
  AHEAD_JOB_FILES,
  affectedFilters,
  buildFilters,
  buildsCustomer,
  customerBuildFiles,
  builtPackages,
  classify,
  evmShards,
  javaShards,
  rustCrates,
  reachesRust,
  diffBase,
  mergeEdges,
  readEdges,
  reachesLook,
  runsEverything,
  sealNeeded,
  SHARD_COUNT,
  shardMatrix,
  testedPackages,
} from './ci-affected.mjs';
import { detectedEdges } from './cross-package-reads.mjs';
import { SPLIT, shardList, testPackages } from './test-shards.mjs';
import { fileURLToPath } from 'node:url';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, normalize, relative } from 'node:path';

const assert = (cond, msg) => nodeAssert.ok(cond, msg);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const none = { full: false, affected: false };
const pick = ({ full, affected }) => ({ full, affected });
const ROOT_FOR_TEST = fileURLToPath(new URL('../..', import.meta.url));
const SHARD_LIST_FOR_TEST = shardList(testPackages(ROOT_FOR_TEST), SHARD_COUNT);

test('classify: each path lands in full, affected or neither', () => {
  const cases = [
    { files: ['services/svc-protocol/src/audit/pipeline.ts'], expected: { full: false, affected: true } },
    { files: ['services/svc-token/src/token-service.ts', 'apps/customer/src/x.tsx'], expected: { full: false, affected: true } },
    { files: ['packages/ledger-client/src/index.ts'], expected: { full: true, affected: false } },
    { files: ['packages/config/src/index.ts'], expected: { full: true, affected: false } },
    { files: ['packages/auth/src/index.ts'], expected: { full: true, affected: false } },
    { files: ['packages/contracts/src/x.ts'], expected: { full: false, affected: true } },
    { files: ['packages/events/src/catalog.ts'], expected: { full: true, affected: false } },
    { files: ['tooling/ci/gates.mjs'], expected: { full: true, affected: false } },
    { files: ['tooling/infra/postgres-init/01-service-schemas.sql'], expected: { full: true, affected: false } },
    { files: ['.github/workflows/ci.yml'], expected: { full: true, affected: false } },
    { files: ['pnpm-lock.yaml'], expected: { full: true, affected: false } },
    { files: ['turbo.json'], expected: { full: true, affected: false } },
    { files: ['tsconfig.base.json'], expected: { full: true, affected: false } },
    { files: ['AGENTS.md'], expected: { full: true, affected: false } },
    { files: ['CLAUDE.md'], expected: { full: true, affected: false } },
    { files: ['.cursor/rules/x.mdc'], expected: { full: true, affected: false } },
    { files: ['vendor/x/y.ts'], expected: { full: true, affected: false } },
    { files: ['services/svc-trade/CLAUDE.md'], expected: { full: true, affected: false } },
    { files: ['tooling/agent-protocol/AGENT_PROTOCOL.md'], expected: { full: true, affected: false } },
    { files: ['docs/agents/build-slice.md'], expected: { full: true, affected: false } },
    { files: ['docs/CODEOWNERS'], expected: { full: true, affected: false } },
    { files: ['.claude/agents/explore.md'], expected: { full: true, affected: false } },
    { files: ['services/svc-x/SKILL.md'], expected: { full: true, affected: false } },
    { files: ['.github/pull_request_template.md'], expected: { full: true, affected: false } },
    { files: ['docs/x.md'], expected: none },
    { files: ['services/svc-trade/README.md'], expected: none },
    { files: [], expected: none },
    { files: ['docs/x.md', 'services/svc-trade/src/a.ts'], expected: { full: false, affected: true } },
  ];
  for (const c of cases) {
    const { full, affected } = classify(c.files, { reach: null });
    const got = { full, affected };
    assert(same(got, c.expected), `classify(${JSON.stringify(c.files)}) => ${JSON.stringify(got)} expected ${JSON.stringify(c.expected)}`);
  }
  const forced = classify(['services/svc-protocol/x.ts'], { forceFull: true });
  assert(forced.full === true && forced.affected === false, 'forceFull must short-circuit to full');
});

test('classify: a lint rule or a baseline file runs only the product tests that read it, never all sixteen shards', () => {
  const lintRead = { 'packages/config': ['tooling/lint/'] };
  const cases = [
    { files: ['tooling/ci/conflict-keys-baseline.json'], edges: {}, expected: none },
    { files: ['tooling/ci/dead-code-baseline.json'], edges: lintRead, expected: none },
    {
      files: ['tooling/ci/conflict-keys-baseline.json', 'services/svc-bank/src/a.ts'],
      edges: {},
      expected: { full: false, affected: true },
    },
    { files: ['tooling/lint/oxlint-plugin-garden/copy-rules.js'], edges: lintRead, expected: { full: false, affected: true } },
    { files: ['tooling/lint/oxlint-plugin-garden/copy-rules.js'], edges: {}, expected: none },
    { files: ['tooling/lint/oxlint-plugin-garden/legacy-inline-schema-compile-allowlist.json'], edges: lintRead, expected: none },
    { files: ['tooling/ci/conflict-keys.mjs'], edges: {}, expected: { full: true, affected: false } },
    { files: ['tooling/ci/conflict-keys-baseline.json', 'tooling/ci/gates.mjs'], edges: {}, expected: { full: true, affected: false } },
    { files: ['tooling/ci/nested/x-baseline.json'], edges: {}, expected: { full: true, affected: false } },
    { files: ['tooling/linter/x.mjs'], edges: {}, expected: { full: true, affected: false } },
    { files: ['tooling/brand-new/x.mjs'], edges: {}, expected: { full: true, affected: false } },
  ];
  for (const c of cases) {
    const { full, affected } = classify(c.files, { edges: c.edges, reach: null });
    assert(
      same({ full, affected }, c.expected),
      `classify(${JSON.stringify(c.files)}) => ${JSON.stringify({ full, affected })} expected ${JSON.stringify(c.expected)}`,
    );
  }
  assert(same(pick(classify(['tooling/ci/conflict-keys-baseline.json'])), none), 'the real tree: a baseline-only diff picks no unit shard');
  const edges = readEdges();
  assert(edges['packages/config']?.includes('tooling/lint/'), 'the read scan finds packages/config reading tooling/lint/');
  assert(
    affectedFilters(['tooling/lint/oxlint-plugin-garden/copy-rules.js'], edges).includes('./packages/config'),
    'a lint rule change runs the test that reads it',
  );
  assert(same(affectedFilters(['packages/contracts/src/x.ts'], {}), ['...[origin/main]']), 'a contracts diff picks its dependents');
});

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

test('filters: dependents of what changed, plus the readers of the changed package', () => {
  const edges = { 'apps/customer': ['services/svc-trade', 'services/svc-pay'], 'apps/admin': ['services/svc-bank'] };
  assert(
    same(affectedFilters(['services/svc-trade/src/a.ts'], edges), ['...[origin/main]', './apps/customer']),
    'a reader of svc-trade is selected when svc-trade changes',
  );
  assert(same(affectedFilters(['services/svc-ledger/src/a.ts'], edges), ['...[origin/main]']), 'unrelated change selects no reader');
  assert(
    same(affectedFilters(['services/svc-pay/a.ts', 'services/svc-bank/b.ts'], edges), [
      '...[origin/main]',
      './apps/customer',
      './apps/admin',
    ]),
    'every reader of every changed package is selected',
  );
  assert(!affectedFilters(['services/svc-trade-extra/a.ts'], edges).includes('./apps/customer'), 'a prefix sibling is not a match');
  assert(
    same(buildFilters(['services/svc-bank/b.ts'], edges), ['...[origin/main]', './apps/admin', './services/svc-bank']),
    'a selected reader builds every package it reads',
  );
  assert(same(buildFilters(['services/svc-ledger/src/a.ts'], edges), ['...[origin/main]']), 'no reader selected, nothing added');
});

test('base and trigger: merge-base, run-everything events, edges', () => {
  const sha = 'a'.repeat(40);
  assert(diffBase(() => `${sha}\n`, 'origin/main') === sha, 'turbo compares against the merge-base, not the moving branch tip');
  assert(diffBase(() => 'not a sha', 'origin/main') === 'origin/main', 'an odd answer falls back to the branch tip');
  assert(runsEverything({ GITHUB_REF: 'refs/heads/main', GITHUB_EVENT_NAME: 'push' }), 'a push to main runs everything');
  assert(!runsEverything({ GITHUB_REF: 'refs/pull/1/merge', GITHUB_EVENT_NAME: 'pull_request' }), 'a pull request runs what it changed');
  assert(!runsEverything({ GITHUB_REF: 'refs/heads/x', GITHUB_EVENT_NAME: 'push' }), 'a push elsewhere is not main');
  assert(
    diffBase(() => {
      throw new Error('no merge base');
    }, 'origin/main') === 'origin/main',
    'no merge base falls back to the branch tip',
  );
  assert(same(affectedFilters(['x'], {}, sha), [`...[${sha}]`]), 'the base reaches the filter');
  assert(
    same(Object.entries(mergeEdges({ 'apps/a': ['x', 'y'] }, { 'apps/a': ['y', 'z'], 'apps/b': ['x'] })).flat(2), [
      'apps/a',
      'x',
      'y',
      'z',
      'apps/b',
      'x',
    ]),
    'declared and detected edges merge without duplicates',
  );
  assert(detectedEdges()['apps/customer']?.includes('services/svc-trade'), 'a read the scan finds becomes an edge with no declaration');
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
  assert(sealNeeded({ ...none, toolingTests: true }, { ...ok, 'tooling-tests': 'success' }).length === 0, 'green tooling-tests passes');
  assert(sealNeeded({ ...none, toolingTests: true }, { ...ok, 'tooling-tests': 'failure' }).length === 1, 'red tooling-tests fails');
  assert(sealNeeded({ ...none, toolingTests: true }, ok).length === 1, 'missing tooling-tests fails when sharded');
  assert(
    sealNeeded({ ...none, toolingTests: true, gatesReused: true }, { ...ok, 'tooling-tests': 'skipped' }).length === 0,
    'reused gates skip tooling-tests on main',
  );
  const targeted = { ...none, targetedTests: true };
  assert(sealNeeded({ ...targeted, targetedInline: true }, ok).length === 0, 'targeted tests that passed in the Affected tests job');
  assert(sealNeeded(targeted, { ...ok, 'tests-targeted': 'success' }).length === 0, 'targeted tests that passed in their own job');
  assert(sealNeeded(targeted, { ...ok, 'tests-targeted': 'skipped' }).length === 1, 'targeted tests that ran nowhere');
  assert(sealNeeded(targeted, ok).length === 1, 'targeted tests with no job and no inline pass');
  assert(
    sealNeeded({ ...targeted, targetedInline: true }, { ...ok, 'tests-targeted': 'failure' }).length === 1,
    'a targeted test job that ran red stays red',
  );
  const tooling = { ...none, toolingTargeted: true, toolingSkipped: true };
  assert(sealNeeded({ ...tooling, toolingInline: true }, ok).length === 0, 'targeted tooling tests that passed in the Affected tests job');
  assert(sealNeeded(tooling, ok).length === 1, 'targeted tooling tests that did not pass');
  assert(sealNeeded(tooling, { ...ok, 'tooling-targeted': 'success' }).length === 0, 'targeted tooling tests that passed in their own job');
  assert(
    sealNeeded({ ...tooling, toolingInline: true }, { ...ok, 'tooling-targeted': 'failure' }).length === 1,
    'a targeted tooling job that ran red stays red',
  );
});

test('reachesLook: a change a Customer room or the kit draws, or the gate itself (#9325)', () => {
  assert(reachesLook(['apps/customer/src/features/pay/screen/index.tsx']), 'a Customer room');
  assert(reachesLook(['apps/customer/tests/real-app/look-fixtures.mjs']), 'look-gate fixtures stay in scope');
  assert(reachesLook(['apps/customer/tests/demo-world/page.mjs']), 'demo-world helpers read by look-gate/desk-perf stay in scope');
  assert(reachesLook(['apps/customer/src/features/session/session.testkit.tsx']), 'testkits re-exported by src stay in scope');
  assert(reachesLook(['packages/ui/src/lit/tokens.ts']), 'the kit');
  assert(reachesLook(['tooling/ci/look-gate/policy.mjs']), 'the gate');
  assert(reachesLook(['.github/workflows/look-pr.yml']), 'its workflow');
  assert(!reachesLook(['apps/customer/README.md']), 'a doc draws nothing');
  assert(!reachesLook(['apps/customer/src/data/poll.test.ts']), 'a Customer vitest unit test draws nothing');
  assert(!reachesLook(['apps/customer/src/features/home/screen/PayYourself.render.test.tsx']), 'a render test draws nothing');
  assert(!reachesLook(['apps/customer/tests/real-app/J-cex-spot-01.pw.mjs']), 'a Playwright journey test draws nothing');
  assert(!reachesLook(['apps/customer/vitest.render.config.ts']), 'a Vitest config draws nothing');
  assert(!reachesLook(['apps/customer/look-baselines/home.png']), 'a saved baseline image draws nothing');
  assert(!reachesLook(['packages/ui/src/lit/lit.test.ts']), 'a UI unit test draws nothing');
  assert(!reachesLook(['tooling/ci/look-gate/look-gate.test.mjs']), 'a look-gate unit test draws nothing');
  assert(!reachesLook(['services/svc-pay/src/x.ts', 'apps/admin/src/a.tsx']), 'a service or the console is not a Customer room');
});

test('shards: how many test jobs a run takes', () => {
  const all = Array.from({ length: SHARD_COUNT }, (_, i) => `${i + 1}/${SHARD_COUNT}`);
  assert(same(shardMatrix({ full: true }), all), 'a full run is split SHARD_COUNT ways');
  assert(same(shardMatrix({ full: false, affected: true }), ['changed']), 'an affected run is one job');
  const narrow = ['@intafaced/svc-edge', '@intafaced/ui', 'mobile'];
  assert(same(shardMatrix({ full: false, affected: true }, narrow), ['changed']), 'a narrow affected run stays one job');
  const holding = (names) => all.filter((_, i) => SHARD_LIST_FOR_TEST[i].names.some((n) => names.includes(n)));
  const wide = shardMatrix({ full: false, affected: true }, [...narrow, '@intafaced/svc-trade']);
  assert(
    same(wide, holding([...narrow, '@intafaced/svc-trade'])),
    'an affected run that tests a SPLIT package takes only the shards holding what it tests',
  );
  assert(wide.length < all.length, 'a wide run of a few packages leaves out the shards that test none of them');
  assert(
    same(shardMatrix({ full: false, affected: true }, [...narrow, '@intafaced/customer']), holding([...narrow, '@intafaced/customer'])),
    "an affected run that tests the Customer app takes every one of the Customer app's pieces",
  );
  assert(
    same(shardMatrix({ full: false, affected: true }, ['@intafaced/customer', '@intafaced/no-such-package']), all),
    'a tested package in no shard takes all the shards',
  );
  assert(same(shardMatrix({ full: false, affected: true }, null), all), 'an unknown tested set takes all the shards');
  assert(same(shardMatrix({ full: false, affected: false }, null), ['changed']), 'docs only stays as it was');
  assert(same(evmShards(['changed']), ['changed']), 'changed shard always gets EVM');
  assert(same(javaShards(['changed']), ['changed']), 'changed shard always gets Java');
  const evmAll = evmShards(all);
  const javaAll = javaShards(all);
  assert(evmAll.length > 0 && evmAll.length < all.length, 'only EVM shards pull Anvil');
  assert(javaAll.length === 1, 'only the sbe-codec shard restores Java/Maven');
});

test('shards: a wide affected run runs every test of what it tests, on any tested set', () => {
  const packages = testPackages(ROOT_FOR_TEST);
  const names = packages.map((p) => p.name).sort();
  const splitNames = names.filter((n) => SPLIT[n]);
  let seed = 4566;
  const next = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  for (let round = 0; round < 300; round += 1) {
    const tested = [splitNames[Math.floor(next() * splitNames.length)]];
    for (let k = Math.floor(next() * 9); k > 0; k -= 1) tested.push(names[Math.floor(next() * names.length)]);
    const picked = new Set(shardMatrix({ full: false, affected: true }, tested));
    const ran = SHARD_LIST_FOR_TEST.filter((_, i) => picked.has(`${i + 1}/${SHARD_COUNT}`));
    for (const name of tested) {
      const whole = ran.some((s) => !s.piece && s.names.includes(name));
      const pieces = ran.filter((s) => s.piece && s.names[0] === name).length;
      assert(whole || pieces === SPLIT[name], `${name} runs whole or in all ${SPLIT[name]} pieces (tested ${tested.join(' ')})`);
    }
  }
});

test('tested packages: what turbo says a filter tests', () => {
  const dry = JSON.stringify({
    tasks: [
      { task: 'test', package: '@intafaced/svc-trade', command: 'vitest run' },
      { task: 'build', package: '@intafaced/ledger-client', command: 'tsc' },
      { task: 'test', package: '@intafaced/config', command: '<NONEXISTENT>' },
      { task: 'test', package: '@intafaced/customer', command: 'vitest run' },
    ],
  });
  assert(
    same(
      testedPackages(['x'], () => dry),
      ['@intafaced/customer', '@intafaced/svc-trade'],
    ),
    'only packages with a test script count',
  );
  assert(
    testedPackages(['x'], () => {
      throw new Error('turbo failed');
    }) === null,
    'turbo failing is unknown, not narrow',
  );
  assert(same(testedPackages(['./services/svc-trade']), ['@intafaced/svc-trade']), 'the real turbo names what a filter tests');
  assert(
    same(
      builtPackages(['x'], () => dry),
      ['@intafaced/ledger-client'],
    ),
    'only packages with a build script count',
  );
  assert(buildsCustomer({ full: true, affected: false }, []) === true, 'full run builds customer');
  assert(buildsCustomer({ full: false, affected: false }, []) === false, 'docs only does not build customer');
  assert(buildsCustomer({ full: false, affected: true }, null) === true, 'turbo failure falls back to building customer');
  assert(buildsCustomer({ full: false, affected: true }, ['@intafaced/customer']) === true, 'customer in build set');
  assert(buildsCustomer({ full: false, affected: true }, ['@intafaced/svc-trade']) === false, 'non-customer build skips phone-cold');
  assert(
    same(
      customerBuildFiles([
        'apps/customer/src/features/more/agent-allowance-left.dom.test.tsx',
        'apps/customer/src/features/trade/screen/perps/desk-idle.render.test.tsx',
        'apps/customer/tests/real-app/J-cex-spot-01.pw.mjs',
        'apps/customer/vitest.render.config.ts',
        'apps/customer/look-baselines/home.png',
        'packages/ui/src/lit/lit.test.ts',
        'apps/customer/src/features/session/session.testkit.tsx',
        'apps/customer/src/features/home/screen/Home.tsx',
      ]),
      ['apps/customer/src/features/session/session.testkit.tsx', 'apps/customer/src/features/home/screen/Home.tsx'],
    ),
    'customerBuildFiles excludes non-runtime test and baseline files while keeping runtime code and re-exported testkits',
  );
});

test('reachesRust: every file outside crates/ that the crates read with include_str! runs the Rust job', () => {
  const root = process.cwd();
  const outside = [];
  for (const crate of readdirSync(join(root, 'crates'), { withFileTypes: true }).filter((d) => d.isDirectory())) {
    for (const sub of ['src', 'tests']) {
      const dir = join(root, 'crates', crate.name, sub);
      let files = [];
      try {
        files = readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.rs'));
      } catch {
        continue;
      }
      for (const f of files) {
        const at = join(dir, f);
        for (const m of readFileSync(at, 'utf8').matchAll(/include_str!\(\s*"([^"]+)"\s*\)/g)) {
          const read = relative(root, normalize(join(at, '..', m[1])))
            .split('\\')
            .join('/');
          if (!read.startsWith('crates/') && !read.startsWith('..')) outside.push([relative(root, at), read]);
        }
      }
    }
  }
  assert(outside.length > 0, 'the scan finds the crates reading outside crates/ (docker-compose.apps.yml at least)');
  for (const [by, read] of outside)
    assert(reachesRust(read), `${by} reads ${read}, which is not in RUST_READS: a change to it would not run that test`);
});
