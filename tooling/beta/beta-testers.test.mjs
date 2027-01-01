import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { viewerToken } from './beta-front.mjs';
import { ACCOUNT_CALL_MSG, parseCallLine, peopleText, readCallsSince, testerView, viewText } from './beta-testers.mjs';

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
  call(4, 'POST', '/api/v1/venue/submit', 200),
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

test('a server error marks the tester stuck', () => {
  const [r] = view([...walk.slice(0, 2), call(4, 'GET', '/api/v1/venue/balances', 503, { code: 'ExchangeNotAvailable' })]);
  assert.match(r.stuck, /503/);
});

test('what happened to testers just before the log was cut is still read', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'beta-testers-')), 'edge.log');
  const add = (lines) => fs.appendFileSync(file, lines.map((l) => `${JSON.stringify(l)}\n`).join(''));
  const accountIds = new Set([walker.id]);
  add(walk.slice(0, 2));
  const { cursor } = readCallsSince({ file, accountIds });
  add(walk.slice(2, 3));
  fs.copyFileSync(file, `${file}.1`);
  fs.truncateSync(file, 0);
  add(walk.slice(3));
  assert.equal(readCallsSince({ file, cursor, accountIds }).read, walk.length - 2);
});

// Catches: an address on a screen or in a log, and ten people let in without a word about the seats they take.
test('a private list of people shows how far each one came, by line, and names nobody', () => {
  const [traded, known, fresh, out] = ['traded@example.com', 'known@example.com', 'fresh@example.com', 'out@example.com'];
  const [row] = view([...walk, call(7, 'POST', '/api/v1/venue/preview', 200), call(7, 'POST', '/api/v1/venue/submit', 200)], min(8));
  const facts = {
    rows: [row],
    tokenOf: new Map([[row.accountId, viewerToken(traded)]]),
    known: new Set([traded, known].map(viewerToken)),
    revoked: new Set([viewerToken(out)]),
  };
  const text = peopleText(`# the first ones\n${traded}, a name\n\n${known.toUpperCase()}\n${fresh}\n${out}\n`, facts);
  assert.match(text, /^ +2 {2}signed in 2026-11-27T09:00:00.000Z, money there .+, first order .+$/m);
  assert.match(text, /^ +4 {2}passed the login, no account yet$/m);
  assert.match(text, /^ +5 {2}not here yet$/m);
  assert.match(text, /^ +6 {2}was taken off the list/m);
  assert.match(text, /^1 of them will take a seat at the login, for good/m);
  assert.doesNotMatch(text, /@|example|a name/);
  for (const [wrong, says] of [
    ['', /names nobody/],
    [`${traded}\nnot an address`, /line 2/],
    [`${traded}\n${traded.toUpperCase()}`, /again on line 2/],
  ])
    assert.throws(() => peopleText(wrong, facts), says);
});
