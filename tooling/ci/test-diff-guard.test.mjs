import test from 'node:test';
import { DECLARED, earlierFailures, failedInLog, gotGreen, judge, sourceFor } from './test-diff-guard.mjs';
import { autoRevert } from './exact-revert.mjs';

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
  eq(t({ added: ["  xit('x', () => {})"] }).length, 1, 'xit added');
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
  const has =
    (...files) =>
    (p) =>
      files.includes(p);
  eq(sourceFor('r/builder-fee.money.test.ts', has('r/builder-fee.ts')), true, 'x.money.test.ts: x.ts still exists');
  eq(sourceFor('r/store.pg.test.ts', has('r/store.tsx')), true, 'x.pg.test.ts: x.tsx still exists');
  eq(sourceFor('r/router.db.test.ts', has('r/router.db.ts')), true, 'x.db.test.ts: x.db.ts still exists');
  eq(sourceFor('r/x.test.ts', has('r/x.ts')), true, 'x.test.ts: x.ts still exists');
  eq(sourceFor('r/builder-fee.money.test.ts', has()), false, 'x.money.test.ts: source gone with it');
  eq(sourceFor('r/x.test.ts', has('r/y.ts')), false, 'x.test.ts: another file is not its source');
  eq(judge([{ path: 'a/x.ts', status: 'M', removed: ['expect(a)'], added: [], sourceExists: true }]).length, 0, 'non-test ignored');
  eq(DECLARED.test('Why\n\nTest-change: removed the legacy vue snapshot test'), true, 'declared line');
  eq(DECLARED.test('Test-change: n/a'), false, 'declaration needs a real reason');
});

test("main-bisect's automatic revert is recognised only by every proof", () => {
  const C = 'c'.repeat(40);
  const H = 'd'.repeat(40);
  const was = 'diff --git a/t.test.ts b/t.test.ts\n--- a/t.test.ts\n+++ b/t.test.ts\n@@ -1,2 +1,3 @@\n a\n+expect(x).toBe(1);\n b\n';
  const back = 'diff --git a/t.test.ts b/t.test.ts\n--- a/t.test.ts\n+++ b/t.test.ts\n@@ -1,3 +1,2 @@\n a\n-expect(x).toBe(1);\n b\n';
  const pr = {
    ref: `revert/auto-${C.slice(0, 10)}`,
    author: 'intafaced-mac-agents[bot]',
    authorType: 'Bot',
    commits: '1',
    headRepo: 'o/r',
    repo: 'o/r',
    headSha: H,
  };
  const reader =
    ({ diff = back, msg = `Revert x\n\nThis reverts commit ${C}.\n`, onMain = true, parents = `${C} p` } = {}) =>
    (args) => {
      if (args[0] === 'log') return msg;
      if (args[0] === 'rev-list') return parents;
      if (args[0] === 'merge-base') {
        if (!onMain) throw new Error('not an ancestor');
        return '';
      }
      if (args[0] === 'diff') return args[2] === `${C}^` ? was : diff;
      throw new Error(`unexpected git ${args.join(' ')}`);
    };
  eq(autoRevert(pr, 'origin/main', reader()), C, 'an automatic revert by every proof');
  eq(autoRevert({ ...pr, author: 'someone' }, 'origin/main', reader()), null, 'not opened by the App');
  eq(autoRevert({ ...pr, authorType: 'User' }, 'origin/main', reader()), null, 'not a Bot');
  eq(autoRevert({ ...pr, ref: 'fix/x' }, 'origin/main', reader()), null, 'not a revert/auto- branch');
  eq(autoRevert({ ...pr, commits: '2' }, 'origin/main', reader()), null, 'more than one commit');
  eq(autoRevert({ ...pr, headRepo: 'fork/r' }, 'origin/main', reader()), null, 'from a fork');
  eq(autoRevert(pr, 'origin/main', reader({ msg: 'no revert line' })), null, 'its commit says no revert');
  eq(autoRevert(pr, 'origin/main', reader({ onMain: false })), null, 'the commit is not on main');
  eq(autoRevert(pr, 'origin/main', reader({ parents: `${C} p q` })), null, 'a merge commit');
  eq(
    autoRevert(pr, 'origin/main', reader({ diff: back.replace('-expect(x).toBe(1);', '-expect(x).toBe(2);') })),
    null,
    'planted fault: not exactly its reverse',
  );
  eq(
    autoRevert(pr, 'origin/main', reader({ diff: `${back}diff --git a/y.ts b/y.ts\n--- a/y.ts\n+++ b/y.ts\n@@ -1 +1 @@\n-a\n+b\n` })),
    null,
    'planted fault: one more file',
  );
});

test('check 7: the log reader and the match against earlier failures', () => {
  const read = failedInLog(log);
  eq(read.packages.join(), 'svc-quant', 'failed packages read');
  eq(read.files.sort().join(), 'src/edge-trust.test.ts,src/engine/checks.test.ts', 'failed files read');
  const failures = read.files.map((file) => ({ sha: 'a'.repeat(40), job: 'Tests (changed)', packages: read.packages, file }));
  eq(gotGreen(['services/svc-quant/src/edge-trust.test.ts'], failures).length, 1, 'planted: deleted after it failed: fails');
  eq(gotGreen(['services/svc-tax/src/edge-trust.test.ts'], failures).length, 0, 'same name, another package: not this failure');
  eq(gotGreen(['services/svc-quant/src/engine/bars.test.ts'], failures).length, 0, 'a test that did not fail: no finding');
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
        ],
      };
    throw new Error(`unexpected ${path}`);
  };
  const text = async (path) => {
    if (path.endsWith('/jobs/20/logs')) return log;
    throw new Error(`unexpected ${path}`);
  };
  const got = await earlierFailures({ repo: 'o/r', branch: 'x', headSha: H }, { api, text });
  eq(got.length, 2, 'earlier failures: one failed Tests job on one earlier head');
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

