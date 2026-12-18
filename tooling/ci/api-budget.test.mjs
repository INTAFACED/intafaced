import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { BUDGET_TITLE, WAIT_ENV, budgetLine, httpMessage, isBudgetResponse, isBudgetText, titleFor } from './api-budget.mjs';
import { summarize } from './why-red.mjs';
import { loadYaml } from './workflow-writes.mjs';

const answer = (status, headers = {}) => ({ status, ok: false, headers: new Headers(headers) });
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
  const res = answer(403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Date.parse('2026-11-13T03:20:08Z') / 1000) });
  const m = httpMessage('/repos/INTAFACED/intafaced/pulls/8203', res);
  assert.match(
    m,
    /^GET \/repos\/INTAFACED\/intafaced\/pulls\/8203: HTTP 403; judge down: GitHub's hourly API budget is spent until 03:20 UTC/,
  );
  assert.equal(titleFor(m, 'Named journey steps unreadable'), BUDGET_TITLE);
  const perm = httpMessage('/repos/INTAFACED/intafaced/pulls/8203', answer(403, { 'x-ratelimit-remaining': '4120' }));
  assert.equal(perm, 'GET /repos/INTAFACED/intafaced/pulls/8203: HTTP 403');
  assert.equal(titleFor(perm, 'Named journey steps unreadable'), 'Named journey steps unreadable');
});

test('why-red reads a spent-budget annotation as JUDGE DOWN, replayed on the words of run 43358106834', () => {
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
  assert.equal(titleFor(`${GH_REFUSAL}; ${budgetLine()}`, 'Review sign-off unreadable'), BUDGET_TITLE);
  assert.equal(titleFor('HTTP 403: Resource not accessible by integration', 'Review sign-off unreadable'), 'Review sign-off unreadable');
  assert.doesNotMatch(read('HTTP 403: Resource not accessible by integration'), /^JUDGE DOWN:/);
});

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
    answers.push(spent(RESET_0422), spent(RESET_0422));
    const still = await githubFetch('https://api.github.com/repos/o/r/pulls/9601', {}, { sleep: async () => {}, now: () => AT_0415 });
    assert.equal(still.status, 403);
    assert.match(httpMessage('/repos/o/r/pulls/9601', still), /judge down: GitHub's hourly API budget is spent until 04:22 UTC/);
    assert.equal(asked.length, 4, 'once more, never a loop');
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
  const { budgetRetry } = await import('./api-budget.mjs');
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
  const { runGh, isReadOnlyGhArgs, isTransientServerText } = await import('./api-budget.mjs');
  assert.equal(isReadOnlyGhArgs(['api', 'repos/o/r/actions/runs/1/jobs']), true);
  assert.equal(isReadOnlyGhArgs(['api', '-X', 'GET', 'repos/o/r/pulls/1']), true);
  assert.equal(isReadOnlyGhArgs(['api', '-X', 'POST', 'repos/o/r/issues/1/comments']), false);
  assert.equal(isReadOnlyGhArgs(['api', '-f', 'body=hi', 'repos/o/r/issues/1/comments']), false);
  assert.equal(isReadOnlyGhArgs(['api', 'graphql', '-f', 'query={}']), false);
  assert.equal(isReadOnlyGhArgs(['pr', 'merge', '1']), false);
  assert.equal(isTransientServerText('gh: Server Error (HTTP 502)\n'), true);
  assert.equal(isTransientServerText('gh: Not Found (HTTP 404)\n'), false);
  const transientWaits = [];
  let ghCalls = 0;
  const ok = runGh(['api', 'repos/o/r/actions/runs/1/attempts/1/jobs'], {
    exec: () => {
      if (++ghCalls <= 2) throw refusal('gh: Server Error (HTTP 502)\n');
      return '{"jobs":[]}';
    },
    transientWait: (ms) => transientWaits.push(ms),
    retry: { wait: () => assert.fail('not budget'), log: () => {} },
    log: () => {},
  });
  assert.equal(ok, '{"jobs":[]}');
  assert.equal(ghCalls, 3);
  assert.deepEqual(transientWaits, [1_000, 2_000]);
  ghCalls = 0;
  assert.throws(
    () =>
      runGh(['api', '-X', 'POST', 'repos/o/r/actions/runs/1/rerun'], {
        exec: () => {
          ghCalls++;
          throw refusal('gh: Server Error (HTTP 502)\n');
        },
        transientWait: () => assert.fail('never retry writes'),
        retry: { wait: () => assert.fail('not budget'), log: () => {} },
        log: () => {},
      }),
    /Command failed/,
  );
  assert.equal(ghCalls, 1);
  ghCalls = 0;
  assert.throws(
    () =>
      runGh(['api', 'repos/o/r/actions/runs/1/jobs'], {
        exec: () => {
          ghCalls++;
          throw refusal('gh: Not Found (HTTP 404)\n');
        },
        transientWait: () => assert.fail('never retry 404'),
        retry: { wait: () => assert.fail('not budget'), log: () => {} },
        log: () => {},
      }),
    /Command failed/,
  );
  assert.equal(ghCalls, 1);
});

const waitOf = (job) => Number(/API_BUDGET_WAIT_MIN: (\d+)/.exec(job)?.[1]);
const limitOf = (job) => Number(/\n    timeout-minutes: (\d+)/.exec(job)?.[1]);

test('the merge seal job allows the wait, and its time limit holds it', () => {
  const yml = readFileSync(new URL('../../.github/workflows/merge-seal.yml', import.meta.url), 'utf8');
  const seal = yml.slice(yml.indexOf('\n  seal:'));
  assert.ok(waitOf(seal) >= 60, 'any reset is at most an hour away');
  assert.ok(limitOf(seal) >= 60 + 20 + waitOf(seal), 'the inputs, the review and one wait');
  assert.ok(Number.isNaN(waitOf(yml.slice(yml.indexOf('\n  now:'), yml.indexOf('\n  seal:')))));
});

test('#4332: the seal-now step waits for a reset on a push or an open alone, inside its time limit', async () => {
  const yml = readFileSync(new URL('../../.github/workflows/merge-seal.yml', import.meta.url), 'utf8');
  const now = yml.slice(yml.indexOf('\n  now:'), yml.indexOf('\n  seal:'));
  const env = /\n {10}API_BUDGET_WAIT_MIN: \$\{\{ (.+) \}\}\n {8}run: node tooling\/ci\/journey-seal\.mjs --seal-now\n/.exec(now)?.[1];
  assert.equal(env, "steps.prior.outputs.prior == 'false' && '61' || ''");
  assert.match(now, /\n {8}if: github\.event\.action == 'opened' \|\| github\.event\.action == 'synchronize'\n/);
  assert.deepEqual(
    /types: \[([^\]]+)\]/
      .exec(yml)[1]
      .split(',')
      .map((t) => t.trim()),
    ['opened', 'synchronize', 'reopened', 'ready_for_review', 'edited', 'auto_merge_enabled'],
  );
  assert.ok(limitOf(now) >= 61 + 5, 'one wait and the decision');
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
    answers.push(new Response('{}', { status: 403 }));
    await assert.rejects(read(), /HTTP 403$/);
    assert.deepEqual([asked, slept.length], [3, 1]);
    process.env.API_BUDGET_WAIT_MIN = '15';
    answers.push(spent(Date.parse('2026-12-04T10:42:00Z') / 1000), new Response('run\n'));
    assert.equal(await read(), 'run\n');
    assert.deepEqual([asked, slept], [5, [40 * 60_000 + 5_000, 40 * 60_000 + 5_000]]);
    process.env.API_BUDGET_WAIT_MIN = '';
    answers.push(spent(Date.parse('2026-12-04T10:42:00Z') / 1000));
    await assert.rejects(read(), /judge down/);
    assert.equal(slept.length, 2);
  } finally {
    globalThis.fetch = real;
    process.env = env;
  }
});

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
    const still = spent(RESET_0422);
    assert.equal(await afterReset(spent(RESET_0422), async () => still, opts), still);
    const denied = new Response('{}', { status: 403, headers: { 'x-ratelimit-remaining': '4000' } });
    assert.equal(await afterReset(denied, async () => assert.fail('no second ask'), opts), denied);
    assert.equal(await afterReset(ok, async () => assert.fail('no second ask'), opts), ok);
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
  assert.ok(limitOf(review) >= 55 + waitOf(step('Read the diff')), 'the review job');
});

// Catches: a CI script's plain gh call that fails a change when the hourly budget is spent, instead of waiting for the
// reset, or that stays silent about why when it may not wait, as the CI time ceiling did on 12 Dec 2026.
test('runGh waits once for the reset and asks again; with no wait allowed it names the budget and fails (#15507)', async () => {
  const { runGh } = await import('./api-budget.mjs');
  const refusal = Object.assign(new Error('Command failed: gh api'), { stderr: GH_REFUSAL });
  const asked = [];
  const spentOnce = (cmd, args) => {
    asked.push([cmd, ...args].join(' '));
    if (asked.length === 1) throw refusal;
    return 'read';
  };
  const waited = [];
  const near = () => ({ ms: 400_000, reset: RESET_0422 });
  const quiet = () => {};
  const retry = { wait: (ms) => waited.push(ms), waitFor: near, log: quiet };
  assert.equal(runGh(['api', 'x'], { exec: spentOnce, retry }), 'read');
  assert.deepEqual([asked, waited], [['gh api x', 'gh api x'], [400_000]]);

  const said = [];
  const spent = () => {
    throw refusal;
  };
  assert.throws(() => runGh(['api', 'x'], { exec: spent, retry: { waitFor: () => null }, log: (l) => said.push(l) }), refusal);
  assert.match(said.join(), /^::warning title=judge down: GitHub API budget::/);
});

const WORKFLOWS = fileURLToPath(new URL('../../.github/workflows/', import.meta.url));
const CI = fileURLToPath(new URL('./', import.meta.url));
const importsOf = (file) =>
  [...readFileSync(file, 'utf8').matchAll(/(?:from|import\() ?'(\.[^']+\.mjs)'/g)].map((m) => resolve(dirname(file), m[1]));

function asksGithub(script, seen = new Set()) {
  if (script === join(CI, 'github-fetch.mjs') || script === join(CI, 'api-count.mjs')) return true;
  if (seen.has(script) || !existsSync(script)) return false;
  seen.add(script);
  return importsOf(script).some((f) => asksGithub(f, seen));
}

function undeclaredWaits(workflow) {
  const on = typeof workflow.on === 'object' && !Array.isArray(workflow.on) ? Object.keys(workflow.on ?? {}) : [workflow.on].flat();
  if (!on.includes('pull_request') && !on.includes('pull_request_target')) return [];
  const out = [];
  for (const [id, job] of Object.entries(workflow.jobs ?? {})) {
    if (job['continue-on-error'] === true || /event_name != 'pull_request'/.test(job.if ?? '')) continue;
    for (const step of job.steps ?? []) {
      const ownToken = /"(GH|GITHUB|APP|ISSUE)_TOKEN":/.test(JSON.stringify({ ...job.env, ...step.env }));
      if (!ownToken || step['continue-on-error'] === true || /event_name == 'push'/.test(step.if ?? '')) continue;
      const scripts = [...String(step.run ?? '').matchAll(/tooling\/ci\/([\w-]+\.mjs)/g)].map((m) => join(CI, m[1]));
      if (!scripts.some((s) => asksGithub(s))) continue;
      const wait = { ...workflow.env, ...job.env, ...step.env }[WAIT_ENV];
      if (wait === undefined) out.push(`${id}: "${step.name}" does not set ${WAIT_ENV}`);
      else if (Number(wait) >= job['timeout-minutes']) out.push(`${id}: "${step.name}" may wait ${wait} minutes, its job ends first`);
    }
  }
  return out;
}

// Catches: a new step whose red holds a pull request and that meets GitHub's spent hourly budget without having said
// whether it waits for the reset, as the seal's small jobs and the test-diff guard did on 4 Dec 2026, and the CI time and
// F2 survivors ceilings did through plain gh calls on 12 Dec 2026 (#15507: a script that counts its calls asks GitHub).
test('every step that can fail a pull request and asks GitHub says whether it waits for a spent budget (#13213, #13260)', async () => {
  const { parse } = await loadYaml();
  const missing = readdirSync(WORKFLOWS)
    .filter((f) => f.endsWith('.yml'))
    .flatMap((f) => undeclaredWaits(parse(readFileSync(join(WORKFLOWS, f), 'utf8'))).map((line) => `${f} ${line}`));
  assert.deepEqual(missing, [], `set ${WAIT_ENV} on the step: 61 to wait for the reset, '' to stop at once`);
});

const HEAD = 'a'.repeat(40);
const budgetModule = new URL('./api-budget.mjs', import.meta.url).href;

function run(args, env = {}) {
  const r = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 60_000, env: { ...process.env, ...env } });
  assert.equal(r.status, 0, r.stderr);
  return r;
}

// Catches: a retry notice on stdout, which a workflow step captures and parses: "Stop this pull request's superseded
// runs" ended on jq's "parse error: Expected string key before ':'" (run 50249680533).
test('journey-touch --carried, its first gh read answered HTTP 502, prints only its JSON on stdout and the notice on stderr', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gh-502-'));
  try {
    const gh = join(dir, 'gh');
    writeFileSync(
      gh,
      `#!${process.execPath}
const fs = require('node:fs');
const path = process.argv[3] ?? '';
const failed = ${JSON.stringify(join(dir, 'failed-once'))};
const fail = (why) => { console.error('gh: ' + why); process.exit(1); };
if (!path.startsWith('repos/o/r/pulls/7')) fail('Not Found (HTTP 404)');
if (!fs.existsSync(failed)) { fs.writeFileSync(failed, ''); fail('Server Error (HTTP 502)'); }
console.log(JSON.stringify(path.includes('/commits') ? [{ sha: '${HEAD}' }] : { head: { sha: '${HEAD}' } }));
`,
    );
    chmodSync(gh, 0o755);
    const r = run([fileURLToPath(new URL('./journey-touch.mjs', import.meta.url)), '--carried'], {
      PATH: `${dir}${delimiter}${process.env.PATH}`,
      GH_TOKEN: 'test',
      GITHUB_REPOSITORY: 'o/r',
      GITHUB_HEAD_REF: '',
      GITHUB_RUN_ID: '9',
      HEAD_SHA: HEAD,
      PR_NUMBER: '7',
    });
    assert.match(r.stdout, /^\{/, 'stdout starts with the answer');
    const answer = JSON.parse(r.stdout);
    assert.deepEqual([answer.heads, answer.stop], [[], []]);
    assert.doesNotMatch(answer.lines.join('\n'), /could not be read/, 'the retried read succeeded');
    assert.match(r.stderr, /^::warning::transient GitHub server error on gh api \(attempt 1\/3\)/m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Catches: any one of the four functions sending its notice to stdout again.
test('every api-budget notice goes to stderr unless the caller passes its own log', () => {
  const script = `import { afterReset, budgetRetry, reportBudget, runGh } from '${budgetModule}';
const spent = Object.assign(new Error('gh'), { stderr: 'gh: API rate limit exceeded (HTTP 403)' });
const once = () => { let n = 0; return () => { if (n++ === 0) throw spent; return 'read'; }; };
const reset = String(Math.floor(Date.now() / 1000) + 60);
const refused = new Response('{}', { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': reset } });
await afterReset(refused, async () => new Response('{}'), { sleep: async () => {} });
budgetRetry(once(), { wait: () => {}, waitFor: () => ({ ms: 1000, reset }) });
try { runGh(['api', 'x'], { exec: () => { throw spent; }, retry: { waitFor: () => null } }); } catch {}
reportBudget(spent, { readReset: () => reset });
console.log(JSON.stringify({ done: true }));`;
  const r = run(['--input-type=module', '-e', script], { API_BUDGET_WAIT_MIN: '61' });
  assert.equal(r.stdout, '{"done":true}\n');
  const kinds = [...r.stderr.matchAll(/^::(\w+) title=judge down: GitHub API budget::/gm)].map((m) => m[1]);
  assert.deepEqual(kinds, ['notice', 'notice', 'warning', 'error']);
});
