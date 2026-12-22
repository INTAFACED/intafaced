import assert from 'node:assert/strict';

import fs from 'node:fs';

import os from 'node:os';
import { removedAtExit } from '../scripts/temp-dir.test-util.mjs';
import path from 'node:path';
import test from 'node:test';
import { READY_WAIT_MS, askMove, betaPaths, provenHead, round } from './beta-host.mjs';
import * as host from './beta-host.mjs';
import { holdOf } from './beta-front.mjs';

const OLD = 'a'.repeat(40);
const CEILING = 400;
const settingsFor = (ceiling) =>
  `LOCAL_STACK_PUBLIC_ORIGIN=https://beta.intafaced.com LOCAL_STACK_USER_VENUE=hl-testnet LOCAL_STACK_LIVE_TEST_NETWORK=on LOCAL_STACK_DESK_OUTSIDE_SOURCES=on LOCAL_STACK_TEST_MARKETS=off LOCAL_STACK_HOSTS=off LOCAL_STACK_SUPPORT_OFFICIAL_CHANNELS=off LOCAL_STACK_SUPPORT_MULE_POLICY=off LOCAL_STACK_TRADE_DEVELOPER_HOSTS=off LOCAL_STACK_TRADE_DEVELOPER_REGIONAL_RULE=off LOCAL_STACK_TRADE_DEVELOPER_DATA_TERMS=off LOCAL_STACK_TRADE_DEVELOPER_BOT_POLICY=off LOCAL_STACK_VALUATION_PRICES=test LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET=${ceiling === null ? 'test' : 'turnkey'} LOCAL_STACK_EMBEDDED_WALLET_WALKERS=zenyoda${ceiling === null ? '' : ` LOCAL_STACK_PAID_SIGNATURES_PER_MONTH=${ceiling}`} LOCAL_STACK_CUSTODY_LAYER=off LOCAL_STACK_PROFILE=launch-desk LOCAL_STACK_CHAIN_HISTORY=3600 LOCAL_STACK_WS_MAX_CONNECTIONS=1000 LOCAL_STACK_WS_PER_IP_MAX_CONNECTIONS=1000 LOCAL_STACK_VENUE_CONNECTION_TTL_SECONDS=86400 LOCAL_STACK_SUPPORT_ATTACHMENT_LIMITS=test`;
const SETTINGS = settingsFor(CEILING);
const NEW = 'b'.repeat(40);
const THIRD = 'c'.repeat(40);
const PASS = { ok: true, lines: ['ok   the Customer page carries the TEST banner ("data-money-mode="test"")'] };

function home() {
  const dir = removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), 'beta-round-')));
  const paths = betaPaths(dir);
  fs.mkdirSync(path.join(paths.checkout, 'tooling', 'beta'), { recursive: true });
  fs.writeFileSync(path.join(paths.checkout, '.git'), 'gitdir: x\n');
  fs.mkdirSync(paths.state, { recursive: true });
  fs.writeFileSync(paths.screening, '{}');
  fs.writeFileSync(paths.settings, `${SETTINGS}\n`);
  return paths;
}
const readStatus = (paths) => JSON.parse(fs.readFileSync(paths.status, 'utf8'));

function fakes(
  paths,
  {
    head = OLD,
    target = NEW,
    proven = { sha: target, run: 1, why: "the head of run 1, main's newest finished journeys run" },
    gate = () => ({ ok: true, why: 'every money step the build served passed passes' }),
    check = PASS,
    checkFor = () => check,
    launch = 0,
    readyAfter = 0,
    warmBefore = true,
    chainNew = false,
    paidCeiling = CEILING,
    checkoutFails = null,
    installFails = null,
    pricesMissing = false,
  } = {},
) {
  let clock = Date.parse('2026-11-23T09:00:00Z');
  let current = head;
  let calls = 0;
  const seen = [];
  const look = (step) => {
    const s = fs.existsSync(paths.status) ? readStatus(paths) : null;
    seen.push({ step, state: s?.state ?? null, shown: holdOf(s) ?? 'app', phase: s?.phase ?? null, took: s?.took ?? null });
  };
  const io = {
    paidCeiling,
    proven: () => proven,
    gate,
    git: (_cwd, ...args) => {
      if (args[0] === 'rev-parse') return { status: 0, stdout: `${args[1] === 'HEAD' ? head : target}\n`, stderr: '' };
      if (args[0] === 'checkout') {
        look('checkout');
        if (args.at(-1) === checkoutFails)
          return { status: 128, stdout: '', stderr: `error: unable to read tree (${checkoutFails.slice(0, 9)})` };
        current = args.at(-1);
      }
      return { status: 0, stdout: '', stderr: '' };
    },
    run: async (_p, cmd, args) => {
      look(cmd === 'pnpm' ? 'install' : args.includes('launch') ? 'launch' : 'stop');
      if (cmd === 'pnpm' && current === installFails) return 1;
      return args.includes('launch') ? launch : 0;
    },
    anvil: () => ({ line: 'anvil: fake', fresh: chainNew }),
    reapAnvil: () => ({ stopped: [], line: null }),
    check: async () => (look('check'), checkFor(current)),
    readied: async () => {
      const first = calls++ === 0;
      if (first && seen.length === 0) return { ok: warmBefore, why: 'before the round' };
      look('readied');
      if (pricesMissing) return { ok: false, answered: true, why: "none of the venue's 27 markets has a price yet" };
      return calls - 1 > readyAfter ? { ok: true, why: '20 of 27 markets have a price' } : { ok: false, why: 'none yet' };
    },
    sleep: async (ms) => {
      clock += ms;
    },
    now: () => clock,
  };
  return { io, seen };
}

test('an update round: status reads updating, and the front shows its updating page, from before the checkout moves until the new stack is readied', async () => {
  const paths = home();
  fs.writeFileSync(
    paths.status,
    JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T06:00:00Z', upSince: '2026-11-23T04:00:00Z' }),
  );
  const { io, seen } = fakes(paths, { readyAfter: 3 });
  const end = await round(paths, io);
  assert.deepEqual(
    seen.map((s) => s.step),
    ['checkout', 'install', 'launch', 'check', 'readied', 'readied', 'readied', 'readied', 'readied'],
  );
  for (const s of seen) assert.deepEqual([s.state, s.shown], ['updating', 'updating'], s.step);
  assert.equal(end.state, 'up');
  assert.equal(end.sha, NEW);
  assert.equal(end.upSince, '2026-11-23T09:00:40.000Z', 'up since the new stack was readied, not since before the update');
  assert.equal(holdOf(readStatus(paths)), null, 'the app is shown once it is up');
});

test('a stack that never readies is down after the wait, never up, and the front keeps it closed', async () => {
  const paths = home();
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T06:00:00Z' }));
  const { io, seen } = fakes(paths, { readyAfter: Infinity });
  const end = await round(paths, io);
  assert.equal(end.state, 'down');
  assert.match(end.reason, /not readied 5 minutes after the launch: none yet/);
  assert.equal(seen.filter((s) => s.step === 'readied').length, 2 * (READY_WAIT_MS / 10_000 + 1));
  assert.equal(end.refused.sha, NEW);
  assert.equal(holdOf(readStatus(paths)), 'closed');
});

test('the TEST funds check still decides first: a failed check stops the stack and refuses, whatever readied says', async () => {
  const paths = home();
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T06:00:00Z' }));
  const { io, seen } = fakes(paths, { check: { ok: false, lines: ['FAIL svc-x names https://api.real.xyz'] } });
  const end = await round(paths, io);
  assert.equal(end.state, 'refused');
  assert.ok(seen.some((s) => s.step === 'stop'));
  assert.ok(!seen.some((s) => s.step === 'readied'));
  assert.equal(holdOf(readStatus(paths)), 'closed');
});

test("the beta moves only to the head of main's newest finished journeys run, never to a main no run finished on", async () => {
  const paths = home();
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T08:30:00Z' }));
  const run = (sha) => ({ sha, run: 7, why: "the head of run 7, main's newest finished journeys run" });
  const moved = await round(paths, fakes(paths, { proven: run(THIRD) }).io);
  assert.equal(moved.sha, THIRD);
  assert.equal(moved.mainAt, NEW);
  assert.match(moved.why, /the head of run 7/);
  for (const proven of [run(THIRD), { sha: null, why: "main's finished journeys runs are unread (gh: 502), so the beta stays" }]) {
    const { io, seen } = fakes(paths, { head: THIRD, proven });
    const end = await round(paths, io);
    assert.ok(!steps(seen).includes('checkout'), 'the checkout does not move');
    assert.equal(end.sha, THIRD);
    assert.match(end.why, proven.sha ? /^serves the head of run 7/ : /unread \(gh: 502\)/);
  }
});

test("provenHead: a cancelled run, one without its merged report, or one missing a shard's report is passed over", () => {
  const runs = [
    { id: 5, run_number: 50, head_sha: 'e', status: 'completed', conclusion: 'cancelled' },
    { id: 4, run_number: 40, head_sha: 'd', status: 'completed', conclusion: 'failure' },
    { id: 3, run_number: 30, head_sha: 'c', status: 'completed', conclusion: 'failure' },
    { id: 2, run_number: 20, head_sha: 'b', status: 'completed', conclusion: 'success' },
  ];
  const shards = (n) => Array.from({ length: n }, (_, i) => `real-app-journeys-shard-${i + 1}`);
  const jobs = [{ name: 'Journeys (shard 1 of 2)' }, { name: 'Journeys (shard 2 of 2)' }];
  const reports = { 4: shards(2), 3: ['real-app-journeys', ...shards(1)], 2: ['real-app-journeys', ...shards(2)] };
  const got = provenHead(runs, (id) => ({ jobs, artifacts: reports[id] }));
  assert.deepEqual([got.sha, got.run], ['b', 20]);
  assert.equal(provenHead(runs.slice(0, 2), (id) => ({ jobs, artifacts: reports[id] ?? [] })).sha, null);
  assert.equal(provenHead(runs, (id) => ({ jobs: null, artifacts: reports[id] })).sha, null, 'jobs unread: not whole');
});

const RUN_21298 = { id: 47922213633, run_number: 21298 };
const RUN_21263 = { id: 47897346928, run_number: 21263 };
const RUN_PASSED = { id: 47000000001, run_number: 21000 };
const SHA_21298 = '3a7508e919b68e450609583fbc402d3c5f900efb';
const SHA_21263 = '2ad26d109c' + '0'.repeat(30);
const SHA_PASSED = 'd'.repeat(40);
const MONEY = { 'J-agents-21#2': true, 'J-agents-21#3': true, 'J-charts-desk-01#1': false };
const history = (runs) => ({
  version: 1,
  runs: Object.fromEntries(runs.map(([r, passed]) => [r.id, { number: r.run_number, attempt: 1, passed }])),
});
const gateOver = (servedSha, { histories = null, runsBySha = null } = {}) => {
  const runOf = (sha) => (runsBySha ?? { [SHA_21298]: RUN_21298, [SHA_21263]: RUN_21263, [SHA_PASSED]: RUN_PASSED })[sha] ?? null;
  const files = histories ?? {
    [RUN_21298.id]: history([
      [RUN_21298, ['J-agents-21#2']],
      [RUN_21263, ['J-agents-21#2']],
    ]),
    [RUN_PASSED.id]: history([[RUN_PASSED, ['J-agents-21#2', 'J-agents-21#3', 'J-charts-desk-01#1']]]),
  };
  const read = [];
  const gate = host.moneyGate({
    sha: SHA_21298,
    served: servedSha,
    runOf,
    historyOf: (run) => (read.push(run.run_number), files[run.id] ?? null),
    money: MONEY,
  });
  return { gate, read };
};

test('#14660: run 21298 over a build whose money steps passed is refused, naming the step; over a build that failed it too, it goes ahead', () => {
  const refused = gateOver(SHA_PASSED).gate;
  assert.equal(refused.ok, false);
  assert.deepEqual(refused.lost, ['J-agents-21#3'], 'a money step lost; the non-money step lost too is not counted');
  assert.match(
    refused.why,
    /^1 money step that passed on run 21000 \(the build served, ddddddddd\) did not pass on run 21298 \(3a7508e91\): J-agents-21#3; the beta stays on ddddddddd$/,
  );
  const { gate: ahead, read } = gateOver(SHA_21263);
  assert.equal(ahead.ok, true, ahead.why);
  assert.deepEqual(read, [21298]);
  assert.equal(gateOver(SHA_21298).gate.ok, true, 'the build served itself');
});

test('#14660: a target nothing judged is refused; a served build with no run at all is no reason to stay; unread passes refuse', () => {
  assert.match(
    gateOver(SHA_PASSED, { runsBySha: { [SHA_PASSED]: RUN_PASSED } }).gate.why,
    /^3a7508e91 has no finished journeys run on main/,
  );
  assert.equal(
    gateOver(SHA_PASSED, { histories: { [RUN_PASSED.id]: history([[RUN_PASSED, []]]) } }).gate.ok,
    false,
    'no stored passes on the target',
  );
  const unjudged = gateOver('e'.repeat(40)).gate;
  assert.equal(unjudged.ok, true);
  assert.match(unjudged.why, /has no finished journeys run to compare/);
  const servedUnread = gateOver(SHA_PASSED, { histories: { [RUN_21298.id]: history([[RUN_21298, []]]) } }).gate;
  assert.equal(servedUnread.ok, false);
  assert.match(servedUnread.why, /run 21000 on the build served, ddddddddd, stored no passes/);
  assert.deepEqual(host.moneyLost(['J-new-01#1', 'J-charts-desk-01#1'], [], MONEY), ['J-new-01#1']);
});

const invite = (paths, used = '2026-11-23T08:30:00Z') => {
  fs.writeFileSync(paths.invited, JSON.stringify({ kind: 'intafaced-beta-invited', tokens: { tester1: '2026-11-22T10:00:00Z' } }));
  fs.writeFileSync(paths.seen, JSON.stringify({ tokens: { tester1: used } }));
};
const steps = (seen) => seen.map((s) => s.step);

test('a moved commit that fails its check goes back to the last good commit, which it refuses until main moves past it', async () => {
  const paths = home();
  invite(paths);
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-22T08:00:00Z' }));
  const bad = { ok: false, lines: ['FAIL svc-x names https://api.real.xyz'] };
  const { io, seen } = fakes(paths, { checkFor: (sha) => (sha === NEW ? bad : PASS) });
  const end = await round(paths, io);
  assert.deepEqual(steps(seen).slice(0, 4), ['checkout', 'install', 'launch', 'check'], 'the new commit is tried first');
  assert.ok(steps(seen).slice(4).includes('stop'), 'the failed stack is stopped');
  const back = steps(seen).slice(steps(seen).lastIndexOf('checkout'));
  assert.deepEqual(back.slice(0, 4), ['checkout', 'install', 'launch', 'check'], 'then the last good one is started');
  assert.equal(back.at(-1), 'readied');
  for (const s of seen) assert.equal(s.shown, 'updating', `${s.step}: testers see the updating page, never the failed build`);
  assert.equal(end.state, 'up');
  assert.equal(end.sha, OLD);
  assert.equal(end.refused.sha, NEW);
  assert.match(end.refused.reason, /the TEST funds check failed/);
  assert.match(end.why, /back on the last good commit aaaaaaaaa: main bbbbbbbbb failed its check/);
  askMove(paths);
  const held = await round(paths, fakes(paths, { head: OLD, target: NEW }).io);
  assert.equal(held.sha, OLD);
  assert.equal(held.refused.sha, NEW);
  assert.match(held.why, /main bbbbbbbbb is refused/);
  askMove(paths);
  const past = await round(paths, fakes(paths, { head: OLD, target: THIRD }).io);
  assert.equal(past.sha, THIRD);
  assert.equal(past.state, 'up');
  assert.equal(past.refused ?? null, null, 'forgotten once main moved past it');
});
