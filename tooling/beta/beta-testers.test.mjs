import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ACCOUNT_CALL_MSG, STUCK_AFTER_MS, parseCallLine, testerView, viewText } from './beta-testers.mjs';
import * as testers from './beta-testers.mjs';

/** The incremental reader and its compaction (#12397), looked up so a file without them fails its tests, not its load. */
const readCallsSince = (...a) => {
  assert.equal(typeof testers.readCallsSince, 'function', 'beta-testers.mjs reads edge.log from its last offset');
  return testers.readCallsSince(...a);
};
const compactCalls = (...a) => {
  assert.equal(typeof testers.compactCalls, 'function', 'beta-testers.mjs keeps few calls between passes');
  return testers.compactCalls(...a);
};

const TOKEN = 'walker-0123456789';
const tokens = new Set([TOKEN]);
const T0 = Date.parse('2026-11-27T09:00:00.000Z');
const min = (n) => T0 + n * 60_000;
const walker = {
  id: 'aaaaaaaa-0000-4000-8000-000000000001',
  email: `${TOKEN}.ready1@local-test.invalid`,
  createdAt: '2026-11-27T09:00:00Z',
};
const outsider = { id: 'bbbbbbbb-0000-4000-8000-000000000002', email: 'mm@market.local', createdAt: '2026-11-27T08:00:00Z' };
const call = (n, method, p, status, extra = {}) => ({
  level: 30,
  time: min(n),
  msg: ACCOUNT_CALL_MSG,
  accountId: walker.id,
  viaKey: false,
  method,
  path: p,
  status,
  code: null,
  ...extra,
});
const REFUSAL = 'Order must have minimum value of $10. asset=3';
const walk = [
  call(1, 'POST', '/api/protocol/trpc/embeddedWallet.create', 200),
  call(3, 'GET', '/api/v1/venue/session', 200),
  call(4, 'POST', '/api/v1/venue/prepare', 200),
  call(4, 'POST', '/api/v1/venue/submit', 200), // the builder-fee approval: not an order
  call(5, 'POST', '/api/v1/venue/preview', 422, { code: 'trade.venue.rejected', refusal: REFUSAL }),
  call(6, 'POST', '/api/v1/venue/preview', 422, { code: 'trade.venue.rejected', refusal: REFUSAL }),
  call(6, 'GET', '/api/v1/venue/deposits', 422, { code: 'trade.venue.rejected', refusal: 'a polled read' }),
];

function view(lines, now = min(7)) {
  const calls = new Map([[walker.id, lines.map((l) => parseCallLine(JSON.stringify(l)))]]);
  const granted = { [walker.id]: { token: TOKEN, at: new Date(min(2)).toISOString() } };
  return testerView({ users: [outsider, walker], tokens, granted, testnet: [], calls, now });
}

test('only invited accounts are shown, by account id, never by email', () => {
  const rows = view(walk);
  assert.deepEqual(
    rows.map((r) => r.accountId),
    [walker.id],
  );
  const text = viewText(rows, { callLines: walk.length, logFile: 'edge.log' });
  assert.ok(!text.includes('@'), text);
  assert.ok(!text.includes(TOKEN), text);
});

test('a walk shows each stage it reached, and a refused order under the tester with the venue words', () => {
  const [r] = view(walk);
  assert.deepEqual(r.stages, {
    signedUp: '2026-11-27T09:00:00.000Z',
    wallet: new Date(min(1)).toISOString(),
    funded: new Date(min(2)).toISOString(),
    desk: new Date(min(3)).toISOString(),
    firstOrder: null,
  });
  assert.equal(r.refusals.length, 1);
  assert.deepEqual(r.refusals[0], {
    at: new Date(min(6)).toISOString(),
    count: 2,
    path: '/api/v1/venue/preview',
    status: 422,
    code: 'trade.venue.rejected',
    text: REFUSAL,
  });
  assert.match(r.stuck, /POST \/api\/v1\/venue\/preview answered 422 trade.venue.rejected after their last stage/);
  assert.match(
    viewText([r], { callLines: 1, logFile: 'edge.log' }),
    /venue refused .*x2.*"Order must have minimum value of \$10. asset=3"/,
  );
});

test('a submit after the order preview is the first order, and clears the stuck mark', () => {
  const [r] = view([...walk, call(7, 'POST', '/api/v1/venue/preview', 200), call(8, 'POST', '/api/v1/venue/submit', 200)], min(200));
  assert.equal(r.stages.firstOrder, new Date(min(8)).toISOString());
  assert.equal(r.stuck, null);
  assert.deepEqual(r.lastAction, { at: new Date(min(8)).toISOString(), call: 'POST /api/v1/venue/submit', status: 200 });
});

test('no new stage for 30 minutes short of a first order is stuck; under 30 is not', () => {
  const quiet = walk.slice(0, 2);
  assert.equal(view(quiet, min(3) + STUCK_AFTER_MS - 1)[0].stuck, null);
  assert.match(view(quiet, min(3) + STUCK_AFTER_MS)[0].stuck, /no new stage for 30 min/);
});

test('a server error is listed and marks the tester stuck', () => {
  const [r] = view([...walk.slice(0, 2), call(4, 'GET', '/api/v1/venue/balances', 503, { code: 'ExchangeNotAvailable' })]);
  assert.deepEqual(r.errors, [
    { at: new Date(min(4)).toISOString(), count: 1, call: 'GET /api/v1/venue/balances', status: 503, code: 'ExchangeNotAvailable' },
  ]);
  assert.match(r.stuck, /503/);
});

test('readCallsSince reads only the account call lines from an edge log', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-testers-'));
  const file = path.join(dir, 'edge.log');
  fs.writeFileSync(
    file,
    [
      JSON.stringify({ level: 30, time: min(0), msg: 'incoming request', req: { url: '/api/v1/markets' } }),
      'not json',
      ...walk.map((l) => JSON.stringify(l)),
      JSON.stringify({ ...walk[0], accountId: outsider.id }),
    ].join('\n') + '\n', // a log's lines each end in a newline; a half-written last one waits for the next pass
  );
  const { calls, read } = readCallsSince({ file, accountIds: new Set([walker.id]) });
  assert.equal(read, walk.length + 1);
  assert.deepEqual(calls.get(walker.id), compactCalls(walk.map((l) => parseCallLine(JSON.stringify(l)))));
  assert.equal(calls.has(outsider.id), false);
  assert.deepEqual(readCallsSince({ file: path.join(dir, 'missing.log') }).read, 0);
  fs.rmSync(dir, { recursive: true });
});

test('a second pass reads only the lines written since the first, and carries what the first read', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-testers-'));
  const file = path.join(dir, 'edge.log');
  const ids = new Set([walker.id]);
  const noise = JSON.stringify({ level: 30, time: min(0), msg: 'incoming request', req: { url: '/api/v1/markets' } });
  fs.writeFileSync(file, `${[noise, ...walk.slice(0, 3).map((l) => JSON.stringify(l))].join('\n')}\n`);
  const first = readCallsSince({ file, accountIds: ids });
  assert.equal(first.read, 3);
  assert.equal(first.cursor.offset, fs.statSync(file).size);
  // A half-written line is left for the next pass.
  fs.appendFileSync(
    file,
    `${walk
      .slice(3)
      .map((l) => JSON.stringify(l))
      .join('\n')}\n${JSON.stringify(walk[0]).slice(0, 20)}`,
  );
  const second = readCallsSince({ file, cursor: first.cursor, accountIds: ids });
  assert.equal(second.read, walk.length - 3, 'only the new whole lines');
  assert.equal(second.cursor.offset, fs.statSync(file).size - 20);
  const whole = view(walk);
  const carried = testerView({
    users: [outsider, walker],
    tokens,
    granted: { [walker.id]: { token: TOKEN, at: new Date(min(2)).toISOString() } },
    testnet: [],
    calls: second.calls,
    now: min(7),
  });
  assert.deepEqual(carried, whole, 'the carried calls give the same view as reading the whole log');
  fs.rmSync(dir, { recursive: true });
});

test('after the log is rotated, the pass reads the rest of the old copy and the new file from its start', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-testers-'));
  const file = path.join(dir, 'edge.log');
  const ids = new Set([walker.id]);
  const line = (l) => `${JSON.stringify(l)}\n`;
  fs.writeFileSync(file, walk.slice(0, 2).map(line).join(''));
  const first = readCallsSince({ file, accountIds: ids });
  fs.appendFileSync(file, line(walk[2]));
  // Copied aside and emptied, as rotateLogs does, then more written.
  fs.copyFileSync(file, `${file}.1`);
  fs.truncateSync(file, 0);
  fs.appendFileSync(file, walk.slice(3).map(line).join(''));
  const second = readCallsSince({ file, cursor: first.cursor, accountIds: ids });
  assert.equal(second.read, walk.length - 2);
  assert.equal(second.calls.get(walker.id).at(-1).at, min(6));
  fs.rmSync(dir, { recursive: true });
});

test('the calls kept between passes are few, and give the same tester as every call', () => {
  const many = [
    call(0, 'GET', '/api/v1/markets', 200),
    ...Array.from({ length: 500 }, (_, i) => call(1 + i / 100, 'POST', '/api/v1/venue/orders/open', 200)),
    ...Array.from({ length: 500 }, (_, i) => call(1 + i / 100, 'GET', '/api/v1/venue/balances', 200)),
    ...walk,
    call(7, 'POST', '/api/v1/venue/preview', 200),
    call(8, 'POST', '/api/v1/venue/submit', 200),
    ...Array.from({ length: 300 }, (_, i) => call(9 + i / 100, 'GET', '/api/v1/venue/deposits', 422, { code: 'x' })),
  ].map((l) => parseCallLine(JSON.stringify(l)));
  const kept = compactCalls(many);
  assert.ok(kept.length < 20, `kept ${kept.length}`);
  const at = (calls) =>
    testerView({ users: [walker], tokens, granted: {}, testnet: [], calls: new Map([[walker.id, calls]]), now: min(300) });
  assert.deepEqual(at(kept), at(many));
  assert.deepEqual(
    at(compactCalls([...kept, ...many.slice(0, 3)].sort((a, b) => a.at - b.at))),
    at([...many, ...many.slice(0, 3)].sort((a, b) => a.at - b.at)),
  );
});
