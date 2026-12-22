import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NEEDS_BUILD } from './tooling-tests.mjs';
import { formatExtensions, plan, registriesOf, toolingTestsOf } from './pre-push-changed.mjs';
import * as prePushChanged from './pre-push-changed.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const readJson = (f) => JSON.parse(readFileSync(join(ROOT, f), 'utf8'));
const EXTS = formatExtensions(readJson('package.json').scripts['format:check']);
const REGISTRIES = registriesOf(
  ['contracts', 'exchange-contract', 'ledger-client', 'ui'].map((d) => ({
    dir: `packages/${d}`,
    json: readJson(`packages/${d}/package.json`),
  })),
);
const all = () => true;
const ids = (changed, has = all) => plan({ changed, present: changed, formatExts: EXTS, registries: REGISTRIES, has }).map((c) => c.id);

test("format checks the extensions CI's Format job checks, on the pushed files only", () => {
  assert.ok(EXTS.includes('ts') && EXTS.includes('md') && EXTS.includes('yml'), EXTS.join(','));
  const [format] = plan({ changed: ['a.md', 'b.png'], present: ['a.md', 'b.png'], formatExts: EXTS, registries: [], has: all });
  assert.deepEqual(format.cmd, ['node_modules/.bin/prettier', '--check', 'a.md']);
  assert.equal(format.fix, 'pnpm exec prettier --write a.md');
  assert.deepEqual(plan({ changed: ['gone.md'], present: [], formatExts: EXTS, registries: [], has: all }), []);
});

test('each procedure registry is checked when its package source changes, with the write command its package runs', () => {
  assert.deepEqual(
    REGISTRIES.map((r) => r.name),
    ['@intafaced/contracts', '@intafaced/exchange-contract', '@intafaced/ledger-client'],
  );
  const [check] = plan({
    changed: ['packages/contracts/src/tax-procedures.ts'],
    present: [],
    formatExts: [],
    registries: REGISTRIES,
    has: all,
  }).filter((c) => c.id.startsWith('procedure registry'));
  assert.deepEqual(check.cmd, ['node', 'scripts/procedure-registry.mjs', '.', 'CONTRACT_PROCEDURES', './procedure.js', '--check']);
  assert.equal(check.cwd, 'packages/contracts');
  assert.equal(check.fix, 'pnpm --filter @intafaced/contracts procedures:write');
  assert.ok(!ids(['tooling/ci/x.yml']).some((id) => id.startsWith('procedure registry')));
});

test("a test check's vitest takes the check's remaining limit per test and per hook, never under vitest's own 5 s", () => {
  assert.deepEqual(prePushChanged.ownLimit(84_321.7), ['--testTimeout=84321', '--hookTimeout=84321']);
  assert.deepEqual(prePushChanged.ownLimit(1_200), ['--testTimeout=5000', '--hookTimeout=5000']);
  assert.deepEqual(prePushChanged.ownLimit(-3), ['--testTimeout=5000', '--hookTimeout=5000']);
});

const BUILDER = Object.fromEntries(Object.entries(process.env).filter(([k]) => !['CI', 'GITHUB_ACTIONS', 'NODE_TEST_CONTEXT'].includes(k)));
function plant(
  prettier,
  {
    copy = [],
    base = {},
    change = { 'notes.md': '# notes\n' },
    branch = 'feat',
    gh,
    worktree = false,
    parser = false,
    bins = {},
    unset = [],
  } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), 'pre-push-changed-'));
  const work = join(dir, 'work');
  const git = (...a) => execFileSync('git', a, { cwd: work, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  execFileSync('git', ['init', '-q', '--bare', join(dir, 'remote.git')]);
  execFileSync('git', ['init', '-q', '-b', 'main', work]);
  git('config', 'user.email', 't@example.invalid');
  git('config', 'user.name', 't');
  for (const f of [
    '.githooks/pre-push',
    'tooling/scripts/pre-push-changed.mjs',
    'tooling/scripts/local-jobs.mjs',
    'tooling/scripts/tool-spawn.mjs',
    ...copy,
  ]) {
    mkdirSync(dirname(join(work, f)), { recursive: true });
    copyFileSync(join(ROOT, f), join(work, f));
  }
  const put = (files) => {
    for (const [f, text] of Object.entries(files)) {
      mkdirSync(dirname(join(work, f)), { recursive: true });
      writeFileSync(join(work, f), text);
    }
  };
  put(base);
  chmodSync(join(work, '.githooks/pre-push'), 0o755);
  writeFileSync(join(work, 'package.json'), JSON.stringify({ scripts: { 'format:check': 'prettier --check "**/*.{ts,md}"' } }));
  writeFileSync(join(work, '.gitignore'), 'node_modules\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  git('remote', 'add', 'origin', join(dir, 'remote.git'));
  git('push', '-q', 'origin', 'main');
  git('fetch', '-q', 'origin');
  git('config', 'core.hooksPath', '.githooks');
  mkdirSync(join(work, 'node_modules', '.bin'), { recursive: true });
  writeFileSync(join(work, 'node_modules', '.bin', 'prettier'), `#!/bin/sh\n${prettier}\n`);
  chmodSync(join(work, 'node_modules', '.bin', 'prettier'), 0o755);
  for (const [f, text] of Object.entries(bins)) {
    mkdirSync(dirname(join(work, f)), { recursive: true });
    writeFileSync(join(work, f), `#!/bin/sh\n${text}\n`);
    chmodSync(join(work, f), 0o755);
  }
  if (parser) symlinkSync(realpathSync(join(ROOT, 'node_modules/oxc-parser')), join(work, 'node_modules/oxc-parser'));
  git('checkout', '-q', '-b', branch);
  put(change);
  git('add', '-A');
  git('commit', '-q', '-m', 'change');
  const env = { ...BUILDER };
  for (const k of unset) delete env[k];
  if (worktree) env.GIT_DIR = join(work, '.git');
  if (gh !== undefined) {
    mkdirSync(join(dir, 'bin'));
    writeFileSync(join(dir, 'bin', 'gh'), `#!/bin/sh\necho "$*" >> "${join(dir, 'gh-calls')}"\n${gh}\n`);
    chmodSync(join(dir, 'bin', 'gh'), 0o755);
    env.PATH = `${join(dir, 'bin')}:${process.env.PATH}`;
  }
  if (bins['node_modules/.bin/turbo'] !== undefined) {
    mkdirSync(join(dir, 'pnpm-bin'));
    writeFileSync(join(dir, 'pnpm-bin', 'pnpm'), '#!/bin/sh\nexit 0\n');
    chmodSync(join(dir, 'pnpm-bin', 'pnpm'), 0o755);
    env.PATH = `${join(dir, 'pnpm-bin')}:${env.PATH ?? process.env.PATH}`;
  }
  const push = () => {
    const r = spawnSync('git', ['push', 'origin', `HEAD:refs/heads/${branch}`], { cwd: work, encoding: 'utf8', env });
    return { code: r.status, out: `${r.stdout}${r.stderr}` };
  };
  const ghCalls = () => {
    try {
      return readFileSync(join(dir, 'gh-calls'), 'utf8');
    } catch {
      return '';
    }
  };
  return { push, ghCalls, done: () => rmSync(dir, { recursive: true, force: true }) };
}

test('an unformatted pushed file refuses the push, named, with the command that formats it; a formatted one goes through', () => {
  const red = plant('echo "[warn] $2"; exit 1');
  try {
    const r = red.push();
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /\[warn\] notes\.md/);
    assert.match(r.out, /Fix: pnpm exec prettier --write notes\.md/);
    assert.match(r.out, /- format\n/);
  } finally {
    red.done();
  }
  const green = plant('exit 0');
  try {
    const r = green.push();
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /changed-file checks: format pass/);
  } finally {
    green.done();
  }
});

test("the tooling tests a push runs: each changed tooling test and each changed tooling file's own test, never one that reads a build", () => {
  const there = new Set([
    'tooling/ci/a.test.mjs',
    'tooling/ci/b.test.mjs',
    'tooling/lint/deep-entries.test.mjs',
    'tooling/ci/gone.test.mjs',
    'tooling/ci/parts.test.mjs',
  ]);
  const has = (f) => there.has(f);
  assert.deepEqual(
    toolingTestsOf(
      [
        'tooling/ci/a.mjs',
        'tooling/ci/b.test.mjs',
        'tooling/ci/c.mjs',
        'tooling/ci/parts/d.mjs',
        'tooling/ci/gone.mjs',
        'tooling/lint/deep-entries.mjs',
        'tooling/ci/x.test.mjs',
        'tooling/pay-sim/node_modules/y.mjs',
        'apps/customer/src/a.test.mjs',
      ],
      has,
      NEEDS_BUILD,
    ),
    ['tooling/ci/a.test.mjs', 'tooling/ci/b.test.mjs', 'tooling/ci/gone.test.mjs', 'tooling/ci/parts.test.mjs'],
  );
  const [check] = plan({ changed: ['tooling/ci/a.mjs'], present: [], formatExts: [], registries: [], has });
  assert.deepEqual(check.cmd, ['node', '--test', '--test-concurrency=1', 'tooling/ci/a.test.mjs']);
  assert.match(check.fix, /node --test tooling\/ci\/a\.test\.mjs$/);
  assert.deepEqual(plan({ changed: ['tooling/ci/a.mjs'], present: [], formatExts: [], registries: [], has, runsAlone: () => true }), []);
});

test('a push that changes a tooling file runs its own test, and a red one refuses the push, named; the slow rest stays in CI', () => {
  const base = {
    'tooling/ci/rule.test.mjs': "import { RULE } from './rule.mjs';\nif (RULE !== 1) throw new Error('planted: the rule moved');\n",
    'tooling/ci/rule.mjs': 'export const RULE = 1;\n',
    'tooling/ci/other.test.mjs': "console.log('other test ran'); process.exit(1);\n",
  };
  const red = plant('exit 0', {
    copy: ['tooling/scripts/tooling-tests.mjs'],
    base,
    change: { 'tooling/ci/rule.mjs': 'export const RULE = 2;\n' },
  });
  try {
    const r = red.push();
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /✖ tooling tests failed — push refused/);
    assert.match(r.out, /planted: the rule moved/);
    assert.match(r.out, /Fix: make each failing test named above pass.*node --test tooling\/ci\/rule\.test\.mjs/);
    assert.doesNotMatch(r.out, /other test ran/);
  } finally {
    red.done();
  }
  const nested = [
    "import { execFileSync } from 'node:child_process';",
    "import { mkdtempSync, realpathSync } from 'node:fs';",
    "import { tmpdir } from 'node:os';",
    "const d = realpathSync(mkdtempSync(tmpdir() + '/nested-'));",
    "execFileSync('git', ['init', '-q', d]);",
    "const gitDir = execFileSync('git', ['rev-parse', '--absolute-git-dir'], { cwd: d, encoding: 'utf8' }).trim();",
    "if (gitDir !== d + '/.git') throw new Error('planted: git in the test reached ' + gitDir);",
    "console.log('nested repo ok');",
  ].join('\n');
  const green = plant('exit 0', {
    copy: ['tooling/scripts/tooling-tests.mjs'],
    base: { ...base, 'tooling/ci/rule.test.mjs': `${nested}\n` },
    change: { 'tooling/ci/rule.mjs': 'export const RULE = 1; // same\n' },
    worktree: true,
  });
  try {
    const r = green.push();
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /tooling tests pass/);
  } finally {
    green.done();
  }
});

const VITEST_HEAD = ' RUN  v4.1.12 /work/apps/customer\n\n';
const timedOut = (name) =>
  ` FAIL  src/app/recorded-calls.test.ts > recorded calls > ${name}\nError: Test timed out in 5000ms.\nIf this is a long-running test, pass a timeout value as the last argument or configure it globally with "testTimeout".\n ❯ src/app/recorded-calls.test.ts:3:3\n\n⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯\n\n`;
const found = (name) =>
  ` FAIL  src/app/recorded-calls.test.ts > recorded calls > ${name}\nAssertionError: expected [ Array(1) ] to deeply equal []\n\n- Expected\n+ Received\n\n- []\n+ [\n+   "src/pay/x.ts names bank spaces.list",\n+ ]\n\n ❯ src/app/recorded-calls.test.ts:4:112\n\n⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[2/2]⎯\n\n`;
const report = (failed, passed, blocks) =>
  `${VITEST_HEAD}⎯⎯⎯⎯⎯⎯⎯ Failed Tests ${failed} ⎯⎯⎯⎯⎯⎯⎯\n\n${blocks.join('')}\n Test Files  1 failed (1)\n      Tests  ${failed} failed${passed ? ` | ${passed} passed` : ''} (${failed + passed})\n   Duration  247ms\n`;
const NAMES = 'no app source names one by its module and path';
const VITEST_REPORTS = {
  timeout: report(1, 1, [timedOut(NAMES)]),
  twoTimeouts: report(2, 0, [timedOut(NAMES), timedOut('no hand schema')]),
  found: report(1, 0, [found(NAMES)]),
  timeoutAndFound: report(2, 0, [timedOut('slow'), found(NAMES)]),
  thrownTimeoutWords: report(1, 0, [
    ` FAIL  src/app/recorded-calls.test.ts > throws\nError: Test timed out in 5000ms.\n ❯ src/app/recorded-calls.test.ts:2:54\n\n`,
  ]),
  hookTimeout: `${VITEST_HEAD}⎯⎯⎯⎯⎯⎯ Failed Suites 1 ⎯⎯⎯⎯⎯⎯⎯\n\n FAIL  src/app/recorded-calls.test.ts > recorded calls\nError: Hook timed out in 100ms.\nIf this is a long-running hook, pass a timeout value as the last argument or configure it globally with "hookTimeout".\n\n Test Files  1 failed (1)\n      Tests  1 skipped (1)\n`,
  loadFailed: `${VITEST_HEAD}⎯⎯⎯⎯⎯⎯ Failed Suites 1 ⎯⎯⎯⎯⎯⎯⎯\n\n FAIL  src/app/recorded-calls.test.ts [ src/app/recorded-calls.test.ts ]\nError: Cannot find module '@intafaced/contracts/procedure-registry'\n\n Test Files  1 failed (1)\n      Tests  no tests\n`,
  timeoutAndUnhandled: `${report(1, 1, [timedOut(NAMES)])}\n⎯⎯⎯⎯⎯⎯ Unhandled Errors ⎯⎯⎯⎯⎯⎯\nTypeError: x is not a function\n`,
  timeoutButMiscounted: report(2, 0, [timedOut(NAMES)]),
  noReport: 'Error: ENOMEM: not enough memory\n',
};

test("a test check that failed only by vitest's per-test timeout found nothing; any other failure is a finding (#13254)", () => {
  const { onlyTimedOut } = prePushChanged;
  assert.equal(typeof onlyTimedOut, 'function', 'pre-push-changed.mjs reads no vitest report for a timeout alone');
  assert.equal(onlyTimedOut(VITEST_REPORTS.timeout), true);
  assert.equal(onlyTimedOut(VITEST_REPORTS.twoTimeouts), true);
  assert.equal(onlyTimedOut(`\u001b[31m${VITEST_REPORTS.timeout}\u001b[39m`), true);
  for (const real of [
    'found',
    'timeoutAndFound',
    'thrownTimeoutWords',
    'hookTimeout',
    'loadFailed',
    'timeoutAndUnhandled',
    'timeoutButMiscounted',
    'noReport',
  ])
    assert.equal(onlyTimedOut(VITEST_REPORTS[real]), false, real);
  assert.equal(onlyTimedOut(''), false);
  assert.equal(onlyTimedOut(undefined), false);
});

test('a push whose changed package fails its typecheck or a test beside the change is refused, each named with its fix; a clean one goes through', () => {
  const plantWith = (turbo, vitest) =>
    plant('exit 0', {
      base: {
        'services/svc-x/package.json': JSON.stringify({ name: '@intafaced/svc-x', scripts: { typecheck: 'tsc', test: 'vitest run' } }),
        'services/svc-x/src/a.ts': 'export const a = 1;\n',
        'services/svc-x/src/a.test.ts': "it('a', () => {});\n",
      },
      change: { 'services/svc-x/src/a.ts': "export const a = 'one';\n" },
      bins: { 'node_modules/.bin/turbo': turbo, 'services/svc-x/node_modules/.bin/vitest': vitest },
    });
  const red = plantWith(
    'case "$*" in *typecheck*) echo "@intafaced/svc-x:typecheck: src/a.ts(1,14): error TS2322: planted"; exit 1;; esac; exit 0',
    'echo "FAIL  src/a.test.ts > a: planted"; exit 1',
  );
  try {
    const r = red.push();
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /✖ typecheck failed — push refused/);
    assert.match(r.out, /error TS2322: planted/);
    assert.match(r.out, /Fix: fix each type error named above; check again: pnpm turbo run typecheck --filter=@intafaced\/svc-x/);
    assert.match(r.out, /✖ unit tests \(@intafaced\/svc-x\) failed — push refused/);
    assert.match(r.out, /FAIL {2}src\/a\.test\.ts > a: planted/);
    assert.match(r.out, /check again: pnpm --filter @intafaced\/svc-x exec vitest run src\/a\.test\.ts/);
  } finally {
    red.done();
  }
  const green = plantWith('exit 0', 'exit 0');
  try {
    const r = green.push();
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /typecheck pass/);
    assert.match(r.out, /unit tests \(@intafaced\/svc-x\) pass/);
  } finally {
    green.done();
  }
});

const DATABASE_FILE = [
  'function testDatabaseUrl(): string {',
  '  const raw = process.env.TEST_DATABASE_URL?.trim();',
  "  if (!raw) throw new Error('TEST_DATABASE_URL is required (runs/test-db.env). This suite does not start Docker.');",
  '  return raw;',
  '}',
  "describe('deriveAlgoResult (no database)', () => { it('derives', () => {}); });",
  "describe('algo.result and scheduler honesty (shared test postgres)', () => { beforeAll(() => { testDatabaseUrl(); }); it('sums', () => {}); });",
  '',
].join('\n');
const DATABASE_SUITE = ` FAIL  src/algo/algo-result.test.ts > algo.result and scheduler honesty (shared test postgres)\nError: TEST_DATABASE_URL is required (runs/test-db.env). This suite does not start Docker.\n ❯ testDatabaseUrl src/algo/algo-result.test.ts:60:19\n\n⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯\n\n`;
const DATABASE_REPORTS = {
  noDatabase: `${VITEST_HEAD} ❯ src/algo/algo-result.test.ts (12 tests | 10 skipped) 40ms\n\n⎯⎯⎯⎯⎯⎯ Failed Suites 1 ⎯⎯⎯⎯⎯⎯⎯\n\n${DATABASE_SUITE}\n Test Files  1 failed (1)\n      Tests  2 passed | 10 skipped (12)\n   Duration  27.30s\n`,
  plantedAssertion: `${VITEST_HEAD} ❯ src/algo/algo-result.test.ts (12 tests | 1 failed | 10 skipped) 40ms\n\n⎯⎯⎯⎯⎯⎯ Failed Suites 1 ⎯⎯⎯⎯⎯⎯⎯\n\n${DATABASE_SUITE}⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯\n\n FAIL  src/algo/algo-result.test.ts > deriveAlgoResult (no database) > a fill without a fee amount makes feesPaid null\nAssertionError: planted: expected null to be 'fee_not_recorded'\n ❯ src/algo/algo-result.test.ts:88:5\n\n⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[2/2]⎯\n\n Test Files  1 failed (1)\n      Tests  1 failed | 1 passed | 10 skipped (12)\n`,
  loadFailed: `${VITEST_HEAD}⎯⎯⎯⎯⎯⎯ Failed Suites 1 ⎯⎯⎯⎯⎯⎯⎯\n\n FAIL  src/algo/algo-result.test.ts [ src/algo/algo-result.test.ts ]\nError: Cannot find module './algo-result.js'\n\n Test Files  1 failed (1)\n      Tests  no tests\n`,
  unhandled: `${VITEST_HEAD}⎯⎯⎯⎯⎯⎯ Failed Suites 1 ⎯⎯⎯⎯⎯⎯⎯\n\n${DATABASE_SUITE}\n Test Files  1 failed (1)\n\n⎯⎯⎯⎯⎯⎯ Unhandled Errors ⎯⎯⎯⎯⎯⎯\nTypeError: x is not a function\n`,
  setupNoDatabase: `${VITEST_HEAD} ❯ src/wire-replay.test.ts (1 test | 1 skipped) 14ms\n\n⎯⎯⎯⎯⎯⎯ Failed Suites 1 ⎯⎯⎯⎯⎯⎯⎯\n\n FAIL  src/wire-replay.test.ts [ src/wire-replay.test.ts ]\nError: TEST_DATABASE_URL is required (database name must end with _test)\n ❯ src/wire-replay.test.ts:65:19\n\n⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯\n\n Test Files  1 failed | 4 passed (5)\n      Tests  36 passed | 1 skipped (37)\n`,
  setupTypoNearDatabase: `${VITEST_HEAD}⎯⎯⎯⎯⎯⎯ Failed Suites 1 ⎯⎯⎯⎯⎯⎯⎯\n\n FAIL  src/wire-replay.test.ts [ src/wire-replay.test.ts ]\nReferenceError: seedRows is not defined\n ❯ src/wire-replay.test.ts:64:3\n     62|   await seedRows();\n     63|   const url = process.env.TEST_DATABASE_URL?.trim();\n\n Test Files  1 failed (1)\n      Tests  no tests\n`,
  setupNoDatabaseAndLoadFailed: `${VITEST_HEAD}⎯⎯⎯⎯⎯⎯ Failed Suites 2 ⎯⎯⎯⎯⎯⎯⎯\n\n FAIL  src/wire-replay.test.ts [ src/wire-replay.test.ts ]\nError: TEST_DATABASE_URL is required (database name must end with _test)\n\n FAIL  src/algo/algo-result.test.ts [ src/algo/algo-result.test.ts ]\nError: Cannot find module './algo-result.js'\n\n Test Files  2 failed (2)\n      Tests  no tests\n`,
};

test('a test check whose only failures are suites that need a missing test database found nothing; a failed test still refuses (#13916)', () => {
  const { databaseSuites, readsTestDatabase } = prePushChanged;
  assert.equal(typeof databaseSuites, 'function', 'pre-push-changed.mjs reads no vitest report for a missing test database');
  assert.equal(readsTestDatabase(DATABASE_FILE), true);
  assert.equal(readsTestDatabase("it('a', () => {});\n"), false);
  const reads = (f) => f === 'src/algo/algo-result.test.ts';
  assert.deepEqual(databaseSuites(DATABASE_REPORTS.noDatabase, reads), { suites: ['src/algo/algo-result.test.ts'], only: true });
  assert.deepEqual(databaseSuites(`\u001b[31m${DATABASE_REPORTS.noDatabase}\u001b[39m`, reads).only, true);
  assert.deepEqual(
    databaseSuites(DATABASE_REPORTS.noDatabase, () => false),
    { suites: [], only: false },
  );
  assert.deepEqual(databaseSuites(DATABASE_REPORTS.plantedAssertion, reads), { suites: ['src/algo/algo-result.test.ts'], only: false });
  for (const real of ['loadFailed', 'unhandled']) assert.equal(databaseSuites(DATABASE_REPORTS[real], reads).only, false, real);
  const replay = (f) => f === 'src/wire-replay.test.ts' || reads(f);
  assert.deepEqual(databaseSuites(DATABASE_REPORTS.setupNoDatabase, replay), { suites: ['src/wire-replay.test.ts'], only: true });
  assert.equal(databaseSuites(DATABASE_REPORTS.setupNoDatabase, () => false).only, false);
  assert.equal(databaseSuites(DATABASE_REPORTS.setupTypoNearDatabase, replay).only, false);
  assert.deepEqual(databaseSuites(DATABASE_REPORTS.setupNoDatabaseAndLoadFailed, replay), {
    suites: ['src/wire-replay.test.ts'],
    only: false,
  });
  assert.equal(databaseSuites(VITEST_REPORTS.hookTimeout, () => true).only, true);
  assert.equal(databaseSuites(VITEST_REPORTS.hookTimeout, () => false).only, false);
  for (const real of Object.keys(VITEST_REPORTS).filter((k) => k !== 'hookTimeout'))
    assert.equal(databaseSuites(VITEST_REPORTS[real], () => true).only, false, real);
  assert.deepEqual(databaseSuites(undefined, reads), { suites: [], only: false });
});
