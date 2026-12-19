import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { MAX_WAITS, downloadShards, primaryLimit, refused, waitFor } from './shard-download.mjs';

const LIMIT =
  'error fetching artifacts: HTTP 403: API rate limit exceeded for installation. If you reach out to GitHub Support for help, please include the request ID 7C40:7B849:26ECC19:7B49EEE:6AF511D4';
const SECONDARY = 'HTTP 403: You have exceeded a secondary rate limit. Please wait a few minutes before you try again.';
const NOT_FOUND = 'no valid artifacts found to download';
const fail = (stderr) => Object.assign(new Error(`Command failed: gh run download\n${stderr}`), { stderr });

function fake(answers, { reset = 1_794_451_200, now = 1_794_449_400_000 } = {}) {
  const calls = { downloads: 0, waits: [], logs: [] };
  let clock = now;
  return {
    calls,
    io: {
      download: () => {
        const a = answers[calls.downloads++];
        if (a) throw fail(a);
      },
      budget: () => ({ limit: 1000, used: 1000, remaining: 0, reset }),
      wait: (ms) => {
        calls.waits.push(ms);
        clock += ms;
      },
      now: () => clock,
      log: (l) => calls.logs.push(l),
    },
  };
}

test('run 4084 replayed: a spent budget is waited out until its reset, then the shards download', () => {
  const { io, calls } = fake([LIMIT, null], { now: Date.parse('2026-11-12T01:09:40Z'), reset: Date.parse('2026-11-12T01:40:00Z') / 1000 });
  assert.deepEqual(downloadShards(io), { ok: true });
  assert.equal(calls.downloads, 2);
  assert.deepEqual(calls.waits, [(30 * 60 + 20) * 1000 + 5000]);
  assert.match(calls.logs[0], /rate-limited \(1000 of 1000 used, resets 2026-11-12T01:40:00.000Z\): waiting 1825 s/);
});

test('bounded: at most MAX_WAITS waits, never past the job, and the step fails by name', () => {
  const still = fake([LIMIT, LIMIT, LIMIT, LIMIT]);
  const got = downloadShards(still.io);
  assert.equal(got.ok, false);
  assert.match(got.why, new RegExp(`still rate-limited after ${MAX_WAITS} wait`));
  assert.equal(still.calls.waits.length, MAX_WAITS);

  const late = fake([LIMIT, null], { now: 0, reset: 1800 });
  const out = downloadShards(late.io, { deadline: 10 * 60_000 });
  assert.equal(out.ok, false);
  assert.match(out.why, /past this job's time/);
  assert.equal(late.calls.waits.length, 0);
});

test('a refusal (a secondary limit, a 401, a 429) is never retried; a dropped connection is, twice', () => {
  for (const said of [
    SECONDARY,
    'HTTP 401: Bad credentials',
    'HTTP 429: Too Many Requests',
    'HTTP 403: Resource not accessible by integration',
  ]) {
    const { io, calls } = fake([said, null]);
    const got = downloadShards(io);
    assert.equal(got.ok, false, said);
    assert.match(got.why, /refused, not retried/);
    assert.equal(calls.downloads, 1);
  }
  const flaky = fake(['read: connection reset by peer', 'HTTP 502', null]);
  assert.deepEqual(downloadShards(flaky.io, { pauses: [1, 2] }), { ok: true });
  assert.deepEqual(flaky.calls.waits, [1, 2]);
  const down = fake(['HTTP 502', 'HTTP 502', 'HTTP 502']);
  assert.match(downloadShards(down.io, { pauses: [1, 2] }).why, /failed 3 times: HTTP 502/);
});

test('no shard artifact at all (no shard started) is not a failure here: the next step names the missing shards', () => {
  const { io, calls } = fake([NOT_FOUND]);
  assert.deepEqual(downloadShards(io), { ok: true });
  assert.match(calls.logs[0], /no shard artifact to download/);
});

test('which answers are which', () => {
  assert.equal(primaryLimit(LIMIT), true);
  assert.equal(primaryLimit(SECONDARY), false);
  assert.equal(refused(LIMIT), false);
  assert.equal(refused(SECONDARY), true);
  assert.equal(refused('read: connection reset by peer'), false);
  assert.equal(waitFor(100, 50_000), 55_000);
  assert.equal(waitFor(100, 200_000), 5_000, 'a reset already past waits only the margin');
  assert.equal(waitFor(10_000, 0), null, 'a reset past the cap is not waited for');
});

test('the scoreboard downloads its shards through the artifact service, never the API budget', () => {
  const yml = readFileSync(new URL('../../.github/workflows/real-app-journeys.yml', import.meta.url), 'utf8');
  const at = yml.indexOf('- name: Download the shards');
  assert.ok(at > 0, 'real-app-journeys.yml has a "Download the shards" step');
  const step = yml.slice(at, yml.indexOf('\n      - ', at + 1));
  assert.match(step, /uses: actions\/download-artifact@[0-9a-f]{40} /);
  assert.match(step, /^ +pattern: real-app-journeys-shard-\*$/m);
  assert.match(step, /^ +path: \$\{\{ runner\.temp \}\}\/shards$/m);
  assert.doesNotMatch(step, /github-token|run-id|merge-multiple|continue-on-error/);
  const next = yml.slice(yml.indexOf('\n      - ', at + 1), yml.indexOf('- name: Merge the shards'));
  assert.match(
    next,
    /^ +if: env\.NOTHING != 'true' && github\.run_attempt > 1$/m,
    "a re-run takes each shard's newest result before the merge",
  );
  assert.match(next, /^ +run: node tooling\/ci\/shard-download\.mjs newest "\$GITHUB_RUN_ID" "\$RUNNER_TEMP\/shards"$/m);
  assert.doesNotMatch(next.split('- name: Download the last results')[0], /continue-on-error/);
  const merge = yml.slice(yml.indexOf('- name: Merge the shards'), yml.indexOf('- name: Scoreboard'));
  assert.doesNotMatch(merge, /shard-download\.mjs|GH_TOKEN/, 'the merge itself calls no GitHub API');
});
