import assert from 'node:assert/strict';
import { once } from 'node:events';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Worker } from 'node:worker_threads';
import { WAIT_ENV } from './api-budget.mjs';
import { SERVER_ERROR_WAITS_MS, TIME_LIMIT_MS, githubFetch, parseIncluded } from './github-fetch.mjs';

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

const JOBS = 'https://api.github.com/repos/INTAFACED/intafaced/actions/runs/46449685146/jobs?filter=latest&per_page=30&page=1';

test('#2548: a read that GitHub answers 502 is asked again after a wait, replayed on the seal of run 46454204163', async () => {
  await withAnswers([502, 200], async ({ asked, slept, sleep }) => {
    const res = await githubFetch(JOBS, {}, { sleep });
    assert.equal(res.status, 200);
    assert.equal(asked.length, 2);
    assert.deepEqual(slept, [SERVER_ERROR_WAITS_MS[0]]);
  });
  await withAnswers([502, 503, 504, 200], async ({ asked, slept, sleep }) => {
    const res = await githubFetch(JOBS, { method: 'GET' }, { sleep });
    assert.equal(res.status, 504);
    assert.equal(asked.length, 1 + SERVER_ERROR_WAITS_MS.length);
    assert.deepEqual(slept, SERVER_ERROR_WAITS_MS);
  });
});

test('#2548: a write, a refusal and a not-found are never asked twice', async () => {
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

// Catches: the CI review dying on "fetch failed": comparing hundreds of pictures blocks the event loop, GitHub closes the
// idle connection meanwhile, and the next read goes out on it. Only work begun from an I/O callback, as the review's is, hides the close; from a
// timer, node sees it first. A write sent on it may have landed, so it is never repeated.
test('a read whose idle connection was closed while the script was busy is asked again, and a write is not', async () => {
  const closed = new Int32Array(new SharedArrayBuffer(4));
  const worker = new Worker(
    `const { createServer } = require('node:http');
const { parentPort, workerData: closed } = require('node:worker_threads');
const seen = [];
const server = createServer((req, res) => {
  seen.push(req.method);
  res.setHeader('Connection', 'keep-alive');
  res.end(JSON.stringify(seen));
});
server.keepAliveTimeout = 0;
server.listen(0, '127.0.0.1', () => parentPort.postMessage(server.address().port));
parentPort.on('message', () => {
  server.closeIdleConnections();
  setTimeout(() => (Atomics.add(closed, 0, 1), Atomics.notify(closed, 0)), 50);
});`,
    { eval: true, workerData: closed },
  );
  const env = { ...process.env };
  process.env.GH_TOKEN = 'test-token-not-real';
  const slept = [];
  const opts = { sleep: async (ms) => void slept.push(ms), timeoutMs: 60_000 };
  const goOnFromAnIoCallback = () => readFile(import.meta.filename);
  const busyWhileItCloses = async () => {
    await goOnFromAnIoCallback();
    const before = Atomics.load(closed, 0);
    worker.postMessage('close the idle connections');
    Atomics.wait(closed, 0, before);
  };
  try {
    const url = `http://127.0.0.1:${await new Promise((r) => worker.once('message', r))}/shot.png`;
    const ask = async (init) => (await githubFetch(`${url}?ref=main`, init, opts)).json();
    await ask();
    await busyWhileItCloses();
    assert.deepEqual(await ask(), ['GET', 'GET']);
    assert.deepEqual(slept.splice(0), [SERVER_ERROR_WAITS_MS[0]]);
    await busyWhileItCloses();
    await assert.rejects(ask({ method: 'POST', body: '{}' }), /^TypeError: fetch failed$/);
    assert.deepEqual(slept, []);
    assert.deepEqual(await ask(), ['GET', 'GET', 'GET'], 'the write never reached the server');
    await worker.terminate();
    await assert.rejects(ask(), (e) => e.message.startsWith(`fetch failed on GET ${url}: `) && /^(ECONN|UND_ERR_)/.test(e.cause.code));
    assert.deepEqual(slept, SERVER_ERROR_WAITS_MS);
  } finally {
    await worker.terminate();
    process.env = env;
  }
});

// Catches: one time limit made before the wait for the reset and still used after it, so the read that waited an hour
// is stopped the moment it asks again (look-pictures.mjs and main-first.mjs did this).
test('a read that waited for the reset asks again with a fresh time limit, and a caller cannot pass its own signal', async () => {
  const real = globalThis.fetch;
  const env = { ...process.env };
  const spent = new Response('{}', { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1800000000' } });
  const signals = [];
  const answers = [spent, new Response('{}')];
  globalThis.fetch = async (_, init) => (signals.push(init.signal), answers.shift());
  Object.assign(process.env, { GH_TOKEN: 'test-token-not-real', [WAIT_ENV]: '61' });
  try {
    const opts = { timeoutMs: 60_000, now: () => 1_799_999_000_000, sleep: async () => {} };
    assert.equal((await githubFetch('/repos/o/r', {}, opts)).status, 200);
    assert.notEqual(signals[0], signals[1]);
    await assert.rejects(githubFetch('/repos/o/r', { signal: AbortSignal.timeout(20) }), /pass timeoutMs, not a signal/);
  } finally {
    globalThis.fetch = real;
    process.env = env;
  }
});

// Catches: a CI script waiting for ever on a GitHub answer that never comes, as main's shard watcher did until its job's
// 110-minute limit (#16387, run 50789538947). The other tests give a limit or an
// answer, so none sees a caller that names no limit. The clock is shortened, the server is real.
test('#16387: a read GitHub never answers ends at the default limit and is asked again, and a write is not', async () => {
  let stall = 'headers';
  const seen = [];
  const server = createServer((req, res) => {
    seen.push(req.method);
    if (stall === 'headers' || (stall === 'first' && seen.length === 1)) return;
    res.writeHead(200);
    if (stall === 'body') res.write('{"ok":');
    else res.end('{"ok":true}');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/jobs`;
  const env = { ...process.env };
  const realLimit = AbortSignal.timeout;
  const limits = [];
  AbortSignal.timeout = (ms) => (limits.push(ms), realLimit.call(AbortSignal, 200));
  process.env.GH_TOKEN = 'test-token-not-real';
  const slept = [];
  const ask = (init) => githubFetch(url, init, { sleep: async (ms) => void slept.push(ms) });
  try {
    stall = 'first';
    const first = ask();
    first.catch(() => {});
    await once(server, 'request');
    assert.deepEqual(limits, [TIME_LIMIT_MS], 'the call has a limit though its caller named none');
    assert.deepEqual(await (await first).json(), { ok: true });
    assert.deepEqual(slept.splice(0), [SERVER_ERROR_WAITS_MS[0]]);
    assert.deepEqual(limits, [TIME_LIMIT_MS, TIME_LIMIT_MS]);

    stall = 'headers';
    seen.length = 0;
    await assert.rejects(ask(), /on GET .*\/jobs: no answer within the time limit$/);
    assert.equal(seen.length, 1 + SERVER_ERROR_WAITS_MS.length);
    seen.length = 0;
    await assert.rejects(ask({ method: 'POST', body: '{}' }), { name: 'TimeoutError' });
    assert.deepEqual(seen, ['POST']);

    stall = 'body';
    const half = await ask();
    await assert.rejects(half.text(), { name: 'TimeoutError' }, 'an answer that stops halfway ends too');
  } finally {
    AbortSignal.timeout = realLimit;
    process.env = env;
    server.closeAllConnections();
    server.close();
  }
});

// Catches: a CI script run by hand with no token writing to GitHub under the person's own sign-in.
test('with no token a write is refused before gh is asked', async () => {
  await withFakeGh('HTTP/2.0 201 Created\r\n\r\n{}', async (seen) => {
    await assert.rejects(githubFetch('/repos/o/r/issues', { method: 'POST', body: '{}' }), /POST \/repos\/o\/r\/issues needs GH_TOKEN/);
    assert.throws(seen, /ENOENT/);
  });
});
