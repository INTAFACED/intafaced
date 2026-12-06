import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { SERVER_ERROR_WAITS_MS, githubFetch, parseIncluded } from './github-fetch.mjs';

const here = dirname(fileURLToPath(import.meta.url));

/** Runs `fn` with no token in the env and a stand-in `gh` on PATH that records its arguments and stdin. */
async function withFakeGh(reply, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'fake-gh-'));
  const log = join(dir, 'log.json');
  writeFileSync(
    join(dir, 'gh'),
    `#!/usr/bin/env node
const fs = require('node:fs');
let input = '';
try { input = fs.readFileSync(0, 'utf8'); } catch {}
fs.writeFileSync(${JSON.stringify(log)}, JSON.stringify({ args: process.argv.slice(2), input }));
process.stdout.write(${JSON.stringify(reply)});
`,
  );
  chmodSync(join(dir, 'gh'), 0o755);
  const saved = { PATH: process.env.PATH, GH_TOKEN: process.env.GH_TOKEN, GITHUB_TOKEN: process.env.GITHUB_TOKEN };
  process.env.PATH = `${dir}:${process.env.PATH}`;
  delete process.env.GH_TOKEN;
  delete process.env.GITHUB_TOKEN;
  try {
    return await fn(() => JSON.parse(readFileSync(log, 'utf8')));
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    rmSync(dir, { recursive: true, force: true });
  }
}

test('gh api -i output reads as a Response: status, headers and the body as it is', async () => {
  const res = parseIncluded(Buffer.from('HTTP/2.0 404 Not Found\r\nX-Ratelimit-Remaining: 4999\r\n\r\n{"message":"Not Found"}'));
  assert.equal(res.status, 404);
  assert.equal(res.ok, false);
  assert.equal(res.headers.get('x-ratelimit-remaining'), '4999');
  assert.deepEqual(await res.json(), { message: 'Not Found' });
  const bin = Buffer.concat([Buffer.from('HTTP/2.0 200 OK\r\n\r\n'), Buffer.from([0x50, 0x4b, 0x00, 0xff, 0x0d, 0x0a])]);
  assert.deepEqual([...Buffer.from(await parseIncluded(bin).arrayBuffer())], [0x50, 0x4b, 0x00, 0xff, 0x0d, 0x0a]);
  assert.throws(() => parseIncluded(Buffer.from('gh: not logged in')), /no HTTP status/);
});

test('#3160: with no token a call goes through gh, which signs in itself; no token on the command line', async () => {
  await withFakeGh('HTTP/2.0 200 OK\r\nContent-Type: application/json\r\n\r\n{"ok":1}', async (seen) => {
    const res = await githubFetch('https://api.github.com/repos/o/r/pulls/1', {
      headers: { authorization: 'Bearer undefined', accept: 'application/vnd.github+json' },
    });
    assert.deepEqual(await res.json(), { ok: 1 });
    assert.deepEqual(seen().args, ['api', '-i', '-X', 'GET', 'repos/o/r/pulls/1', '-H', 'accept: application/vnd.github+json']);
    await githubFetch('https://api.github.com/graphql', { method: 'POST', headers: {}, body: '{"query":"{}"}' });
    assert.deepEqual(seen(), { args: ['api', '-i', '-X', 'POST', 'graphql', '--input', '-'], input: '{"query":"{}"}' });
  });
});

// The past mistake (project-state#3160): a tooling/ci script that called GitHub with fetch and its own GH_TOKEN, so a
// person ran it by hand as `GH_TOKEN=$(gh auth token) node ...`, which the machine's deny rule refuses. Moved to
// githubFetch: journey-seal, journeys-revive, ci-jobs-seal, journey-touch, main-first, review-marker. Not yet moved
// (this list only shrinks; a script leaves it when it calls githubFetch):
const NOT_YET = new Set([
  'app-token.mjs',
  'bisect-main.mjs',
  'brief-score-guard.mjs',
  'ci-review.mjs',
  'journey-list-guard.mjs',
  'journeys-revert.mjs',
  'judge-down.mjs',
  'main-trust.mjs',
  'post-merge-trust.mjs',
  'test-judge.mjs',
]);

/** A script that names the GitHub API and calls the global fetch itself. */
export const callsGithubWithFetch = (text) => text.includes('https://api.github.com') && /(^|[^.\w])fetch\(/m.test(text);

test('#3160: a tooling/ci script calls GitHub through githubFetch (github-fetch.mjs), never fetch with its own token', () => {
  const scripts = readdirSync(here).filter((f) => f.endsWith('.mjs') && !/\.(test|mutation)\.mjs$/.test(f) && f !== 'github-fetch.mjs');
  const fetching = scripts.filter((f) => callsGithubWithFetch(readFileSync(join(here, f), 'utf8')));
  const added = fetching.filter((f) => !NOT_YET.has(f));
  assert.deepEqual(added, [], `call GitHub with githubFetch from tooling/ci/github-fetch.mjs, not fetch: ${added.join(', ')}`);
  const moved = [...NOT_YET].filter((f) => !fetching.includes(f));
  assert.deepEqual(moved, [], `these no longer call fetch; take them off NOT_YET in github-fetch.test.mjs: ${moved.join(', ')}`);
});

test("#3160 replayed: main's journey-seal.mjs, before the move, fails the check", () => {
  // journey-seal.mjs at 270623ddb: `const res = await fetch(`https://api.github.com${path}`, {` in poster, and getTried's
  // default fetchImpl = fetch; its main() exited with "journey-seal needs GH_TOKEN and REPO".
  const before = 'const poster = (token) => async (path) => {\n  const res = await fetch(`https://api.github.com${path}`, {';
  assert.equal(callsGithubWithFetch(before), true);
  assert.equal(callsGithubWithFetch(before.replace('await fetch(', 'await githubFetch(')), false);
});

/** Runs `fn` with a token in the env and fetch answering `statuses` in turn; returns what was asked and slept. */
async function withAnswers(statuses, fn) {
  const real = globalThis.fetch;
  const env = { ...process.env };
  const asked = [];
  const slept = [];
  globalThis.fetch = async (url, init) => {
    asked.push(`${init?.method ?? 'GET'} ${url}`);
    const status = statuses.shift();
    return new Response(status === 200 ? '{"ok":true}' : '{\n  "message": "Server Error"\n}', { status });
  };
  process.env.GH_TOKEN = 'test-token-not-real';
  try {
    await fn({ asked, slept, sleep: async (ms) => void slept.push(ms) });
  } finally {
    globalThis.fetch = real;
    process.env = env;
  }
}

// The past mistake (project-state#2548, 30 Nov 2026): the merge seal's one read of a run's jobs got GitHub's 502 and the
// seal went red on #11847 (run 46448791755) and #11848 (run 46454204163), so neither could merge. Before this, only
// test-diff-guard asked a 5xx again (#10474), in a loop of its own; now every tooling/ci reader does, here.
const JOBS = 'https://api.github.com/repos/INTAFACED/intafaced/actions/runs/46449685146/jobs?filter=latest&per_page=30&page=1';

test('#2548: a read that GitHub answers 502 is asked again after a wait, replayed on the seal of run 46454204163', async () => {
  await withAnswers([502, 200], async ({ asked, slept, sleep }) => {
    const res = await githubFetch(JOBS, {}, { sleep });
    assert.equal(res.status, 200);
    assert.equal(asked.length, 2);
    assert.deepEqual(slept, [SERVER_ERROR_WAITS_MS[0]]);
  });
  // An outage that outlasts every wait: the last answer stands, so the caller still fails closed with its status.
  await withAnswers([502, 503, 504, 200], async ({ asked, slept, sleep }) => {
    const res = await githubFetch(JOBS, { method: 'GET' }, { sleep });
    assert.equal(res.status, 504);
    assert.equal(asked.length, 1 + SERVER_ERROR_WAITS_MS.length);
    assert.deepEqual(slept, SERVER_ERROR_WAITS_MS);
  });
});

test('#2548: a write, a refusal and a not-found are never asked twice', async () => {
  // A POST's 5xx may have landed (a job re-run started): asking again could start it twice.
  await withAnswers([502, 200], async ({ asked, slept, sleep }) => {
    const res = await githubFetch('https://api.github.com/repos/o/r/actions/jobs/1/rerun', { method: 'POST' }, { sleep });
    assert.equal(res.status, 502);
    assert.deepEqual(asked, ['POST https://api.github.com/repos/o/r/actions/jobs/1/rerun']);
    assert.deepEqual(slept, []);
  });
  for (const status of [401, 403, 404, 422]) {
    await withAnswers([status, 200], async ({ asked, slept, sleep }) => {
      assert.equal((await githubFetch(JOBS, {}, { sleep })).status, status);
      assert.equal(asked.length, 1);
      assert.deepEqual(slept, []);
    });
  }
});
