import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  JOURNEYS,
  collectJourneys,
  journeyFailures,
  journeyLines,
  REVIEW_MISSING,
  REVIEW_STATUS,
  RERUN_STATUS,
  SEAL,
  annotationLine,
  collect,
  logLines,
  originRepo,
  orphanLines,
  runIdOf,
  staleLines,
  summarize,
} from './why-red.mjs';
import { inheritedLines, mainsNotices, mainsOwn } from './journey-seal.mjs';
import { makeGh } from '../scripts/gate-gh.mjs';

const check = (cond, msg) => assert.ok(cond, msg);
const sha = 'a'.repeat(40);
const fail = (message, extra = {}) => ({ annotation_level: 'failure', path: '.github', message, ...extra });
const ok = (id, name) => ({ id, name, status: 'completed', conclusion: 'success' });
const red = (id, name) => ({ id, name, status: 'completed', conclusion: 'failure' });
const review = fail(`No success status "Independent review" on ${sha}.`, { title: REVIEW_MISSING });
const last = (r) => r[r.length - 1];
const base = { sha, annotations: {}, failedSteps: {}, statuses: [] };
// A seal red only because the review of this head is missing.
const onlyReview = {
  ...base,
  checks: [ok(1, 'Format'), red(2, SEAL)],
  annotations: { 2: [review, fail('Process completed with exit code 1.')] },
};
const cancelled = { ...base, checks: [{ ...red(4, 'Tests (1)'), conclusion: 'cancelled' }] };
const job = (id, name, run, status = 'in_progress', conclusion = null) => ({
  id,
  name,
  status,
  conclusion,
  details_url: `https://github.com/o/r/actions/runs/${run}/job/${id}`,
});
const old = { event: 'pull_request', run_attempt: 3, created_at: '2026-10-30T02:47:29Z', run_started_at: '2026-10-30T13:35:00Z' };

test('annotationLine keeps the useful line and drops boilerplate', () => {
  check(annotationLine(fail('Process completed with exit code 1.')) === null, 'drops the exit-code boilerplate');
  check(annotationLine({ annotation_level: 'notice', message: 'ubuntu-latest will migrate' }) === null, 'drops notices');
  check(
    annotationLine(fail('command (/home/runner/work/x/x/services/svc-support) /bin/pnpm run typecheck exited (1)')) ===
      'svc-support: typecheck failed (exit 1)',
    'names the package a turbo task failed in',
  );
  check(
    annotationLine(fail('AssertionError: expected false', { path: 'packages/config/a.test.ts', start_line: 281 })) ===
      'packages/config/a.test.ts:281 AssertionError: expected false',
    'keeps the file and line',
  );
});

test('summarize: GREEN, RUNNING, REVIEW and RESEAL', () => {
  check(last(summarize({ ...base, checks: [ok(1, 'Format'), ok(2, SEAL)] })).startsWith('GREEN'), 'all green');
  check(last(summarize({ ...base, checks: [] })).startsWith('RUNNING'), 'no checks yet is not green');
  check(last(summarize({ ...base, checks: [ok(1, 'Gate-file guard')] })).startsWith('RUNNING'), 'green without the seal is not green');
  check(
    last(summarize({ ...base, checks: [ok(1, 'Format'), { id: 2, name: 'Tests', status: 'in_progress', conclusion: null }] })).startsWith(
      'RUNNING',
    ),
    'running',
  );

  check(last(summarize(onlyReview)).startsWith('REVIEW'), 'a seal red only for the review says so');
  check(!summarize(onlyReview).some((l) => l.startsWith('RED ')), 'and lists nothing as red');
  check(
    last(summarize({ ...onlyReview, statuses: [{ context: REVIEW_STATUS, state: 'success' }] })).startsWith('REVIEW'),
    'a review status alone is still a REVIEW red',
  );
  check(
    last(summarize({ ...onlyReview, statuses: [{ context: REVIEW_STATUS, state: 'success' }] })).includes('no longer reads statuses'),
    'and says a status no longer seals: the CI review job does',
  );
  check(
    last(summarize({ ...onlyReview, statuses: [{ context: RERUN_STATUS, state: 'failure' }] })).startsWith('RESEAL'),
    'a failed sign-off re-run asks for one re-run by hand',
  );
  const reviewAndRunning = {
    ...onlyReview,
    checks: [...onlyReview.checks, { id: 6, name: 'Gitleaks', status: 'in_progress', conclusion: null }],
  };
  check(last(summarize(reviewAndRunning)).startsWith('RUNNING'), 'never "nothing to fix" while another check still runs');
  const sealWaiting = { ...base, checks: [ok(1, 'Format'), { id: 2, name: SEAL, status: 'in_progress', conclusion: null }] };
  check(last(summarize(sealWaiting)).includes('waiting for the independent review'), 'a running seal alone may be the review wait');
});

test('summarize: RED whenever anything else is red', () => {
  // Never "nothing to fix" while anything else is red, or while the seal is red for another reason.
  const testsRed = {
    ...onlyReview,
    checks: [...onlyReview.checks, red(3, 'Tests (changed)')],
    annotations: { ...onlyReview.annotations, 3: [fail(' FAIL  src/a.test.ts > b')] },
  };
  const r = summarize(testsRed);
  check(last(r).startsWith('RED'), 'a red job beside the review wait is RED');
  check(
    r.some((l) => l.includes('FAIL src/a.test.ts > b')),
    'and names the failing test',
  );
  const sealOther = { ...base, checks: [red(2, SEAL)], annotations: { 2: [review, fail('needed job build: failure')] } };
  check(last(summarize(sealOther)).startsWith('RED'), 'a seal red for another reason is RED');
  const sealBare = { ...base, checks: [red(2, SEAL)], annotations: { 2: [fail('Process completed with exit code 1.')] } };
  check(last(summarize(sealBare)).startsWith('RED'), 'a seal red with no review annotation is RED');
  check(last(summarize(cancelled)).startsWith('RED'), 'cancelled is not green');
  const statusRed = { ...base, checks: [ok(1, 'Format')], statuses: [{ context: 'Gitleaks', state: 'failure' }] };
  check(
    summarize(statusRed).some((l) => l.includes('status Gitleaks')),
    'a red commit status is listed',
  );
  check(
    last(summarize({ ...statusRed, checks: [ok(1, 'Format'), ok(2, SEAL)] })).startsWith('RED'),
    'a red commit status makes the verdict RED, never GREEN',
  );
  const sealFirst = summarize({ ...testsRed, checks: [red(2, SEAL), ok(1, 'Format'), red(3, 'Tests (changed)')] });
  check(
    sealFirst.findIndex((l) => l.includes(SEAL)) > sealFirst.findIndex((l) => l.includes('Tests (changed)')),
    'the seal prints after the jobs it follows',
  );
});

test('summarize: SUPERSEDED for a run a newer push cancelled', () => {
  const cancelledByPush = fail('Canceling since a higher priority waiting request for CI-refs/pull/1/merge exists');
  const supersededRun = summarize({
    ...base,
    checks: [{ ...red(10, 'Tests (1/8)'), conclusion: 'cancelled' }, red(2, SEAL)],
    annotations: { 10: [cancelledByPush], 2: [fail('needed job tests-full: cancelled')] },
  });
  check(last(supersededRun).startsWith('SUPERSEDED'), 'a run cancelled by a newer push says so');
  check(last(summarize(cancelled)).startsWith('RED'), 'a cancel for another reason stays RED');
});

test('summarize: the latest run of a check decides', () => {
  const rerun = summarize({
    ...base,
    checks: [
      { ...red(7, 'Gate-file guard'), started_at: '2026-10-23T09:00:00Z' },
      { ...ok(8, 'Gate-file guard'), started_at: '2026-10-23T09:05:00Z' },
      ok(2, SEAL),
    ],
  });
  check(last(rerun).startsWith('GREEN'), 'a check that failed and then passed on a later run is green');
  const rerunRed = summarize({
    ...base,
    checks: [
      { ...ok(8, 'Gate-file guard'), started_at: '2026-10-23T09:00:00Z' },
      { ...red(9, 'Gate-file guard'), started_at: '2026-10-23T09:05:00Z' },
      ok(2, SEAL),
    ],
  });
  check(last(rerunRed).startsWith('RED'), 'a check that passed and then failed on a later run is red');
});

test('summarize: a red job with no annotations names its failed step', () => {
  const bare = summarize({
    ...base,
    checks: [red(5, 'Doctrine gates')],
    failedSteps: { 5: ['Doctrine gates (the same list `pnpm verify` runs)'] },
  });
  check(
    bare.some((l) => l.includes('failed step: Doctrine gates')),
    'a red job with no annotations names its failed step',
  );
});

test('staleLines and runIdOf: an old run re-run hours later is STALE', () => {
  const stale = summarize({ ...base, checks: [job(9, 'Tests (changed)', 40993723454)], runs: { 40993723454: old } });
  check(
    stale.some((l) => l.startsWith('STALE    run 40993723454') && l.includes('attempt 3')),
    'an old pull_request run re-run hours later is named stale',
  );
  check(
    !stale.some((l) => /merge main into/i.test(l)),
    'a STALE line invites no main merge (project-state#3754: such lines drove 34 of 55 merges after a red)',
  );
  check(runIdOf({ details_url: 'https://github.com/o/r/actions/runs/77/job/2' }) === '77', 'reads the run id');
  const at = (over) => ({ 1: { ...old, ...over } });
  const testsJob = [job(5, 'Tests (changed)', 1)];
  check(staleLines(at({ run_started_at: '2026-10-30T03:30:00Z' }), testsJob).length === 0, 'a prompt confirmation re-run is not stale');
  check(staleLines(at({ run_attempt: 1 }), testsJob).length === 0, 'a first attempt that waited in the queue is not stale');
  check(staleLines(at({ event: 'push' }), testsJob).length === 0, 'a push run has no merge commit to go stale');
  check(staleLines(at({}), [job(6, SEAL, 1)]).length === 0, "the sign-off workflow's re-run of the seal is not stale");
  check(staleLines(at({}), [job(5, 'Tests (changed)', 1, 'completed', 'success')]).length === 0, 'a green run needs no advice');
  check(staleLines({ 1: null }, testsJob).length === 0, 'an unread run says nothing');
});

test('orphanLines: an old run re-run with no push is an ORPHAN', () => {
  const now = Date.parse('2026-10-30T13:40:00Z');
  const pr = { number: 6832, title: 'feat: x', headSha: 'b'.repeat(40) };
  const run = { id: 40993723454, created_at: '2026-10-30T02:47:29Z', run_started_at: '2026-10-30T13:16:00Z', run_attempt: 3 };
  const testsRerun = [
    { name: 'Tests (changed)', run_attempt: 3 },
    { name: SEAL, run_attempt: 3 },
  ];
  const orphan = (over = {}, jobs = testsRerun) => orphanLines([pr], { [pr.headSha]: { run: { ...run, ...over }, jobs } }, now);
  check(orphan()[0].startsWith('ORPHAN   #6832 CI run 40993723454 was made 10.9h ago'), 'an old run re-run with no push is an orphan');
  const clean = (lines) => lines.length === 1 && lines[0].startsWith('NO ORPHANS');
  check(clean(orphan({ run_attempt: 1 })), 'an old PR nobody re-ran is only waiting');
  check(clean(orphan({ created_at: '2026-10-30T12:00:00Z' })), 'a recent push is not an orphan');
  check(clean(orphan({ run_started_at: '2026-10-30T03:00:00Z' })), 'a prompt confirmation re-run is not an orphan');
  check(
    clean(
      orphan({}, [
        { name: 'Tests (changed)', run_attempt: 1 },
        { name: SEAL, run_attempt: 3 },
      ]),
    ),
    "the sign-off workflow's seal re-run is not an orphan",
  );
  check(clean(orphanLines([pr], { [pr.headSha]: null }, now)), 'a head with no CI run says nothing');
  const unread = orphanLines([pr], {}, now);
  check(unread.length === 1 && unread[0].startsWith('UNREAD   the CI runs of #6832'), 'an unread head is named, never passed as fine');
});

test('summarize: JUDGE DOWN only when every red is the spent API budget', () => {
  // A check stopped on the spent API budget (api-budget.mjs) is a judge down, never a red to push for.
  {
    const spent = fail("gate-file-guard: judge down: GitHub's hourly API budget is spent: nothing to fix", {
      title: 'judge down: GitHub API budget',
    });
    const sealSpent = fail(
      "GET /repos/o/r/pulls/1: HTTP 403; judge down: GitHub's hourly API budget is spent until 03:20 UTC: nothing to fix; the seal fails closed",
      { title: 'judge down: GitHub API budget' },
    );
    const base = { sha, statuses: [], failedSteps: {}, runs: {} };
    const both = summarize({
      ...base,
      checks: [red(1, 'Gate-file guard'), red(2, SEAL), ok(3, 'CI')],
      annotations: { 1: [fail('Process completed with exit code 3.'), spent], 2: [sealSpent] },
    });
    check(last(both).startsWith('JUDGE DOWN:'), 'every red on the spent budget is JUDGE DOWN');
    const ghText = summarize({
      ...base,
      checks: [red(1, 'Tests (1/16)')],
      annotations: { 1: [fail('AssertionError: expected "gh: API rate limit exceeded for installation" to equal "ok"')] },
    });
    check(last(ghText).startsWith('RED:'), "a test failure that quotes GitHub's words is the change's own red");
    const mixed = summarize({
      ...base,
      checks: [red(1, 'Gate-file guard'), red(2, 'CI')],
      annotations: { 1: [spent], 2: [fail('FAIL src/a.test.ts > adds')] },
    });
    check(last(mixed).startsWith('RED:'), 'a budget red beside a red of its own stays RED');
    const inOne = summarize({
      ...base,
      checks: [red(2, SEAL)],
      annotations: { 2: [sealSpent, fail('touched journeys: not proven on this head')] },
    });
    check(last(inOne).startsWith('RED:'), 'a check with a line of its own beside the budget line stays RED');
    const refused = summarize({
      ...base,
      checks: [red(1, SEAL)],
      annotations: { 1: [fail('GET /repos/o/r/pulls/1: HTTP 403; the seal fails closed')] },
    });
    check(last(refused).startsWith('RED:'), 'a 403 that is not the budget stays RED');
    const secondary = summarize({
      ...base,
      checks: [red(1, SEAL)],
      annotations: { 1: [fail('You have exceeded a secondary rate limit')] },
    });
    check(last(secondary).startsWith('RED:'), 'a secondary rate limit stays RED');
    const silent = summarize({
      ...base,
      checks: [red(1, 'Gate-file guard')],
      annotations: { 1: [fail('Process completed with exit code 3.')] },
    });
    check(last(silent).startsWith('RED:'), 'a red with no error line is never called JUDGE DOWN');
  }
});

// Journey steps from the run's merged report. The fixtures are the recorded reports of #8802 and #8804, trimmed to their
// failed steps: J-portfolio-01 #5 failed on heads ad61e99 and 3ec80e0 at two different lines before 7e1193a fixed it by
// changing line 558 of J-portfolio-01-venue.pw.mjs, the line the head 3ec80e0 report names.
const fixture = (name) => fileURLToPath(new URL(`./fixtures/why-red-${name}.json`, import.meta.url));
const report = (name) => JSON.parse(readFileSync(fixture(name), 'utf8'));
const HEAD = '3ec80e0d3052d00f8eb37196969caa79b8155c7c';
const PREV = 'ad61e9949e1261b2a97e9d8b25ec1c5287994351';
const GREEN_HEAD = '9'.repeat(40);

/** A gh that answers from the fixtures alone: no network. `runs` maps a head to its journeys runs; `reports` a run id to a fixture. */
function fakeGh({ commits, runs, reports }) {
  const asked = [];
  const gh = (args) => {
    asked.push(args.join(' '));
    if (args[0] === 'run' && args[1] === 'download') {
      const name = reports[args[2]];
      if (!name) return { status: 1, stdout: '', stderr: 'no artifact matches' };
      copyFileSync(fixture(name), join(args[args.indexOf('-D') + 1], 'report.json'));
      return { status: 0, stdout: '', stderr: '' };
    }
    const path = args[1];
    if (/\/pulls\/\d+\/commits/.test(path)) return { status: 0, stdout: JSON.stringify(commits.map((sha) => ({ sha }))), stderr: '' };
    const head = /head_sha=([0-9a-f]{40})/.exec(path)?.[1];
    if (head) return { status: 0, stdout: JSON.stringify({ workflow_runs: runs[head] ?? [] }), stderr: '' };
    throw new Error(`unexpected gh call: ${args.join(' ')}`);
  };
  return { gh, asked };
}
const run = (id, conclusion) => ({ id, status: 'completed', conclusion });

test('journeyFailures names the step, the line the fix changed, and what Playwright said there', () => {
  const [f, ...rest] = journeyFailures(report('8802-3ec80e0'));
  assert.equal(rest.length, 0);
  assert.match(f.title, /^J-portfolio-01 #5 cancels the order/);
  assert.equal(`${f.file}:${f.line}`, 'apps/customer/tests/real-app/J-portfolio-01-venue.pw.mjs:558');
  assert.equal(f.source, `await expect(after.row.locator('[data-cell="locked"]')).toHaveText(/^0\\b/);`);
  assert.match(
    f.said,
    /^expect\(locator\)\.toHaveText\(expected\) failed; Expected pattern: \/\^0\\b\/; Received string: "0In orders 0Collateral 0Stake 0"/,
  );
  check(!f.said.includes(String.fromCharCode(27)), 'no terminal colour codes');
  assert.equal(journeyFailures(null), null, 'no report is named, never passed as no failures');
});

test('journeyFailures names the action a timed-out step was waiting on', () => {
  const f = journeyFailures(report('8804-074169d')).find((x) => x.title.startsWith('J-p2p-21 #2'));
  assert.equal(`${f.file}:${f.line}`, 'apps/customer/tests/real-app/J-p2p-21.pw.mjs:126');
  assert.match(f.said, /^timed out waiting on: /);
});

test("collectJourneys reads the hand-run's report when the PR run kept none, and compares the previous red head", () => {
  const { gh, asked } = fakeGh({
    commits: [GREEN_HEAD, 'b'.repeat(40), PREV, 'c'.repeat(40), HEAD],
    runs: {
      [HEAD]: [run(1, 'cancelled'), run(2, 'failure')],
      [PREV]: [run(3, 'failure')],
      ['b'.repeat(40)]: [run(4, 'failure')],
      [GREEN_HEAD]: [run(5, 'success')],
    },
    reports: { 2: '8802-3ec80e0', 3: '8802-ad61e99' },
  });
  const j = collectJourneys(gh, 'o/r', '8802', HEAD, '1');
  assert.equal(j.failures.length, 1);
  assert.equal(j.prev.sha, PREV, 'the nearest earlier head with a finished journeys run; c… had none');
  assert.equal(j.green, GREEN_HEAD);
  check(!asked.some((a) => a.includes('download 5')), 'a green head needs no report');
  const lines = journeyLines(j);
  assert.match(
    lines.find((l) => l.includes('compared:')),
    /failed on ad61e9949e12 too, at apps\/customer\/tests\/real-app\/venue\.mjs:148/,
  );
  check(!lines.some((l) => l.includes('hypothesis')), 'a compared step is not a hypothesis');
  assert.match(
    lines.find((l) => l.startsWith('PREMISE')),
    /previous head ad61e9949e12 too \(1 of these steps\).*test it before the next push/,
  );
  assert.equal(last(lines), `LAST GREEN  ${JOURNEYS} passed on this PR at 999999999999`);
});

test('journeyLines: a first red is a hypothesis with no premise line; a run with no report says so', () => {
  const lines = journeyLines({
    failures: journeyFailures(report('8802-3ec80e0')),
    prev: { sha: PREV, conclusion: 'success', failures: [] },
    green: PREV,
    read: 1,
  });
  check(
    lines.some((l) => l.includes('hypothesis: where it stopped')),
    'marked hypothesis',
  );
  check(!lines.some((l) => l.startsWith('PREMISE')), 'no premise after a green head');
  assert.match(journeyLines({ failures: null })[0], /kept no journeys report/);
});

test('summarize prints the journey lines under the red journeys check, within the promised size', () => {
  // #8804's four failed steps and #8802's one: five, one past the four printed.
  const failures = [...journeyFailures(report('8804-074169d')), ...journeyFailures(report('8802-3ec80e0'))];
  const j = { failures, prev: { sha: PREV, conclusion: 'failure', failures: [] }, green: null, read: 10 };
  const out = summarize({
    ...base,
    checks: [ok(1, 'Format'), red(7, JOURNEYS)],
    annotations: { 7: [fail('Process completed with exit code 1.')] },
    failedSteps: { 7: ['Verdict'] },
    journeys: { 7: j },
  });
  const at = out.findIndex((l) => l.startsWith(`RED      ${JOURNEYS}`));
  assert.match(out[at + 2], /^STEP     J-p2p-21 #2/);
  assert.equal(out.filter((l) => l.startsWith('STEP')).length, 4, 'at most four steps');
  check(out.includes('         ... 1 more steps failed'), 'the rest counted');
  check(
    out.every((l) => l.length <= 200),
    'every line within WIDTH',
  );
  const size = out.join('\n').length;
  check(size < 3000, `the whole answer stays a few thousand characters, not the 30-40K a log read cost (${size})`);
  assert.match(last(out), /^RED: /);
});

// ---- project-state#4141: a journey red the seal counts as main's is named so, from the seal's own verdict ----
// On 27-28 Nov main's recording break was in 18 of 22 red journeys runs on open PRs; why-red said "fix what the lines
// above name" over each, and builders debugged reds that were not theirs. The seal leaves one notice per red it passes
// over as main's (journey-seal.mjs mainsNotices); why-red reads that notice, never a second definition of main's.
const MAIN_HEAD = 'e'.repeat(40);
const mainsLatest = {
  run: { id: 60, head_sha: MAIN_HEAD },
  red: new Map([
    ['J-wallet-05#3', 'failing, not in the baseline'],
    ['J-bank-13#1', 'failing, not in the baseline'],
  ]),
  problems: [],
};
const mainsIssues = ['J-wallet-05', 'J-bank-13'].map((j, i) => ({
  number: 9 + i,
  state: 'open',
  title: `Journey broken on main: ${j}`,
  labels: [{ name: 'regression' }],
}));
const wallet = { step: 'J-wallet-05#3', why: 'failing, not in the baseline', money: false };
const bankMoney = { step: 'J-bank-13#1', why: 'failing, not in the baseline', money: true };
// What the seal job prints, as GitHub keeps it: `::notice title=<t>::<m>` becomes a notice annotation on the seal's check.
const asAnnotations = (printed) =>
  printed.map((l) => {
    const m = /^::notice title=(.*?)::(.*)$/.exec(l);
    const un = (s) => s.replace(/%0A/g, '\n').replace(/%0D/g, '\r').replace(/%3A/g, ':').replace(/%2C/g, ',').replace(/%25/g, '%');
    return { annotation_level: 'notice', path: '.github', title: un(m[1]), message: un(m[2]) };
  });
const sealNotices = ({ blocking, touches }) => {
  const own = mainsOwn({ blocking, latest: mainsLatest, issues: mainsIssues, touches });
  return asAnnotations(mainsNotices(inheritedLines({ notes: [], passed: own.passed }).map((l) => `touched journeys: ${l}`)));
};
const untouched = { journeys: new Set(), paths: new Set(['tooling/factory/x.mjs']), shared: false };
const failed = (step) => {
  const [j, n] = step.split('#');
  return { title: `${j} #${n} does the thing`, file: `apps/customer/tests/real-app/${j}.pw.mjs`, line: 10, source: 'x', said: 'y' };
};
const mainsRun = ({ notices, steps, pull = { draft: false, armed: true } }) =>
  summarize({
    ...base,
    checks: [ok(1, SEAL), red(7, JOURNEYS)],
    annotations: { 1: notices, 7: [fail('Process completed with exit code 1.')] },
    failedSteps: { 7: ['Verdict'] },
    journeys: { 7: { failures: steps.map(failed), prev: null, green: null, read: 0 } },
    pull,
  });

test("project-state#4141 planted: a step the seal's rule counts as main's prints MAIN'S, and an armed PR needs nothing", () => {
  const notices = sealNotices({ blocking: [wallet], touches: untouched });
  assert.equal(notices.length, 1, "the seal leaves one notice for the one red it passes over as main's");
  const out = mainsRun({ notices, steps: ['J-wallet-05#3'] });
  const line = out.find((l) => l.startsWith("MAIN'S   "));
  assert.match(line, /^MAIN'S   J-wallet-05#3: red on main too \(#9\), not yours: don't fix it here; /);
  assert.match(line, /fresh head once main loses it/);
  assert.match(last(out), /^MAIN'S: /, 'every red step is main\'s: the verdict says so, not "fix what the lines above name"');
  check(!out.some((l) => l.startsWith('RED: ')));
  check(
    out.every((l) => l.length <= 200),
    'every line within WIDTH',
  );
});

test("project-state#4141 planted: a draft or unarmed PR is told to merge main after main's fix lands", () => {
  const notices = sealNotices({ blocking: [wallet], touches: untouched });
  for (const pull of [
    { draft: true, armed: true },
    { draft: false, armed: false },
  ]) {
    const line = mainsRun({ notices, steps: ['J-wallet-05#3'], pull }).find((l) => l.startsWith("MAIN'S   "));
    assert.match(line, /not yours: don't fix it here; merge main after its fix lands$/, JSON.stringify(pull));
  }
});

test("project-state#4141 planted: a step the PR touches, or a money step, never prints MAIN'S", () => {
  const touched = { journeys: new Set(['J-wallet-05']), paths: new Set(['services/svc-wallet/src/x.ts']), shared: false };
  const tests = { journeys: new Set(), paths: new Set(['apps/customer/tests/real-app/J-x-01.pw.mjs']), shared: false };
  for (const [why, blocking, touches] of [
    ['the PR touches its journey', [wallet], touched],
    ['the PR touches a test file', [wallet], tests],
    ['a money step', [bankMoney], untouched],
  ]) {
    const notices = sealNotices({ blocking, touches });
    assert.equal(notices.length, 0, `${why}: the seal leaves no main's notice`);
    const out = mainsRun({ notices, steps: blocking.map((x) => x.step) });
    check(!out.some((l) => l.startsWith("MAIN'S")), `${why}: no MAIN'S line`);
    assert.match(last(out), /^RED: /, why);
  }
  // One main's step beside one of the PR's own: the main's one is named, the verdict stays RED.
  const mixed = mainsRun({
    notices: sealNotices({ blocking: [wallet, bankMoney], touches: untouched }),
    steps: ['J-wallet-05#3', 'J-bank-13#1'],
  });
  assert.equal(mixed.filter((l) => l.startsWith("MAIN'S   ")).length, 1);
  assert.match(last(mixed), /^RED: /);
});

test("collect reads the seal job's own check run, not the seal App's copy of its verdict, across pages", () => {
  const job = { ...red(11, SEAL), app: { slug: 'github-actions' }, details_url: 'https://github.com/o/r/actions/runs/7/job/11' };
  const mirror = { ...red(12, SEAL), app: { slug: 'intafaced-merge-seal' }, started_at: '2099-01-01T00:00:00Z' };
  const pages = { 1: [mirror], 2: [job], 3: [] };
  const gh = (args) => {
    const path = args[1];
    const page = /check-runs\?per_page=100&page=(\d+)/.exec(path)?.[1];
    if (page) return { status: 0, stdout: JSON.stringify({ total_count: 2, check_runs: pages[page] }), stderr: '' };
    if (/\/status\?/.test(path)) return { status: 0, stdout: '{"statuses":[]}', stderr: '' };
    if (/check-runs\/11\/annotations/.test(path)) return { status: 0, stdout: JSON.stringify([fail('a step failed')]), stderr: '' };
    if (path.endsWith('/actions/runs/7')) return { status: 0, stdout: '{"id":7}', stderr: '' };
    // Its one annotation names no file and line, so the job's own log is read for its lines.
    if (args.join(' ') === 'api --allow-escape-sequences repos/o/r/actions/jobs/11/logs')
      return { status: 0, stdout: '##[group]Run x\n##[endgroup]\nboom\n##[error]Process completed with exit code 1.\n', stderr: '' };
    throw new Error(`unexpected gh call: ${args.join(' ')}`);
  };
  const c = collect(gh, 'o/r', sha);
  assert.deepEqual(
    c.checks.map((x) => x.id),
    [11],
  );
  assert.equal(c.appSeal.id, 12, "the App's newest seal is kept apart");
  assert.equal(c.annotations[11].length, 1);
});

test('a green head whose seal App check is not green says so, never GREEN', () => {
  const app = (over) => ({ id: 30, name: SEAL, status: 'completed', conclusion: 'success', details_url: 'https://x/runs/7', ...over });
  const checks = [ok(1, 'CI jobs'), ok(2, SEAL)];
  assert.equal(last(summarize({ ...base, checks, appSeal: app() })), 'GREEN: every check passed on this head.');
  assert.equal(last(summarize({ ...base, checks })), 'GREEN: every check passed on this head.', 'no App check yet: as before');
  for (const [over, said] of [
    [{ conclusion: 'failure' }, 'failure'],
    [{ status: 'in_progress', conclusion: null }, 'in_progress'],
  ]) {
    const line = last(summarize({ ...base, checks, appSeal: app(over) }));
    assert.match(line, /^APP SEAL: /);
    assert.match(line, new RegExp(`is ${said};`));
  }
});

// A job log as GitHub serves it: a timestamp on each line, the step's command echoed in a group, colour codes.
const stamp = (lines) => lines.map((l) => `2026-12-06T02:20:51.0000000Z ${l}`).join('\n');
const ESC = String.fromCharCode(27);

test('logLines: a unittest failure inside a grouped runner names the test, the traceback line and the assertion', () => {
  const log = stamp([
    '##[group]Run bash machine/test-all.sh',
    'bash machine/test-all.sh',
    '##[endgroup]',
    '##[group]machine/a-test.py',
    'ok   a refused move sends no run',
    'PASS  start: an expiring token is refused before anything changes',
    ...Array.from({ length: 40 }, (_, i) => `held: line ${i}`),
    '======================================================================',
    'FAIL: test_one_line (__main__.Night.test_one_line)',
    'Traceback (most recent call last):',
    '  File "/home/runner/work/x/x/machine/a-test.py", line 1921, in test_one_line',
    'AssertionError: 3 != 1 : two lines too many',
    'FAILED (failures=1)',
    '##[endgroup]',
    'FAIL machine/a-test.py (2 s, exit 1)',
    'PASS machine/b-test.py (1 s)',
    '93 of 94 tests passed',
    '##[error]machine/a-test.py failed',
    '##[error]Process completed with exit code 1.',
    '##[group]Run actions/upload-artifact@v4',
  ]);
  const got = logLines(log);
  for (const want of [
    'FAIL: test_one_line',
    'File "/home/runner/work/x/x/machine/a-test.py", line 1921',
    'AssertionError: 3 != 1',
    '93 of 94 tests passed',
  ])
    check(
      got.some((l) => l.includes(want)),
      `names ${want}: ${JSON.stringify(got)}`,
    );
  check(!got.some((l) => /^(ok|PASS) /.test(l)), 'a passing test whose title says "refused" is not a failing line');
  check(!got.some((l) => l.includes('bash machine/test-all.sh')), "the step's own command echo is not its output");
  check(got.length <= 8, 'at most eight lines');
});

test('logLines: a step whose output only says the result names it, repeated lines once, colour codes off', () => {
  const log = stamp([
    '##[group]Run set -euo pipefail',
    'echo "fail*) exit 1"',
    '##[endgroup]',
    ...Array(10).fill('run 47723940725 on this head is still running: waiting for its result'),
    `${ESC}[31mthe tree is unchanged: the tests failed on this head in run 47723940725${ESC}[0m`,
    '##[error]Process completed with exit code 1.',
  ]);
  assert.deepEqual(logLines(log), [
    'run 47723940725 on this head is still running: waiting for its result',
    'the tree is unchanged: the tests failed on this head in run 47723940725',
  ]);
  assert.deepEqual(logLines(stamp(['all good'])), [], 'a log with no failed step has no lines');
});

test("logLines: the journeys verdict's red step is named, not its empty sections", () => {
  const log = stamp([
    '##[group]Run node tooling/ci/journey-verdict.mjs --report r.json',
    '##[endgroup]',
    "### Verdict on this run's own report, against the proven list",
    'Failing steps, and proven steps missing: 1; red: **1**.',
    '- J-cex-spot-01#1 (money): proven on main, failing in this run; failing, not in the baseline',
    '### Tests with no step title that failed or were skipped in this run: 0',
    'None.',
    '### Steps that passed only on their retry: 0',
    'None.',
    '##[error]Process completed with exit code 1.',
  ]);
  const got = logLines(log);
  check(
    got.some((l) => l.startsWith('- J-cex-spot-01#1 (money)')),
    JSON.stringify(got),
  );
  check(!got.some((l) => l.endsWith(': 0')), 'a section that counts none is not a failing line');
});

test('summarize prints the log lines under a red job, with or without annotations', () => {
  const lines = summarize({
    ...base,
    checks: [red(5, 'light-check'), red(6, 'hooks')],
    failedSteps: { 5: ['Same head'] },
    annotations: { 6: [fail('machine/a-test.py failed')] },
    logs: { 5: ['the tests failed on this head in run 1'], 6: ['AssertionError: 3 != 1'] },
  });
  check(lines.includes('         no error lines; failed step: Same head (job 5), its log says:'), lines.join('\n'));
  check(lines.includes('           the tests failed on this head in run 1'), 'the step line');
  check(
    lines.includes('         its log says (job 6):') && lines.includes('           AssertionError: 3 != 1'),
    'under its annotation too',
  );
  check(!lines.some((l) => l.includes('search the log')), 'never sends the builder to the raw log');
});

test('summarize: a repository with no merge seal is GREEN once its checks are', () => {
  const checks = [ok(1, 'hooks'), ok(2, 'rules')];
  assert.equal(last(summarize({ ...base, checks, sealed: false })), 'GREEN: every check passed on this head.');
  assert.match(last(summarize({ ...base, checks })), /^RUNNING: the "CI merge seal"/, 'intafaced still waits for its seal');
});

test('a spent budget part-way: the lines read before it are printed, then the reset, and nothing is retried', () => {
  // GitHub's words for the spent primary budget, through the real gate-gh.mjs refusal.
  const calls = [];
  const spawn = (bin, args) => {
    calls.push(args.join(' '));
    const path = args.find((a) => a.startsWith('repos/') || a === 'rate_limit');
    const json = (v) => ({ status: 0, stdout: JSON.stringify(v), stderr: '' });
    if (path === 'rate_limit') return json({ resources: { core: { reset: Date.UTC(2026, 11, 7, 3, 20) / 1000 } } });
    if (/check-runs\?/.test(path)) return json({ total_count: 2, check_runs: [red(21, 'Tests'), red(22, 'Doctrine gates')] });
    if (/\/status\?/.test(path)) return json({ statuses: [] });
    if (/check-runs\/21\/annotations/.test(path))
      return json([fail('AssertionError: expected 2 to be 3', { path: 'packages/x/a.test.ts', start_line: 12 })]);
    return { status: 1, stdout: '', stderr: 'gh: API rate limit exceeded for installation ID 1. (HTTP 403)' };
  };
  const lines = summarize(collect(makeGh({ spawn }), 'o/r', sha));
  check(
    lines.includes('         packages/x/a.test.ts:12 AssertionError: expected 2 to be 3'),
    `names the failing line read: ${lines.join('\n')}`,
  );
  assert.match(last(lines), /^REFUSED  GitHub's hourly API budget is spent until 03:20 UTC, so this read stopped part-way/);
  assert.equal(calls.filter((c) => c.includes('check-runs/22/annotations')).length, 1, 'the refused read is never retried');
  // Refused on the first read: one line, no made-up counts.
  const first = summarize(
    collect(makeGh({ spawn: (b, a) => (a.includes('rate_limit') ? spawn(b, a) : spawn(b, ['api', 'repos/none'])) }), 'o/r', '6064'),
  );
  assert.equal(first.length, 1);
  assert.match(first[0], /^REFUSED  .* until 03:20 UTC/);
});

test('originRepo reads the checkout it runs in', () => {
  check(/^[\w.-]+\/[\w.-]+$/.test(originRepo(fileURLToPath(new URL('.', import.meta.url))) ?? 'o/r'), 'owner/name or null');
  assert.equal(originRepo('/'), null, 'no checkout: null');
});

test("summarize lists the journeys verdict's red step first, ahead of the report's other failures", () => {
  const step = (title) => ({ title, file: 'apps/customer/tests/real-app/x.pw.mjs', line: 1, source: 'x', said: 'Timeout' });
  const failures = [1, 2, 3, 4, 5].map((n) => step(`J-a-01 #${n} unbuilt`)).concat(step('J-b-01 #8 money step'));
  const lines = summarize({
    ...base,
    checks: [red(7, JOURNEYS)],
    failedSteps: { 7: ['Verdict'] },
    journeys: { 7: { failures } },
    logs: { 7: ['Failing steps, and proven steps missing: 6; red: **1**.', '- J-b-01#8 (money): proven on main, failing in this run'] },
  });
  assert.equal(
    lines.find((l) => l.startsWith('STEP')),
    'STEP     J-b-01 #8 money step',
  );
});
