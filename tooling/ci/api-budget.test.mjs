// Tests for api-budget.mjs: GitHub's spent hourly budget told apart from every other refusal, replayed on the real
// refusals of 13 Nov 2026 (run 43358106834, seal run 43358114181).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BUDGET_TITLE, budgetLine, httpMessage, isBudgetResponse, isBudgetText, titleFor } from './api-budget.mjs';
import { summarize } from './why-red.mjs';
import { readFileSync } from 'node:fs';

const answer = (status, headers = {}) => ({ status, ok: false, headers: new Headers(headers) });
// The words `gh` printed in run 43358106834 at 03:18:58 UTC on 13 Nov (request id left out).
const GH_REFUSAL =
  'gh: API rate limit exceeded for installation. If you reach out to GitHub Support for help, please include the request ID and timestamp 2026-11-13 03:18:58 UTC. (HTTP 403)';

test('a 403 or 429 with no calls remaining is the spent budget; every other refusal is not', () => {
  assert.equal(isBudgetResponse(answer(403, { 'x-ratelimit-remaining': '0' })), true);
  assert.equal(isBudgetResponse(answer(429, { 'x-ratelimit-remaining': '0' })), true);
  assert.equal(isBudgetResponse(answer(403, { 'x-ratelimit-remaining': '4120' })), false, 'a permission 403 keeps calls');
  assert.equal(isBudgetResponse(answer(403)), false, 'no header, no claim');
  assert.equal(
    isBudgetResponse(answer(403, { 'x-ratelimit-remaining': '0', 'retry-after': '90' })),
    false,
    'a secondary limit names its own wait',
  );
  assert.equal(isBudgetResponse(answer(404, { 'x-ratelimit-remaining': '0' })), false);
  assert.equal(isBudgetText(GH_REFUSAL), true);
  assert.equal(isBudgetText('You have exceeded a secondary rate limit'), false);
  assert.equal(isBudgetText('HTTP 403: Resource not accessible by integration'), false);
});

test('the seal says judge down with the reset, replayed on run 43358114181', () => {
  // The seal's read of #8203 at 03:18 UTC: 403, nothing remaining, the budget back at 03:20:08 UTC.
  const res = answer(403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Date.parse('2026-11-13T03:20:08Z') / 1000) });
  const m = httpMessage('/repos/INTAFACED/intafaced/pulls/8203', res);
  assert.match(
    m,
    /^GET \/repos\/INTAFACED\/intafaced\/pulls\/8203: HTTP 403; judge down: GitHub's hourly API budget is spent until 03:20 UTC/,
  );
  assert.equal(titleFor(m, 'Named journey steps unreadable'), BUDGET_TITLE);
  // A planted fault: the same 403 with calls left (a missing permission) keeps the old words and title.
  const perm = httpMessage('/repos/INTAFACED/intafaced/pulls/8203', answer(403, { 'x-ratelimit-remaining': '4120' }));
  assert.equal(perm, 'GET /repos/INTAFACED/intafaced/pulls/8203: HTTP 403');
  assert.equal(titleFor(perm, 'Named journey steps unreadable'), 'Named journey steps unreadable');
});

test('why-red reads a spent-budget annotation as JUDGE DOWN, replayed on the words of run 43358106834', () => {
  // The annotation a gate script prints when gh refuses for the spent budget (the Gate-file guard printed it, until it was
  // removed on 15 Nov 2026; the seal's scripts print the same title).
  const read = (message) =>
    summarize({
      sha: 'e'.repeat(40),
      checks: [{ id: 1, name: 'CI merge seal', status: 'completed', conclusion: 'failure' }],
      annotations: { 1: [{ annotation_level: 'failure', title: titleFor(message, 'Review sign-off unreadable'), message }] },
      failedSteps: {},
      statuses: [],
      runs: {},
    }).at(-1);
  assert.equal(isBudgetText(GH_REFUSAL), true);
  assert.match(read(`${GH_REFUSAL}; ${budgetLine()}`), /^JUDGE DOWN:/);
  // The annotation's form, as the guard's end-to-end replay pinned it: the budget's own title, and the mark in its message.
  assert.equal(titleFor(`${GH_REFUSAL}; ${budgetLine()}`, 'Review sign-off unreadable'), BUDGET_TITLE);
  assert.equal(titleFor('HTTP 403: Resource not accessible by integration', 'Review sign-off unreadable'), 'Review sign-off unreadable');
  // A planted fault: a permission refusal carries no budget words and stays a red of its own.
  assert.doesNotMatch(read('HTTP 403: Resource not accessible by integration'), /^JUDGE DOWN:/);
});

// The wait (22 Nov 2026): run 44981346475's third attempt (#9601) read FACTORY at 04:15 UTC, the budget spent until 04:22.
// A merge seal's job (API_BUDGET_WAIT_MIN 15) waits for that reset and asks once more; more than an hour off (never GitHub's
// hourly reset), or still spent after the wait, it fails closed with the same words.
const RESET_0422 = Date.parse('2026-11-22T04:22:00Z') / 1000;
const AT_0415 = Date.parse('2026-11-22T04:15:15Z');

test('a reset at most API_BUDGET_WAIT_MIN away is waited for; a further one, or none allowed, is not', async () => {
  const { resetWait, RESET_SLACK_MS } = await import('./api-budget.mjs');
  assert.equal(resetWait(RESET_0422, { now: AT_0415, maxMin: 15 }), Date.parse('2026-11-22T04:22:00Z') - AT_0415 + RESET_SLACK_MS);
  assert.equal(resetWait(RESET_0422, { now: Date.parse('2026-11-22T03:20:59Z'), maxMin: 15 }), null, '61 min 1 s away: no wait');
  assert.equal(
    resetWait(RESET_0422, { now: Date.parse('2026-11-22T03:21:00Z'), maxMin: 15 }),
    61 * 60_000 + RESET_SLACK_MS,
    'any hourly reset, whatever an old file set',
  );
  assert.equal(resetWait(RESET_0422, { now: AT_0415, maxMin: NaN }), null, 'a step that sets no wait never waits');
  assert.equal(resetWait(undefined, { now: AT_0415, maxMin: 15 }), null, 'no reset named, no wait');
  assert.equal(
    resetWait(RESET_0422, { now: Date.parse('2026-11-22T04:23:00Z'), maxMin: 15 }),
    RESET_SLACK_MS,
    'a past reset asks again at once',
  );
});

const spent = (reset) =>
  new Response('{"message":"API rate limit exceeded for installation"}', {
    status: 403,
    headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) },
  });

test('githubFetch waits for a reset 7 minutes away and asks once more, replayed on run 44981346475', async () => {
  const { githubFetch } = await import('./github-fetch.mjs');
  const real = globalThis.fetch;
  const env = { ...process.env };
  const answers = [spent(RESET_0422), new Response('{"ok":true}', { status: 200 })];
  const asked = [];
  const slept = [];
  globalThis.fetch = async (url) => (asked.push(String(url)), answers.shift());
  process.env.GH_TOKEN = 'test-token-not-real';
  process.env.API_BUDGET_WAIT_MIN = '15';
  try {
    const res = await githubFetch(
      'https://api.github.com/repos/o/r/contents/FACTORY?ref=factory-switch',
      {},
      {
        sleep: async (ms) => slept.push(ms),
        now: () => AT_0415,
      },
    );
    assert.equal(res.status, 200);
    assert.equal(asked.length, 2, 'asked once more after the wait');
    assert.equal(slept.length, 1);
    assert.ok(slept[0] > 6 * 60_000 && slept[0] < 7 * 60_000, `waited ${slept[0]} ms`);
    // Still spent after the wait: the second answer stands, so the caller fails closed with the budget's words.
    answers.push(spent(RESET_0422), spent(RESET_0422));
    const still = await githubFetch('https://api.github.com/repos/o/r/pulls/9601', {}, { sleep: async () => {}, now: () => AT_0415 });
    assert.equal(still.status, 403);
    assert.match(httpMessage('/repos/o/r/pulls/9601', still), /judge down: GitHub's hourly API budget is spent until 04:22 UTC/);
    assert.equal(asked.length, 4, 'once more, never a loop');
    // A reset 62 minutes away, never GitHub's hourly one: no wait, the 403 at once (a planted fault for the bound).
    answers.push(spent(RESET_0422));
    const far = await githubFetch(
      'https://api.github.com/repos/o/r/pulls/9601',
      {},
      {
        sleep: async () => assert.fail('no wait past an hour'),
        now: () => Date.parse('2026-11-22T03:20:00Z'),
      },
    );
    assert.equal(far.status, 403);
    assert.equal(asked.length, 5);
  } finally {
    globalThis.fetch = real;
    process.env = env;
  }
});

test('a gh read in the seal (journey-verdict.mjs) waits for a near reset once, and a refusal that is not the budget never waits', async () => {
  const { budgetRetry } = await import('./journey-verdict.mjs');
  const refusal = (stderr) => Object.assign(new Error('Command failed: gh api'), { stderr });
  const waited = [];
  let calls = 0;
  const near = () => ({ ms: 400_000, reset: RESET_0422 });
  const got = budgetRetry(
    () => {
      if (++calls === 1) throw refusal(GH_REFUSAL);
      return 'read';
    },
    { wait: (ms) => waited.push(ms), waitFor: (s) => (isBudgetText(s) ? near() : null), log: () => {} },
  );
  assert.equal(got, 'read');
  assert.deepEqual(waited, [400_000]);
  // Still spent after the wait: the second error stands.
  calls = 0;
  assert.throws(
    () =>
      budgetRetry(
        () => {
          calls++;
          throw refusal(GH_REFUSAL);
        },
        { wait: () => {}, waitFor: near, log: () => {} },
      ),
    /Command failed/,
  );
  assert.equal(calls, 2);
  // A permission refusal is not the budget: thrown at once, no wait (the real ghResetWait reads its words).
  calls = 0;
  assert.throws(
    () =>
      budgetRetry(
        () => {
          calls++;
          throw refusal('HTTP 403: Resource not accessible by integration');
        },
        { wait: () => assert.fail('no wait'), log: () => {} },
      ),
    /Command failed/,
  );
  assert.equal(calls, 1);
});

const waitOf = (job) => Number(/API_BUDGET_WAIT_MIN: (\d+)/.exec(job)?.[1]);
const limitOf = (job) => Number(/\n    timeout-minutes: (\d+)/.exec(job)?.[1]);

test('the merge seal job allows the wait, and its time limit holds it', () => {
  const yml = readFileSync(new URL('../../.github/workflows/merge-seal.yml', import.meta.url), 'utf8');
  const seal = yml.slice(yml.indexOf('\n  seal:'));
  assert.ok(waitOf(seal) >= 60, 'any reset is at most an hour away');
  assert.ok(limitOf(seal) >= 60 + 20 + waitOf(seal), 'the inputs, the review and one wait');
  // The job before it waits only on a push or an open of a head never sealed (below); an edit's never.
  assert.ok(Number.isNaN(waitOf(yml.slice(yml.indexOf('\n  now:'), yml.indexOf('\n  seal:')))));
});

// project-state#4332: at 00:28 UTC on 5 Dec 42 of the 45 seals waiting got there because this job failed on a spent budget,
// which runs the seal at once; each then polled its inputs for up to an hour and spent the next hour's budget. On a push or
// an open of a head the App's seal never stood on (seal-app-check.mjs --prior) it waits for the reset and decides then. An
// edit, a reopen or an arming still fails at once: an earlier App verdict on the head would stand while it waited.
test('#4332: the seal-now step waits for a reset on a push or an open alone, inside its time limit', async () => {
  const yml = readFileSync(new URL('../../.github/workflows/merge-seal.yml', import.meta.url), 'utf8');
  const now = yml.slice(yml.indexOf('\n  now:'), yml.indexOf('\n  seal:'));
  const env = /\n {10}API_BUDGET_WAIT_MIN: \$\{\{ (.+) \}\}\n {8}run: node tooling\/ci\/journey-seal\.mjs --seal-now\n/.exec(now)?.[1];
  assert.equal(env, "steps.prior.outputs.prior == 'false' && '61' || ''");
  // `prior` is read on a push or an open alone (seal-app-check.test.mjs), and every action the workflow runs on is one of
  // those or one that never waits.
  assert.match(now, /\n {8}if: github\.event\.action == 'opened' \|\| github\.event\.action == 'synchronize'\n/);
  assert.deepEqual(
    /types: \[([^\]]+)\]/
      .exec(yml)[1]
      .split(',')
      .map((t) => t.trim()),
    ['opened', 'synchronize', 'reopened', 'edited', 'auto_merge_enabled'],
  );
  assert.ok(limitOf(now) >= 61 + 5, 'one wait and the decision');
  // What each value does in the step's reads: empty (an edit) never waits; 61 waits for a reset 57 minutes away.
  const { resetWait } = await import('./api-budget.mjs');
  const env0 = process.env.API_BUDGET_WAIT_MIN;
  try {
    const reset = Date.parse('2026-12-05T00:42:00Z') / 1000;
    const at = Date.parse('2026-12-04T23:45:00Z');
    process.env.API_BUDGET_WAIT_MIN = '';
    assert.equal(resetWait(reset, { now: at }), null);
    process.env.API_BUDGET_WAIT_MIN = '61';
    assert.equal(resetWait(reset, { now: at }), 57 * 60_000 + 5_000);
  } finally {
    if (env0 === undefined) delete process.env.API_BUDGET_WAIT_MIN;
    else process.env.API_BUDGET_WAIT_MIN = env0;
  }
});

// Main runs 18408 and 18441 (4 and 5 Dec 2026): the verdict met a spent budget, failed at once, and wrote an incomplete
// set-aside list, so project-state's count read no step proven. Its step waits for the reset, inside the job's limit.
test("the journeys verdict's step waits for any reset, inside its job's time limit", () => {
  const yml = readFileSync(new URL('../../.github/workflows/real-app-journeys.yml', import.meta.url), 'utf8');
  const job = yml.slice(yml.indexOf('\n  scoreboard:'));
  const start = job.indexOf('- name: Verdict against the list of steps not built yet');
  const step = job.slice(start, job.indexOf('- name:', start + 1));
  assert.ok(waitOf(step) >= 60, 'any reset is at most an hour away');
  assert.ok(limitOf(job) >= waitOf(step) + 20 + 10, "the shard download's 20 minutes, the other steps and one wait");
});

test('every Start the seal, and CI jobs, waits for any reset, inside its time limit', () => {
  const ciJobs = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8')
    .split('\n  merge-seal:\n')[1]
    .split('\n  seal-start:\n')[0];
  assert.ok(waitOf(ciJobs) >= 60 && limitOf(`\n${ciJobs}`) >= 20 + waitOf(ciJobs), 'CI jobs');
  for (const wf of ['ci', 'ci-review', 'real-app-journeys', 'customer-money-browser', 'model-check']) {
    const job = readFileSync(new URL(`../../.github/workflows/${wf}.yml`, import.meta.url), 'utf8').split('\n  seal-start:\n')[1];
    assert.ok(waitOf(job) >= 60 && limitOf(`\n${job}`) > waitOf(job), wf);
  }
});

// #13213: #13122's seal (run 47313268524) failed on a reset 33 minutes away and was never judged again. Planted: one 40 away.
test('#13213: a seal that meets a budget spent for 40 more minutes is judged after the reset; its own red is asked once', async () => {
  const { readSwitch } = await import('./factory-switch.mjs');
  const { githubFetch } = await import('./github-fetch.mjs');
  const yml = readFileSync(new URL('../../.github/workflows/merge-seal.yml', import.meta.url), 'utf8');
  const real = globalThis.fetch;
  const env = { ...process.env };
  const at = Date.parse('2026-12-04T10:02:00Z');
  const slept = [];
  const answers = [spent(Date.parse('2026-12-04T10:42:00Z') / 1000), new Response('run\n')];
  let asked = 0;
  globalThis.fetch = async () => (asked++, answers.shift());
  process.env.GH_TOKEN = 'test-token-not-real';
  const opts = { sleep: async (ms) => slept.push(ms), now: () => at };
  const read = () => readSwitch({ repo: 'o/r', token: 't', fetchImpl: (url, init) => githubFetch(url, init, opts) });
  try {
    process.env.API_BUDGET_WAIT_MIN = String(waitOf(yml.slice(yml.indexOf('\n  seal:'))));
    assert.equal(await read(), 'run\n');
    assert.deepEqual([asked, slept], [2, [40 * 60_000 + 5_000]]);
    // A refusal that is not the budget is the answer: never waited for, never asked again.
    answers.push(new Response('{}', { status: 403 }));
    await assert.rejects(read(), /HTTP 403$/);
    assert.deepEqual([asked, slept.length], [3, 1]);
    // project-state #2548: a re-run of a seal run made before this file said 61 keeps its old 15 (run 47357735758, attempt 4,
    // 20:52 UTC, a reset at 21:42). It waits for the reset too, and asks once more.
    process.env.API_BUDGET_WAIT_MIN = '15';
    answers.push(spent(Date.parse('2026-12-04T10:42:00Z') / 1000), new Response('run\n'));
    assert.equal(await read(), 'run\n');
    assert.deepEqual([asked, slept], [5, [40 * 60_000 + 5_000, 40 * 60_000 + 5_000]]);
    // A step that sets no wait still never waits: its spent budget fails closed at once.
    process.env.API_BUDGET_WAIT_MIN = '';
    answers.push(spent(Date.parse('2026-12-04T10:42:00Z') / 1000));
    await assert.rejects(read(), /judge down/);
    assert.equal(slept.length, 2);
  } finally {
    globalThis.fetch = real;
    process.env = env;
  }
});

// intafaced #13395: the CI review's diff step failed on a spent budget ("GitHub 403 ... stopping, not retrying") while the
// seal steps waited it out (#13213), so its PR waited for a person's re-run.
test('#13395: the CI review reads wait for a reset once (afterReset); no wait allowed, or a refusal that is not the budget, never waits', async () => {
  const { afterReset } = await import('./api-budget.mjs');
  const env = { ...process.env };
  const ok = new Response('{}', { status: 200 });
  const slept = [];
  const said = [];
  const opts = { sleep: async (ms) => slept.push(ms), now: () => AT_0415, log: (l) => said.push(l) };
  try {
    process.env.API_BUDGET_WAIT_MIN = '61';
    let again = 0;
    const res = await afterReset(spent(RESET_0422), async () => (again++, ok), opts);
    assert.equal(res, ok);
    assert.equal(again, 1, 'asked once more');
    assert.ok(slept[0] > 6 * 60_000 && slept[0] < 7 * 60_000);
    assert.match(said[0], /judge down: GitHub's hourly API budget is spent until 04:22 UTC: waiting \d+s for the reset/);
    // Still spent: that answer stands, so the read stops with the budget's words.
    const still = spent(RESET_0422);
    assert.equal(await afterReset(spent(RESET_0422), async () => still, opts), still);
    // A 403 that is not the budget, and a 200, are returned at once.
    const denied = new Response('{}', { status: 403, headers: { 'x-ratelimit-remaining': '4000' } });
    assert.equal(await afterReset(denied, async () => assert.fail('no second ask'), opts), denied);
    assert.equal(await afterReset(ok, async () => assert.fail('no second ask'), opts), ok);
    // A step that allows no wait (planted: the variable unset) fails as before.
    delete process.env.API_BUDGET_WAIT_MIN;
    const first = spent(RESET_0422);
    assert.equal(await afterReset(first, async () => assert.fail('no wait allowed'), opts), first);
    assert.equal(slept.length, 2);
  } finally {
    process.env = env;
  }
});

test('#13395: the CI review indexes its head across a spent budget: one wait, one more ask, the same index', async () => {
  const { indexHead } = await import('./ci-review.mjs');
  const { mkdtempSync, writeFileSync: write, readFileSync: read } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'ci-review-budget-'));
  const head = 'a'.repeat(40);
  const tree = 'b'.repeat(40);
  write(
    join(dir, 'event.json'),
    JSON.stringify({ pull_request: { number: 7, head: { sha: head, repo: { full_name: 'o/r' } }, base: { sha: 'c'.repeat(40) } } }),
  );
  const real = globalThis.fetch;
  const env = { ...process.env };
  const asked = [];
  // The first answer: the budget spent, its reset already past, so the wait is the slack alone.
  let first = true;
  globalThis.fetch = async (url) => {
    asked.push(String(url));
    if (first) return ((first = false), spent(Math.floor(Date.now() / 1000) - 1));
    const body = String(url).includes(`/git/commits/${head}`) ? { tree: { sha: tree } } : { artifacts: [] };
    return new Response(JSON.stringify(body), { status: 200 });
  };
  Object.assign(process.env, {
    GITHUB_REPOSITORY: 'o/r',
    GITHUB_EVENT_PATH: join(dir, 'event.json'),
    GITHUB_OUTPUT: join(dir, 'out'),
    GITHUB_RUN_ID: '99',
    GH_TOKEN: 't',
    API_BUDGET_WAIT_MIN: '61',
  });
  try {
    await indexHead(join(dir, 'index'));
    assert.equal(JSON.parse(read(join(dir, 'index', 'index.json'), 'utf8')).tree, tree);
    assert.equal(asked[0], asked[1], 'the spent read asked once more');
    // Planted: without the step's allowance it stops on the budget, as before.
    first = true;
    delete process.env.API_BUDGET_WAIT_MIN;
    await assert.rejects(indexHead(join(dir, 'index')), /GitHub 403 .*judge down: GitHub's hourly API budget is spent/);
  } finally {
    globalThis.fetch = real;
    process.env = env;
  }
});

test("#13395: the CI review's index and diff steps allow the wait, and the review job's time limit holds it", () => {
  const yml = readFileSync(new URL('../../.github/workflows/ci-review.yml', import.meta.url), 'utf8');
  const from = yml.indexOf('\n  review:\n');
  const next = yml.slice(from + 1).search(/\n  [\w-]+:\n/);
  const review = yml.slice(from, next < 0 ? undefined : from + 1 + next);
  const step = (name) =>
    review.slice(review.indexOf(`- name: ${name}`), review.indexOf('\n      - ', review.indexOf(`- name: ${name}`) + 3));
  for (const name of ["Index this head's tree", 'Read the diff']) assert.ok(waitOf(step(name)) >= 60, name);
  // A healthy run's 55 minutes (the look gate's 25 among them) and one wait.
  assert.ok(limitOf(review) >= 55 + waitOf(step('Read the diff')), 'the review job');
});
