import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

import fs from 'node:fs';
import http from 'node:http';

import os from 'node:os';
import { removedAtExit } from '../scripts/temp-dir.test-util.mjs';
import path from 'node:path';
import test from 'node:test';
import { READY_WAIT_MS, askBack, askKeep, askMove, betaPaths, provenHead, round, statusLine, venueReadied } from './beta-host.mjs';
import * as host from './beta-host.mjs';
import { holdOf } from './beta-front.mjs';
import { stepsLeft } from './steps-left.mjs';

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

test('a database served custody on is kept aside once, so svc-ledger starts custody off on a fresh book (#11019)', async () => {
  const paths = home();
  const records = (custodyLayer) =>
    fs.writeFileSync(path.join(paths.state, 'run', 'processes.json'), JSON.stringify({ ledger: { pid: 1, custodyLayer } }));
  fs.mkdirSync(path.join(paths.state, 'run'), { recursive: true });
  fs.mkdirSync(path.join(paths.state, 'data', 'postgres'), { recursive: true });
  fs.writeFileSync(path.join(paths.state, 'data', 'postgres', 'PG_VERSION'), '16\n');
  records('on');
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, upSince: '2026-11-23T04:00:00Z' }));
  const { io, seen } = fakes(paths, { target: OLD });
  const end = await round(paths, io);
  assert.equal(end.state, 'up');
  assert.deepEqual(seen.map((s) => s.step).slice(0, 3), ['stop', 'stop', 'launch'], 'stopped whole before the move, then launched');
  assert.equal(fs.existsSync(path.join(paths.state, 'data')), false, 'the custody-on database no longer serves');
  const kept = fs.readdirSync(paths.state).filter((n) => n.startsWith('data-custody-on-'));
  assert.equal(kept.length, 1);
  assert.equal(fs.readFileSync(path.join(paths.state, kept[0], 'postgres', 'PG_VERSION'), 'utf8'), '16\n', 'kept, never deleted');
  assert.match(
    fs.readFileSync(paths.log, 'utf8'),
    /custody: the database was served custody on, so it is kept at .*data-custody-on-\d{8}T\d{6}Z/,
  );
  fs.mkdirSync(path.join(paths.state, 'data', 'postgres'), { recursive: true });
  records('off');
  await round(paths, fakes(paths, { target: OLD }).io);
  assert.equal(fs.existsSync(path.join(paths.state, 'data', 'postgres')), true);
  assert.equal(fs.readdirSync(paths.state).filter((n) => n.startsWith('data-custody-')).length, 1);
});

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

test("a stack on the owner's wallet provider is stopped and started whole on the TEST provider while the paid-signature ceiling is blank (#11092, #11567)", async () => {
  const paths = home();
  fs.writeFileSync(paths.settings, `${settingsFor(CEILING)}\n`);
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-27T06:00:00Z' }));
  const { io, seen } = fakes(paths, { head: OLD, target: OLD, paidCeiling: null });
  const end = await round(paths, io);
  assert.equal(end.state, 'up');
  assert.ok(
    seen.some((s) => s.step === 'stop'),
    'a marker with LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET=turnkey restarts the stack',
  );
  assert.equal(
    fs.readFileSync(paths.settings, 'utf8'),
    `${settingsFor(null)}\n`,
    'a blank ceiling starts the TEST provider, no ceiling set',
  );
  const status = JSON.parse(fs.readFileSync(paths.status, 'utf8'));
  assert.equal(status.walletProvider, 'test', 'status.json names the provider on');
  assert.match(status.invitesRefused, /TEST wallet provider/);
});

test("a stack on the TEST provider is stopped and started whole on the owner's wallet provider once the paid-signature ceiling is set; invites open (#11092, #11567)", async () => {
  const paths = home();
  fs.writeFileSync(paths.settings, `${settingsFor(null)}\n`);
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-27T06:00:00Z' }));
  const { io, seen } = fakes(paths, { head: OLD, target: OLD, paidCeiling: CEILING });
  const end = await round(paths, io);
  assert.equal(end.state, 'up');
  assert.ok(
    seen.some((s) => s.step === 'stop'),
    'a marker with LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET=test restarts the stack',
  );
  const marker = fs.readFileSync(paths.settings, 'utf8');
  assert.equal(marker, `${settingsFor(CEILING)}\n`);
  assert.match(marker, / LOCAL_STACK_EMBEDDED_WALLET_WALKERS=zenyoda /, "the walkers' wallets stay on the TEST provider");
  assert.match(marker, / LOCAL_STACK_PAID_SIGNATURES_PER_MONTH=400 /, 'the ceiling reaches the stack');
  const status = JSON.parse(fs.readFileSync(paths.status, 'utf8'));
  assert.equal(status.walletProvider, 'turnkey', 'status.json names the provider on');
  assert.equal(status.invitesRefused, null);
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

// Catches: the first run on main that leaves hidden screens' tests for the night refuses every new build, so the beta stops
// updating (run 29514, 312 steps, 18 Dec 2026); a step the run did run and lose must still hold it.
test('#16127: a money step whose test waits for the night run is not lost, one that ran and failed is', () => {
  const over = (leftForNight) => {
    const target = history([[RUN_21298, ['J-agents-21#2']]]);
    target.runs[RUN_21298.id].leftForNight = leftForNight;
    const served = history([[RUN_PASSED, ['J-agents-21#2', 'J-agents-21#3']]]);
    return gateOver(SHA_PASSED, { histories: { [RUN_21298.id]: target, [RUN_PASSED.id]: served } }).gate;
  };
  assert.equal(over(['J-agents-21#3']).ok, true, over(['J-agents-21#3']).why);
  assert.deepEqual(over(['J-agents-21#1']).lost, ['J-agents-21#3']);
});

// Catches: the tests of 159 money steps leave with the hidden rooms (project-state#5207), and the beta refuses every later build,
// the one that would teach it better included.
test('a money step of a later journey may leave with its test; one still tested, or of a launch journey, holds the beta', () => {
  const checkout = removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), 'steps-left-')));
  const run = (...args) =>
    spawnSync('git', ['-C', checkout, '-c', 'user.name=TEST', '-c', 'user.email=test@example.test', ...args], { encoding: 'utf8' });
  const dir = path.join(checkout, 'apps/customer/tests/real-app');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'J-later-01.pw.mjs'),
    "const J = 'J-later-01';\ntest(`${J} #1 pays`, () => {});\ntest(\n  `${J} #2 sends`,\n  () => {},\n);\n",
  );
  run('init', '-q');
  run('add', '-A');
  run('commit', '-q', '-m', 'TEST');
  const sha = run('rev-parse', 'HEAD').stdout.trim();
  const journeys = [
    { id: 'J-launch-01', order: 1 },
    { id: 'J-wallet-26', order: 2 },
    { id: 'J-later-01', order: 2 },
    { id: 'J-later-02', order: 2 },
  ];
  const before = ['J-launch-01#1', 'J-wallet-26#4', 'J-later-01#1', 'J-later-01#2', 'J-later-01#3', 'J-later-02#1', 'J-unlisted-01#1'];
  const over = (passed) =>
    host.moneyGate({
      sha,
      served: SHA_PASSED,
      runOf: (s) => (s === sha ? RUN_21298 : RUN_PASSED),
      historyOf: () =>
        history([
          [RUN_21298, passed],
          [RUN_PASSED, before],
        ]),
      money: {},
      left: stepsLeft(checkout, sha, journeys),
    });
  assert.equal(over(['J-launch-01#1', 'J-wallet-26#4', 'J-later-01#1', 'J-later-01#2']).ok, true, 'only steps whose test left are gone');
  assert.deepEqual(over(['J-later-01#1', 'J-later-01#2']).lost, ['J-launch-01#1', 'J-wallet-26#4'], 'launch steps without their test');
  assert.deepEqual(
    over(['J-launch-01#1', 'J-wallet-26#4', 'J-later-01#1']).lost,
    ['J-later-01#2'],
    'a later step that is tested and fails',
  );
  assert.throws(() => stepsLeft(checkout, '0'.repeat(40), journeys), /are unread/, 'an unread build answers nothing');
  assert.throws(() => stepsLeft(checkout, sha, []), /are unread/, 'an unread journey list answers nothing');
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

test('#14660: provenHead keeps a judged head the money gate refuses, marked `stay`, so the beta stays and says why', () => {
  const runs = [{ id: 2, run_number: 20, head_sha: 'b', status: 'completed', conclusion: 'failure' }];
  const reportsOf = () => ({ jobs: [{ name: 'Journeys (shard 1 of 1)' }], artifacts: ['real-app-journeys', 'real-app-journeys-shard-1'] });
  const got = provenHead(runs, reportsOf, () => ({ ok: false, why: '1 money step lost' }));
  assert.deepEqual([got.sha, got.run, got.stay], ['b', 20, true]);
  assert.equal(got.why, "main's newest finished journeys run, 20, is refused: 1 money step lost");
  assert.equal(provenHead(runs, reportsOf, () => ({ ok: true })).stay, undefined);
});

test('#14660: a round whose judged head loses a money step stays where it is, and status says why', async () => {
  const paths = home();
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T08:30:00Z' }));
  const why =
    "main's newest finished journeys run, 7, is refused: 1 money step that passed on run 6 (the build served, aaaaaaaaa) did not pass on run 7 (bbbbbbbbb): J-agents-21#3; the beta stays on aaaaaaaaa";
  const { io, seen } = fakes(paths, { proven: { sha: NEW, run: 7, stay: true, why } });
  const end = await round(paths, io);
  assert.ok(!steps(seen).includes('checkout'), 'the checkout does not move');
  assert.equal(end.state, 'up');
  assert.equal(end.sha, OLD);
  assert.equal(end.why, why);
  assert.match(
    statusLine(readStatus(paths)),
    /^up: serves aaaaaaaaa; main is at bbbbbbbbb; main's newest finished journeys run, 7, is refused: .*J-agents-21#3/,
  );
});

test('#14660: `back` and `keep` to a commit that loses a money step are refused: the ask ends and the beta stays', async () => {
  const no = (sha, served) => ({ ok: false, why: `${sha.slice(0, 9)} loses J-agents-21#3 over ${served.slice(0, 9)}` });
  const paths = home();
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: NEW, updatedAt: '2026-11-23T06:00:00Z' }));
  fs.writeFileSync(paths.served, JSON.stringify({ good: NEW, refused: null }));
  askBack(paths, { sha: OLD, bad: NEW });
  const { io, seen } = fakes(paths, { head: NEW, target: NEW, gate: no });
  const back = await round(paths, io);
  assert.ok(!steps(seen).includes('checkout'), 'the checkout does not move');
  assert.equal(back.sha, NEW);
  assert.equal(back.held ?? null, null);
  assert.equal(back.why, 'back to aaaaaaaaa is refused: aaaaaaaaa loses J-agents-21#3 over bbbbbbbbb');
  assert.equal(fs.existsSync(paths.backTo), false, 'the ask is used once');
  assert.equal(JSON.parse(fs.readFileSync(paths.served, 'utf8')).held, undefined, 'no hold kept');

  const other = home();
  fs.writeFileSync(other.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T06:00:00Z' }));
  askKeep(other, { sha: THIRD, until: '2026-11-24T10:00:00Z', by: 'the launch candidate' }, new Date('2026-11-23T08:00:00Z'));
  const keep = await round(other, fakes(other, { head: OLD, target: OLD, gate: no }).io);
  assert.equal(keep.sha, OLD);
  assert.equal(keep.kept ?? null, null);
  assert.equal(keep.why, 'keep to ccccccccc is refused: ccccccccc loses J-agents-21#3 over aaaaaaaaa');
  assert.equal(fs.existsSync(other.keep), false, 'the keep is removed');
  assert.match(fs.readFileSync(other.log, 'utf8'), /keep to ccccccccc is refused/);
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

test('#12396: a checkout of main that fails (a damaged object after an unclean restart) launches the commit that works and stays up', async () => {
  const paths = home();
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T06:00:00Z' }));
  const { io, seen } = fakes(paths, { checkoutFails: NEW });
  const end = await round(paths, io);
  assert.equal(end.state, 'up', `the beta stays up, not down: ${end.reason}`);
  assert.equal(end.sha, OLD, 'on the last good commit');
  assert.ok(steps(seen).includes('launch'), 'the last good commit is launched');
  assert.equal(end.refused ?? null, null, 'a box fault never refuses main: the next round tries it again');
  assert.match(end.why, /checkout of main bbbbbbbbb failed/);
});

test('#12396: an install of main that fails launches the last good commit and stays up', async () => {
  const paths = home();
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T06:00:00Z' }));
  const end = await round(paths, fakes(paths, { installFails: NEW }).io);
  assert.equal(end.state, 'up');
  assert.equal(end.sha, OLD);
});

test('#12396: with the stack up and only the venue prices missing, the beta is up with a desk notice, never closed', async () => {
  const paths = home();
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T06:00:00Z' }));
  const end = await round(paths, fakes(paths, { pricesMissing: true }).io);
  assert.equal(end.state, 'up');
  assert.equal(end.sha, NEW, 'the moved commit is served: sign-up, wallet and money need no venue price');
  assert.equal(end.refused ?? null, null);
  assert.match(end.notice, /venue's prices are missing/);
  assert.equal(holdOf(readStatus(paths)), null, 'the app is shown');
  const next = fakes(paths, { head: NEW, target: NEW });
  const again = await round(paths, { ...next.io, readied: async () => ({ ok: false, answered: true, why: 'no prices' }) });
  for (const s of next.seen) assert.equal(s.state, 'up', s.step);
  assert.equal(again.state, 'up');
  assert.match(again.notice, /venue's prices are missing/);
});

test('#12396: venueReadied tells a stack that answered without prices from a stack that did not answer', () => {
  assert.equal(venueReadied(JSON.stringify({ venueId: 'x', value: { A: { last: null } } })).answered, true);
  assert.equal(venueReadied(JSON.stringify({ code: 'trade.venue_unreachable' })).answered, true);
  assert.equal(venueReadied(null).answered, false);
  assert.equal(venueReadied('<html>502</html>').answered, false);
  assert.equal(
    venueReadied(JSON.stringify({ code: 'edge.unauthorized' })).answered,
    false,
    'an error from outside svc-trade is not the stack serving',
  );
});

test("#12700: the venue's outage, svc-trade's own 503, reads as the stack serving; its door off or another error does not", async () => {
  const { readiedNow = async () => ({}) } = await import('./beta-host.mjs');
  let reply;
  const server = http.createServer((_req, res) => res.writeHead(reply.status).end(reply.body));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const read = async (status, body) => {
    reply = { status, body: typeof body === 'string' ? body : JSON.stringify(body) };
    return readiedNow(`http://127.0.0.1:${server.address().port}/`, 'off');
  };
  try {
    const down = await read(503, {
      code: 'ExchangeNotAvailable',
      message: 'info meta answered HTTP 502',
      intafacedCode: 'trade.venue.venue_down',
    });
    assert.deepEqual(down, { ok: false, answered: true, why: "the venue's prices did not answer (trade.venue.venue_down)" });
    assert.equal((await read(404, { code: 'NotFound', intafacedCode: 'trade.user_venue_off' })).answered, false);
    assert.equal((await read(503, { code: 'edge.upstream_unavailable' })).answered, false);
    assert.equal((await read(502, '<html>502</html>')).answered, false);
  } finally {
    server.close();
  }
});

test('#12396: a round that ended down retries in about a minute, not the full 30', async () => {
  const { DOWN_RETRY_MS, nextRoundIn = () => null } = await import('./beta-host.mjs');
  assert.equal(DOWN_RETRY_MS, 60_000);
  assert.equal(nextRoundIn({ state: 'down' }, 30), 60_000);
  assert.equal(nextRoundIn({ state: 'up' }, 30), 30 * 60_000);
  assert.equal(nextRoundIn({ state: 'refused' }, 30), 30 * 60_000, 'a refused stack fails its check again: no quick retry');
  assert.equal(nextRoundIn(null, 30), 30 * 60_000);
});
