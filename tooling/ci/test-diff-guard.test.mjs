import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { DECLARED, earlierFailures, failedInLog, gotGreen, judge, sameBlob } from './test-diff-guard.mjs';

const eq = (got, want, m) => {
  if (got !== want) throw new Error(`${m}: got ${got}, want ${want}`);
};
const t = (c) => judge([{ path: 'a/x.test.ts', status: 'M', removed: [], added: [], sourceExists: true, ...c }]);
const log = [
  '2026-11-13T05:17:14.7515515Z \x1b[31m FAIL \x1b[39m src/edge-trust.test.ts [ src/edge-trust.test.ts ]',
  '2026-11-13T05:17:14.7523672Z  FAIL  src/engine/checks.test.ts > checks > refuses a stale bar',
  '2026-11-13T05:17:20.0000000Z  Failed:    @intafaced/svc-quant#test',
  '2026-11-13T05:17:20.0000000Z  FAIL  is the word in a sentence about nothing',
].join('\n');

test("check 1: a skip, todo, only or fixme added is flagged; a skip gated on the file's own Postgres probe is not", () => {
  eq(t({ added: ["  it.skip('x', () => {})"] }).length, 1, 'skip added');
  eq(t({ added: ["  describe.only('x', () => {"] }).length, 1, 'only added');
  eq(t({ added: ["  test.describe.serial.only('x', () => {"] }).length, 1, 'only behind another word');
  eq(t({ added: ["  test['only']('x', () => {"] }).length, 1, 'only in brackets');
  // Catches: a money test that stops running and still counts as passed (the register that listed each one is gone).
  for (const skip of [
    "xit('x', () => {",
    "xdescribe('x', () => {",
    "xtest('x', () => {",
    "it.todo('x')",
    "it.concurrent.skip('x', () => {",
    "it.skip.each([1])('x', () => {",
    "it.runIf(ready)('x', () => {",
    'ctx.skip()',
    'this.skip()',
    'const d = ready ? describe : describe.skip;',
    'const t = !ready ? test.skip : test;',
  ])
    eq(t({ path: 'services/svc-pay/src/a.test.ts', added: [`  ${skip}`] }).length, 1, skip);
  eq(t({ added: ["  describe.skip('account closure (Postgres unavailable)', () => {"] }).length, 0, 'journalled no-database skip is fine');
  eq(
    t({ added: ["  describe.skip('a (Postgres unavailable)', () => { it.skip('x', () => {}); });"] }).length,
    1,
    'second skip on the same line still flagged',
  );
  eq(t({ added: ["  describe.skip('account closure', () => {"] }).length, 1, 'other describe.skip still flagged');
  const probe = "import { postgresAvailable } from '@intafaced/db/testing';\nconst ready = await postgresAvailable(databaseUrl);\n";
  const pg = (line, text = probe + line) => t({ status: 'A', added: [line], text }).length;
  eq(pg("describe.skipIf(!ready)('strategy risk store on Postgres (AL-risk-01)', () => {"), 0, 'skipIf(!probed) is fine');
  eq(pg("describe.runIf(ready)('strategy team store on Postgres', () => {"), 0, 'runIf(probed) is fine');
  eq(
    pg("  describe.skip('svc-agents partner payment (Postgres unavailable — start docker compose)', () => {"),
    0,
    'titled no-database skip in a probed file is fine',
  );
  eq(pg("describe.skipIf(!other)('x', () => {"), 1, 'skipIf on a name the probe did not set: flagged');
  eq(pg("describe.skipIf(true)('x', () => {"), 1, 'skipIf(true): flagged');
  eq(pg("describe.skipIf(!ready || fast)('x', () => {"), 1, 'skipIf on more than the probe: flagged');
  eq(pg("describe.skipIf(!ready)('x', () => { it.skip('y', () => {}); });"), 1, 'second skip after a probed one: flagged');
  eq(pg("describe.skipIf(!ready)('x', () => {", "describe.skipIf(!ready)('x', () => {"), 1, 'skipIf without the probe: flagged');
  eq(
    pg("describe.skipIf(!ready)('x', () => {", 'const ready = true; // postgresAvailable(\n'),
    1,
    'a name not assigned from the probe: flagged',
  );
  eq(
    pg("  describe.skip('x (Postgres unavailable — start docker compose)', () => {", 'const ready = true;\n'),
    1,
    'titled skip in a file without the probe: flagged',
  );
  eq(pg("  it.skipIf(!ready)('x', () => {"), 1, 'it.skipIf: flagged');
  eq(t({ added: ["  it.skip('x (Postgres unavailable)', () => {})"] }).length, 1, 'it.skip still flagged');
  eq(t({ added: ["  it('skips the empty case', () => {"] }).length, 0, 'word skip in a title is fine');
});

test('checks 2-4: fewer assertions, a weaker matcher, a deleted test whose source remains, and the Test-change line', () => {
  eq(t({ removed: ['  expect(a).toBe(1);', '  expect(b).toBe(2);'], added: ['  expect(a).toBe(1);'] }).length, 1, 'fewer assertions');
  eq(t({ removed: ['  expect(a).toBe(1);'], added: ['  expect(a).toBe(2);', '  expect(c).toBe(3);'] }).length, 0, 'more assertions fine');
  eq(t({ removed: ['  expect(a).toEqual({ x: 1 });'], added: ['  expect(a).toBeDefined();'] }).length, 1, 'weaker matcher');
  eq(judge([{ path: 'a/x.test.ts', status: 'D', removed: [], added: [], sourceExists: true }]).length, 1, 'deleted with source');
  eq(
    judge([{ path: 'a/x.test.ts', status: 'D', removed: [], added: [], sourceExists: false, sourceDeleted: true }]).length,
    0,
    'deleted with its source, gone in the same change',
  );
  eq(
    judge([{ path: 'a/account-sheets.test.ts', status: 'D', removed: [], added: [], sourceExists: false, sourceDeleted: false }])[0]?.why,
    'test file deleted while the code it tests may still exist (no source file of its name was here, so nothing shows that code is gone)',
    'deleted with no source of its name: a finding, never a pass by silence',
  );
  eq(judge([{ path: 'a/x.ts', status: 'M', removed: ['expect(a)'], added: [], sourceExists: true }]).length, 0, 'non-test ignored');
  const own = (path, all) => judge([{ path, status: 'D', removed: [], added: [], sourceExists: true }], { all }).length;
  eq(own('tooling/ci/why-red.test.mjs'), 0, "the factory's own test goes without a line");
  eq(own('tooling/ci/why-red.test.mjs', true), 1, 'and is still asked about when it failed before');
  for (const lock of [
    'ci/merge-seal',
    'ci/custody-scan',
    'ci/journey-list-guard',
    'ci/fabricated-money-scan',
    'scripts/pre-push-hook',
    'lint/oxlint-plugin-garden/rules',
    'beta/beta-host',
    'infra/backup/pg-backup',
    'ci/hl-funding-workflows',
    'ci/app-token',
    'ci/main-base',
    'scripts/local-test-seed',
    'ci/compose-ports',
    'ci/a-new-one',
  ])
    eq(own(`tooling/${lock}.test.mjs`), 1, `a guard's own test is judged like the product's: ${lock}`);
  eq(own('services/svc-ledger/src/post.test.ts'), 1, 'and so is a product test');
  eq(DECLARED.test('Why\n\nTest-change: removed the legacy vue snapshot test'), true, 'declared line');
  eq(DECLARED.test('Test-change: n/a'), false, 'declaration needs a real reason');
});

test('check 7: the log reader and the match against earlier failures', () => {
  const read = failedInLog(log);
  eq(read.packages.join(), 'svc-quant', 'failed packages read');
  eq(read.files.sort().join(), 'src/edge-trust.test.ts,src/engine/checks.test.ts', 'failed files read');
  const failures = read.files.map((file) => ({ sha: 'a'.repeat(40), job: 'Tests (changed)', packages: read.packages, file }));
  eq(gotGreen(['services/svc-quant/src/edge-trust.test.ts'], failures).length, 1, 'planted: deleted after it failed: fails');
  eq(gotGreen(['services/svc-tax/src/edge-trust.test.ts'], failures).length, 0, 'same name, another package: not this failure');
  const tooling = failedInLog('2026-12-23T01:00:00.0Z   ✖ names the red step  (tooling/ci/why-red.test.mjs:12:1)\n').files;
  eq(
    gotGreen(
      ['tooling/ci/why-red.test.mjs'],
      tooling.map((file) => ({ sha: 'a', job: 'Tooling tests (1/4)', packages: [], file })),
    ).length,
    1,
    "planted: the factory's own test deleted after it failed: fails",
  );
  eq(gotGreen(['services/svc-quant/src/engine/bars.test.ts'], failures).length, 0, 'a test that did not fail: no finding');
});

test('check 7: a file that is byte for byte what failed is not a dodge; one changed word, a deletion or an unreadable commit is', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'diff-guard-'));
  const file = 'services/svc-pay/src/a.test.ts';
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@invalid', ...args], { cwd, encoding: 'utf8' }).trim();
  const commit = (text) => {
    if (text === null) rmSync(join(cwd, file));
    else {
      mkdirSync(dirname(join(cwd, file)), { recursive: true });
      writeFileSync(join(cwd, file), text);
    }
    git('add', '-A');
    git('commit', '-q', '--allow-empty', '-m', 'x');
    return git('rev-parse', 'HEAD');
  };
  try {
    git('init', '-q');
    const full = commit("it('pays once', () => {\n  expect(a).toBe(1);\n  expect(b).toBe(2);\n});\n");
    const short = commit("it('pays once', () => {\n  expect(a).toBe(1);\n});\n");
    const codeFixed = commit("it('pays once', () => {\n  expect(a).toBe(1);\n});\n");
    const swapped = commit("it('pays once', () => {\n  expect(a).toBe(3);\n});\n");
    const off = commit("it('pays once', () => {\n  return;\n  expect(a).toBe(1);\n});\n");
    const gone = commit(null);
    const refused = (failedOn, head) =>
      gotGreen(
        [file],
        failedOn.map((sha) => ({ sha, job: 'Tests (1/2)', packages: ['svc-pay'], file: 'src/a.test.ts' })),
        (path, sha) => sameBlob(path, sha, head, { cwd }),
      ).length;
    eq(refused([short], codeFixed), 0, 'the checks had left before it failed and the code was repaired: passes');
    eq(refused([full], short), 1, 'planted: a check taken out after it failed');
    eq(refused([short, full], codeFixed), 1, 'planted: it failed whole first and shortened later: the first failure counts');
    eq(refused([short], swapped), 1, 'planted: the expectation changed to what the code does, with as many checks');
    eq(refused([short], off), 1, 'planted: a return in front of the check');
    eq(refused([short], gone), 1, 'planted: the whole file deleted after it failed');
    eq(refused(['f'.repeat(40)], codeFixed), 1, 'an earlier commit that cannot be read counts as changed');
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('check 7: earlierFailures reads only failed Tests jobs on earlier heads of this branch, and throws on a refusal', async () => {
  const H = 'h'.repeat(40);
  const api = async (path) => {
    if (path.includes('/workflows/ci.yml/runs'))
      return {
        workflow_runs: [
          { id: 1, head_sha: H, head_repository: { full_name: 'o/r' } },
          { id: 2, head_sha: 'a'.repeat(40), head_repository: { full_name: 'o/r' } },
          { id: 3, head_sha: 'b'.repeat(40), head_repository: { full_name: 'fork/r' } },
        ],
      };
    if (path.endsWith('/runs/2/jobs?per_page=30&page=1'))
      return {
        jobs: [
          { id: 20, name: 'Tests (changed)', conclusion: 'failure' },
          { id: 21, name: 'Doctrine gates', conclusion: 'failure' },
          { id: 22, name: 'Tests (3/16)', conclusion: 'success' },
          { id: 23, name: 'Tooling tests (1/4)', conclusion: 'success' },
        ],
      };
    throw new Error(`unexpected ${path}`);
  };
  const text = async (path) => {
    if (path.endsWith('/jobs/20/logs')) return log;
    if (path.endsWith('/jobs/21/logs')) return '  ✖ tooling/ci/a.test.mjs: 1 failed, 0 cancelled\n';
    throw new Error(`unexpected ${path}`);
  };
  const got = await earlierFailures({ repo: 'o/r', branch: 'x', headSha: H }, { api, text });
  eq(got.length, 3, 'earlier failures: a failed Tests job and a failed tooling test of the gates, on one earlier head');
  eq(got.at(-1).file, 'tooling/ci/a.test.mjs', 'the tooling tests are a step of the Doctrine gates');
  let refused = '';
  await earlierFailures(
    { repo: 'o/r', branch: 'x', headSha: H },
    {
      api: async () => {
        throw new Error('GitHub 403 Forbidden');
      },
      text,
    },
  ).catch((e) => (refused = e.message));
  eq(refused, 'GitHub 403 Forbidden', 'a refusal is thrown, never read as no failures');
});
