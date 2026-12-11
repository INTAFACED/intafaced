// review-marker: which changed files need the CI review (reviewReason), and the merge bar against a fake GitHub.
import test from 'node:test';
import assert from 'node:assert/strict';
import { JUDGE_CHECK, REVIEW_CHECK, awaitReview, failOnly, requiredChecks, missingWhy, reviewReason } from './review-marker.mjs';

// Gate files and Customer rooms need the review; money and security code alone no longer does
// (2026-11-06). Every case the old rule had is kept, with its expected result under the new one.
const reasonCases = [
  [['docs/x.md'], false],
  [['services/svc-support/src/a.ts', 'docs/x.md'], false],
  [['services/svc-pay/src/a.ts'], false], // money: depends on ledger-client
  [['apps/admin/src/a.tsx'], false], // money on the head or on the default branch
  [['services/svc-edge/src/a.ts'], false], // security
  [['packages/ledger-client/src/a.ts'], false],
  [['packages/config/src/freeze-authority.ts'], false],
  [['packages/db/src/migrate.ts'], false],
  [['services/svc-new/src/a.ts'], false], // no package.json: was money by fail-closed, now no money check runs
  [['services/svc-unread/src/a.ts'], false], // unreadable package.json: likewise
  [['tooling/scripts/local-test-gates.mjs'], false], // tooling without a package.json: likewise
  [['tooling/pay-sim/src/cli.ts'], false],
  [['tooling/coverage.yaml'], false],
  [['apps/customer/src/assets/logo.png'], true], // draws a Customer room: its pictures' review (#9910)
  [['apps/customer/src/features/home/screen/index.tsx'], true],
  [['packages/ui/src/button.tsx'], true], // a kit part
  [['apps/customer/README.md'], false], // a doc draws nothing
  [['apps/customer/tests/real-app/J-bank-02.pw.mjs'], false], // a test draws nothing: its own judge reads it
  [['apps/customer/src/app/beta-volt.test.ts'], false],
  [['.github/CODEOWNERS'], true], // gate files
  [['.github/workflows/ci.yml'], true],
  [['tooling/ci/dependency-audit.mjs'], true],
  [['AGENTS.md'], true],
  [['services/svc-support/CLAUDE.md'], true],
  [['services/svc-pay/src/a.ts', 'services/svc-pay/CLAUDE.md'], true], // money plus a gate file
  [['pnpm-lock.yaml'], false], // security code in AGENTS.md (owner decision 2026-11-06)
  [['.npmrc'], false], // the seal's old security list
  [['apps/customer/Dockerfile'], true], // not as supply chain: the look gate draws the rooms it builds
  [['docker-compose.apps.yml'], false],
  [['tsconfig.base.json'], false],
  [['.github/actions/test-infra/action.yml'], false], // .github/ outside GATE_PATHS
  [['pnpm-workspace.yaml'], false],
  [['tooling/infra/migrate-all.mjs'], false],
  [['services/svc-edge/src/a.ts', 'pnpm-lock.yaml'], false], // security plus the lockfile
  [['apps/customer/src/features/home/screen/index.tsx'], true], // a Customer room
  [['packages/ui/src/lit/tokens.ts'], true], // a kit part
  [[], true],
];

test('reviewReason: gate files and Customer rooms need the review, nothing else does', () => {
  for (const [files, want] of reasonCases)
    assert.equal(reviewReason(files) !== null, want, `review-reason case failed for ${JSON.stringify(files)}`);
});

test('a draft missing its review is told to go ready, never to re-run a review that skips drafts (missingWhy)', () => {
  const why = 'no CI review on abc passed its Verdict step (it did not finish, or failed before a verdict; re-run it)';
  assert.equal(missingWhy(why, { number: 12, draft: false }), why);
  assert.equal(missingWhy(why, null), why, 'not a pull request: as before');
  const draft = missingWhy(why, { number: 12, draft: true });
  assert.match(draft, /is a draft and the CI review skips drafts/);
  assert.match(draft, /run `gh pr ready 12`/);
  assert.doesNotMatch(draft, /re-run/);
});

// ---- The merge bar: no CI review FAIL holds any change (project-state decision PR #4482) ----------------------------

/** awaitReview with each part's verdicts in turn (`seq[label]`, the last repeating) and no real waiting. */
async function bar(needs, seq, { polls = 5 } = {}) {
  const seen = new Map();
  let t = 0;
  const look = async (check) => {
    const i = seen.get(check.label) ?? 0;
    seen.set(check.label, i + 1);
    const list = seq[check.label] ?? [{ ok: false, state: 'none', why: 'no run' }];
    return list[Math.min(i, list.length - 1)];
  };
  return awaitReview({
    needs,
    look,
    deadline: polls * 10,
    pollMs: 10,
    now: () => t,
    sleep: async (ms) => {
      t += ms;
    },
    log: () => {},
  });
}
const PASS = { ok: true, state: 'pass', why: 'passed' };
const FAIL = { ok: false, state: 'fail', why: 'the CI review found blocking findings' };
const RUNNING = { ok: false, state: 'pending', why: 'still running' };
const NONE = { ok: false, state: 'none', why: 'no run' };
const DOWN = { ok: false, state: 'none', why: 'the judge was down in run 1 attempt 1, so x has no CI review verdict yet' };
const labels = (r) => r.holding.map((h) => h.check.label).sort();

test('the merge bar: a CI review FAIL holds a product change that needs no PASS; no FAIL seals it', async () => {
  const product = requiredChecks(['services/svc-pay/src/a.ts']);
  assert.deepEqual(product, [], 'a product change needs no PASS, as before');
  assert.deepEqual(failOnly(product), [REVIEW_CHECK, JUDGE_CHECK]);
  // Planted: the review FAILed on this head. Before this change the seal returned at once and the merge opened.
  assert.deepEqual(labels(await bar(product, { 'CI review': [FAIL] })), ['CI review']);
  assert.deepEqual(labels(await bar(product, { 'test judge': [FAIL] })), ['test judge']);
  // Still running: it waits, and holds if the review has not finished by the deadline; a FAIL at the end still holds.
  assert.deepEqual(labels(await bar(product, { 'CI review': [RUNNING] })), ['CI review']);
  assert.deepEqual(labels(await bar(product, { 'CI review': [RUNNING, RUNNING, FAIL] })), ['CI review']);
  // No FAIL: a PASS, no review run, or the judge down (OWNER 302: it merges on its tests and journeys) seals it.
  assert.deepEqual(labels(await bar(product, { 'CI review': [PASS], 'test judge': [NONE] })), []);
  assert.deepEqual(labels(await bar(product, {})), []);
  assert.deepEqual(labels(await bar(product, { 'CI review': [DOWN], 'test judge': [DOWN] })), []);
  assert.deepEqual(labels(await bar(product, { 'CI review': [RUNNING, PASS] })), []);
});

test('the merge bar keeps every PASS a change needed: gate files and journey tests', async () => {
  const gate = requiredChecks(['tooling/ci/journey-seal.mjs']);
  assert.deepEqual(
    gate.map((n) => n.check),
    [REVIEW_CHECK],
  );
  assert.deepEqual(labels(await bar(gate, { 'CI review': [NONE] })), ['CI review'], 'no PASS: held, as before');
  assert.deepEqual(labels(await bar(gate, { 'CI review': [DOWN] })), ['CI review'], 'judge down: held, as before');
  assert.deepEqual(labels(await bar(gate, { 'CI review': [PASS] })), []);
  // Its Test verdict needs no PASS, but a FAIL there now holds it too.
  assert.deepEqual(labels(await bar(gate, { 'CI review': [PASS], 'test judge': [FAIL] })), ['test judge']);
  const tests = requiredChecks(['apps/customer/tests/real-app/J-bank-13.pw.mjs']);
  assert.ok(
    tests.some((n) => n.check === JUDGE_CHECK),
    'a journey test needs the test judge PASS, as before',
  );
  assert.ok(labels(await bar(tests, { 'test judge': [NONE] })).includes('test judge'));
  // A test-only change's review FAIL held nothing before this; now it holds.
  assert.deepEqual(labels(await bar(tests, { 'test judge': [PASS], 'CI review': [FAIL] })), ['CI review']);
});
