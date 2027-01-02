import test from 'node:test';
import nodeAssert from 'node:assert/strict';
import {
  affectedFilters,
  bareShards,
  buildFilters,
  buildsCustomer,
  customerBuildFiles,
  builtPackages,
  classify,
  evmShards,
  rustCrates,
  reachesRust,
  diffBase,
  mergeEdges,
  NEXT_SHARDS,
  onlyNextFront,
  packagesReached,
  readEdges,
  readerShards,
  reachesLook,
  runsEverything,
  SHARD_COUNT,
  shardMatrix,
  testedPackages,
} from './ci-affected.mjs';
import { detectedEdges } from './cross-package-reads.mjs';
import { SPLIT, shardList, testPackages } from './test-shards.mjs';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, normalize, relative } from 'node:path';

const assert = (cond, msg) => nodeAssert.ok(cond, msg);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const none = { full: false, affected: false };
const pick = ({ full, affected }) => ({ full, affected });
const ROOT_FOR_TEST = fileURLToPath(new URL('../..', import.meta.url));
const SHARD_LIST_FOR_TEST = shardList(testPackages(ROOT_FOR_TEST), SHARD_COUNT);

test('classify: each path lands in full, affected or neither', () => {
  const cases = [
    { files: ['services/svc-protocol/src/amm/pairs.ts'], expected: { full: false, affected: true } },
    { files: ['services/svc-quant/src/index.ts', 'apps/customer/src/x.tsx'], expected: { full: false, affected: true } },
    { files: ['packages/ledger-client/src/index.ts'], expected: { full: true, affected: false } },
    { files: ['packages/config/src/index.ts'], expected: { full: true, affected: false } },
    { files: ['packages/auth/src/index.ts'], expected: { full: true, affected: false } },
    { files: ['packages/contracts/src/x.ts'], expected: { full: false, affected: true } },
    { files: ['packages/events/src/catalog.ts'], expected: { full: true, affected: false } },
    { files: ['tooling/ci/gates.mjs'], expected: none },
    { files: ['tooling/infra/postgres-init/01-service-schemas.sql'], expected: { full: true, affected: false } },
    { files: ['tooling/ci/test-shards.mjs'], expected: { full: true, affected: false } },
    { files: ['tooling/ci/test-typecheck.mjs'], expected: { full: true, affected: false } },
    { files: ['tooling/scripts/tsc.mjs'], expected: { full: true, affected: false } },
    { files: ['tooling/vitest/budget.mjs'], expected: { full: true, affected: false } },
    { files: ['.github/workflows/ci.yml'], expected: { full: true, affected: false } },
    { files: ['pnpm-lock.yaml'], expected: { full: true, affected: false } },
    { files: ['turbo.json'], expected: { full: true, affected: false } },
    { files: ['tsconfig.base.json'], expected: { full: true, affected: false } },
    { files: ['AGENTS.md'], expected: none },
    { files: ['CLAUDE.md'], expected: none },
    { files: ['.cursor/rules/x.mdc'], expected: none },
    { files: ['vendor/x/y.ts'], expected: { full: true, affected: false } },
    { files: ['services/svc-trade/CLAUDE.md'], expected: none },
    { files: ['docs/agents/build.md'], expected: none },
    { files: ['docs/CODEOWNERS'], expected: none },
    { files: ['.claude/agents/explore.md'], expected: none },
    { files: ['services/svc-x/SKILL.md'], expected: none },
    { files: ['.github/pull_request_template.md'], expected: none },
    { files: ['docs/x.md'], expected: none },
    { files: ['services/svc-trade/README.md'], expected: none },
    { files: [], expected: none },
    { files: ['docs/x.md', 'services/svc-trade/src/a.ts'], expected: { full: false, affected: true } },
  ];
  for (const c of cases) {
    const { full, affected } = classify(c.files, { readers: {} });
    const got = { full, affected };
    assert(same(got, c.expected), `classify(${JSON.stringify(c.files)}) => ${JSON.stringify(got)} expected ${JSON.stringify(c.expected)}`);
  }
  const { globalDependencies = [] } = JSON.parse(readFileSync(join(ROOT_FOR_TEST, 'turbo.json'), 'utf8'));
  for (const dep of globalDependencies) {
    const { full, affected } = classify([dep], { readers: {} });
    assert(full === true && affected === false, `turbo globalDependency ${dep} must trigger a full sharded run`);
  }
  const forced = classify(['services/svc-protocol/x.ts'], { forceFull: true });
  assert(forced.full === true && forced.affected === false, 'forceFull must short-circuit to full');
});

test('classify: a tooling file runs only the product tests that read it', () => {
  const rule = ['tooling/lint/oxlint-plugin-garden/copy-rules.js'];
  assert(
    same(pick(classify(rule, { readers: { 'packages/config': ['tooling/lint/'] } })), { full: false, affected: true }),
    'read by a test',
  );
  assert(same(pick(classify(rule, { readers: {} })), none), 'read by none');
  const count = ['tooling/lint/count-rule.mjs'];
  const readers = affectedFilters(count, readEdges(count));
  assert(
    ['./packages/i18n', './packages/ui'].every((p) => readers.includes(p)),
    'the real tree: a change to it runs the two tests that read it',
  );
  assert(!affectedFilters(rule, readEdges(rule)).includes('./packages/config'), 'the real tree: `./index.js` there is its own index');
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
    { files: ['tooling/ci/rust-scope.mjs'], expected: { full: false, affected: false, rust: true } },
    { files: ['services/svc-tax/package.json'], expected: { full: false, affected: true, rust: true } },
    { files: ['services/svc-tax/src/a.ts'], expected: { full: false, affected: true, rust: true } },
    { files: ['services/svc-tax/src/wire-replay.golden.json'], expected: { full: false, affected: true, rust: true } },
    { files: ['services/svc-taxes/src/a.ts'], expected: { full: false, affected: true, rust: false } },
    { files: ['services/svc-pay/src/a.ts'], expected: { full: false, affected: true, rust: false } },
    { files: ['services/svc-bank/src/a.ts'], expected: { full: false, affected: true, rust: true } },
    { files: ['packages/contracts/procedures/svc-tax.schema.json'], expected: { full: false, affected: true, rust: true } },
    { files: ['packages/contracts/procedures/svc-bank.schema.json'], expected: { full: false, affected: true, rust: true } },
    { files: ['packages/contracts/procedures/svc-quant.schema.json'], expected: { full: false, affected: true, rust: false } },
    { files: ['packages/ledger-client/src/gate/caller-allowlist.ts'], expected: { full: true, affected: false, rust: true } },
    { files: ['packages/ledger-client/src/recipes/deposit.ts'], expected: { full: true, affected: false, rust: true } },
    { files: ['packages/ledger-client/package.json'], expected: { full: true, affected: false, rust: false } },
    { files: ['packages/contracts/procedures/svc-taxes.schema.json'], expected: { full: false, affected: true, rust: false } },
    { files: ['packages/events/src/catalog.ts'], expected: { full: true, affected: false, rust: true } },
    { files: ['tooling/infra/prometheus.yaml'], expected: { full: true, affected: false, rust: true } },
    { files: ['packages/exchange-contract/src/schemas.ts'], expected: { full: false, affected: true, rust: true } },
    { files: ['tooling/ci/gates.mjs'], expected: { full: false, affected: false, rust: false } },
    { files: ['docs/x.md'], expected: { full: false, affected: false, rust: false } },
    { files: ['vendor/x/y.ts'], expected: { full: true, affected: false, rust: false } },
  ];
  for (const c of cases) {
    const got = classify(c.files, { readers: {} });
    assert(same(got, c.expected), `classify(${JSON.stringify(c.files)}) => ${JSON.stringify(got)} expected ${JSON.stringify(c.expected)}`);
  }
  assert(classify(['docs/x.md'], { forceFull: true }).rust === true, 'a run-everything run runs the Rust job');
  assert(rustCrates().includes('svc-ledger'), 'the crates are read from crates/');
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
  const gone = 'tooling/ci/a-deleted-script.mjs';
  assert(
    same(buildFilters([gone], { 'packages/ui': [gone, 'packages/config'] }), ['...[origin/main]', './packages/ui', './packages/config']),
    'a changed script picks the package that reads it, and is no folder to build: turbo stops at one that is gone',
  );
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
  assert(detectedEdges()['packages/config']?.includes('services/svc-edge'), 'a read the scan finds becomes an edge with no declaration');
});

// Catches: a change outside the new front, or one at the launch, that runs only the new front's own tests.
test("until the launch a change in the app's own folder alone waits for its own tests", () => {
  const next = ['apps/customer/src/next/live/act.ts', 'apps/customer/src/next/AGENTS.md'];
  assert(onlyNextFront(next, true));
  assert(!onlyNextFront(next, false), 'at the launch it runs everything the Customer app has');
  for (const other of [
    'docs/roadmap/journeys.json',
    'apps/customer/src/app/next-door.ts',
    'apps/customer/src/features/trade/trade-api.ts',
    'services/svc-trade/src/a.ts',
  ])
    assert(!onlyNextFront([...next, other], true), other);
  assert(!onlyNextFront(['docs/a.md'], true), 'notes alone start no test');
  nodeAssert.deepEqual([bareShards(NEXT_SHARDS), evmShards(NEXT_SHARDS, undefined, null)], [NEXT_SHARDS, []], 'no database, no chain');
  // Catches: a piece that no job runs.
  nodeAssert.deepEqual(
    NEXT_SHARDS,
    NEXT_SHARDS.map((_, i) => `next ${i + 1}/${NEXT_SHARDS.length}`),
  );
  // Catches: #20992, #22106 and #22119, each green alone: what they changed is read by tests of another package, which only main ran.
  const holds = (ids) => ids.flatMap((id) => SHARD_LIST_FOR_TEST[Number(id.split('/')[0]) - 1].names);
  for (const [file, reader] of [
    ['apps/customer/src/next/live/protected/index.ts', '@intafaced/svc-protocol'],
    ['apps/customer/src/next/base/at-stake.ts', 'intafaced-answers'],
  ]) {
    const tested = packagesReached([file]);
    assert(tested.includes(reader), `${file} is read by ${reader}`);
    assert(holds(readerShards(tested)).includes(reader), `a change of ${file} runs the tests of ${reader}`);
  }
  nodeAssert.deepEqual(readerShards(['@intafaced/customer']), [], 'the app itself stays in its own pieces');
  const ci = readFileSync(join(ROOT_FOR_TEST, '.github/workflows/ci.yml'), 'utf8');
  const paths = /echo '([^']+)' > "\$RUNNER_TEMP\/only\.txt"/.exec(ci)[1].split(' ');
  nodeAssert.deepEqual(paths, ['src/next/', 'src/app/next-door.test.ts']);
  for (const path of paths) assert(existsSync(join(ROOT_FOR_TEST, 'apps/customer', path)), path);
  assert(ci.includes('echo "${SHARD#next }" > "$RUNNER_TEMP/piece.txt"'), 'each job runs its own piece of them');
});

test('reachesLook: a change a Customer room or the kit draws (#9325)', () => {
  assert(reachesLook(['apps/customer/src/features/pay/screen/index.tsx']), 'a Customer room');
  assert(reachesLook(['apps/customer/src/features/session/session.testkit.tsx']), 'testkits re-exported by src stay in scope');
  assert(reachesLook(['packages/ui/src/components/button.tsx']), 'the kit');
  assert(!reachesLook(['apps/customer/README.md']), 'a doc draws nothing');
  assert(!reachesLook(['apps/customer/src/data/poll.test.ts']), 'a Customer vitest unit test draws nothing');
  assert(!reachesLook(['apps/customer/src/features/home/screen/PayYourself.render.test.tsx']), 'a render test draws nothing');
  assert(!reachesLook(['apps/customer/tests/real-app/J-cex-spot-01.pw.mjs']), 'a Playwright journey test draws nothing');
  assert(!reachesLook(['apps/customer/vitest.config.ts']), 'a Vitest config draws nothing');
  assert(!reachesLook(['apps/customer/look-baselines/home.png']), 'a saved baseline image draws nothing');
  assert(!reachesLook(['packages/ui/src/components/input.test.tsx']), 'a UI unit test draws nothing');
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
  assert(same(evmShards(['changed']), ['changed']), 'a changed shard nobody could name the packages of gets EVM');
  assert(same(evmShards(['changed'], undefined, ['@intafaced/ui', '@intafaced/svc-protocol']), ['changed']), 'one that tests a chain too');
  assert(same(evmShards(['changed'], undefined, narrow), []), 'one that tests no chain does not');
  const evmAll = evmShards(all);
  assert(evmAll.length > 0 && evmAll.length < all.length, 'only EVM shards pull Anvil');
  assert(same(bareShards(['changed']), []), 'a changed shard with unknown packages is not bare (fail-closed)');
  assert(same(bareShards(['changed'], undefined, []), []), 'an empty tested set is not bare (fail-closed)');
  assert(
    same(bareShards(['changed'], undefined, ['@intafaced/svc-edge', '@intafaced/ui', 'mobile']), ['changed']),
    'a changed shard of only NO_SERVICES packages runs bare',
  );
  assert(
    same(bareShards(['changed'], undefined, ['@intafaced/ui', '@intafaced/svc-pay']), []),
    'a changed shard containing any service package boots services',
  );
  const bareAll = bareShards(all);
  assert(bareAll.length > 5 && bareAll.length < all.length, 'full run marks both customer pieces and pure-unit whole shards bare');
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
        'apps/customer/vitest.config.ts',
        'apps/customer/look-baselines/home.png',
        'packages/ui/src/components/input.test.tsx',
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

// Catches: merge-seal.yml sparse checkout omitting crates/ from disk and causing classify() to miss Rust jobs or silently return [].
test('rustCrates reads tracked crates from git index when crates/ is absent on disk, and fails closed if git fails', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rust-crates-sparse-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@invalid', ...args], { cwd: dir, env, encoding: 'utf8' });
  git('init', '-q');
  mkdirSync(join(dir, 'crates/svc-alpha/src'), { recursive: true });
  mkdirSync(join(dir, 'crates/svc-beta/src'), { recursive: true });
  writeFileSync(join(dir, 'crates/svc-alpha/Cargo.toml'), '');
  writeFileSync(join(dir, 'crates/svc-beta/Cargo.toml'), '');
  git('add', '.');
  git('commit', '-qm', 'crates');
  // Simulate crates/ omitted completely from disk (git index fallback reads both crates).
  rmSync(join(dir, 'crates'), { recursive: true, force: true });
  nodeAssert.deepEqual(rustCrates(dir), ['svc-alpha', 'svc-beta']);
  // Corrupt .git so git ls-files fails -> must throw (fail closed, never return []).
  rmSync(join(dir, '.git'), { recursive: true, force: true });
  writeFileSync(join(dir, '.git'), 'gitdir: /nonexistent-corrupt-gitdir\n');
  nodeAssert.throws(() => rustCrates(dir));
});
