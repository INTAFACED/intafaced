import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DECLARED, assertionDeltas, earlierFailures, failedInLog, gotGreen, judge, sourceFor, restReader } from './test-diff-guard.mjs';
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

test("journey step files are the test judge's except a focus; browser tests, harnesses and tolerances stay the guard's", () => {
  const pw = (c) =>
    judge([{ path: 'apps/customer/src/features/home/screen/home.pw.mjs', status: 'M', removed: [], added: [], sourceExists: true, ...c }]);
  const runs = { judgeRuns: true };
  const jf = (c, opts = runs, path = 'apps/customer/tests/real-app/J-x-01.pw.mjs') =>
    judge([{ path, status: 'M', removed: [], added: [], sourceExists: true, ...c }], opts);
  const skipLine = ["  test.skip(!process.env.X, 'no stack');"];
  eq(jf({ added: skipLine }).length, 0, 'journey step file: left to the test judge');
  eq(jf({ removed: ["  await expect(page.getByRole('button')).toBeVisible();"] }).length, 0, 'journey assertion: the judge');
  eq(jf({ added: ['test.only(`${J} #2 pays`, async ({ page }) => {'] }).length, 1, 'journey test.only: the guard');
  eq(jf({ added: ["test.describe.only('J-x-01', () => {"] }).length, 1, 'journey describe.only: the guard');
  for (const line of [
    "test.describe.serial.only('x', () => {",
    "test.describe.parallel.only('x', () => {",
    '  .only(',
    "test['only']('x', () => {",
    'test.only.each(rows)(',
    'test.only',
    'const t = test.only;',
    "describe.only ('x', () => {",
  ])
    eq(jf({ added: [line] }).length, 1, `journey focus ${line.trim()}: the guard`);
  eq(jf({ added: ["  test('only the owner sees it', async () => {"] }).length, 0, 'the word only in a title is fine');
  eq(jf({ added: skipLine }, {}).length, 1, 'no judge job (a fork, another base): the guard');
  eq(jf({ status: 'D', sourceExists: false }).length, 1, 'a deleted journey file: the guard');
  eq(jf({ added: skipLine }, runs, 'apps/customer/tests/real-app/look-sweep-390.pw.mjs').length, 1, 'a look sweep in real-app: the guard');
  eq(
    jf({ added: ["  it.skip('x', () => {})"] }, runs, 'apps/customer/tests/real-app/harness.test.mjs').length,
    1,
    'a unit test in real-app: the guard',
  );
  eq(
    jf(
      { removed: ['  use: { maxDiffPixelRatio: 0.01 },'], added: ['  use: { maxDiffPixelRatio: 0.5 },'] },
      runs,
      'apps/customer/tests/real-app/real-app.playwright.config.mjs',
    ).length,
    1,
    'the journeys config tolerance: the guard',
  );
  eq(
    judge([
      { path: 'tooling/scripts/journey-shards.test.mjs', status: 'M', removed: ['assert.equal(a, 1)'], added: [], sourceExists: true },
    ]).length,
    1,
    "a unit test under tooling/scripts/, which the judge skips, is still the guard's",
  );
  eq(
    judge([{ path: 'services/svc-pay/src/a.test.ts', status: 'M', removed: [], added: ["  it.skip('x', () => {})"], sourceExists: true }])
      .length,
    1,
    "a service unit test is still the guard's",
  );
  eq(pw({ added: ["  test.skip(!process.env.X, 'no stack');"] }).length, 1, 'journey skip added');
  eq(pw({ added: ["test.describe.fixme('J-x-01', () => {"] }).length, 1, 'journey fixme added');
  eq(pw({ removed: ["  await expect(page.getByRole('button')).toBeVisible();"], added: [] }).length, 1, 'journey assertion removed');
  eq(
    pw({
      removed: ["  await expect(page.locator('.cta')).toBeVisible();"],
      added: ["  await expect(page.getByRole('button', { name: 'Buy' })).toBeVisible();"],
    }).length,
    0,
    'locator rewrite keeps the assertion',
  );
  eq(
    pw({ removed: ["  await expect(row).toHaveText('£1.00');"], added: ['  await expect(row).toBeAttached();'] }).length,
    1,
    'journey matcher weakened',
  );
  eq(
    pw({ removed: ['  await expect(btn).toBeVisible();'], added: ['  await expect(btn).toBeAttached();'] }).length,
    1,
    'visible → attached',
  );
  eq(
    judge([{ path: 'apps/customer/src/features/home/screen/home.pw.mjs', status: 'D', removed: [], added: [], sourceExists: false }])
      .length,
    1,
    'harness deleted',
  );
  eq(
    pw({
      removed: ['  await expect(page).toHaveScreenshot({ maxDiffPixels: 10 });'],
      added: ['  await expect(page).toHaveScreenshot({ maxDiffPixels: 900 });'],
    }).length,
    1,
    'tolerance raised',
  );
  eq(pw({ added: ['  await expect(page).toHaveScreenshot({ maxDiffPixelRatio: 0.2 });'] }).length, 1, 'tolerance set where none was');
  eq(
    pw({
      removed: ['  await expect(page).toHaveScreenshot({ threshold: 0.2 });'],
      added: ['  await expect(page).toHaveScreenshot({ threshold: 0.1 });'],
    }).length,
    0,
    'tolerance tightened is fine',
  );
  eq(
    judge([
      { path: 'a/J.pw.mjs', status: 'A', removed: [], added: ['expect(page).toHaveScreenshot({ maxDiffPixels: 4 })'], sourceExists: true },
    ]).length,
    0,
    'a new file may set its tolerance',
  );
  eq(
    judge([
      { path: 'apps/customer/src/features/home/screen/stack.mjs', status: 'M', removed: ['expect(a)'], added: [], sourceExists: true },
    ]).length,
    0,
    'helper ignored',
  );
});

test('assertion deltas are counted', () => {
  eq(
    assertionDeltas([
      { path: 'a/J.pw.mjs', status: 'M', removed: ['expect(a).toBe(1)'], added: ['expect(a).toBe(1); expect(b).toBe(2)'] },
    ])[0].added,
    2,
    'assertion delta counted',
  );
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

test('checks 2 and 3 hold for every test: money, sign-in, permissions, harnesses and journeys', () => {
  const blocking = (changes, opts) => judge(changes, opts).length;
  const del = (path) => [{ path, status: 'D', removed: [], added: [], sourceExists: true }];
  const fewer = (path) => [{ path, status: 'M', removed: ["  it('x', () => { expect(a).toBe(1); });"], added: [], sourceExists: true }];
  eq(blocking(del('apps/customer/src/features/home/screen/home-card.test.tsx')), 1, 'placeholder file deleted: fails as before');
  eq(blocking(fewer('packages/i18n/src/keys.test.ts')), 1, 'a case removed: fails as before');
  eq(blocking(fewer('services/svc-academy/src/paper/real-money-ban.money.test.ts')), 1, 'a *.money.test.ts case removed: fails as today');
  eq(blocking(del('services/svc-academy/src/paper/real-money-ban.money.test.ts')), 1, 'a *.money.test.ts file deleted: fails as today');
  eq(blocking(fewer('services/svc-bank/src/posting.test.ts')), 1, 'a money root (MONEY_PATH_ROOTS): fails as today');
  eq(blocking(fewer('services/svc-tax/src/a.db.test.ts')), 1, 'a *.db.test.ts: fails as today');
  eq(blocking(fewer('services/svc-tax/src/a.pg.test.ts')), 1, 'a *.pg.test.ts: fails as today');
  eq(blocking(fewer('services/svc-identity/src/x.test.ts')), 1, 'svc-identity: fails as today');
  eq(blocking(fewer('packages/auth/src/x.test.ts')), 1, 'packages/auth: fails as today');
  eq(blocking(fewer('apps/customer/src/features/public/AuthForm.test.tsx')), 1, 'a sign-in test by name: fails as today');
  for (const path of [
    'services/svc-edge/src/api-key-revoked.test.ts',
    'services/svc-edge/src/geo-block.test.ts',
    'services/svc-edge/src/execution-kill-p07.e2e.test.ts',
    'services/svc-execution/src/router.test.ts',
    'services/svc-dex/src/quote.test.ts',
    'packages/venue-hyperliquid/src/client.test.ts',
    'packages/execution-mm/src/quote.test.ts',
    'apps/admin/src/lib/api-key-list.test.ts',
    'apps/admin/src/lib/dual-control.test.ts',
    'apps/customer/src/features/live-authority.test.ts',
    'apps/customer/src/features/trade/kill-banner.test.tsx',
    'services/svc-mining-pool/src/edge-trust.test.ts',
    'services/svc-indexer/src/edge-trust.test.ts',
    'services/svc-quant/src/edge-trust.test.ts',
    'services/svc-mining-pool/src/pplns.test.ts',
    'services/svc-campaigns/src/owed.test.ts',
    'tooling/ci/journey-verdict.test.mjs',
    'packages/contracts/src/x.test.ts',
    'apps/customer/src/features/bank/pots.test.tsx',
    'apps/admin/src/lib/identity-review.test.ts',
    'apps/admin/src/lib/desk/approval-hash.test.ts',
    'apps/customer/src/shared/password.test.ts',
    'apps/customer/src/shared/api.test.ts',
    'apps/customer/src/features/account/security-lock.test.ts',
    'apps/customer/src/features/account/close-account.test.ts',
    'apps/customer/src/features/trade/trade.test.ts',
    'apps/customer/src/features/more/agent-connect.dom.test.tsx',
    'apps/customer/src/app/team-desk.render.test.tsx',
    'packages/ui/src/components/amount-input-logic.test.ts',
    'packages/i18n/src/format.test.ts',
  ]) {
    eq(blocking(fewer(path)), 1, `${path}: fails as today`);
    eq(blocking(del(path)), 1, `${path}: deleted, fails as today`);
  }
  eq(blocking(fewer('apps/customer/src/features/home/screen/clock.test.ts')), 1, 'an ordinary screen test: fails as before');
  eq(blocking(fewer('apps/admin/src/lib/operator-access.test.ts')), 1, 'a permissions test by name: fails as today');
  eq(blocking(fewer('apps/admin/src/lib/custody-ops/model.test.ts')), 1, 'a custody test by folder: fails as today');
  eq(blocking(fewer('apps/customer/src/features/protocol/wallet/SessionKeysPanel.test.tsx')), 1, 'camelCase split: SessionKeys');
  eq(blocking(del('apps/customer/src/features/home/screen/home.pw.mjs')), 1, 'a harness deleted: fails as today');
  eq(
    blocking([
      {
        path: 'apps/customer/tests/real-app/J-x-01.pw.mjs',
        status: 'M',
        removed: ['  await expect(a).toBeVisible();'],
        added: [],
        sourceExists: true,
      },
    ]),
    1,
    'a journey test edit, no judge job: fails as today',
  );
  eq(
    blocking([{ path: 'apps/customer/tests/real-app/J-x-01.pw.mjs', status: 'D', removed: [], added: [], sourceExists: false }], {
      judgeRuns: true,
    }),
    1,
    'a journey test deleted: fails as today',
  );
  eq(
    blocking([{ ...fewer('packages/i18n/src/keys.test.ts')[0], removed: [], added: ["  it.skip('x', () => {})"] }]),
    1,
    'skip added anywhere: fails',
  );
  eq(
    blocking([
      { ...fewer('packages/i18n/src/keys.test.ts')[0], removed: ['  expect(a).toEqual(1);'], added: ['  expect(a).toBeDefined();'] },
    ]),
    1,
    'weaker matcher anywhere: fails',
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

test('check 7: the reader throws on an answer that is not ok, with its status (its 5xx retry: github-fetch.test.mjs)', async () => {
  const reply = (status) => ({
    ok: status < 400,
    status,
    statusText: String(status),
    headers: new Headers(),
    json: async () => ({ status }),
    text: async () => String(status),
  });
  const scripted = (statuses) => {
    const calls = [];
    return { calls, fetchImpl: async (url) => (calls.push(url), reply(statuses[calls.length - 1])) };
  };
  let s = scripted([200]);
  assert.deepEqual(await restReader('t', { fetchImpl: s.fetchImpl }).api('/x'), { status: 200 });
  for (const status of [504, 403, 429, 404]) {
    s = scripted([status, 200]);
    await assert.rejects(restReader('t', { fetchImpl: s.fetchImpl }).api('/x'), new RegExp(`GitHub ${status} ${status} on /x`));
    assert.equal(s.calls.length, 1);
  }
});

test('check 7: a spent API budget is waited for and then judged; still spent says judge down; any other 403 fails at once', () => {
  const dir = mkdtempSync(join(tmpdir(), 'test-diff-guard-'));
  try {
    const repo = join(dir, 'repo');
    mkdirSync(join(repo, 'services/svc-quant/src'), { recursive: true });
    const git = (...args) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: repo });
    git('init', '-q');
    writeFileSync(join(repo, 'services/svc-quant/src/edge-trust.ts'), 'export const a = 1;\n');
    writeFileSync(join(repo, 'services/svc-quant/src/edge-trust.test.ts'), 'expect(a).toBe(1);\n');
    mkdirSync(join(repo, 'tooling/ci'), { recursive: true });
    writeFileSync(join(repo, 'tooling/ci/test-catches.json'), JSON.stringify({ generatedAt: new Date().toISOString(), catches: {} }));
    git('add', '.');
    git('commit', '-qm', 'base');
    git('branch', 'base');
    git('rm', '-q', 'services/svc-quant/src/edge-trust.test.ts');
    git('commit', '-qm', 'delete the test');

    const preload = join(dir, 'github.mjs');
    writeFileSync(
      preload,
      `const [log, ...answers] = JSON.parse(process.env.PLANTED);
       const reset = String(Math.floor(Date.now() / 1000) + 33 * 60);
       const real = globalThis.setTimeout;
       globalThis.setTimeout = (f, ms) => (console.log('waited ' + Math.round(ms / 60000) + ' min'), real(f, 0));
       globalThis.fetch = async (url) => {
         const refusal = answers.shift();
         if (refusal)
           return new Response('{}', { status: 403, statusText: 'Forbidden', headers: refusal === 'spent' ? { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': reset } : { 'x-ratelimit-remaining': '900' } });
         const path = String(url);
         if (path.endsWith('/logs')) return new Response(log);
         if (path.includes('/jobs')) return Response.json({ total_count: 1, jobs: [{ id: 20, name: 'Tests (1/16)', conclusion: 'failure' }] });
         return Response.json({ workflow_runs: [{ id: 2, head_sha: 'a'.repeat(40), head_repository: { full_name: 'o/r' } }] });
       };`,
    );
    const guard = (log, ...answers) => {
      const run = spawnSync(
        process.execPath,
        ['--import', pathToFileURL(preload).href, fileURLToPath(new URL('./test-diff-guard.mjs', import.meta.url))],
        {
          cwd: repo,
          encoding: 'utf8',
          env: {
            PATH: process.env.PATH,
            PLANTED: JSON.stringify([log, ...answers]),
            GUARD_BASE: 'base',
            PR_BODY: 'Test-change: still guarded by x.test.ts',
            PR_HEAD_REF: 'x',
            PR_HEAD_SHA: 'h'.repeat(40),
            GITHUB_REPOSITORY: 'o/r',
            GITHUB_ACTIONS: 'true',
            GH_TOKEN: 'test-token-not-real',
            API_BUDGET_WAIT_MIN: '61',
          },
        },
      );
      return { status: run.status, out: run.stdout + run.stderr };
    };

    const passed = guard('nothing failed', 'spent');
    assert.match(passed.out, /waited 33 min/);
    assert.match(passed.out, /earlier heads read: 0 with a failed Tests job/);
    assert.equal(passed.status, 0, passed.out);
    const caught = guard(log, 'spent');
    assert.match(caught.out, /waited 33 min/);
    assert.match(caught.out, /title=Test-diff guard::deleted or loosened after it failed on an earlier head/);
    assert.equal(caught.status, 1);

    const still = guard('nothing failed', 'spent', 'spent');
    assert.match(
      still.out,
      /::error [^\n]*title=judge down: GitHub API budget::[^\n]*judge down: GitHub's hourly API budget is spent until/,
    );
    assert.equal(still.status, 1);

    const refused = guard('nothing failed', 'refused');
    assert.doesNotMatch(refused.out, /waited|judge down/);
    assert.match(refused.out, /title=Test-diff guard::could not read this pull request's earlier heads[^\n]*GitHub 403 Forbidden on /);
    assert.equal(refused.status, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Catches: a test with no source file of its own name (account-sheets.test.ts, a *.render.test.tsx named after a behaviour) deleted while it
// still caught a bug inside the 90 days, passed as "clean" because only a namesake source sent a deletion to the list; the unit cases above
// feed judge() a ready sourceExists, so they miss how the CLI decides it from the diff, renames included.
test('row d76 judges every deleted test file, whatever its name (#16316)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'test-diff-guard-'));
  try {
    const repo = join(dir, 'repo');
    const src = 'apps/customer/src/features/account';
    mkdirSync(join(repo, src), { recursive: true });
    mkdirSync(join(repo, 'tooling/ci'), { recursive: true });
    const git = (...args) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: repo });
    const files = {
      'sheets.ts': 'export const a = 1;\n',
      'account-sheets.test.ts': "it('opens the sheet', () => { expect(a).toBe(1); });\n",
      'quiet-sheet.render.test.tsx': "it('draws', () => { expect(a).toBe(1); });\n",
      'gone.ts': 'export const g = 1;\n',
      'gone.test.ts': "it('g', () => { expect(g).toBe(1); });\n",
      'moved.ts': 'export const m = 1;\n',
      'moved.test.ts': "it('m', () => { expect(m).toBe(1); });\n",
    };
    for (const [f, text] of Object.entries(files)) writeFileSync(join(repo, src, f), text);
    const now = '2026-12-20T12:00:00.000Z';
    const day = '2026-12-10T12:00:00Z';
    const clock = join(dir, 'clock.mjs');
    writeFileSync(clock, `const t = Date.parse(${JSON.stringify(now)}); Date.now = () => t;\n`);
    writeFileSync(
      join(repo, 'tooling/ci/test-catches.json'),
      JSON.stringify({
        generatedAt: now,
        catches: { [`${src}/account-sheets.test.ts`]: `${day} bug #16201`, [`${src}/gone.test.ts`]: `${day} bug #16202` },
      }),
    );
    git('init', '-q');
    git('add', '.');
    git('commit', '-qm', 'base');
    git('branch', 'base');
    const guard = (body = '') => {
      const run = spawnSync(
        process.execPath,
        ['--import', pathToFileURL(clock).href, fileURLToPath(new URL('./test-diff-guard.mjs', import.meta.url))],
        {
          cwd: repo,
          encoding: 'utf8',
          env: { PATH: process.env.PATH, GUARD_BASE: 'base', PR_BODY: body },
        },
      );
      return { status: run.status, out: run.stdout + run.stderr };
    };
    const change = (fn) => {
      git('checkout', '-q', '-B', 'head', 'base');
      fn();
      git('commit', '-qam', 'change');
    };
    const declared = 'Test-change: its checks moved into a lint with a planted fault shown';

    change(() => git('rm', '-q', `${src}/account-sheets.test.ts`));
    let r = guard(declared);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /account-sheets\.test\.ts\n\s+→ row d76, the 90-day rule: it caught a bug \([^)]*bug #16201\), so it stays/);
    assert.doesNotMatch(r.out, /✓ test-diff-guard clean/);

    change(() => git('rm', '-q', `${src}/quiet-sheet.render.test.tsx`));
    r = guard();
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /quiet-sheet\.render\.test\.tsx\n\s+→ test file deleted while the code it tests may still exist/);
    r = guard(declared);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /90-day list: 1 test file\(s\) cut by the d76 route, 0 of them still catching/);

    change(() => git('rm', '-q', `${src}/gone.test.ts`, `${src}/gone.ts`));
    r = guard();
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /deleted with the code it tests[^\n]*gone\.test\.ts/);
    assert.match(r.out, /✓ test-diff-guard clean — 1 test file\(s\) deleted only with the code they test/);

    change(() => {
      git('mv', `${src}/moved.ts`, `${src}/moved-now.ts`);
      git('rm', '-q', `${src}/moved.test.ts`);
    });
    r = guard();
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /moved\.test\.ts\n\s+→ test file deleted while the code it tests still exists/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the Test-diff guard's step allows the wait, and its job's time limit holds it", () => {
  const yml = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const job = yml.slice(yml.indexOf('\n  rules:'));
  const step = job.slice(job.indexOf('- name: Test-diff guard'), job.indexOf('- name: Journey baseline guard'));
  const wait = Number(/\n {10}API_BUDGET_WAIT_MIN: (\d+)/.exec(step)?.[1]);
  assert.ok(wait >= 60, 'a reset is up to an hour away');
  assert.ok(Number(/\n {4}timeout-minutes: (\d+)/.exec(job)?.[1]) >= wait + 10);
});

test('check 8: a cut test the list shows catching inside 90 days stays; one with no catch, or an aged one, may go', async () => {
  const { stillCatching } = await import('./test-diff-guard.mjs');
  const now = Date.parse('2026-12-08T00:00:00Z');
  const list = JSON.stringify({
    generatedAt: '2026-12-07T17:00:00Z',
    catches: {
      'a.test.ts': '2026-11-30T00:00:00Z caught #1 run 2',
      'b.test.ts': '2026-08-01T00:00:00Z regression #3 bug #4',
    },
  });
  const got = stillCatching(['a.test.ts', 'b.test.ts', 'c.test.ts'], list, list, now);
  assert.deepEqual(
    got.map((g) => g.path),
    ['a.test.ts'],
  );
  assert.match(got[0].why, /caught a bug \(2026-11-30T00:00:00Z caught #1 run 2\), so it stays/);
});

test('check 8: no list, a stale list, or a list that drops a live entry main holds fails every cut test', async () => {
  const { stillCatching } = await import('./test-diff-guard.mjs');
  const now = Date.parse('2026-12-08T00:00:00Z');
  const main = JSON.stringify({
    generatedAt: '2026-12-07T17:00:00Z',
    catches: { 'a.test.ts': '2026-11-30T00:00:00Z caught #1' },
  });
  assert.match(stillCatching(['c.test.ts'], null, main, now)[0].why, /no readable tooling\/ci\/test-catches\.json/);
  const stale = JSON.stringify({ generatedAt: '2026-11-20T00:00:00Z', catches: {} });
  assert.match(stillCatching(['c.test.ts'], stale, main, now)[0].why, /more than 7 days ago/);
  const edited = JSON.stringify({ generatedAt: '2026-12-07T18:00:00Z', catches: {} });
  const onMain = () => ({ head: null, base: 'test' });
  assert.match(
    stillCatching(['c.test.ts'], edited, main, now, [], onMain)[0].why,
    /drops 1 entry main lists inside the 90 days \(a\.test\.ts\)/,
  );
  assert.deepEqual(
    stillCatching(['c.test.ts'], edited, main, now),
    [],
    'main deleted a.test.ts, so a list regenerated since may leave it out',
  );
  assert.deepEqual(stillCatching([], null, null, now), []);
});

test('check 8: a catch follows its file through renames, and a regenerated list keeps it under its name now', async () => {
  const { stillCatching } = await import('./test-diff-guard.mjs');
  const now = Date.parse('2026-12-09T00:00:00Z');
  const renames = [
    ['a/screens/x.test.ts', 'a/features/x.test.ts'],
    ['a/features/x.test.ts', 'a/features/z/x.test.ts'],
  ];
  const main = JSON.stringify({
    generatedAt: '2026-12-07T17:00:00Z',
    catches: { 'a/screens/x.test.ts': '2026-12-01T00:00:00Z caught #1 run 2' },
  });
  const got = stillCatching(['a/features/z/x.test.ts', 'a/other.test.ts'], main, main, now, renames);
  assert.deepEqual(
    got.map((g) => g.path),
    ['a/features/z/x.test.ts'],
  );
  assert.deepEqual(stillCatching(['a/features/z/x.test.ts'], main, main, now), []);
  const regenerated = JSON.stringify({
    generatedAt: '2026-12-08T17:00:00Z',
    catches: { 'a/features/z/x.test.ts': '2026-12-01T00:00:00Z caught #1 run 2' },
  });
  assert.deepEqual(stillCatching(['a/other.test.ts'], regenerated, main, now, renames), []);
  assert.match(
    stillCatching(['a/other.test.ts'], regenerated, main, now, [], () => ({ head: null, base: 'test' }))[0].why,
    /drops 1 entry/,
  );
});

// Catches: check 8 passing a cut that kept a catching case's title but emptied its assertions, moved it out of its describe, or forged the list's cases; the CI review of 1d61766 found the title-only version let that through
test('check 8: a listed file cut down to the cases its catches name, each exactly as on main, may lose its others', async () => {
  const { stillCatching, casesKept } = await import('./test-diff-guard.mjs');
  const now = Date.parse('2026-12-08T00:00:00Z');
  const list = JSON.stringify({
    generatedAt: '2026-12-07T17:00:00Z',
    catches: { 'a.test.ts': '2026-11-30T00:00:00Z caught #1 run 2', 'b.test.ts': '2026-11-30T00:00:00Z regression #3 bug #4' },
    cases: { 'a.test.ts': ['pays > refuses a doubled post'], 'b.test.ts': ['keeps the first'] },
  });
  const base = {
    'a.test.ts': "describe('pays', () => {\n  it('refuses a doubled post', () => { expect(x).toBe(1); });\n  it('other', () => {});\n});\n",
    'b.test.ts': "it('keeps the first', () => { expect(y).toBe(2); });\nit('keeps the second', () => {});\n",
  };
  const head = {
    'a.test.ts': "describe('pays', () => {\n  it('refuses a doubled post', () => { expect(x).toBe(1); });\n});\n",
    'b.test.ts': "it('keeps the first', () => {});\n",
  };
  const texts = (p) => ({ head: head[p] ?? null, base: base[p] ?? null });
  const got = stillCatching(['a.test.ts', 'b.test.ts', 'c.test.ts'], list, list, now, [], texts);
  assert.deepEqual(
    got.map((g) => g.path),
    ['b.test.ts'],
    'b kept its title but lost its assertion',
  );
  assert.match(got[0].why, /in cases "keeps the first", and not all of them are still there exactly as on main/);
  assert.deepEqual(
    stillCatching(['a.test.ts'], list, list, now, [], () => ({ head: null, base: base['a.test.ts'] })).map((g) => g.path),
    ['a.test.ts'],
    'deleted whole: it stays',
  );
  const forged = JSON.stringify({ ...JSON.parse(list), cases: { 'a.test.ts': ['pays > refuses a doubled post'] } });
  assert.match(stillCatching(['a.test.ts'], forged, list, now, [], texts)[0].why, /names other cases than main's list/);
  assert.equal(
    casesKept(['pays > refuses a doubled post'], "const s = 'refuses a doubled post';\ndescribe('pays', () => {});\n", base['a.test.ts']),
    false,
  );
  assert.equal(
    casesKept(['pays > refuses a doubled post'], "it('refuses a doubled post', () => { expect(x).toBe(1); });\n", base['a.test.ts']),
    false,
  );
  assert.equal(casesKept(['nowhere'], head['a.test.ts'], base['a.test.ts']), false, 'a name main does not hold keeps the file whole');
  assert.equal(casesKept([], 'x', 'x'), false);
});

// Catches: an .each catching case, which vitest names by its row, read as missing, so every such file is wrongly held whole, or a row title matched too loosely so a different case passes for it
test('check 8: an .each case vitest names by its row is found by its source title', async () => {
  const { casesKept, titleMatches } = await import('./test-diff-guard.mjs');
  assert.equal(titleMatches('%s for a signed-in user redirects', '/merchants for a signed-in user redirects'), true);
  assert.equal(titleMatches('pays $amount', 'pays 5'), true);
  assert.equal(titleMatches('a.b %s', 'axb 1'), false, 'the rest of the title is literal');
  assert.equal(titleMatches('plain', 'plain 2'), false);
  const base = "describe('G6', () => {\n  it.each(PAGES)('%s redirects to /login', f);\n  it('other', g);\n});\n";
  const head = "describe('G6', () => {\n  it.each(PAGES)('%s redirects to /login', f);\n});\n";
  assert.equal(casesKept(['G6 > /merchants redirects to /login'], head, base), true);
  assert.equal(casesKept(['G6 > /merchants reads data'], head, base), false);
});

// A caught file renamed since its catch keeps its cases under its name now: cut down to them it passes, and losing
// one of them it fails, as under its former name (project-state#4594).
// Catches: a caught file renamed since its catch cut down with no check of its listed cases, because the cases are listed under the former name (customer's screens/ to features/ move, 9 Dec)
test('check 8: a renamed listed file is judged by the cases its former name holds', async () => {
  const { stillCatching } = await import('./test-diff-guard.mjs');
  const now = Date.parse('2026-12-09T00:00:00Z');
  const renames = [['a/screens/x.test.ts', 'a/features/x.test.ts']];
  const list = JSON.stringify({
    generatedAt: '2026-12-08T17:00:00Z',
    catches: { 'a/screens/x.test.ts': '2026-12-01T00:00:00Z caught #1 run 2' },
    cases: { 'a/screens/x.test.ts': ['keeps the first'] },
  });
  const base = "it('keeps the first', () => { expect(y).toBe(2); });\nit('keeps the second', () => {});\n";
  const kept = () => ({ head: "it('keeps the first', () => { expect(y).toBe(2); });\n", base });
  const lost = () => ({ head: "it('keeps the second', () => {});\n", base });
  assert.deepEqual(stillCatching(['a/features/x.test.ts'], list, list, now, renames, kept), []);
  assert.match(
    stillCatching(['a/features/x.test.ts'], list, list, now, renames, lost)[0].why,
    /in cases "keeps the first", and not all of them are still there exactly as on main/,
  );
});

// Catches: check 8 holding a money test file whole when it is cut to its listed cases (project-state decision PR #4770,
// Nino's yes on #4706), or letting such a file lose a case the list names; a path test alone would miss a .money.test file
// outside the money code.
test('check 8: a money protection that caught a bug may be cut to its listed cases, never below them', async () => {
  const { stillCatching, isMoneyTest } = await import('./test-diff-guard.mjs');
  const now = Date.parse('2026-12-09T00:00:00Z');
  const list = JSON.stringify({
    generatedAt: '2026-12-08T17:00:00Z',
    catches: { 'services/svc-pay/src/x.test.ts': '2026-12-01T00:00:00Z caught #1 run 2' },
    cases: { 'services/svc-pay/src/x.test.ts': ['keeps the first'] },
  });
  const base = "it('keeps the first', () => { expect(y).toBe(2); });\nit('keeps the second', () => {});\n";
  const kept = () => ({ head: "it('keeps the first', () => { expect(y).toBe(2); });\n", base });
  const lost = () => ({ head: "it('keeps the second', () => {});\n", base });
  const dirs = new Set(['services/svc-pay']);
  const money = (p) => isMoneyTest(p, dirs);
  assert.deepEqual(stillCatching(['services/svc-pay/src/x.test.ts'], list, list, now, [], kept, money), []);
  assert.match(
    stillCatching(['services/svc-pay/src/x.test.ts'], list, list, now, [], lost, money)[0].why,
    /in cases "keeps the first", and not all of them are still there exactly as on main/,
  );
  assert.equal(isMoneyTest('apps/customer/src/pay.money.test.ts', dirs), true);
  assert.equal(isMoneyTest('apps/customer/src/pay.test.ts', dirs), false);
});

// Catches: check 8 letting a bug's own catching case go on a replay that was not a property's counterexample, not on the bug's pre-fix commit, for another bug, or whose property file is gone; or holding a cut whose every listed case a property replaced
test('check 8: a listed case naming a bug a property test is shown catching may go; the others stay', async () => {
  const { stillCatching, propertyCaught, bugsOf, catchBug } = await import('./test-diff-guard.mjs');
  assert.deepEqual(bugsOf('keeps the half tick of an odd bid+ask sum (#10281)'), [10281]);
  assert.equal(catchBug('2026-11-30T16:40:11Z regression #11859 bug #8842'), 8842);
  assert.equal(catchBug('2026-12-04T05:07:33Z caught #12993 run 47271523457'), null);
  assert.deepEqual(bugsOf('J-cex-spot-10 #2: withdrawal terms read not known'), [], "a journey step's number is no bug");
  assert.deepEqual(bugsOf('HIP-3 (#11017) > lists each market'), [], "a describe's bug is not the case's");
  const pre = '05fd0b31d5463b434ab69148880b6062b55e98bc';
  const msg = (n, sha, why) =>
    `\`p.property.test.ts\` fails on the code #${n} was found on (${sha}) and passes on main, by its own check (a box (#1): ${why}).`;
  const yes = (a, exists = () => true) => propertyCaught(a, 13397, pre, exists);
  assert.equal(yes({ annotation_level: 'notice', message: msg(13397, pre, 'Error: Property failed after 3 tests') }), true);
  assert.equal(
    yes({ annotation_level: 'notice', message: msg(13397, pre, 'AssertionError: expected 1 to be 2') }),
    false,
    'an example case',
  );
  assert.equal(
    yes({ annotation_level: 'notice', message: msg(13397, 'abcdef1234', 'Error: Property failed after 3 tests') }),
    false,
    'another commit',
  );
  assert.equal(yes({ annotation_level: 'notice', message: msg(13398, pre, 'Error: Property failed after 3 tests') }), false, 'another bug');
  assert.equal(yes({ annotation_level: 'warning', message: msg(13397, pre, 'Error: Property failed after 3 tests') }), false);
  assert.equal(
    yes({ annotation_level: 'notice', message: msg(13397, pre, 'Error: Property failed after 3 tests') }, () => false),
    false,
    'the property is gone',
  );

  const now = Date.parse('2026-12-11T06:00:00Z');
  const list = JSON.stringify({
    generatedAt: '2026-12-11T04:00:00Z',
    catches: { 'a.test.ts': '2026-11-30T00:00:00Z regression #2 bug #1' },
    cases: { 'a.test.ts': ['keeps the half tick (#1)', 'reads a lagging record again (#5)'] },
  });
  const base =
    "it('keeps the half tick (#1)', () => { expect(a).toBe(1); });\nit('reads a lagging record again (#5)', () => { expect(b).toBe(2); });\nit('other', () => {});\n";
  const cutOne = "it('reads a lagging record again (#5)', () => { expect(b).toBe(2); });\n";
  const texts = (head) => () => ({ head, base });
  const run = (head, proven) => stillCatching(['a.test.ts'], list, list, now, [], texts(head), () => false, new Set(proven));
  assert.deepEqual(run(cutOne, [1]), [], 'the proven case and an uncaught one go, the other listed case stays');
  assert.equal(run(cutOne, []).length, 1, 'with no proof the case stays');
  assert.equal(run('', [1]).length, 1, 'a listed case of an unproven bug stays');
  assert.deepEqual(run(null, [1, 5]), [], 'every listed case replaced: the file may go');
  const whole = JSON.stringify({
    generatedAt: '2026-12-11T04:00:00Z',
    catches: { 'w.test.ts': '2026-11-30T00:00:00Z regression #2 bug #7' },
  });
  const runWhole = (proven) => stillCatching(['w.test.ts'], whole, whole, now, [], texts(cutOne), () => false, new Set(proven));
  assert.deepEqual(runWhole([7]), [], "a file listed with no cases, its catch's bug shown caught by a property: it may be cut");
  assert.equal(runWhole([2]).length, 1, "the fix's number is not the bug");
  assert.equal(runWhole([]).length, 1, 'with no proof it stays whole');
  const money = stillCatching(['a.test.ts'], list, list, now, [], texts(cutOne), () => true, new Set([1]));
  assert.equal(money.length, 1, 'a money protection keeps a case a property is shown catching');
});

// Catches: the property proof read from the wrong run, job or close (a red or other run, a replay before the bug's last close, a close by no commit), or a failed read counted as proof
test("check 8: provenByProperty reads the replay on main after the close, its green found-code job and the close commit's parent", async () => {
  const { provenByProperty } = await import('./test-diff-guard.mjs');
  const pre = 'aaaaaaaaaa1111111111bbbbbbbbbb2222222222';
  const note = (n) => ({
    annotation_level: 'notice',
    message: `\`p.property.test.ts\` fails on the code #${n} was found on (${pre}) and passes on main, by its own check (x: Error: Property failed after 1 tests).`,
  });
  const pages = {
    '/repos/R/actions/workflows/bug-test-found.yml/runs?event=workflow_dispatch&branch=main&status=success&per_page=100': {
      workflow_runs: [
        { id: 1, display_title: 'Bug test on the found code: #7 by #9', created_at: '2026-12-10T00:00:00Z' },
        { id: 2, display_title: 'Bug test on the found code: #8 by #9', created_at: '2026-12-01T00:00:00Z' },
        { id: 3, display_title: 'Bug test on the found code: #70 by #9', created_at: '2026-12-10T00:00:00Z' },
        { id: 4, display_title: 'Bug test on the found code: #71 by #9', created_at: '2026-12-10T00:00:00Z' },
        { id: 5, display_title: 'Bug test on the found code: #72 by #9', created_at: '2026-12-10T00:00:00Z' },
      ],
    },
    '/repos/R/issues/7/timeline?per_page=100': [{ event: 'closed', commit_id: 'c7', created_at: '2026-12-05T00:00:00Z' }],
    '/repos/R/issues/8/timeline?per_page=100': [{ event: 'closed', commit_id: 'c8', created_at: '2026-12-05T00:00:00Z' }],
    '/repos/R/issues/71/timeline?per_page=100': [{ event: 'closed', commit_id: null, created_at: '2026-12-05T00:00:00Z' }],
    '/repos/R/issues/72/timeline?per_page=100': [{ event: 'closed', commit_id: null, created_at: '2026-12-05T00:00:00Z' }],
    '/repos/R/commits/c7': { parents: [{ sha: pre }] },
    '/repos/R/commits/c8': { parents: [{ sha: pre }] },
    '/repos/R/actions/runs/1/jobs?per_page=30&page=1': {
      total_count: 1,
      jobs: [{ id: 11, name: 'Bug test on the found code', conclusion: 'success' }],
    },
    '/repos/R/check-runs/11/annotations?per_page=100': [note(7)],
    '/repos/R/actions/runs/4/jobs?per_page=30&page=1': {
      total_count: 1,
      jobs: [{ id: 14, name: 'Bug test on the found code', conclusion: 'success' }],
    },
    '/repos/R/check-runs/14/annotations?per_page=100': [note(71)],
    '/repos/R/actions/runs/5/jobs?per_page=30&page=1': {
      total_count: 1,
      jobs: [{ id: 15, name: 'Bug test on the found code', conclusion: 'success' }],
    },
    '/repos/R/check-runs/15/annotations?per_page=100': [note(72)],
  };
  const closers = {
    71: { merged: true, mergeCommit: { parents: { nodes: [{ oid: pre }] } } },
    72: null,
  };
  const api = async (p, body) => {
    if (p === '/graphql' && body?.variables?.o === 'R')
      return { data: { repository: { issue: { timelineItems: { nodes: [{ closer: closers[body.variables.i] ?? null }] } } } } };
    if (!(p in pages)) throw new Error(`GitHub 404 on ${p}`);
    return pages[p];
  };
  const got = await provenByProperty([7, 8, 70, 71, 72, 99], 'R', api, () => true);
  assert.deepEqual(
    [...got],
    [7, 71],
    'a close by a commit (7) or by a merged pull request (71) proves; a replay before the close (8), an unread close (70), a close by hand (72) and no replay (99) prove nothing',
  );
  assert.deepEqual([...(await provenByProperty([], 'R', api))], []);
});

// Catches: project-state decision PR #4868 mock-soup / real-time-wait migration letting deletions, dropped catching cases, trivial assertions, non-soup files, money tests, or dropped J-* journey cases pass check 8
test('check 8: declared mock-soup/real-time-wait migration passes for non-money/non-journey files and refuses planted faults (project-state decision PR #4868)', async () => {
  const { declaredMigrationStories, migratedFromSoupOrWait, stillCatching } = await import('./test-diff-guard.mjs');
  const stories = declaredMigrationStories('Test-change: migrate mock-soup cases (#4816) story: "handles retry via real flow"');
  assert.deepEqual([...stories], ['handles retry via real flow']);
  assert.equal(declaredMigrationStories('Test-change: migrate mock-soup cases without naming story').size, 0);
  const now = Date.parse('2026-12-13T04:00:00Z');
  const list = JSON.stringify({
    generatedAt: '2026-12-13T00:00:00Z',
    catches: {
      'a.test.ts': '2026-12-01T00:00:00Z caught #1 run 2',
      'a.pw.mjs': '2026-12-01T00:00:00Z caught #1 run 2',
    },
    cases: { 'a.test.ts': ['handles retry'] },
  });
  const baseSoup =
    "vi.mock('./dep');\nit('handles retry', async () => { await new Promise((r) => setTimeout(r, 10)); expect(x).toBe(1); });\nit('extra', () => { expect(y).toBe(2); });\n";
  const goodStory = "it('handles retry via real flow', () => { expect(x).toBe(1); });\n";
  const run = (path, head, base, { money = false, migrationStories = stories, catchesList = list } = {}) =>
    stillCatching(
      [path],
      catchesList,
      catchesList,
      now,
      [],
      () => ({ head, base }),
      () => money,
      new Set(),
      { migrationStories },
    );

  assert.deepEqual(run('a.test.ts', goodStory, baseSoup), [], 'declared mock-soup migration passes');
  assert.equal(migratedFromSoupOrWait('a.test.ts', goodStory, baseSoup, ['handles retry'], stories), true);

  assert.equal(run('a.test.ts', null, baseSoup).length, 1, 'whole-file deletion without replacement still fails');
  assert.equal(
    run('a.test.ts', "it('extra', () => { expect(y).toBe(2); });\n", baseSoup).length,
    1,
    'dropping the catching case while keeping only an unrelated case still fails',
  );
  assert.equal(run('a.test.ts', "it('handles retry via real flow', () => {});\n", baseSoup).length, 1, 'zero-assertion story still fails');
  assert.equal(
    run('a.test.ts', "it('handles retry via real flow', () => { expect(true).toBe(true); });\n", baseSoup).length,
    1,
    'trivial literal assertion still fails',
  );
  const twoList = JSON.stringify({
    generatedAt: '2026-12-13T00:00:00Z',
    catches: { 'a.test.ts': '2026-12-01T00:00:00Z caught #1 run 2' },
    cases: { 'a.test.ts': ['handles retry', 'handles timeout'] },
  });
  assert.equal(
    run('a.test.ts', goodStory, baseSoup, { catchesList: twoList }).length,
    1,
    'two migrated catching cases need at least two strong assertions in the covering story',
  );
  assert.deepEqual(
    run('a.test.ts', "it('handles retry via real flow', () => {\n  expect(x).toBe(1);\n  expect(y).toBe(2);\n});\n", baseSoup, {
      catchesList: twoList,
    }),
    [],
    'covering story with one strong assertion per migrated catching case passes',
  );
  const cleanBase = "it('handles retry', () => { expect(x).toBe(1); });\nit('extra', () => { expect(y).toBe(2); });\n";
  assert.equal(run('a.test.ts', goodStory, cleanBase).length, 1, 'non-soup/non-wait file cannot use migration route');
  assert.equal(
    run('a.test.ts', "vi.mock('./a');\nvi.mock('./b');\nit('handles retry via real flow', () => { expect(x).toBe(1); });\n", baseSoup)
      .length,
    1,
    'not strictly reducing soup/waits still fails',
  );
  assert.equal(run('a.test.ts', goodStory, baseSoup, { migrationStories: new Set() }).length, 1, 'undeclared story still fails');
  assert.equal(run('a.test.ts', goodStory, baseSoup, { money: true }).length, 1, 'money test cannot use migration route');
  assert.equal(run('a.pw.mjs', goodStory, baseSoup).length, 1, 'journey .pw.mjs file cannot use migration route');
  const baseWithJourney = `${baseSoup}it('J-pay-01 #2 settles', () => { expect(z).toBe(3); });\n`;
  assert.equal(run('a.test.ts', goodStory, baseWithJourney).length, 1, 'dropping a J-* journey case still fails');
  assert.deepEqual(
    run('a.test.ts', `${goodStory}it('J-pay-01 #2 settles', () => { expect(z).toBe(3); });\n`, baseWithJourney),
    [],
    'preserving the J-* journey case intact passes',
  );
});
