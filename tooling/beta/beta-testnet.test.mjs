import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { viewerToken } from './beta-front.mjs';
import { invitedPaths } from './beta-invited.mjs';
import {
  MAX_TRIES,
  RETRY_AFTER_MS,
  TESTNET_GRANT,
  readTestnet,
  testnetCandidates,
  testnetKey,
  testnetAddress,
  testnetStep,
} from './beta-testnet.mjs';

const alice = viewerToken('alice@gmail.com');
const bob = viewerToken('bob@gmail.com');
const tokens = new Set([alice]);
const full = (...ids) => new Map(ids.map((id) => [id, new Set(['full'])]));
const FUNDER = '0x47e03ee499ba8efff97d8e6459ae2c64e8b28dc6';
const addr = (n) => `0x${String(n).padStart(40, 'a')}`;

function world({ wallets = {}, funderFree = '286', dispatchFails = 0, crashOnDispatch = false } = {}) {
  const w = { dispatches: [], balances: new Map(), runs: new Map(), lines: [], clock: Date.parse('2026-11-25T04:00:00Z') };
  let fails = dispatchFails;
  let crash = crashOnDispatch;
  w.deps = {
    walletOf: async (userId) => wallets[userId] ?? null,
    usdcAt: async (a) => w.balances.get(a) ?? '0',
    funderAddress: async () => FUNDER,
    spotFree: async () => funderFree,
    dispatch: async (to, amount) => {
      if (crash) {
        crash = false;
        throw new Error('crash: the pass died here');
      }
      w.dispatches.push({ to, amount });
      if (fails > 0) {
        fails -= 1;
        return { ok: false, why: 'gh exit 1: HTTP 502' };
      }
      const id = String(1000 + w.dispatches.length);
      w.runs.set(id, { to, amount, status: 'queued' });
      return { ok: true, runId: id };
    },
    runOf: async (id) => w.runs.get(id) ?? null,
  };
  w.finishRuns = (conclusion = 'success') => {
    for (const r of w.runs.values()) {
      if (r.status === 'completed') continue;
      Object.assign(r, { status: 'completed', conclusion });
      if (conclusion === 'success') w.balances.set(r.to, String(Number(w.balances.get(r.to) ?? '0') + Number(r.amount)));
    }
  };
  w.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-testnet-'));
  w.file = invitedPaths(w.dir).testnet;
  w.step = (candidates) => testnetStep({ file: w.file, candidates, deps: w.deps, log: (l) => w.lines.push(l), now: () => w.clock });
  w.records = () => Object.values(readTestnet(w.file).accounts);
  w.done = () => fs.rmSync(w.dir, { recursive: true });
  return w;
}
const cand = (userId, token = alice) => ({ userId, email: `${token}.${userId}@local-test.invalid`, token });

test('only an invited account cleared to trade, with no send yet and under the per-person cap, is a candidate', () => {
  const users = [
    { id: 'u1', email: `${alice}.1@local-test.invalid` },
    { id: 'u2', email: `${bob}.1@local-test.invalid` },
    { id: 'u3', email: `${alice}.3@local-test.invalid` },
    { id: 'u5', email: `${alice}.5@local-test.invalid` },
    { id: 'u4', email: 'pubx@local-test.invalid' },
  ];
  const approved = new Map([...full('u1', 'u2', 'u4'), ['u3', new Set(['basic'])]]);
  assert.deepEqual(
    testnetCandidates({ users, approved, tokens, accounts: {} }).map((c) => c.userId),
    ['u1', 'u3'],
  );
  assert.deepEqual(
    testnetCandidates({ users, approved, tokens, accounts: { k: { userId: 'u1', token: alice } } }).map((c) => c.userId),
    ['u3'],
  );
  const many = Array.from({ length: 6 }, (_, i) => ({ id: `m${i}`, email: `${alice}.${i}@local-test.invalid` }));
  const all = full(...many.map((u) => u.id));
  assert.equal(testnetCandidates({ users: many, approved: all, tokens, accounts: {} }).length, many.length);
  const two = { a: { userId: 'm0', token: alice, state: 'sent' }, b: { userId: 'm1', token: alice, state: 'failed' } };
  assert.deepEqual(
    testnetCandidates({ users: many, approved: all, tokens, accounts: two }).map((c) => c.userId),
    ['m2', 'm3', 'm4', 'm5'],
  );
  const three = { ...two, c: { userId: 'm2', token: alice, state: 'dispatched' } };
  assert.deepEqual(testnetCandidates({ users: many, approved: all, tokens, accounts: three }), []);
  assert.deepEqual(TESTNET_GRANT, { asset: 'USDC', amount: '25' });
  assert.equal(testnetKey('u1', '0xAbC'), 'beta-testnet:u1:0xabc');
});

test('a funder under the grant sends nothing and says so once in round.log', async () => {
  const w = world({ wallets: { u1: addr(1) }, funderFree: '24.99' });
  await w.step([cand('u1')]);
  await w.step([cand('u1')]);
  assert.equal(w.dispatches.length, 0);
  assert.equal(w.records().length, 0);
  assert.equal(w.lines.length, 1);
  assert.match(w.lines[0], new RegExp(`NOT sent to ${addr(1)}: the funder ${FUNDER} holds 24.99 free TEST USDC, under 25`));
  assert.match(w.lines[0], /its one faucet claim is spent/);
  assert.match(w.lines[0], /only a send from another funded testnet account refills it/);
  w.done();
});

test("a tester's own browser wallet, connected and signed for, is the address sent to when they made no embedded wallet (#11067)", () => {
  const live = (address, connectedAt, status = 'live') => ({
    address,
    chainId: 421614,
    connectedAt,
    expiresAt: '2026-12-27T00:00:00.000Z',
    status,
    holdsKey: false,
  });
  assert.equal(testnetAddress({ embedded: addr(1), connections: [live(addr(2), '2026-11-27T09:00:00.000Z')] }), addr(1));
  assert.equal(
    testnetAddress({
      embedded: null,
      connections: [
        live(addr(2), '2026-11-27T08:00:00.000Z'),
        live(addr(3), '2026-11-27T09:00:00.000Z'),
        live(addr(4), '2026-11-27T10:00:00.000Z', 'expired'),
      ],
    }),
    addr(3),
  );
  assert.equal(
    testnetAddress({
      embedded: null,
      connections: [live(addr(4), '2026-11-27T10:00:00.000Z', 'expired'), live(addr(5), '2026-11-27T10:00:00.000Z', 'blocked')],
    }),
    null,
  );
  assert.equal(testnetAddress({ embedded: null, connections: [] }), null);
  assert.equal(testnetAddress({ embedded: null, connections: undefined }), null);
});

test('a send the venue accepted is counted as delivered and never re-sent even if the recipient moved the balance and the run ended badly', async () => {
  const w = world({ wallets: { u1: addr(1) } });
  w.deps.runAccepted = async (id) => id === '1001';
  await w.step([cand('u1')]);
  assert.equal(w.dispatches.length, 1);
  w.runs.get('1001').status = 'completed';
  w.runs.get('1001').conclusion = 'failure';
  w.balances.set(addr(1), '0');
  await w.step([]);
  assert.equal(w.records()[0].state, 'sent');
  for (let i = 0; i < MAX_TRIES; i++) {
    w.clock += RETRY_AFTER_MS * 2;
    await w.step([cand('u1')]);
  }
  assert.equal(w.dispatches.length, 1);
  w.done();
});
