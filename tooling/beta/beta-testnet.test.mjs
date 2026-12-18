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
  liveDeps,
  readTestnet,
  info,
  judgeAccount,
  judgeLive,
  JUDGE_LIVE_MS,
  testnetCandidates,
  testnetKey,
  testnetAddress,
  testnetStep,
  units,
} from './beta-testnet.mjs';

const alice = viewerToken('alice@gmail.com');
const bob = viewerToken('bob@gmail.com');
const tokens = new Set([alice]);
const full = (...ids) => new Map(ids.map((id) => [id, new Set(['full'])]));
const FUNDER = '0x47e03ee499ba8efff97d8e6459ae2c64e8b28dc6';
const addr = (n) => `0x${String(n).padStart(40, 'a')}`;

function keepWalk(w, email, address) {
  const lock = path.join(w.dir, 'walk.lock');
  fs.writeFileSync(lock, String(process.pid));
  const at = new Date(w.clock - 600_000);
  fs.utimesSync(lock, at, at);
  const dir = path.join(w.dir, 'desk-walk', 'atlas-202611251000');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'device.json');
  fs.writeFileSync(file, JSON.stringify({ who: { email }, wallet: { id: 'wallet', address }, credentials: [{}] }));
  return { lock, file };
}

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

test("the daily check's own fresh accounts are not held by the per-person cap; any other account of that invite still is", async () => {
  const judge = 'zenyoda33-0123456789';
  const local = new Set([judge]);
  const email = (i) => `${judge}.ready2026112510${String(i).padStart(2, '0')}@local-test.invalid`;
  assert.equal(judgeAccount(email(1), judge), true);
  assert.equal(judgeAccount(`${judge}.demo1@local-test.invalid`, judge), false);
  assert.equal(judgeAccount(`${alice}.ready202611251000@local-test.invalid`, alice), false);
  assert.equal(judgeAccount(`${judge}.ready1@local-test.invalid`, judge), false);
  const users = [1, 2, 3, 4, 5].map((i) => ({ id: `j${i}`, email: email(i) }));
  users.push({ id: 'd1', email: `${judge}.demo1@local-test.invalid` });
  const approved = full(...users.map((u) => u.id));
  const records = Object.fromEntries([1, 2, 3].map((i) => [`k${i}`, { userId: `j${i}`, token: judge, state: 'sent' }]));
  assert.deepEqual(
    testnetCandidates({ users, approved, tokens: local, accounts: records, now: Date.UTC(2026, 10, 25, 10, 10) }).map((c) => c.userId),
    ['j4', 'j5'],
  );
  const w = world({ wallets: { j4: addr(44), d1: addr(45) } });
  fs.writeFileSync(w.file, JSON.stringify({ accounts: records }));
  w.clock = Date.UTC(2026, 10, 25, 10, 10);
  keepWalk(w, email(4), addr(44));
  await w.step([{ userId: 'j4', email: email(4), token: judge }]);
  assert.equal(w.dispatches.length, 1);
  w.finishRuns();
  await w.step([]);
  await w.step([{ userId: 'd1', email: `${judge}.demo1@local-test.invalid`, token: judge }]);
  assert.equal(w.dispatches.length, 1);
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

// Catches: an unattended signup consuming an uncapped grant ahead of an invited tester.
test('a fresh timestamp alone does not fund an unattended walk or block the next invited tester', async () => {
  const w = world({ wallets: { j: addr(1), u: addr(2) } });
  const token = 'zenyoda33-0123456789';
  const judge = { userId: 'j', email: token + '.ready202611250400@local-test.invalid', token };
  await w.step([judge, cand('u')]);
  assert.deepEqual(w.dispatches, [{ to: addr(2), amount: '25' }]);
  w.done();
});

// Catches: another wallet or a discarded passkey receiving an unrecoverable grant.
test('only a live walk with the matching saved wallet can use the uncapped grant, including on retry', async () => {
  const email = 'zenyoda33-0123456789.ready202611250400@local-test.invalid';
  const judge = { userId: 'j', token: email.split('.')[0], email };
  const w = world({ wallets: { j: addr(1), u: addr(2) }, dispatchFails: 1 });
  w.deps.userOf = () => ({ email });
  const { file, lock } = keepWalk(w, email, addr(3));
  await w.step([judge]);
  assert.equal(w.dispatches.length, 0, 'the kept device is for another address');
  const kept = JSON.parse(fs.readFileSync(file));
  kept.wallet.address = addr(1);
  fs.writeFileSync(file, JSON.stringify({ ...kept, credentials: [] }));
  await w.step([judge]);
  assert.equal(w.dispatches.length, 0, 'no signing credential');
  fs.writeFileSync(file, JSON.stringify(kept));
  await w.step([judge]);
  assert.equal(w.records()[0].state, 'failed');
  w.clock += RETRY_AFTER_MS;
  fs.unlinkSync(lock);
  await w.step([cand('u')]);
  assert.deepEqual(
    w.dispatches.map((d) => d.to),
    [addr(1), addr(2)],
  );
  assert.equal(giftReports(readTestnet(w.file))[0].report.retrying, false);
  w.done();
});

// Catches: an expired retry sending twice after a delayed credit.
test('the original walk can retry a failed dispatch, but an expired walk can only reconcile a late credit', async () => {
  const w = world({ wallets: { j: addr(1) }, dispatchFails: 2 });
  const token = 'zenyoda33-0123456789';
  const email = token + '.ready202611250400@local-test.invalid';
  w.deps.userOf = () => ({ email });
  keepWalk(w, email, addr(1));
  await w.step([{ userId: 'j', token, email }]);
  w.clock += RETRY_AFTER_MS;
  await w.step([]);
  assert.equal(w.dispatches.length, 2);
  w.clock += JUDGE_LIVE_MS;
  w.balances.set(addr(1), '25');
  await w.step([]);
  assert.equal(w.records()[0].state, 'sent');
  assert.equal(w.dispatches.length, 2);
  w.done();
});

// Catches: a late send after the browser closes between the balance check and dispatch.
test('a walk closing during the venue read cannot receive a late dispatch, but an accepted run still settles', async () => {
  const email = 'zenyoda33-0123456789.ready202611250400@local-test.invalid';
  const judge = { userId: 'j', token: email.split('.')[0], email };
  const w = world({ wallets: { j: addr(1) } });
  const { lock } = keepWalk(w, email, addr(1));
  w.deps.usdcAt = async () => {
    fs.unlinkSync(lock);
    return '0';
  };
  await w.step([judge]);
  assert.equal(w.dispatches.length, 0);
  assert.deepEqual(w.records(), []);
  keepWalk(w, email, addr(1));
  w.deps.usdcAt = async () => '0';
  await w.step([judge]);
  fs.unlinkSync(lock);
  w.finishRuns();
  await w.step([]);
  assert.equal(w.records()[0].state, 'sent');
  w.done();
});

// Catches: a finished 48-hour tester getting a grant after releasing its passkey.
test('a first visit must own the exact wallet while running, before its device is written', async () => {
  const email = 'zenyoda33-0123456789.ready202611250400@local-test.invalid';
  const judge = { userId: 'j', token: email.split('.')[0], email };
  const w = world({ wallets: { j: addr(1) } });
  const { file } = keepWalk(w, email, addr(1));
  const record = JSON.parse(fs.readFileSync(file));
  fs.unlinkSync(file);
  const dir = path.join(w.dir, 'testers', '202611250400');
  fs.mkdirSync(dir, { recursive: true });
  const save = (firstRunning) => fs.writeFileSync(path.join(dir, 'tester.json'), JSON.stringify({ ...record, firstRunning }));
  save(false);
  await w.step([judge]);
  assert.equal(w.dispatches.length, 0);
  save(true);
  await w.step([judge]);
  assert.equal(w.dispatches.length, 1);
  w.done();
});

// Catches: the phone borrowing the laptop signup window or missing a grant across a minute boundary.
test('ready funds laptop and phone across a minute boundary only while their own signup awaits the wallet', async () => {
  const w = world({ wallets: { j: addr(1), k: addr(2), old: addr(3) } });
  const token = 'zenyoda33-0123456789';
  const guest = (userId, minute) => ({ userId, token, email: token + '.ready2026112504' + minute + '@local-test.invalid' });
  const { file } = keepWalk(w, 'unrelated', addr(4));
  fs.unlinkSync(file);
  const dir = path.join(w.dir, 'ready', 'run');
  fs.mkdirSync(dir, { recursive: true });
  const mark = (name, ms) => {
    const p = path.join(dir, name);
    fs.writeFileSync(p, '');
    const at = new Date(w.clock + ms);
    fs.utimesSync(p, at, at);
  };
  mark('01-invite.png', 61000);
  mark('02-signup.png', 69000);
  mark('phone-01-invite.png', 72000);
  mark('phone-02-signup.png', 79000);
  const start = w.clock;
  w.clock += 90000;
  w.deps.userOf = (id) => ({ createdAt: new Date(start + { j: 64000, k: 75000, old: 54000 }[id]).toISOString() });
  await w.step([guest('old', '00'), guest('j', '00')]);
  assert.deepEqual(
    w.dispatches.map((d) => d.to),
    [addr(1)],
  );
  w.finishRuns();
  mark('03-wallet.png', 0);
  await w.step([guest('k', '01')]);
  assert.deepEqual(
    w.dispatches.map((d) => d.to),
    [addr(1), addr(2)],
  );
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

test('amounts are compared as scaled integers, and the live reads sum perps and spot USDC', async () => {
  assert.equal(units('25'), units('25.0'));
  assert.ok(units('24.999999999') < units('25'));
  assert.throws(() => units('-1'));
  assert.throws(() => units('1e3'));
  const answers = {
    clearinghouseState: { marginSummary: { accountValue: '20.5' } },
    spotClearinghouseState: { balances: [{ coin: 'USDC', total: '286.0', hold: '1.5' }] },
  };
  const fetchImpl = async (_url, init) => ({ ok: true, json: async () => answers[JSON.parse(init.body).type] });
  const deps = liveDeps({ fetchImpl });
  assert.equal(await deps.usdcAt(addr(1)), '306.5');
  assert.equal(await deps.spotFree(FUNDER), '284.5');
});

test('a testnet read the shared address answers 429 is tried again after 2, 4 and 8 s; a fourth 429 stops the pass', async () => {
  const run = async (codes) => {
    const waits = [];
    let calls = 0;
    const fetchImpl = async () => {
      const status = codes[calls++] ?? 200;
      return { ok: status === 200, status, json: async () => ({ calls }) };
    };
    try {
      return { out: await info({ type: 'spotClearinghouseState', user: '0xa' }, fetchImpl, async (ms) => waits.push(ms)), waits, calls };
    } catch (e) {
      return { error: e.message, waits, calls };
    }
  };
  assert.deepEqual(await run([429, 429, 200]), { out: { calls: 3 }, waits: [2000, 4000], calls: 3 });
  assert.deepEqual(await run([429, 429, 429, 429]), {
    error: 'testnet info spotClearinghouseState: HTTP 429',
    waits: [2000, 4000, 8000],
    calls: 4,
  });
  assert.deepEqual(await run([500]), { error: 'testnet info spotClearinghouseState: HTTP 500', waits: [], calls: 1 });
});

test("a judge account whose walk has ended is never sent: the walk's passkey is gone, so the grant would strand", () => {
  const judge = 'zenyoda33-0123456789';
  const at = Date.UTC(2026, 10, 25, 14, 2);
  const email = `${judge}.ready202611251402@local-test.invalid`;
  assert.equal(judgeLive(email, at + 60_000), true);
  assert.equal(judgeLive(email, at + JUDGE_LIVE_MS), true);
  assert.equal(judgeLive(email, at + JUDGE_LIVE_MS + 1), false);
  assert.equal(judgeLive(email, at - JUDGE_LIVE_MS - 60_000), false, 'a stamp far in the future is not live either');
  assert.equal(judgeLive(`${judge}.demo1@local-test.invalid`, at), false);
  const users = [
    { id: 'old', email },
    { id: 'new', email: `${judge}.ready202611260000@local-test.invalid` },
    { id: 'demo', email: `${judge}.demo1@local-test.invalid` },
  ];
  const approved = full('old', 'new', 'demo');
  assert.deepEqual(
    testnetCandidates({ users, approved, tokens: new Set([judge]), accounts: {}, now: Date.UTC(2026, 10, 26, 0, 5) }).map((c) => c.userId),
    ['new', 'demo'],
    'the ended walk is skipped; a live walk and an ordinary account of the invite are not',
  );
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
