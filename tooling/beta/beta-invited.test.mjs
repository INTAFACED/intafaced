import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { viewerToken } from './beta-front.mjs';
import { betaPaths, invitedPassDue } from './beta-host.mjs';
import {
  GRANT,
  MAX_FUNDED_PER_PERSON,
  PARTNER_FUND_ID,
  TOKEN_RE,
  invitedOwner,
  invitedPaths,
  markChanged,
  planPartner,
  planPass,
  readInvited,
  recordInvited,
} from './beta-invited.mjs';
import * as invited from './beta-invited.mjs';

const alice = viewerToken('alice@gmail.com');
const bob = viewerToken('bob@gmail.com');
const tokens = new Set([alice]);
const full = (...ids) => new Map(ids.map((id) => [id, new Set(['full'])]));

test('the mailbox token of every Access email has the shape the invited list keeps', () => {
  for (const e of ['alice@gmail.com', 'A.B+x@Example.io', 'x@y.z']) assert.match(viewerToken(e), TOKEN_RE);
  for (const bad of ['', 'alice', 'alice-gmail-com', 'alice-gmail-com-ZZZZZZZZZZ', 'a.b-0123456789', '../x-0123456789'])
    assert.doesNotMatch(bad, TOKEN_RE);
});

test("an account is an invited person's only at their token, or their token and a dot, at local-test.invalid", () => {
  assert.equal(invitedOwner(`${alice}@local-test.invalid`, tokens), alice);
  assert.equal(invitedOwner(`${alice}.1@local-test.invalid`, tokens), alice);
  assert.equal(invitedOwner(`${alice.toUpperCase()}.Two@LOCAL-TEST.INVALID`, tokens), alice);
  assert.equal(invitedOwner(`${bob}.1@local-test.invalid`, tokens), null);
  assert.equal(invitedOwner(`${alice}x@local-test.invalid`, tokens), null);
  assert.equal(invitedOwner(`x${alice}@local-test.invalid`, tokens), null);
  assert.equal(invitedOwner(`${alice}.1@local-test.invalid.evil.com`, tokens), null);
  assert.equal(invitedOwner(`${alice}.1@gmail.com`, tokens), null);
  assert.equal(invitedOwner('alice@gmail.com', tokens), null);
  assert.equal(invitedOwner(`${alice}.@local-test.invalid`, tokens), null);
  assert.equal(invitedOwner(null, tokens), null);
});

test('a pass approves and funds the invited, and leaves everyone else as they are', () => {
  const users = [
    { id: 'u1', email: `${alice}.1@local-test.invalid` },
    { id: 'u2', email: `${bob}.1@local-test.invalid` },
    { id: 'u3', email: 'pubx@local-test.invalid' },
  ];
  const pending = users.map((u) => ({ userId: u.id, tier: 'full' }));
  assert.deepEqual(planPass({ users, approved: new Map(), pending, tokens, granted: {} }), { approve: ['u1'], fund: [] });
  assert.deepEqual(planPass({ users, approved: full('u1', 'u2', 'u3'), pending: [], tokens, granted: {} }), {
    approve: [],
    fund: [{ userId: 'u1', email: users[0].email, token: alice }],
  });
  assert.deepEqual(planPass({ users, approved: full('u1'), pending, tokens: new Set(), granted: {} }), { approve: [], fund: [] });
});

// Catches: nobody new had a first dollar for nine days, because the beta had stopped asking who they are and the dollars still waited for that answer.
test('where dollars lie in the own wallet, somebody new gets theirs without an identity check, and nobody from before does', () => {
  const users = [
    { id: 'before', email: `${alice}.before@local-test.invalid`, createdAt: '2027-01-01T15:43:59Z' },
    { id: 'new', email: `${alice}.new@local-test.invalid`, createdAt: '2027-01-01T15:44:00Z' },
    { id: 'outsider', email: 'somebody@local-test.invalid', createdAt: '2027-01-02T00:00:00Z' },
  ];
  const ask = { users, approved: new Map([['new', new Set(['basic'])]]), pending: [], tokens, granted: {} };
  const ids = (more) => planPass({ ...ask, ...more }).fund.map((f) => f.userId);
  assert.deepEqual(ids({ home: true }), ['new']);
  assert.deepEqual(ids({ home: true, granted: { new: { token: alice } } }), []);
  assert.deepEqual(ids({ home: true, revoked: new Set([alice]) }), []);
  assert.deepEqual(ids({}), []);
});

test('TEST funds are capped: once per account, at most MAX_FUNDED_PER_PERSON accounts per person', () => {
  const users = Array.from({ length: 6 }, (_, i) => ({ id: `u${i}`, email: `${alice}.${i}@local-test.invalid` }));
  const approved = full(...users.map((u) => u.id));
  const first = planPass({ users, approved, pending: [], tokens, granted: {} });
  assert.equal(first.fund.length, MAX_FUNDED_PER_PERSON);
  const granted = Object.fromEntries(first.fund.map((f) => [f.userId, { token: f.token }]));
  assert.deepEqual(planPass({ users, approved, pending: [], tokens, granted }).fund, []);
  assert.deepEqual(
    planPass({ users: users.slice(0, 1), approved: new Map([['u0', new Set(['basic'])]]), pending: [], tokens, granted: {} }).fund,
    [],
  );
  assert.deepEqual(planPass({ users: users.slice(0, 1), approved, pending: [], tokens, granted: { u0: { token: alice } } }).fund, []);
  assert.deepEqual(GRANT, { asset: 'USDC', amount: '1000' });
});

test("the agents' own invite is funded past the per-person cap; every other person stays capped (#11104)", () => {
  const agents = viewerToken('zenyoda@example.com');
  const both = new Set([alice, agents]);
  const spent = (token) => Object.fromEntries(Array.from({ length: MAX_FUNDED_PER_PERSON }, (_, i) => [`old-${token}-${i}`, { token }]));
  const granted = { ...spent(agents), ...spent(alice) };
  const users = [
    { id: 'walk', email: `${agents}.walk@local-test.invalid` },
    { id: 'ready', email: `${agents}.ready202611271030@local-test.invalid` },
    { id: 'demo', email: `${agents}.demo1@local-test.invalid` },
    { id: 'alice', email: `${alice}.walk202611271015@local-test.invalid` },
  ];
  const approved = full(...users.map((u) => u.id));
  assert.deepEqual(
    planPass({ users, approved, pending: [], tokens: both, granted }).fund.map((f) => f.userId),
    ['walk', 'ready', 'demo'],
  );
  assert.deepEqual(
    planPass({
      users,
      approved,
      pending: [],
      tokens: both,
      granted: { ...granted, walk: { token: agents }, ready: { token: agents }, demo: { token: agents } },
    }).fund,
    [],
  );
});

test("a granted account's TEST funds are kept at the TEST partner on every pass, signed in or not (#10632, #12441)", () => {
  const granted = {
    u1: { token: alice, amount: GRANT.amount },
    u2: { token: alice, amount: GRANT.amount, partnerAt: '2026-11-24T00:00:00.000Z' },
    u3: { token: bob, amount: GRANT.amount },
    u4: { token: alice, amount: GRANT.amount },
  };
  const expected = [
    { userId: 'u1', first: true },
    { userId: 'u2', first: false },
    { userId: 'u4', first: true },
  ];
  assert.deepEqual(planPartner({ granted, tokens, sessions: new Map() }), expected);
  assert.deepEqual(planPartner({ granted, tokens }), expected);
  assert.deepEqual(planPartner({ granted: {}, tokens }), []);
  assert.deepEqual(planPartner({ granted, tokens: new Set() }), []);
  assert.equal(PARTNER_FUND_ID, 'beta-invite:v2');
});

test('keepAtPartner keeps grants through the tool door without reading live sessions (#12441)', async () => {
  assert.equal(typeof invited.keepAtPartner, 'function', 'keepAtPartner is exported to verify it reads no live sessions');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-partner-'));
  try {
    const files = invitedPaths(dir);
    fs.mkdirSync(path.dirname(files.granted), { recursive: true });
    fs.writeFileSync(
      files.granted,
      JSON.stringify({
        u1: { token: alice, asset: GRANT.asset, amount: GRANT.amount },
        u2: { token: bob, asset: GRANT.asset, amount: GRANT.amount },
      }),
    );
    const calls = [];
    const logs = [];
    let readLiveSessions = false;
    const gates = {
      liveSessions() {
        readLiveSessions = true;
        throw new Error('keepAtPartner must not read live sessions');
      },
      makeContext: async () => ({}),
    };
    const door = () => async (route, body) => {
      calls.push([route, body]);
      return { status: 200, json: {} };
    };
    await invited.keepAtPartner({ gates, tokens, files, door, log: (l) => logs.push(l) });
    assert.equal(readLiveSessions, false);
    assert.deepEqual(calls, [
      ['/set', { owner: 'u1', custody: 'off' }],
      ['/fund', { owner: 'u1', fundId: PARTNER_FUND_ID, assetId: GRANT.asset, amount: GRANT.amount }],
    ]);
    const after = JSON.parse(fs.readFileSync(files.granted, 'utf8'));
    assert.equal(typeof after.u1.partnerAt, 'string');
    assert.equal(after.u2.partnerAt, undefined);
    const changed = JSON.parse(fs.readFileSync(files.changed, 'utf8'));
    assert.equal(typeof changed.tokens[alice], 'string');
    assert.equal(changed.tokens[bob], undefined);
    assert.equal(logs.length, 1);

    calls.length = 0;
    logs.length = 0;
    await invited.keepAtPartner({ gates, tokens, files, door, log: (l) => logs.push(l) });
    assert.equal(readLiveSessions, false);
    assert.deepEqual(calls, [
      ['/set', { owner: 'u1', custody: 'off' }],
      ['/fund', { owner: 'u1', fundId: PARTNER_FUND_ID, assetId: GRANT.asset, amount: GRANT.amount }],
    ]);
    assert.equal(logs.length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the beta's grant lands through the stack's own TEST partner door, never a person's session (#12422)", async () => {
  assert.equal(typeof invited.keepGrantAtPartner, 'function', "the grant is paid through the stack's own TEST partner door");
  const { keepGrantAtPartner } = invited;
  const user = '11111111-1111-4111-8111-111111111111';
  const calls = [];
  const door = (answers) => async (route, body) => {
    calls.push([route, body]);
    return answers[route] ?? { status: 200, json: {} };
  };
  assert.equal(await keepGrantAtPartner(door({}), user), null);
  assert.deepEqual(calls, [
    ['/set', { owner: user, custody: 'off' }],
    ['/fund', { owner: user, fundId: PARTNER_FUND_ID, assetId: GRANT.asset, amount: GRANT.amount }],
  ]);
  calls.length = 0;
  const why = await keepGrantAtPartner(
    door({ '/set': { status: 401, json: { error: 'test_partner.unauthenticated', message: 'signed only' } } }),
    user,
  );
  assert.equal(why, '401 test_partner.unauthenticated signed only');
  assert.deepEqual(
    calls.map(([route]) => route),
    ['/set'],
  );
});

test('the mailbox records each Access viewer once, privately, and never a malformed one', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-invited-'));
  const file = betaPaths(dir).invited;
  assert.equal(file, path.join(dir, '.intafaced', 'beta', 'invited.json'));
  assert.equal(readInvited(file).size, 0);
  assert.equal(recordInvited(file, alice), true);
  assert.equal(recordInvited(file, alice), false);
  assert.equal(recordInvited(file, 'not a token'), false);
  assert.deepEqual([...readInvited(file)], [alice]);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  fs.rmSync(dir, { recursive: true });
});

test("the invited list keeps each viewer's last mailbox view, and counts a repeat view once (#11046)", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-invited-'));
  const file = betaPaths(dir).invited;
  const now = Date.parse('2026-11-27T06:52:00Z');
  assert.equal(recordInvited(file, alice, new Date(now - 25 * 3_600_000)), true);
  assert.deepEqual([...readInvited(file)], [alice], 'still on the invite list for the invited pass');
  assert.equal(recordInvited(file, alice, new Date(now - 60_000)), false, 'a repeat view is not a new viewer');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).tokens[alice], new Date(now - 60_000).toISOString());
  fs.rmSync(dir, { recursive: true });
});

test('the invited pass runs only on an up stack someone invited has opened, one at a time', () => {
  assert.equal(invitedPassDue({ state: 'up', invited: 1, running: false }), true);
  assert.equal(invitedPassDue({ state: 'up', invited: 0, running: false }), false);
  assert.equal(invitedPassDue({ state: 'up', invited: 1, running: true }), false);
  for (const state of ['down', 'blocked', 'refused', undefined]) assert.equal(invitedPassDue({ state, invited: 1, running: false }), false);
});

test('markChanged records when a viewer’s account changed; a malformed token is never kept', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'beta-changed-')), 'changed.json');
  const token = viewerToken('alice@gmail.com');
  markChanged(file, token, new Date('2026-11-28T01:00:00.000Z'));
  markChanged(file, 'not a token', new Date('2026-11-28T01:00:00.000Z'));
  markChanged(file, null);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).tokens, { [token]: '2026-11-28T01:00:00.000Z' });
  markChanged(file, token, new Date('2026-11-28T01:05:00.000Z'));
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).tokens[token], '2026-11-28T01:05:00.000Z');
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test('a revoked token is off the invite list for good, and a pass gives its accounts nothing', async () => {
  const { revokeInvited, readRevoked, revokePlan } = await import('./beta-invited.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-revoke-'));
  const file = path.join(dir, 'invited.json');
  recordInvited(file, alice);
  recordInvited(file, bob);
  assert.equal(revokeInvited(file, alice, new Date('2026-12-02T00:00:00.000Z')), true);
  assert.equal(revokeInvited(file, 'not a token'), false);
  assert.deepEqual([...readInvited(file)], [bob]);
  assert.deepEqual([...readRevoked(file)], [alice]);
  assert.equal(recordInvited(file, alice, new Date('2026-12-03T00:00:00.000Z')), false, 'a revoked viewer is never recorded again');
  assert.deepEqual([...readInvited(file)], [bob]);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);

  const users = [
    { id: 'a1', email: `${alice}.1@local-test.invalid` },
    { id: 'a2', email: `${alice}.2@local-test.invalid` },
    { id: 'b1', email: `${bob}.1@local-test.invalid` },
  ];
  const pending = users.map((u) => ({ userId: u.id, tier: 'full' }));
  const both = new Set([alice, bob]);
  const revoked = readRevoked(file);
  assert.deepEqual(planPass({ users, approved: new Map(), pending, tokens: both, granted: {}, revoked }), { approve: ['b1'], fund: [] });
  assert.deepEqual(planPass({ users, approved: full('a1', 'a2', 'b1'), pending: [], tokens: both, granted: {}, revoked }).fund, [
    { userId: 'b1', email: users[2].email, token: bob },
  ]);
  const granted = { a1: { token: alice }, b1: { token: bob } };
  assert.deepEqual(planPartner({ granted, tokens: readInvited(file) }), [{ userId: 'b1', first: true }]);
  assert.deepEqual(revokePlan({ users, token: alice }), ['a1', 'a2']);
  fs.rmSync(dir, { recursive: true });
});

// Catches: a report svc-protocol refused never sent again (the track would stick), or the box reporting what it already
// reported on every pass.
test('reportGifts sends each changed send state through the gift door and keeps what was taken', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-gift-'));
  const files = invitedPaths(root);
  const A = '0x' + 'b'.repeat(40);
  fs.writeFileSync(
    files.testnet,
    JSON.stringify({
      accounts: {
        k1: { userId: 'u1', address: A, state: 'dispatched', tries: 1, at: '2026-12-13T08:00:00.000Z' },
        k2: { userId: 'u2', address: A, state: 'sent', tries: 1, at: '2026-12-13T08:01:00.000Z' },
      },
    }),
  );
  const sent = [];
  let refuse = 'u2';
  const gates = { makeContext: async () => ({}) };
  const door = () => async (report) => {
    sent.push(`${report.userId}:${report.state}`);
    return report.userId === refuse ? '503 down' : null;
  };
  const lines = [];
  await invited.reportGifts({ gates, files, door, log: (l) => lines.push(l) });
  assert.deepEqual(sent, ['u1:sent', 'u2:accepted']);
  assert.match(lines.join('\n'), /u2: TEST gift state accepted NOT reported to svc-protocol: 503 down/);

  refuse = null;
  sent.length = 0;
  await invited.reportGifts({ gates, files, door, log: (l) => lines.push(l) });
  assert.deepEqual(sent, ['u2:accepted'], 'only the refused report is sent again');

  sent.length = 0;
  await invited.reportGifts({ gates, files, door, log: () => {} });
  assert.deepEqual(sent, [], 'nothing changed, the door is not asked');
});

test('keepAtPartner skips already-seeded grants while svc-bank stays on the same boot, and re-seeds once after a restart', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-partner-boot-'));
  try {
    const files = invitedPaths(dir);
    const stateDir = path.join(dir, 'stack-state');
    const procsFile = path.join(stateDir, 'run', 'processes.json');
    fs.mkdirSync(path.dirname(procsFile), { recursive: true });
    fs.mkdirSync(path.dirname(files.granted), { recursive: true });
    fs.writeFileSync(procsFile, JSON.stringify({ bank: { pid: 1001, startedAt: '2026-12-24T00:00:00.000Z', kernelStart: '55500' } }));
    fs.writeFileSync(
      files.granted,
      JSON.stringify({
        u1: { token: alice, asset: GRANT.asset, amount: GRANT.amount },
      }),
    );

    const calls = [];
    const logs = [];
    let contexts = 0;
    let refuse = false;
    const gates = {
      gatePaths: () => ({ stateDir }),
      makeContext: async () => {
        contexts += 1;
        return {};
      },
    };
    const door = () => async (route, body) => {
      calls.push([route, body]);
      return refuse ? { status: 503, json: { error: 'down' } } : { status: 200, json: {} };
    };

    assert.equal(invited.readBankInstance(gates), '1001:55500');

    // First pass seeds u1 and records partnerInstance.
    await invited.keepAtPartner({ gates, tokens, files, door, log: (l) => logs.push(l) });
    assert.equal(calls.length, 2);
    assert.equal(contexts, 1);
    assert.equal(logs.length, 1);
    const afterFirst = JSON.parse(fs.readFileSync(files.granted, 'utf8'));
    assert.equal(afterFirst.u1.partnerInstance, '1001:55500');

    // Second pass with the same svc-bank boot makes ZERO HTTP calls and never opens a context.
    calls.length = 0;
    logs.length = 0;
    await invited.keepAtPartner({ gates, tokens, files, door, log: (l) => logs.push(l) });
    assert.deepEqual(calls, []);
    assert.equal(contexts, 1);
    assert.equal(logs.length, 0);

    // A newly granted user on the same boot only seeds that new user.
    const updated = JSON.parse(fs.readFileSync(files.granted, 'utf8'));
    updated.u2 = { token: alice, asset: GRANT.asset, amount: GRANT.amount };
    fs.writeFileSync(files.granted, JSON.stringify(updated));
    await invited.keepAtPartner({ gates, tokens, files, door, log: (l) => logs.push(l) });
    assert.deepEqual(calls, [
      ['/set', { owner: 'u2', custody: 'off' }],
      ['/fund', { owner: 'u2', fundId: PARTNER_FUND_ID, assetId: GRANT.asset, amount: GRANT.amount }],
    ]);
    assert.equal(logs.length, 1);

    // After svc-bank restarts (new pid/kernelStart), a failed re-seed does NOT stamp the new boot.
    fs.writeFileSync(procsFile, JSON.stringify({ bank: { pid: 2002, startedAt: '2026-12-24T01:00:00.000Z', kernelStart: '99900' } }));
    calls.length = 0;
    logs.length = 0;
    refuse = true;
    await invited.keepAtPartner({ gates, tokens, files, door, log: (l) => logs.push(l) });
    assert.equal(JSON.parse(fs.readFileSync(files.granted, 'utf8')).u1.partnerInstance, '1001:55500');

    // Once svc-bank answers, both u1 and u2 re-seed once without duplicate "kept" logs, then go quiet again.
    calls.length = 0;
    logs.length = 0;
    refuse = false;
    await invited.keepAtPartner({ gates, tokens, files, door, log: (l) => logs.push(l) });
    assert.equal(calls.length, 4);
    assert.equal(logs.length, 0);
    const afterRestart = JSON.parse(fs.readFileSync(files.granted, 'utf8'));
    assert.equal(afterRestart.u1.partnerInstance, '2002:99900');
    assert.equal(afterRestart.u2.partnerInstance, '2002:99900');
    assert.equal(afterRestart.u1.partnerAt, afterFirst.u1.partnerAt);

    calls.length = 0;
    await invited.keepAtPartner({ gates, tokens, files, door, log: (l) => logs.push(l) });
    assert.deepEqual(calls, []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
