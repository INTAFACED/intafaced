import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { viewerToken } from './beta-front.mjs';
import { invitedPaths } from './beta-invited.mjs';
import { MAX_TRIES, RETRY_AFTER_MS, TESTNET_GRANT, readTestnet, testnetCandidates, testnetKey, testnetStep } from './beta-testnet.mjs';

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

// Catches: a 25.925291 balance repeatedly dispatching a 25 grant that needs another 1 in gas.
test('a grant reserves activation gas before dispatch or retry without charging an attempt', async () => {
  const w = world({ wallets: { u1: addr(1) }, funderFree: '25.925291', dispatchFails: 1 });
  await w.step([cand('u1')]);
  assert.deepEqual(w.dispatches, []);
  assert.deepEqual(w.records(), []);
  w.deps.spotFree = async () => '26.0';
  await w.step([cand('u1')]);
  assert.deepEqual(w.dispatches, [{ to: addr(1), amount: '25' }]);
  w.clock += RETRY_AFTER_MS;
  w.deps.spotFree = async () => '25.99999999';
  await w.step([]);
  assert.equal(w.records()[0].tries, 1);
  assert.equal(w.dispatches.length, 1);
  w.deps.spotFree = async () => '26';
  await w.step([]);
  assert.equal(w.dispatches.length, 2);
  w.done();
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
