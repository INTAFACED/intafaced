import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { viewerToken } from './beta-front.mjs';

import {
  GRANT,
  MAX_FUNDED_PER_PERSON,
  grantRef,
  invitedOwner,
  planPartner,
  planPass,
  readInvited,
  recordInvited,
} from './beta-invited.mjs';

const alice = viewerToken('alice@gmail.com');
const bob = viewerToken('bob@gmail.com');
const tokens = new Set([alice]);
const full = (...ids) => new Map(ids.map((id) => [id, new Set(['full'])]));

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
  assert.equal(grantRef('2f1c7a3e-0000-4000-8000-000000000000'), 'beta-invite-2f1c7a3e-0000-4000-8000-000000000000');
  assert.match(grantRef('2f1c7a3e-0000-4000-8000-000000000000'), /^[A-Za-z0-9-]{4,64}$/);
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
