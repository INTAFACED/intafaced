import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { viewerToken } from './beta-front.mjs';
import { MAX_FUNDED_PER_PERSON, invitedPaths } from './beta-invited.mjs';
import {
  giftReports,
  MAX_TRIES,
  RETRY_AFTER_MS,
  TESTNET_GRANT,
  UNKNOWN_AFTER_MS,
  readTestnet,
  OWN_FRESH_MS,
  testnetCandidates,
  testnetKey,
  testnetAddress,
  testnetStep,
} from './beta-testnet.mjs';

const ours = 'zenyoda33-0123456789';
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

test('a tester with a wallet is sent 25 TEST USDC once, recorded under its business key; a walletless one nothing', async () => {
  const w = world({ wallets: { u1: addr(1).toUpperCase().replace('0X', '0x') } });
  await w.step([cand('u0'), cand('u1')]);
  assert.deepEqual(w.dispatches, [{ to: addr(1), amount: '25' }]);
  const doc = readTestnet(w.file);
  assert.deepEqual(Object.keys(doc.accounts), [testnetKey('u1', addr(1))]);
  assert.equal(doc.accounts[testnetKey('u1', addr(1))].state, 'dispatched');
  assert.equal(fs.statSync(w.file).mode & 0o777, 0o600);
  await w.step([cand('u0')]);
  assert.equal(w.dispatches.length, 1);
  w.finishRuns('success');
  await w.step([cand('u0')]);
  assert.equal(w.records()[0].state, 'sent');
  for (let i = 0; i < 3; i++) await w.step([cand('u0')]);
  assert.equal(w.dispatches.length, 1);
  assert.equal(w.records().length, 1);
  assert.match(w.lines.at(-1), /25 TEST USDC on the testnet at 0xa+1 \(run 1001\)/);
  w.done();
});

test('a failed dispatch is retried after a wait, at most MAX_TRIES sends, and a failed run too', async () => {
  const w = world({ wallets: { u1: addr(1) }, dispatchFails: 5 });
  await w.step([cand('u1')]);
  assert.equal(w.records()[0].state, 'failed');
  await w.step([]);
  assert.equal(w.dispatches.length, 1);
  for (let i = 1; i < MAX_TRIES; i++) {
    w.clock += RETRY_AFTER_MS;
    await w.step([]);
  }
  assert.equal(w.dispatches.length, MAX_TRIES);
  assert.match(w.lines.at(-1), new RegExp(`not tried again \\(${MAX_TRIES} of ${MAX_TRIES} tries\\)`));
  w.clock += RETRY_AFTER_MS * 10;
  await w.step([]);
  assert.equal(w.dispatches.length, MAX_TRIES);
  w.done();

  const r = world({ wallets: { u1: addr(1) } });
  await r.step([cand('u1')]);
  r.finishRuns('cancelled');
  await r.step([]);
  assert.equal(r.records()[0].state, 'failed');
  r.clock += RETRY_AFTER_MS;
  await r.step([]);
  assert.equal(r.dispatches.length, 2);
  r.finishRuns('success');
  await r.step([]);
  assert.equal(r.records()[0].state, 'sent');
  r.done();
});

test('a run that ended badly but credited the address, or an address that already holds it, is never sent more', async () => {
  const w = world({ wallets: { u1: addr(1), u2: addr(2) } });
  await w.step([cand('u1')]);
  w.runs.get('1001').status = 'completed';
  w.runs.get('1001').conclusion = 'failure';
  w.balances.set(addr(1), '25');
  await w.step([]);
  assert.equal(w.records()[0].state, 'sent');
  w.balances.set(addr(2), '40.5');
  await w.step([cand('u2')]);
  assert.equal(w.dispatches.length, 1);
  assert.equal(w.records().find((r) => r.userId === 'u2').state, 'sent');
  w.done();
});

test('a crash between the record and the dispatch never sends twice: it waits, then settles from the address', async () => {
  const w = world({ wallets: { u1: addr(1) }, crashOnDispatch: true });
  await assert.rejects(w.step([cand('u1')]), /crash/);
  assert.equal(w.records()[0].state, 'dispatching');
  assert.equal(w.records()[0].tries, 1);
  w.deps.walletOf = async (u) => ({ u1: addr(1), u2: addr(2) })[u] ?? null;
  for (let i = 0; i < 5; i++) {
    w.clock += 60_000;
    await w.step([cand('u2')]);
  }
  assert.equal(w.dispatches.length, 0);
  w.balances.set(addr(1), '25');
  await w.step([]);
  assert.equal(w.records()[0].state, 'sent');
  assert.equal(w.dispatches.length, 0);
  w.done();

  const n = world({ wallets: { u1: addr(1) }, crashOnDispatch: true });
  await assert.rejects(n.step([cand('u1')]), /crash/);
  n.clock += UNKNOWN_AFTER_MS - 1;
  await n.step([]);
  assert.equal(n.records()[0].state, 'dispatching');
  n.clock += 1;
  await n.step([]);
  assert.equal(n.records()[0].state, 'failed');
  n.clock += RETRY_AFTER_MS;
  await n.step([]);
  assert.deepEqual(n.dispatches, [{ to: addr(1), amount: '25' }]);
  assert.equal(n.records()[0].tries, 2);
  n.done();
});

test('a person whose earlier accounts made no wallet still gets their later one sent; never more than the cap', async () => {
  const wallets = Object.fromEntries([2, 3, 4, 5].map((i) => [`m${i}`, addr(10 + i)]));
  const w = world({ wallets });
  const all = Array.from({ length: 6 }, (_, i) => cand(`m${i}`));
  for (let pass = 0; pass < 8; pass++) {
    const sent = new Set(w.records().map((r) => r.userId));
    await w.step(all.filter((c) => !sent.has(c.userId)));
    w.finishRuns();
  }
  assert.deepEqual(
    w
      .records()
      .map((r) => r.userId)
      .sort(),
    ['m2', 'm3', 'm4'],
  );
  assert.equal(w.dispatches.length, MAX_FUNDED_PER_PERSON);
  w.done();
});

// Catches: the cap per person stopping our own agents' next check, or an old account of theirs, its browser long closed, drawing a grant nobody returns (#15975).
test('our own accounts have no cap per person, and only a fresh one is paid', () => {
  const now = Date.parse('2026-11-25T10:30:00Z');
  const at = (ms) => new Date(now - ms).toISOString();
  const users = [{ id: 'fresh', createdAt: at(OWN_FRESH_MS) }, { id: 'old', createdAt: at(OWN_FRESH_MS + 1000) }, { id: 'undated' }].map(
    (u) => ({ ...u, email: `${ours}.${u.id}@local-test.invalid` }),
  );
  const accounts = Object.fromEntries([1, 2, 3].map((i) => [`k${i}`, { userId: `paid${i}`, token: ours, state: 'sent' }]));
  assert.deepEqual(
    testnetCandidates({ users, approved: full('fresh', 'old', 'undated'), tokens: new Set([ours]), accounts, now }).map((c) => c.userId),
    ['fresh'],
  );
});

// Catches: our own accounts, a new one or a retry, using up or holding up the TEST USDC an invited tester is promised.
test('a failed send to our own account is tried again only while the account is fresh', async () => {
  const w = world({ wallets: { o1: addr(1) }, dispatchFails: 9 });
  const retrying = () => giftReports(readTestnet(w.file), {}, w.clock)[0].report.retrying;
  await w.step([{ ...cand('o1', ours), createdAt: new Date(w.clock).toISOString() }]);
  w.clock += RETRY_AFTER_MS;
  assert.equal(retrying(), true);
  await w.step([]);
  assert.equal(w.dispatches.length, 2);
  w.clock += OWN_FRESH_MS;
  assert.equal(retrying(), false);
  await w.step([]);
  assert.equal(w.dispatches.length, 2, 'its browser has closed by now');
  fs.writeFileSync(w.file, JSON.stringify({ accounts: { k: { ...w.records()[0], createdAt: undefined } } }));
  assert.equal(retrying(), false);
  await w.step([]);
  assert.equal(w.dispatches.length, 2, 'a record from before this rule has no sign-up time');
  w.done();
});

test('an invited tester is paid before our own accounts, and those always leave enough for ten more', async () => {
  const w = world({ wallets: { j: addr(1), u: addr(2), v: addr(3) }, funderFree: '285.99' });
  await w.step([cand('j', ours)]);
  assert.deepEqual(w.dispatches, []);
  assert.match(w.lines.at(-1), /under 286 \(25 plus 1 activation gas, and 260 kept for invited testers\)/);
  await w.step([cand('j', ours), cand('u')]);
  assert.deepEqual(w.dispatches, [{ to: addr(2), amount: '25' }]);
  w.finishRuns();
  w.deps.spotFree = async () => '286';
  await w.step([cand('j', ours)]);
  assert.equal(w.dispatches.at(-1).to, addr(1));
  w.finishRuns('cancelled');
  await w.step([]);
  w.clock += RETRY_AFTER_MS;
  w.deps.spotFree = async () => '26';
  await w.step([cand('v')]);
  assert.equal(w.dispatches.at(-1).to, addr(3));
  w.done();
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

test('a funder under the grant sends nothing and says so once in round.log', async () => {
  const w = world({ wallets: { u1: addr(1) }, funderFree: '24.99' });
  await w.step([cand('u1')]);
  await w.step([cand('u1')]);
  assert.equal(w.dispatches.length, 0);
  assert.equal(w.records().length, 0);
  assert.equal(w.lines.length, 1);
  assert.match(w.lines[0], new RegExp(`NOT sent to ${addr(1)}: the funder ${FUNDER} holds 24.99 free TEST USDC, under 26`));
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

// Catches: the sign-up's Arriving track left without the box's send state, a report sent again for nothing, or
// a record the box cannot vouch for (no user, no 0x address) shown to someone.
test('giftReports maps each send to the state the Arriving track reads, once per change', () => {
  const A = '0x' + 'a'.repeat(40);
  const doc = {
    accounts: {
      q: { userId: 'u-q', address: A.toUpperCase().replace('0X', '0x'), state: 'dispatching', tries: 1, at: '2026-12-13T08:00:00.000Z' },
      s: { userId: 'u-s', address: A, state: 'dispatched', tries: 1, runId: '9', at: '2026-12-13T08:01:00.000Z' },
      a: { userId: 'u-a', address: A, state: 'sent', tries: 1, at: '2026-12-13T08:02:00.000Z' },
      f: { userId: 'u-f', address: A, state: 'failed', tries: 1, at: '2026-12-13T08:03:00.000Z' },
      l: { userId: 'u-l', address: A, state: 'failed', tries: 3, at: '2026-12-13T08:04:00.000Z' },
      bad: { userId: 'u-b', address: 'nope', state: 'sent', at: '2026-12-13T08:05:00.000Z' },
    },
  };
  const all = giftReports(doc);
  assert.deepEqual(
    all.map(({ key, report }) => [key, report.state, report.retrying]),
    [
      ['q', 'queued', false],
      ['s', 'sent', false],
      ['a', 'accepted', false],
      ['f', 'failed', true],
      ['l', 'failed', false],
    ],
  );
  assert.equal(all[0].report.address, A, 'the address is reported lower-case');
  assert.deepEqual(all[1].report, { userId: 'u-s', address: A, state: 'sent', retrying: false, at: '2026-12-13T08:01:00.000Z' });

  const reported = Object.fromEntries(
    all.map(({ key, report }) => [key, { state: report.state, retrying: report.retrying, at: report.at }]),
  );
  assert.deepEqual(giftReports(doc, reported), [], 'nothing changed, nothing is sent again');
  doc.accounts.s = { ...doc.accounts.s, state: 'sent', at: '2026-12-13T08:06:00.000Z' };
  assert.deepEqual(
    giftReports(doc, reported).map(({ key, report }) => [key, report.state]),
    [['s', 'accepted']],
  );
});
