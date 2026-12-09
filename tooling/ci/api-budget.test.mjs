// Tests for api-budget.mjs: GitHub's spent hourly budget told apart from every other refusal, replayed on the real
// refusals of 13 Nov 2026 (run 43358106834, seal run 43358114181).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';

// The wait (22 Nov 2026): run 44981346475's third attempt (#9601) read FACTORY at 04:15 UTC, the budget spent until 04:22.
// A merge seal's job (API_BUDGET_WAIT_MIN 15) waits for that reset and asks once more; more than an hour off (never GitHub's
// hourly reset), or still spent after the wait, it fails closed with the same words.
const RESET_0422 = Date.parse('2026-11-22T04:22:00Z') / 1000;
const AT_0415 = Date.parse('2026-11-22T04:15:15Z');

const spent = (reset) =>
  new Response('{"message":"API rate limit exceeded for installation"}', {
    status: 403,
    headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) },
  });

const waitOf = (job) => Number(/API_BUDGET_WAIT_MIN: (\d+)/.exec(job)?.[1]);
const limitOf = (job) => Number(/\n    timeout-minutes: (\d+)/.exec(job)?.[1]);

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
