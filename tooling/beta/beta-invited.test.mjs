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
  INVITED_RECENT_MS,
  TOKEN_RE,
  grantRef,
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
  // Uninvited: another person's token, a lookalike, another domain, the token's readable part alone.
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
  // Nobody recorded: nothing at all.
  assert.deepEqual(planPass({ users, approved: full('u1'), pending, tokens: new Set(), granted: {} }), { approve: [], fund: [] });
});

test('TEST funds are capped: once per account, at most MAX_FUNDED_PER_PERSON accounts per person', () => {
  const users = Array.from({ length: 6 }, (_, i) => ({ id: `u${i}`, email: `${alice}.${i}@local-test.invalid` }));
  const approved = full(...users.map((u) => u.id));
  const first = planPass({ users, approved, pending: [], tokens, granted: {} });
  assert.equal(first.fund.length, MAX_FUNDED_PER_PERSON);
  const granted = Object.fromEntries(first.fund.map((f) => [f.userId, { token: f.token }]));
  assert.deepEqual(planPass({ users, approved, pending: [], tokens, granted }).fund, []);
  // A basic-only account waits for full; a granted one is never funded twice.
  assert.deepEqual(
    planPass({ users: users.slice(0, 1), approved: new Map([['u0', new Set(['basic'])]]), pending: [], tokens, granted: {} }).fund,
    [],
  );
  assert.deepEqual(planPass({ users: users.slice(0, 1), approved, pending: [], tokens, granted: { u0: { token: alice } } }).fund, []);
  assert.deepEqual(GRANT, { asset: 'USDC', amount: '1000' }); // the venue's deposit asset (#14647)
  assert.equal(grantRef('2f1c7a3e-0000-4000-8000-000000000000'), 'beta-invite-2f1c7a3e-0000-4000-8000-000000000000');
  assert.match(grantRef('2f1c7a3e-0000-4000-8000-000000000000'), /^[A-Za-z0-9-]{4,64}$/); // local:fund's --ref rule
});

test("the agents' own invite is funded past the per-person cap; every other person stays capped (#11104)", () => {
  // Every walk, plant and ready check signs up anew under the agents' one invite (project-state tooling/beta/kit.mjs).
  // With the cap's three places spent on 24-25 Nov, the 27 Nov walk's verified account (`<token>.walk@`) was approved
  // and given nothing, so Home and Money showed no balance.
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
  // Still once per account.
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
  // u1 and u4 first time (a line), u2 again (kept silently, so a restarted partner is funded again), u3's token is no
  // longer recorded. No live session is needed: the stack's tool door takes no person token (#12441).
  const expected = [
    { userId: 'u1', first: true },
    { userId: 'u2', first: false },
    { userId: 'u4', first: true },
  ];
  assert.deepEqual(planPartner({ granted, tokens, sessions: new Map() }), expected);
  assert.deepEqual(planPartner({ granted, tokens }), expected);
  assert.deepEqual(planPartner({ granted: {}, tokens }), []);
  assert.deepEqual(planPartner({ granted, tokens: new Set() }), []);
  // One fixed fund id: the partner pays it in once per person, so a repeat pass credits nothing.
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

    // Second pass: still calls the tool door so a restarted svc-bank is re-funded, without logging again.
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
  // Before #12422 the grant went through the person's own session (`testPartner.fund` at the edge), which a tester can
  // call too; the stack's own door is the only way that leaves them unable to add to it.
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
  // A refusal is named, and a refused switch funds nothing.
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

test("the invited list keeps each viewer's last view; only a view in the last 24 hours counts as on (#11046)", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-invited-'));
  const file = betaPaths(dir).invited;
  const now = Date.parse('2026-11-27T06:52:00Z');
  const since = now - INVITED_RECENT_MS;
  assert.equal(INVITED_RECENT_MS, 24 * 3_600_000);
  assert.equal(recordInvited(file, alice, new Date(now - 25 * 3_600_000)), true);
  assert.equal(readInvited(file, { seenSince: since }).size, 0, 'seen 25 hours ago: nobody is on');
  assert.deepEqual([...readInvited(file)], [alice], 'still on the invite list for the invited pass');
  assert.equal(recordInvited(file, alice, new Date(now - 3_600_000)), false, 'a repeat view is not a new viewer');
  assert.deepEqual([...readInvited(file, { seenSince: since })], [alice], 'the repeat view an hour ago counts');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).tokens[alice], new Date(now - 3_600_000).toISOString());
  fs.rmSync(dir, { recursive: true });
});

test('the invited pass runs only on an up stack someone invited has opened, one at a time', () => {
  assert.equal(invitedPassDue({ state: 'up', invited: 1, running: false }), true);
  assert.equal(invitedPassDue({ state: 'up', invited: 0, running: false }), false);
  assert.equal(invitedPassDue({ state: 'up', invited: 1, running: true }), false);
  for (const state of ['down', 'blocked', 'refused', undefined]) assert.equal(invitedPassDue({ state, invited: 1, running: false }), false);
});

// #11217: the pass notes each viewer whose account it approved or funded, for the front to reload their open app.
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

// #12398: a tester can be removed: the token leaves the invite list, is never recorded again, and a pass gives it nothing.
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
  // Even handed a token list that still names alice, a pass that knows she is revoked gives her nothing.
  const both = new Set([alice, bob]);
  const revoked = readRevoked(file);
  assert.deepEqual(planPass({ users, approved: new Map(), pending, tokens: both, granted: {}, revoked }), { approve: ['b1'], fund: [] });
  assert.deepEqual(planPass({ users, approved: full('a1', 'a2', 'b1'), pending: [], tokens: both, granted: {}, revoked }).fund, [
    { userId: 'b1', email: users[2].email, token: bob },
  ]);
  // Her TEST partner grant is no longer kept, and the accounts whose sessions end are exactly hers.
  const granted = { a1: { token: alice }, b1: { token: bob } };
  assert.deepEqual(planPartner({ granted, tokens: readInvited(file) }), [{ userId: 'b1', first: true }]);
  assert.deepEqual(revokePlan({ users, token: alice }), ['a1', 'a2']);
  fs.rmSync(dir, { recursive: true });
});

test('#12399: a viewer the front saw on any request counts as on, but only once invited by the mailbox', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-invited-'));
  const files = betaPaths(dir);
  const now = Date.parse('2026-12-02T06:00:00Z');
  const since = now - INVITED_RECENT_MS;
  const bob = viewerToken('bob@x.io');
  assert.equal(recordInvited(files.invited, alice, new Date(now - 3 * 24 * 3_600_000)), true);
  fs.writeFileSync(
    files.seen,
    JSON.stringify({ tokens: { [alice]: new Date(now - 3_600_000).toISOString(), [bob]: new Date(now).toISOString() } }),
  );
  assert.equal(readInvited(files.invited, { seenSince: since }).size, 0, 'without the front file, the mailbox visit 3 days ago is all');
  assert.deepEqual(
    [...readInvited(files.invited, { seenSince: since, seen: files.seen })],
    [alice],
    'a passkey sign-in an hour ago counts',
  );
  assert.deepEqual([...readInvited(files.invited)], [alice], 'the front never adds anyone to the invite list');
  fs.rmSync(dir, { recursive: true });
});
