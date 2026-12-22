import assert from 'node:assert/strict';
import { test } from 'node:test';
import { httpMessage, isBudgetResponse, isBudgetText } from './api-budget.mjs';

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

