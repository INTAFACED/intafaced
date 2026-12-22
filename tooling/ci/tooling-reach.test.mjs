import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { classify, narrowed } from './ci-affected.mjs';
import { checkoutTree, commitTree, covers, jobsText, namedPaths, reachOf, readerFilesOf, readersOf } from './tooling-reach.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const own = checkoutTree(ROOT);
const scan = () => reachOf(own);
const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1e9 });

test("the seal's tree is the commit's: its files and their text, read through git; an unreadable tree narrows nothing", () => {
  const sha = git('rev-parse', 'HEAD').trim();
  const t = commitTree(ROOT, sha);
  try {
    assert.deepEqual([...t.files].sort(), git('ls-tree', '-r', '-z', '--name-only', sha).split('\0').filter(Boolean).sort());
    for (const f of ['package.json', '.github/workflows/ci.yml', 'tooling/ci/journey-touch.mjs'])
      assert.equal(t.read(f), git('show', `${sha}:${f}`), f);
  } finally {
    t.cleanup();
  }
  assert.throws(() => commitTree(ROOT, 'main'), /a commit sha is needed/);
  assert.equal(reachOf(null), null);
  assert.equal(reachOf({ files: null, read: () => '' }), null, 'a tree whose files cannot be listed is unscanned');
});

test('the scan finds what the unit-test jobs are known to use, and not what they are known not to', () => {
  const { tests } = scan();
  for (const f of [
    '.github/workflows/ci.yml',
    'tooling/ci/ci-affected.mjs',
    'tooling/ci/test-shards.mjs',
    'tooling/ci/test-seconds.json',
    'tooling/ci/cross-package-reads.mjs',
    'tooling/ci/test-read-edges.json',
    'tooling/ci/test-typecheck.mjs',
    'tooling/scripts/tooling-tests.mjs',
    'tooling/lint/deep-entries.test.mjs',
    'tooling/lint/deep-entries.mjs',
    'tooling/pay-sim/src/cli.ts',
  ])
    assert.ok(covers(tests, f), `the unit-test jobs run or read ${f}`);
  for (const f of ['tooling/ci/gates.mjs', 'tooling/ci/ci-review.mjs', '.github/workflows/merge-seal.yml', 'tooling/design/RECIPE.md'])
    assert.ok(!covers(tests, f), `no unit-test job runs ${f}`);
});

const tree = (entries) => {
  const files = new Set(Object.keys(entries));
  return {
    files,
    read: (f) =>
      f in entries
        ? entries[f]
        : (() => {
            throw new Error(`ENOENT ${f}`);
          })(),
  };
};
test('planted fault: a tooling file a package test reads still runs that test; one nothing reads runs none', () => {
  const t = tree({
    'apps/customer/package.json': '{}',
    'packages/config/package.json': '{}',
    'packages/config/src/copy.test.ts': "const recipe = readFileSync(join(root, 'tooling/design/RECIPE.md'), 'utf8');\n",
    'packages/ui/package.json': '{}',
    'packages/ui/src/look.test.ts': "import { recipe } from '../../../tooling/design/volt-recipe.mjs';\n",
    'packages/ui/src/all.test.ts': "for (const f of readdirSync('tooling/codemod')) read(f);\n",
    'packages/ui/src/note.test.ts': '// tooling/beta/beta-host.mjs is named in a comment only\n',
    'tooling/design/RECIPE.md': '',
    'tooling/design/volt-recipe.mjs': '',
    'tooling/codemod/call-records/index.mjs': '',
    'tooling/beta/beta-host.mjs': '',
  });
  const r = readersOf(
    ['tooling/design/RECIPE.md', 'tooling/design/volt-recipe.mjs', 'tooling/codemod/call-records/index.mjs', 'tooling/beta/beta-host.mjs'],
    t,
  );
  assert.deepEqual(r, {
    'packages/config': ['tooling/design/RECIPE.md'],
    'packages/ui': ['tooling/design/volt-recipe.mjs', 'tooling/codemod/call-records/index.mjs'],
  });
  const reach = { tests: [] };
  assert.deepEqual(classify(['tooling/design/RECIPE.md'], { reach, readers: r, edges: {} }), { full: false, affected: true, rust: false });
  assert.deepEqual(classify(['tooling/beta/beta-host.mjs'], { reach, readers: r, edges: {} }), {
    full: false,
    affected: false,
    rust: false,
  });
});

test('a change that reaches the unit-test jobs keeps full tests; non-unit-test tooling narrows to its own readers', () => {
  const reach = scan();
  for (const files of [
    ['tooling/ci/ci-affected.mjs'],
    ['tooling/infra/postgres-init/01-service-schemas.sql'],
    ['.github/workflows/ci.yml'],
    ['tooling/ci/test-shards.mjs'],
    ['tooling/ci/test-shards.mjs', 'services/svc-bank/src/a.ts'],
    ['tooling/pay-sim/src/simulator.ts'],
    ['tooling/vitest/budget.mjs'],
    ['tooling/vitest/timed-shard.mjs'],
    ['tooling/ci/test-file-seconds.json'],
  ]) {
    assert.deepEqual(narrowed(files, { reach }), [], JSON.stringify(files));
    assert.deepEqual(classify(files, { reach }), classify(files, { reach: null }), `${JSON.stringify(files)}: as with no scan`);
  }
  for (const files of [
    ['docs/agents/testing.md', 'AGENTS.md', '.claude/rules/design.md'],
    ['tooling/ci/journey-carry.mjs', 'tooling/ci/journey-seal.mjs', 'tooling/ci/journey-touch.mjs'],
    ['.github/workflows/look-pr.yml'],
    ['tooling/scripts/pre-push-changed.mjs'],
  ]) {
    assert.deepEqual(classify(files, { reach, tree: own }), { full: false, affected: false, rust: false }, JSON.stringify(files));
  }
  assert.deepEqual(classify(['tooling/ci/desk-perf/desk-perf.mjs'], { reach, tree: own }), {
    full: false,
    affected: true,
    rust: false,
  });
  assert.deepEqual(classify(['tooling/ci/desk-perf/busy-feed.mjs'], { reach, tree: own }), {
    full: false,
    affected: true,
    rust: false,
  });
  assert.deepEqual(readerFilesOf(['tooling/ci/desk-perf/desk-perf.mjs'], own), {
    'tooling/ci/desk-perf/desk-perf.mjs': ['apps/customer/src/features/trade/screen/perps/perps-chart.render.test.tsx'],
  });
  assert.deepEqual(readerFilesOf(['tooling/ci/desk-perf/busy-feed.mjs'], own), {
    'tooling/ci/desk-perf/busy-feed.mjs': ['apps/customer/src/features/trade/screen/perps/perps-chart.render.test.tsx'],
  });
  assert.equal(classify(['tooling/ci/lint-ratchet.mjs'], { reach, tree: own }).affected, true);
  assert.ok(
    (readerFilesOf(['tooling/ci/lint-ratchet.mjs'], own)['tooling/ci/lint-ratchet.mjs'] ?? []).includes('packages/i18n/src/i18n.test.ts'),
    'transitive tooling import lint-ratchet -> count-rule reaches packages/i18n test reader',
  );
  assert.deepEqual(narrowed(['tooling/ci/gates.mjs', 'services/svc-bank/src/a.ts'], { reach }), ['tooling/ci/gates.mjs']);
  assert.deepEqual(classify(['tooling/ci/gates.mjs', 'services/svc-bank/src/a.ts'], { reach }), {
    full: false,
    affected: true,
    rust: true,
  });
  assert.deepEqual(narrowed(['tooling/ci/gates.mjs', 'apps/customer/tests/real-app/J-bank-13.pw.mjs'], { reach }), [
    'tooling/ci/gates.mjs',
  ]);
  assert.deepEqual(classify(['tooling/ci/gates.mjs', 'apps/customer/tests/real-app/J-bank-13.pw.mjs'], { reach }), {
    full: false,
    affected: true,
    rust: false,
  });
  assert.deepEqual(narrowed(['tooling/ci/gates.mjs', 'crates/svc-tax/src/lib.rs'], { reach }), ['tooling/ci/gates.mjs']);
  assert.deepEqual(classify(['tooling/ci/gates.mjs', 'crates/svc-tax/src/lib.rs'], { reach }), {
    full: false,
    affected: false,
    rust: true,
  });
  assert.deepEqual(narrowed(['tooling/ci/gates.mjs'], { reach: null }), []);
  assert.equal(classify(['tooling/ci/gates.mjs'], { reach: null }).full, true);
});

test('#9552 and the factory pull requests: factory tooling runs no unit shard', () => {
  for (const files of [
    [
      'tooling/design/RECIPE.md',
      'tooling/design/volt-keep-ids.json',
      'tooling/design/volt-keep-ids.mjs',
      'tooling/design/volt-keep-ids.test.mjs',
    ],
    ['tooling/codemod/tsc-entry/rewrite.mjs'],
    ['tooling/beta/beta-host.mjs', 'tooling/beta/beta-host.test.mjs'],
    ['tooling/ci/ci-review.mjs', 'tooling/ci/ci-review.test.mjs', '.github/workflows/ci-review.yml', 'AGENTS.md'],
  ]) {
    assert.equal(classify(files, { tree: own, reach: scan() }).full, false, JSON.stringify(files));
  }
});

test('namedPaths: a path, a folder, a relative path; a comment, a bare top or a missing relative path names nothing', () => {
  const files = new Set(['tooling/design/RECIPE.md', 'tooling/design/x.mjs', 'tooling/ci/a.mjs']);
  assert.deepEqual([...namedPaths('apps/a/src/b.ts', "read('tooling/design/RECIPE.md')", files)], ['tooling/design/RECIPE.md']);
  assert.deepEqual([...namedPaths('tooling/ci/b.mjs', "import './a.mjs';", files)], ['tooling/ci/a.mjs']);
  assert.deepEqual([...namedPaths('apps/a/src/b.ts', "readdirSync('tooling/design')", files)], ['tooling/design/']);
  assert.deepEqual([...namedPaths('apps/a/src/b.ts', '`tooling/design/v-${n}.mjs`', files)], ['tooling/design/v-*']);
  assert.deepEqual([...namedPaths('apps/a/src/b.ts', '// tooling/design/RECIPE.md', files)], []);
  assert.deepEqual([...namedPaths('tooling/ci/x.mjs', "const ALL = ['tooling/', '.github/'];", files)], []);
  assert.deepEqual([...namedPaths('tooling/ci/x.mjs', "import '../nowhere/x.mjs';", files)], []);
});

test('jobsText keeps only the jobs it is asked for and strips sparse-checkout lists without hiding run steps', () => {
  const yml = [
    'on: push',
    'jobs:',
    '  gates:',
    '    a: 1',
    '  changes:',
    '    steps:',
    '      - uses: actions/checkout@v7',
    '        with:',
    '          sparse-checkout: |',
    '            tooling/ci',
    '            tooling/scripts',
    '      - run: node tooling/ci/closure-reuse.mjs',
    '  build:',
    '    c: 3',
    '',
  ].join('\n');
  const changesOnly = jobsText(yml, ['changes']);
  assert.doesNotMatch(changesOnly, /tooling\/ci\n|tooling\/scripts/);
  assert.match(changesOnly, /tooling\/ci\/closure-reuse\.mjs/);
  assert.match(jobsText(yml), /c: 3/);
  assert.doesNotMatch(jobsText(yml), /a: 1/);
});
