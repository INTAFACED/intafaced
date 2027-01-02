import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import { removedAtExit } from '../scripts/temp-dir.test-util.mjs';
import path from 'node:path';
import test from 'node:test';
import { parse } from 'yaml';
import {
  BETA_SLOT,
  READY_WAIT_MS,
  askBack,
  askHold,
  askMove,
  betaPaths,
  ensureAnvil,
  ensureVoiceAssets,
  provenHead,
  readHold,
  round,
  statusLine,
  syncFront,
  takeTestedBuild,
  venueReadied,
} from './beta-host.mjs';
import * as host from './beta-host.mjs';
import { holdOf } from './beta-front.mjs';
import { RewindStore } from './beta-rewind-store.mjs';
import { ownTemp } from '../scripts/own-temp.test-util.mjs';

process.env.TMPDIR = ownTemp();

const OLD = 'a'.repeat(40);
const CEILING = 400;
const settingsFor = (ceiling) =>
  `LOCAL_STACK_PUBLIC_ORIGIN=https://beta.intafaced.com LOCAL_STACK_USER_VENUE=hl-testnet LOCAL_STACK_VENUE_LISTINGS=traded LOCAL_STACK_LIVE_TEST_NETWORK=on LOCAL_STACK_DESK_OUTSIDE_SOURCES=on LOCAL_STACK_TEST_MARKETS=off LOCAL_STACK_HOSTS=off LOCAL_STACK_SUPPORT_OFFICIAL_CHANNELS=off LOCAL_STACK_VALUATION_PRICES=test LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET=${ceiling === null ? 'test' : 'turnkey'} LOCAL_STACK_EMBEDDED_WALLET_WALKERS=zenyoda${ceiling === null ? '' : ` LOCAL_STACK_PAID_SIGNATURES_PER_MONTH=${ceiling}`} LOCAL_STACK_PROFILE=launch-desk LOCAL_STACK_CHAIN_HISTORY=3600 LOCAL_STACK_WS_MAX_CONNECTIONS=1000 LOCAL_STACK_WS_PER_IP_MAX_CONNECTIONS=1000 LOCAL_STACK_VENUE_CONNECTION_TTL_SECONDS=86400 LOCAL_STACK_IDENTITY_REFRESH_RECOVERY_SECONDS=600 BETA_PUSH_GATEWAY=on LOCAL_STACK_ROOMS=on LOCAL_STACK_PROTECTED_ACCOUNT=on LOCAL_STACK_STRATEGY_RUNS=on LOCAL_STACK_FOLLOW_RUNS=on LOCAL_STACK_WEEKLY_PAYDAY=on LOCAL_STACK_PAYDAY_TO_WALLET=on LOCAL_STACK_DOLLARS_AT_HOME=on LOCAL_STACK_MONTHLY_BILLS=on PRACTICE_VENUE_LENDS=on`;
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
    proven = { sha: target, run: 1, why: "main's newest version that passed everything (journeys run 1)" },
    gate = () => ({ ok: true, why: 'passed everything' }),
    check = PASS,
    checkFor = () => check,
    launch = 0,
    switches = 0,
    readyAfter = 0,
    warmBefore = true,
    chainNew = false,
    paidCeiling = CEILING,
    checkoutFails = null,
    installFails = null,
    buildExit = () => 0,
    newer = false,
    pricesMissing = false,
    doorShuts = true,
    disk = 0,
    at = '2026-11-23T09:00:00Z',
  } = {},
) {
  let clock = Date.parse(at);
  let current = head;
  let calls = 0;
  let before = 0;
  const launches = [launch].flat();
  const seen = [];
  const look = (step) => {
    const s = fs.existsSync(paths.status) ? readStatus(paths) : null;
    seen.push({
      step,
      state: s?.state ?? null,
      shown: holdOf(s) ?? (fs.existsSync(paths.pause) ? 'held' : 'app'),
      phase: s?.phase ?? null,
      took: s?.took ?? null,
    });
  };
  const io = {
    paidCeiling,
    proven: () => proven,
    gate,
    front: () => {},
    newer: () => newer,
    disk: () => disk,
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
      const step = cmd === 'pnpm' ? 'install' : (['launch', 'build', 'switch'].find((name) => args.includes(name)) ?? 'stop');
      if (step === 'switch' && doorShuts) fs.writeFileSync(args.at(-1), '');
      look(step);
      if (step === 'switch') return switches;
      if (step === 'install' && current === installFails) return 1;
      // Without `--beside` the script refuses to build next to a running stack.
      if (step === 'build') return args.includes('--beside') ? buildExit(current) : 2;
      return step === 'launch' ? (launches.length > 1 ? launches.shift() : launches[0]) : 0;
    },
    anvil: () => ({ line: 'anvil: fake', fresh: chainNew }),
    pushGateway: async () => ({ ok: true, line: 'push-gateway: fake' }),
    reapAnvil: () => ({ stopped: [], line: null }),
    takeBuild: async () => false,
    takeFronts: async () => null,
    check: async () => (look('check'), checkFor(current)),
    readied: async () => {
      if (seen.length === 0)
        return { ok: [warmBefore].flat()[Math.min(before++, [warmBefore].flat().length - 1)], why: 'before the round' };
      calls++;
      look('readied');
      if (pricesMissing) return { ok: false, answered: true, why: "none of the venue's 27 markets has a price yet" };
      return calls > readyAfter ? { ok: true, why: '20 of 27 markets have a price' } : { ok: false, why: 'none yet' };
    },
    sleep: async (ms) => {
      clock += ms;
    },
    now: () => clock,
  };
  return { io, seen };
}

test("readied reads the venue's own prices (#11019)", () => {
  const live = JSON.stringify({
    venueId: 'hyperliquid-testnet',
    value: {
      'PURR-USDC': { symbol: 'PURR-USDC', last: '4.5795', bid: '4.5342', ask: '4.5795' },
      'BTC-USDC': { symbol: 'BTC-USDC', last: '6100', bid: null, ask: '6100' },
    },
    asOf: '2026-11-27T03:38:04.606Z',
    test: true,
  });
  assert.deepEqual(venueReadied(live), {
    ok: true,
    answered: true,
    prices: 2,
    why: "2 of 2 of the venue's markets (hyperliquid-testnet) have a price",
  });
  // The practice exchange follows the trades of 16 of its 346 markets, and "16 of 346 have a price" read as an outage (1 January 2027).
  const marked = { A: { last: '1', mark: '1' }, B: { last: null, mark: '2' }, C: { last: null, mark: null } };
  assert.equal(venueReadied(JSON.stringify({ venueId: 'x', value: marked })).prices, 2);
  // Seconds after a restart nobody has traded there yet: the door stayed shut its whole 4 seconds "with the prices of 0 markets" while 330 had theirs (2 January 2027).
  const untraded = venueReadied(JSON.stringify({ venueId: 'x', value: { A: { last: null, mark: '1' }, B: { last: null, mark: '2' } } }));
  assert.deepEqual([untraded.ok, untraded.prices], [false, 2]);
  assert.equal(venueReadied(JSON.stringify({ venueId: 'x', value: { A: { last: null } } })).ok, false);
  assert.equal(venueReadied(JSON.stringify({ code: 'trade.user_venue_off' })).ok, false);
  assert.equal(venueReadied(null).ok, false);
});

// Catches: testers thrown out by every move (23 December: five times in an hour, for 3 to 5 minutes each).
test('an update never closes the beta: what people ask is held only from the switch until the TEST funds check has passed', async () => {
  const paths = home();
  fs.writeFileSync(
    paths.status,
    JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T06:00:00Z', upSince: '2026-11-23T04:00:00Z' }),
  );
  invite(paths);
  const { io, seen } = fakes(paths, { readyAfter: 4 });
  const end = await round(paths, io);
  assert.deepEqual(
    seen.map((s) => `${s.step}: ${s.shown}`),
    [
      'checkout: app',
      'install: app',
      'build: app',
      'switch: held',
      'check: held',
      'launch: app',
      'check: app',
      ...Array(5).fill('readied: app'),
    ],
  );
  assert.deepEqual([end.state, end.sha], ['up', NEW]);
});

// Catches: a switch that broke halfway leaving the beta held for ever, or a version that names a real address let in after it.
test('a switch that fails closes the beta and starts it whole, and one that fails the TEST funds check never opens', async () => {
  const start = () => {
    const paths = home();
    fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T06:00:00Z' }));
    return paths;
  };
  for (const switches of [1, 2, 3]) {
    const paths = start();
    const { io, seen } = fakes(paths, { switches });
    const end = await round(paths, io);
    assert.deepEqual(
      seen.slice(3, 6).map((s) => `${s.step}: ${s.shown}`),
      ['switch: held', 'launch: updating', 'check: updating'],
    );
    assert.deepEqual([end.state, end.sha, fs.existsSync(paths.pause)], ['up', NEW, false]);
  }
  const paths = start();
  const { io, seen } = fakes(paths, {
    checkFor: (sha) => (sha === NEW ? { ok: false, lines: ['FAIL svc-x names https://api.real.xyz'] } : PASS),
  });
  const end = await round(paths, io);
  assert.deepEqual(
    seen.slice(3).filter((s) => s.shown === 'app'),
    [],
    'nobody meets it',
  );
  assert.ok(steps(seen).includes('stop'));
  assert.deepEqual([end.state, end.sha, end.refused.sha, fs.existsSync(paths.pause)], ['up', OLD, NEW, false]);
  const late = start();
  const broke = fakes(late, { launch: [1, 1, 0] });
  const back = await round(late, broke.io);
  assert.deepEqual(
    [back.state, back.sha, back.refused.sha],
    ['up', OLD, NEW],
    'the old version is gone, so it is started again, not called still serving',
  );
});

// Catches: a desk that opens after a switch with markets that have no price yet, and a line to the prices that is out keeping the door shut.
test('the door opens after a switch when nearly all prices are back, and after 4 seconds in any case', async () => {
  for (const [back, waits] of [
    [[14, 200, 330], 2],
    [[330], 0],
    [[14], host.PRICES_WAIT_MS / 250],
  ]) {
    const paths = home();
    fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD }));
    fs.writeFileSync(paths.served, JSON.stringify({ good: OLD }));
    const { io } = fakes(paths);
    const shut = () => fs.existsSync(paths.pause);
    let slept = 0;
    let answers = 0;
    const end = await round(paths, {
      ...io,
      sleep: async (ms) => ((slept += shut() ? 1 : 0), io.sleep(ms)),
      readied: async () => ({ ok: true, answered: true, prices: shut() ? back[Math.min(answers++, back.length - 1)] : 346, why: 'x' }),
    });
    assert.deepEqual([end.state, end.sha, slept, shut()], ['up', NEW, waits, false], String(back));
  }
});

// Catches: the beta running files the walks never passed on (another version's build, a leftover of the old one, or
// anything beside the compiled parts), a failed download that leaves it without a build, and a way back that finds the
// refused version's files in its folders and takes them for its own.
test('an update runs the very build its walks passed on, and compiles one itself when that build cannot be taken', async () => {
  const paths = home();
  const put = (root, file, text) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  const has = (file) => (fs.existsSync(path.join(paths.checkout, file)) ? fs.readFileSync(path.join(paths.checkout, file), 'utf8') : null);
  put(paths.checkout, 'packages/db/dist/index.js', 'old');
  put(paths.checkout, 'services/svc-ledger/dist/gone.js', 'old');
  put(paths.checkout, 'crates/svc-tax/src/main.rs', 'source');
  put(paths.checkout, 'apps/customer/dist/index.html', 'own');
  // The pages beside the app are built where they start, and one of them runs on these files right now.
  put(
    paths.checkout,
    'services/svc-partner-desk/package.json',
    '{"dependencies":{"@intafaced/partner-desk-contract":"workspace:*","@intafaced/db":"workspace:*"}}',
  );
  put(paths.checkout, 'services/svc-partner-desk/dist/page/index.html', 'room');
  put(paths.checkout, 'packages/partner-desk-contract/dist/index.js', 'room');
  put(paths.state, 'build-stamp.json', JSON.stringify({ head: OLD }));
  const made = path.join(paths.root, 'made');
  put(made, 'packages/db/dist/index.js', 'tested');
  put(made, 'services/svc-ledger/dist/index.js', 'tested');
  put(made, 'crates/svc-tax/dist/svc-tax', 'tested');
  put(made, 'apps/customer/dist/index.html', 'walks');
  put(made, 'services/svc-ledger/.env', 'walks');
  const asked = [];
  const taking = ({
    head = NEW,
    runs = [{ id: 7, run_number: 9, event: 'push', conclusion: 'success' }],
    fails = null,
    same = false,
    early = true,
  } = {}) => ({
    early,
    walksOf: () => runs,
    gitWith: (_cwd, ...args) => ({ status: same || args[2] === args[3] ? 0 : 1 }),
    runWith: async (_p, cmd, args) => {
      asked.push(cmd === 'tar' ? 'unpack' : `download ${args[args.indexOf('download') + 1]}`);
      if (cmd === fails) return 1;
      if (cmd === 'tar') return spawnSync('tar', args).status;
      const to = args[args.indexOf('-D') + 1];
      put(to, 'build-stamp.json', JSON.stringify({ head }));
      return spawnSync('tar', ['-cf', path.join(to, 'outputs.tar'), '-C', made, 'packages', 'services', 'crates', 'apps']).status;
    },
  });
  const refusals = [
    { head: THIRD },
    { runs: [] },
    { runs: [{ id: 7, event: 'push', conclusion: 'failure' }], early: false },
    { runs: [{ id: 7, event: 'workflow_dispatch', conclusion: 'success' }] },
    { fails: 'timeout' },
    { fails: 'tar' },
  ];
  for (const refusal of refusals) {
    assert.equal(await takeTestedBuild(paths, NEW, taking(refusal)), false, JSON.stringify(refusal));
    assert.equal(has('packages/db/dist/index.js'), 'old');
    assert.equal(has('services/svc-ledger/dist/gone.js'), 'old');
  }
  asked.length = 0;
  const noted = () => JSON.parse(fs.readFileSync(path.join(paths.state, 'build-stamp.json'), 'utf8')).head;
  assert.equal(await takeTestedBuild(paths, OLD, taking({ head: OLD })), true, 'what the stack already built is not fetched again');
  assert.equal(await takeTestedBuild(paths, NEW, taking({ same: true })), true, 'nor is a version that leaves the services alone');
  assert.deepEqual([asked, has('packages/db/dist/index.js'), noted()], [[], 'old', OLD]);

  const going = [{ id: 7, run_number: 9, event: 'push', conclusion: null }];
  assert.equal(await takeTestedBuild(paths, NEW, taking({ runs: going })), true, 'until the launch its other walks may still be going');
  assert.deepEqual(asked, ['download 7', 'unpack']);
  assert.deepEqual(['packages/db/dist/index.js', 'services/svc-ledger/dist/index.js', 'crates/svc-tax/dist/svc-tax'].map(has), [
    'tested',
    'tested',
    'tested',
  ]);
  assert.equal(has('services/svc-ledger/dist/gone.js'), null, 'nothing of the old build is left');
  assert.deepEqual(['services/svc-ledger/.env', 'apps/customer/dist/index.html', 'crates/svc-tax/src/main.rs'].map(has), [
    null,
    'own',
    'source',
  ]);
  assert.deepEqual(
    ['services/svc-partner-desk/dist/page/index.html', 'packages/partner-desk-contract/dist/index.js'].map(has),
    ['room', 'room'],
    'what only the pages beside the app stand on stays',
  );
  assert.equal(noted(), null, 'the folders no longer hold what the note said');
  asked.length = 0;
  assert.equal(await takeTestedBuild(paths, OLD, taking({ head: OLD })), true);
  assert.deepEqual(asked, ['download 7', 'unpack'], 'so a way back fetches its own files again');

  for (const taken of [true, false]) {
    fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T06:00:00Z' }));
    const { io, seen } = fakes(paths, { head: OLD });
    const told = [];
    const run = (p, cmd, args, opts) => {
      if (args.includes('launch') || args.includes('build')) told.push(opts.env.LOCAL_STACK_BACKEND_PREBUILT);
      return io.run(p, cmd, args, opts);
    };
    let shown;
    const takeBuild = async (_p, sha) => ((shown = holdOf(readStatus(paths))), taken && sha === NEW);
    assert.equal((await round(paths, { ...io, run, takeBuild })).state, 'up');
    assert.deepEqual([shown, steps(seen).slice(2, 4)], [null, ['build', 'switch']], 'the old version serves while the build is fetched');
    assert.deepEqual(told, taken ? ['1', '1'] : [undefined, undefined], 'the build beside it and the launch both know');
  }
});

test('a round that finds the old version not answering, or its TEST chain replaced, closes the beta before it builds', async () => {
  for (const kind of [{ warmBefore: false }, { chainNew: true }]) {
    const paths = home();
    fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T06:00:00Z' }));
    const { io, seen } = fakes(paths, kind);
    assert.equal((await round(paths, io)).state, 'up');
    for (const s of seen) assert.equal(s.shown, 'updating', `${s.step} ${JSON.stringify(kind)}`);
  }
});

// Catches: a stack stopped whole for new start settings behind an open door, a 502 for whoever was on (project-state#6153, 1 January 2027).
test('a version that brings new start settings is built beside the old one, and the beta says so before it stops', async () => {
  const paths = home();
  fs.writeFileSync(paths.settings, 'LOCAL_STACK_USER_VENUE=on\n');
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T06:00:00Z' }));
  const { io, seen } = fakes(paths);
  assert.equal((await round(paths, io)).state, 'up');
  assert.deepEqual(
    seen.slice(0, 5).map((s) => `${s.step}: ${s.shown}`),
    ['checkout: app', 'install: app', 'build: app', 'stop: updating', 'launch: updating'],
  );
});

// Catches: the beta down after a version that doesn't build (the exam of project-state#5207, 23 December: it started half of it).
test('a version that does not build never closes the beta: the old one serves until its own files are built again, then restarts', async () => {
  for (const builds of [0, 2]) {
    const paths = home();
    fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T06:00:00Z' }));
    // The version it goes back to builds, or is from before `build --beside` and refuses it.
    const { io, seen } = fakes(paths, { buildExit: (sha) => (sha === NEW ? 1 : builds) });
    const end = await round(paths, io);
    assert.deepEqual(
      seen.slice(0, 7).map((s) => `${s.step}: ${s.shown}`),
      ['checkout: app', 'install: app', 'build: app', 'checkout: app', 'install: app', 'build: app', 'switch: held'],
    );
    assert.deepEqual([end.state, end.sha, end.refused.sha], ['up', OLD, NEW]);
    assert.match(end.refused.reason, /the build exited 1/);
  }
});

// Catches: the beta called down, and its page closed, while the version nobody stopped still serves (a full disk, no registry).
test('when neither the new version nor the good one can be built, the old one, never stopped, goes on serving', async () => {
  for (const fault of [
    { buildExit: () => 1 },
    { buildExit: (sha) => (sha === NEW ? 1 : 0), installFails: OLD },
    { buildExit: () => 1, checkoutFails: OLD },
  ]) {
    const paths = home();
    fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T06:00:00Z' }));
    const { io, seen } = fakes(paths, fault);
    const end = await round(paths, io);
    assert.deepEqual([end.state, end.sha, end.refused.sha], ['up', OLD, NEW], JSON.stringify(fault));
    assert.deepEqual([...new Set(seen.map((s) => s.shown))], ['app'], 'the page never closes');
    assert.ok(!steps(seen).includes('launch') && !steps(seen).includes('stop'), 'nothing that serves is touched');
    assert.match(end.why, /still serves/);
  }
  const paths = home();
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T06:00:00Z' }));
  const died = fakes(paths, { buildExit: () => 1, readyAfter: Infinity });
  assert.equal((await round(paths, died.io)).state, 'down', 'an old version that died meanwhile is never called up');
});

// Catches: the beta down for good after the updater died during the switch: the next copy launched the unproven version with no way back.
test('an update cut off halfway still goes back to the last good version when the new one does not come up', async () => {
  const cut = [
    { state: 'updating', phase: 'going-live', sha: OLD, target: NEW },
    { state: 'down', reason: 'x', sha: NEW },
    { state: 'up', sha: OLD },
  ];
  for (const status of cut) {
    const paths = home();
    fs.writeFileSync(paths.status, JSON.stringify({ ...status, updatedAt: '2026-11-23T08:30:00Z' }));
    fs.writeFileSync(paths.served, JSON.stringify({ good: OLD, refused: null }));
    const { io } = fakes(paths, { head: NEW, checkFor: (sha) => (sha === NEW ? { ok: false, lines: ['FAIL x'] } : PASS) });
    const end = await round(paths, io);
    assert.deepEqual([end.state, end.sha], ['up', OLD], status.state);
    assert.equal(end.refused.sha, NEW);
  }
  const paths = home();
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'updating', sha: NEW, target: OLD }));
  fs.writeFileSync(paths.served, JSON.stringify({ good: OLD, refused: { sha: NEW, reason: 'it did not start' } }));
  const known = fakes(paths, { head: NEW });
  assert.equal((await round(paths, known.io)).sha, OLD);
  assert.ok(steps(known.seen).indexOf('checkout') < steps(known.seen).indexOf('launch'), 'a version already refused is not started again');
  const first = home();
  const bad = fakes(first, { head: NEW, checkFor: () => ({ ok: false, lines: ['FAIL x'] }) });
  assert.equal((await round(first, bad.io)).state, 'refused');
  assert.equal(JSON.parse(fs.readFileSync(first.served, 'utf8')).good, null, 'a version that never came up is never the one to go back to');
});

// Catches: services restarting under an open page, because the round after a cut-off way back took its half-built files for built.
// Catches: one slow answer of a crowded box closing the beta, or sending a good version back (all five failed launches of the week to 22 December).
test('a launch that fails is tried once more: the beta closes, or goes back, only when it fails twice', async () => {
  for (const [target, launch, want] of [
    [OLD, [3, 0], { state: 'up', sha: OLD, tries: 2 }],
    [NEW, [1, 0], { state: 'up', sha: NEW, tries: 2 }],
    [OLD, 1, { state: 'down', sha: OLD, tries: 2 }],
  ]) {
    const paths = home();
    fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T06:00:00Z' }));
    fs.writeFileSync(paths.served, JSON.stringify({ good: OLD }));
    const { io, seen } = fakes(paths, { target, launch });
    const end = await round(paths, io);
    const tries = steps(seen).filter((step) => step === 'launch').length;
    assert.deepEqual({ state: end.state, sha: end.sha, tries }, want);
    assert.equal(end.refused, undefined, 'a version that came up at the second try is not refused');
    if (target === OLD) for (const s of seen) assert.equal(s.shown, 'app', `the app stays open at ${s.step}`);
  }
});

// Catches: one slow answer of a crowded box closing the beta for the whole build (23 December, 03:04: nine minutes).
test('one slow answer of the old version does not close the beta before the build', async () => {
  const paths = home();
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T06:00:00Z' }));
  const { io, seen } = fakes(paths, { warmBefore: [false, true] });
  await round(paths, io);
  assert.equal(seen.find((s) => s.step === 'build').shown, 'app');
});

test('files left half built are built beside the version that serves, and the switch takes them', async () => {
  const paths = home();
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T06:00:00Z' }));
  fs.writeFileSync(path.join(paths.state, 'build-stamp.json'), JSON.stringify({ head: null }));
  const { io, seen } = fakes(paths, { target: OLD });
  const end = await round(paths, io);
  assert.deepEqual(
    seen.slice(0, 2).map((s) => `${s.step}: ${s.shown}`),
    ['build: app', 'switch: held'],
  );
  assert.deepEqual([end.state, end.sha], ['up', OLD]);
});

test('a version kept from before `build --beside` and `switch` is built in its launch', async () => {
  const paths = home();
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T06:00:00Z' }));
  const { io, seen } = fakes(paths, { buildExit: () => 2, switches: 2 });
  const end = await round(paths, io);
  assert.deepEqual(steps(seen).slice(0, 4), ['checkout', 'install', 'build', 'switch']);
  assert.deepEqual([end.state, end.sha], ['up', NEW]);
});

test('a version that changes beta-host.mjs is built and launched by the new copy, and the old version serves across the handover', async () => {
  const paths = home();
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T06:00:00Z' }));
  assert.equal((await round(paths, fakes(paths, { newer: true }).io)).handover, true);
  assert.deepEqual([readStatus(paths).state, readStatus(paths).sha], ['up', OLD]);
  const { io, seen } = fakes(paths, { head: NEW });
  const end = await round(paths, io);
  assert.deepEqual(
    seen.slice(0, 2).map((s) => `${s.step}: ${s.shown}`),
    ['build: app', 'switch: held'],
  );
  assert.deepEqual([end.state, end.sha], ['up', NEW]);
});

test('a start that fails is down, never up, and leaves the new settings unrecorded, so the next round restarts onto them', async () => {
  const paths = home();
  fs.writeFileSync(paths.settings, 'LOCAL_STACK_USER_VENUE=on\n');
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T08:30:00Z' }));
  const { io, seen } = fakes(paths, { head: OLD, target: OLD, launch: 1 });
  assert.equal((await round(paths, io)).state, 'down');
  assert.ok(steps(seen).includes('launch'));
  assert.equal(fs.readFileSync(paths.settings, 'utf8'), 'LOCAL_STACK_USER_VENUE=on\n');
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

test('a stack on localhost passkeys is stopped and started whole on the public name, so passkeys work there', async () => {
  const paths = home();
  fs.writeFileSync(paths.settings, 'LOCAL_STACK_USER_VENUE=hl-testnet LOCAL_STACK_TEST_MARKETS=off LOCAL_STACK_VALUATION_PRICES=test\n');
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T08:30:00Z' }));
  const { io, seen } = fakes(paths, { head: OLD, target: OLD });
  const end = await round(paths, io);
  assert.equal(end.state, 'up');
  assert.ok(
    seen.some((s) => s.step === 'stop'),
    'a marker without LOCAL_STACK_PUBLIC_ORIGIN restarts the stack',
  );
  assert.equal(fs.readFileSync(paths.settings, 'utf8'), `${SETTINGS}\n`);
});

test("the beta moves only to main's newest version that passed everything, never to main itself", async () => {
  const paths = home();
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T08:30:00Z' }));
  const run = (sha) => ({ sha, run: 7, why: "main's newest version that passed everything (journeys run 7)" });
  const moved = await round(paths, fakes(paths, { proven: run(THIRD) }).io);
  assert.equal(moved.sha, THIRD);
  assert.equal(moved.mainAt, NEW);
  assert.match(moved.why, /journeys run 7/);
  for (const proven of [run(THIRD), { sha: null, why: "main's runs are unread (gh: 502), so the beta stays" }]) {
    const { io, seen } = fakes(paths, { head: THIRD, proven });
    const end = await round(paths, io);
    assert.ok(!steps(seen).includes('checkout'), 'the checkout does not move');
    assert.equal(end.sha, THIRD);
    assert.match(end.why, proven.sha ? /^serves main's newest version that passed everything/ : /unread \(gh: 502\)/);
  }
});

const runsOf = (journeys, ci = journeys) => {
  const list = (rows) =>
    rows.map(([number, sha, conclusion]) => ({
      id: number,
      run_number: number,
      head_sha: sha,
      status: conclusion ? 'completed' : 'in_progress',
      conclusion,
      event: 'push',
      head_branch: 'main',
      head_repository: { full_name: 'INTAFACED/intafaced' },
    }));
  return { 'real-app-journeys.yml': list(journeys), 'ci.yml': list(ci) };
};

// Catches: a version that broke a walk, or CI, reaching testers.
test("provenHead: from the launch main's newest version that passed the walks and CI, whatever is still running or red after it", async () => {
  const journeys = [
    [50, 'e', null],
    [40, 'd', 'failure'],
    [30, 'c', 'success'],
    [20, 'b', 'success'],
    [10, 'a', 'success'],
  ];
  const ci = [
    [9, 'c', 'failure'],
    [8, 'b', 'success'],
    [7, 'a', 'success'],
  ];
  const strict = { early: false, jobsOf: async () => [] };
  const got = await provenHead(runsOf(journeys, ci), 'a', strict);
  assert.deepEqual([got.sha, got.run], ['b', 20]);
  for (const missing of [[], [[9, 'c', null]], [[9, 'c', 'cancelled']]])
    assert.equal((await provenHead(runsOf([[30, 'c', 'success']], missing), null, strict)).sha, null, 'CI has to have passed too');
  const rerun = runsOf([
    [31, 'c', 'failure'],
    [30, 'c', 'success'],
  ]);
  assert.equal((await provenHead(rerun, null, strict)).sha, null, 'the newest run on a version speaks for it');
});

const WALKED = [
  ['Build the stack once', 'success'],
  [host.SHORT_WALK, 'success'],
  ['Short walk (another)', 'success'],
  ['Journeys (shard 1 of 51)', null],
];
const CHECKED = [
  [host.CI_FIRST, 'success'],
  [host.CI_BUILD, 'success'],
  ['Tests (1/4)', 'success'],
  ['Rust', 'skipped'],
];
const jobsAs = (rows) => rows.map(([name, conclusion]) => ({ name, conclusion }));
const but = (rows, name, conclusion) => rows.map((row) => (row[0] === name ? [name, conclusion] : row));

// Catches: a version on the beta whose short walk or a fast check is red, still going, or was never started, and a version
// that waits for the long walks again.
test('until the launch a version is ready once its short walks and fast checks passed, and never before', async () => {
  const runs = runsOf([[30, 'c', null]], [[9, 'c', 'failure']]);
  const ready = async (walks, ci, early = true) =>
    (await provenHead(runs, null, { early, jobsOf: async ({ id }) => ((rows) => rows && jobsAs(rows))(id === 30 ? walks : ci) })).sha;
  assert.equal(await ready(WALKED, CHECKED), 'c');
  assert.equal(await ready(WALKED, CHECKED, false), null, 'from the launch it waits for all of it');
  for (const name of [host.SHORT_WALK, 'Short walk (another)'])
    for (const ended of ['failure', 'cancelled', 'skipped', null])
      assert.equal(await ready(but(WALKED, name, ended), CHECKED), null, `${name} ${ended}`);
  const without = (name) => WALKED.filter(([job]) => job !== name);
  assert.equal(await ready(without(host.SHORT_WALK), CHECKED), null, "the new front's walk never started");
  assert.equal(await ready(without('Short walk (another)'), CHECKED), 'c', 'a walk this version no longer has');
  for (const name of [host.CI_FIRST, host.CI_BUILD, 'Tests (1/4)'])
    for (const ended of ['failure', 'timed_out', null])
      assert.equal(await ready(WALKED, but(CHECKED, name, ended)), null, `${name} ${ended}`);
  assert.equal(await ready(WALKED, CHECKED.slice(0, 1)), null, 'the rest of CI is not even there yet');
  assert.equal(await ready(null, CHECKED), null, 'the jobs could not be read');
  assert.equal(await ready(WALKED, null), null);

  // A short walk that failed and then passed: on a second try of the run, or in a new run on the same version.
  const again = async (runsNow, early, walk) =>
    (
      await provenHead(runsNow, null, {
        early,
        jobsOf: async ({ id }, { every } = {}) =>
          id === 9 ? jobsAs(CHECKED) : [...jobsAs(WALKED), ...(id === 30 && every ? jobsAs([[walk, 'failure']]) : [])],
      })
    ).sha;
  for (const [early, walk] of [true, false].flatMap((e) => [host.SHORT_WALK, 'Short walk (another)'].map((name) => [e, name]))) {
    const ci = [[9, 'c', 'success']];
    assert.equal(await again(runsOf([[30, 'c', 'success']], ci), early, walk), null, 'a second try does not clear it');
    const anew = [
      [31, 'c', 'success'],
      [30, 'c', 'failure'],
    ];
    assert.equal(await again(runsOf(anew, ci), early, walk), null, 'nor does a new run');
    assert.equal(await again(runsOf([[31, 'c', 'success']], ci), early, walk), 'c');
  }
});

// Catches: a renamed job, after which the beta would wait for a name that never comes, and a short walk that can't end red.
test('the jobs the beta waits for exist, and the short walk runs on main on the build the beta takes', () => {
  const read = (file) => parse(fs.readFileSync(new URL(`../../.github/workflows/${file}`, import.meta.url), 'utf8')).jobs;
  const { build, fronts, short, day, 'short-proof': proof, journeys } = read('real-app-journeys.yml');
  const jobsOfParts = (job) => job.strategy.matrix.part.map((part) => job.name.replace('${{ matrix.part }}', part));
  const walks = jobsOfParts(short);
  // Only the job downstream of the walk may report the name the beta requires.
  assert.equal(proof.name, host.SHORT_WALK);
  assert.ok(!walks.includes(host.SHORT_WALK));
  assert.equal(proof.needs, 'short');
  assert.match(proof.steps[0].run, /^test "\$\{\{ needs\.short\.result \}\}" = success$/);
  assert.ok([proof, ...proof.steps, short, ...short.steps].every((s) => s['continue-on-error'] === undefined));
  assert.ok(
    walks.every((name) => name.startsWith('Short walk (')),
    'one with another name would hold nothing back',
  );
  // Until the launch only the rows that trade hold a version back (project-state#6079).
  assert.ok(short.strategy.matrix.part.includes('trade'));
  assert.ok(jobsOfParts(day).every((name) => !name.startsWith('Short walk (')));
  // Catches: a part of the day that no machine walks, or two walk, or that isn't there.
  const parts = fs.readdirSync(new URL('../walk/day/', import.meta.url)).map((file) => file.replace(/\.mjs$/, ''));
  // One of them walks at night, in a workflow of its own.
  const nightly = fs.readFileSync(new URL('../../.github/workflows/bombadil-play.yml', import.meta.url), 'utf8');
  const atNight = [...nightly.matchAll(/\bday: "([\w-]+)"/g)].map(([, part]) => part);
  assert.deepEqual([...short.strategy.matrix.part, ...day.strategy.matrix.part, ...atNight].sort(), parts.sort());
  assert.deepEqual(day.steps, short.steps);
  assert.match(short.if, /^github\.ref == 'refs\/heads\/main' \|\| /);
  assert.ok(short.steps.some((s) => s.uses === './tooling/walk'));
  const shared = journeys.steps.find((s) => s.uses?.startsWith('actions/download-artifact@')).with.name;
  // Beta pages are built and uploaded directly inside `build`, with no separate serial `fronts` job blocking `short`.
  assert.equal(fronts, undefined, 'beta-fronts should be built inline in build, not in a separate serial fronts job');
  // Its machines get ready beside the build, wait for it, and end red when it ends without one.
  assert.deepEqual([short.needs, day.needs], [undefined, undefined]);
  for (const artifact of [shared, 'beta-fronts']) {
    const { run, env } = short.steps.find((s) => s.env?.ARTIFACT === artifact);
    assert.ok(short.steps.some((s) => String(s.run).includes(env.INTO.replace('${{ runner.temp }}', '$RUNNER_TEMP'))));
    assert.ok(run.includes(`select(.name == "${build.name}")`) && run.includes('artifacts?name=$ARTIFACT'));
  }
  assert.ok(
    build.steps.some((s) => s.uses?.startsWith('actions/upload-artifact@') && s.with?.name === 'beta-fronts'),
    'build uploads the beta-fronts artifact',
  );
  const pack = build.steps.find((s) => s.name === 'Pack the build');
  assert.match(String(pack?.run), /previewModeSigningKey\|"encryptionKey"/, 'public build artifact key scan stays intact');
  const ci = Object.values(read('ci.yml'));
  const named = (name) => ci.find((job) => job.name === name);
  assert.ok(named(host.CI_FIRST) && named(host.CI_BUILD));
  // None waits for more than the first job, so none is started so late that its absence could be missed.
  const first = Object.entries(read('ci.yml')).find(([, job]) => job.name === host.CI_FIRST)[0];
  assert.deepEqual([named(host.CI_BUILD).needs].flat(), [first]);
  const later = ci.filter((job) => [job.needs ?? []].flat().some((need) => need !== first)).map((job) => job.name);
  assert.deepEqual(later, []);
});

// Catches: a walk that never started, because GitHub's list named the build's file and a moment later knew nothing of it (#20442, #20485),
// and one that starts on a build that is missing or isn't what was uploaded.
test('a short walk takes the build although GitHub contradicts itself, and never a missing or a wrong one', () => {
  const { short } = parse(fs.readFileSync(new URL('../../.github/workflows/real-app-journeys.yml', import.meta.url), 'utf8')).jobs;
  const { run } = short.steps.find((s) => s.env?.ARTIFACT === 'beta-fronts');
  const temp = removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), 'beta-take-')));
  const file = path.join(temp, 'real.zip');
  fs.writeFileSync(path.join(temp, 'page.txt'), 'the page');
  assert.equal(spawnSync('python3', ['-m', 'zipfile', '-c', file, path.join(temp, 'page.txt')]).status, 0);
  const digest = createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const bin = path.join(temp, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'sleep'), '#!/bin/sh\n', { mode: 0o755 });
  // What GitHub answers, one line for each time it is asked. The last line stays.
  fs.writeFileSync(
    path.join(bin, 'gh'),
    `#!/bin/bash
case "$2" in */zip) of=zip ;; */jobs*) of=jobs ;; *) of=list ;; esac
echo >> "$SAID/$of.asked"
n=$(wc -l < "$SAID/$of.asked"); all=$(wc -l < "$SAID/$of")
line=$(sed -n "$((n < all ? n : all))p" "$SAID/$of")
case "$line" in '404') echo '{"message":"Not Found"}'; exit 1 ;; 'file') cat "$REAL" ;; 'half') head -c 40 "$REAL" ;; *) echo "$line" ;; esac
`,
    { mode: 0o755 },
  );
  let n = 0;
  const take = (said) => {
    const at = path.join(temp, String(++n));
    fs.mkdirSync(at);
    for (const [of, lines] of Object.entries(said)) fs.writeFileSync(path.join(at, of), `${lines.join('\n')}\n`);
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, SAID: at, REAL: file, RUNNER_TEMP: at, INTO: path.join(at, 'into') };
    Object.assign(env, { ARTIFACT: 'beta-fronts', GITHUB_REPOSITORY: 'o/r', GITHUB_RUN_ID: '1', GITHUB_RUN_ATTEMPT: '1' });
    const { status, stdout } = spawnSync('bash', ['-e', '-c', run], { env, encoding: 'utf8', timeout: 20_000 });
    const page = path.join(at, 'into', 'page.txt');
    return { status, stdout, page: fs.existsSync(page) ? fs.readFileSync(page, 'utf8') : null };
  };
  const there = `7 sha256:${digest}`;
  const good = { status: 0, stdout: '', page: 'the page' };
  assert.deepEqual(take({ jobs: [''], list: ['', '', there], zip: ['file'] }), good, 'as soon as it is there');
  assert.deepEqual(take({ jobs: [''], list: [there, '', there], zip: ['404', 'file'] }), good, 'named, then unknown, then there');
  assert.deepEqual(take({ jobs: ['success'], list: ['', '404', there], zip: ['file'] }), good, 'the build ended before the list knew');
  assert.equal(take({ jobs: [''], list: [there], zip: ['half', 'file'] }).page, 'the page', 'cut off on its way');
  for (const [why, said] of Object.entries({
    'the build ended without it': { jobs: ['', 'failure'], list: [''], zip: ['404'] },
    'it can never be taken': { jobs: ['success'], list: [there], zip: ['404'] },
    "it isn't what was uploaded": { jobs: ['success'], list: [`7 sha256:${'0'.repeat(64)}`], zip: ['file'] },
    'nobody says what was uploaded': { jobs: ['success'], list: ['7 null'], zip: ['file'] },
  })) {
    const { status, stdout, page } = take(said);
    assert.deepEqual([status, page], [1, null], why);
    assert.match(stdout, /::error::beta-fronts can't be taken/, why);
  }
});

// Catches: a version counting as proven while one of its machines never sent its report: `provenHead` reads only how the
// journeys run ended, so that run has to end red.
test('the journeys run ends red when a machine sent no report or was red', () => {
  const workflow = fs.readFileSync(new URL('../../.github/workflows/real-app-journeys.yml', import.meta.url), 'utf8');
  const step = workflow.split('- name: Red when a shard was red or sent no report\n')[1].split(/\n {6}\S/)[0];
  assert.match(step, /if: always\(\)/);
  assert.doesNotMatch(step, /continue-on-error/);
  assert.match(step, /FOUND: \$\{\{ steps\.merge\.outputs\.found \}\}/, 'it counts what the merge read');
  const script = step.split('run: |\n')[1];
  const merged = new Map();
  /** What the machines sent, merged once: the cases below differ mostly in how the machines ended. */
  const merge = (reports, last) => {
    const key = JSON.stringify([reports, last]);
    if (merged.has(key)) return merged.get(key);
    const temp = removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), 'beta-shards-')));
    const env = { ...process.env, RUNNER_TEMP: temp, GITHUB_OUTPUT: path.join(temp, 'output') };
    for (let i = 1; i <= reports; i++) {
      const at = path.join(temp, 'shards', `real-app-journeys-shard-${i}`);
      fs.mkdirSync(at, { recursive: true });
      const report = { suites: [{ file: `J-${i}.pw.mjs` }], stats: { startTime: '2026-12-24T00:00:00Z', duration: 1 } };
      fs.writeFileSync(path.join(at, 'report.json'), i === reports && last !== null ? last : JSON.stringify(report));
    }
    spawnSync(process.execPath, ['tooling/ci/shard-merge.mjs', path.join(temp, 'shards'), path.join(temp, 'journeys/report.json')], {
      env,
    });
    const output = fs.existsSync(env.GITHUB_OUTPUT) ? fs.readFileSync(env.GITHUB_OUTPUT, 'utf8') : '';
    merged.set(key, { ...env, FOUND: /^found=(\d+)$/m.exec(output)?.[1] ?? '' });
    return merged.get(key);
  };
  const ends = (reports, shards, { last = null, own = 'success', early = 'success', build = 'success', first = 'success' } = {}) => {
    const said = {
      SHARDS_RESULT: shards,
      OWN_RESULT: own,
      EARLY_RESULT: early,
      BUILD_RESULT: build,
      FIRST_RESULT: first,
      SHARD_COUNT: '3',
    };
    const env = { ...merge(reports, last), ...said };
    return spawnSync('bash', ['-e', '-c', script], { env }).status;
  };
  assert.equal(ends(3, 'success'), 0);
  assert.equal(ends(2, 'success'), 1, 'one machine sent no report');
  assert.equal(ends(3, 'success', { last: '{"suites":[' }), 1, 'one machine sent half a report');
  assert.equal(ends(3, 'failure'), 1, 'one machine was red');
  assert.equal(ends(3, 'success', { own: 'failure' }), 1, 'the machine with a stack of its own was red');
  for (const first of ['failure', 'cancelled', 'skipped', ''])
    assert.equal(ends(3, 'success', { first }), 1, `the first machine sent a report but its result was "${first}"`);
  assert.equal(ends(3, 'success', { early: 'failure' }), 1, 'the early phone machine was red');
  assert.equal(ends(3, 'success', { build: 'failure' }), 1, 'the shared build failed even though all machines sent reports');
  assert.equal(ends(3, 'success', { early: '' }), 1, 'the early result is missing');
  assert.equal(ends(3, 'success', { build: '' }), 1, 'the build result is missing');
});

// Catches: a re-run of the served version's checks taking the beta back to an older version.
test('provenHead never goes past the version served', async () => {
  const got = await provenHead(
    runsOf([
      [50, 'e', 'failure'],
      [40, 'd', null],
      [30, 'c', 'success'],
    ]),
    'd',
    { early: false, jobsOf: async () => [] },
  );
  assert.equal(got.sha, 'd');
  assert.match(got.why, /none after it on main has passed everything yet/);
});

// Catches: the beta sleeping through a version whose CI ended after its walks, or, until the launch, waiting for a whole run,
// and taking what it last knew of a run for its state now.
test('a new version wakes the beta when the last of its checks passes, and only then', async () => {
  let runs = runsOf([[30, 'c', 'success']]);
  const jobs = {};
  let status = 200;
  const ask = async (p, tag) => {
    const [, id] = /runs\/(\d+)\/jobs/.exec(p) ?? [];
    const body = id
      ? { total_count: jobs[id]?.length ?? 0, jobs: jobsAs(jobs[id] ?? []) }
      : { workflow_runs: Object.entries(runs).find(([judge]) => p.includes(judge))[1] };
    const now = JSON.stringify(body);
    return tag === now ? { status: 304, tag, body: '' } : { status, tag: now, body: status === 200 ? now : '' };
  };
  const look = host.provenLook(ask, () => ({ served: 'c', fits: () => true }));
  assert.equal(await look.finished(), false);
  const walked = [
    [40, 'd', 'success'],
    [30, 'c', 'success'],
  ];
  runs = runsOf(walked, [
    [40, 'd', null],
    [30, 'c', 'success'],
  ]);
  assert.equal(await look.finished(), false, 'its CI is still running');
  const strange = { event: 'pull_request', head_repository: { full_name: 'somebody/intafaced' } };
  runs = Object.fromEntries(Object.entries(runsOf(walked)).map(([judge, list]) => [judge, [{ ...list[0], ...strange }, list[1]]]));
  assert.equal(await look.finished(), false, "a pull request's run is not main's, whatever its branch is called");
  runs = runsOf(walked);
  assert.equal(await look.finished(), true);
  assert.equal(await look.finished(), false, 'its round was started already');

  runs = runsOf([[50, 'e', null], ...walked], [[51, 'e', null], ...walked]);
  Object.assign(jobs, { 50: WALKED, 51: but(CHECKED, 'Tests (1/4)', null) });
  assert.equal(await look.finished(), false, 'a fast check of it still runs');
  jobs[51] = CHECKED;
  status = 502;
  assert.equal(await look.finished(), false, 'the news did not come through');
  status = 200;
  assert.equal(await look.finished(), true, 'the rest of both runs goes on behind it');
  const same = host.provenLook(ask, () => ({ served: 'e', fits: () => true }));
  assert.equal(await same.finished(), false, 'the version it serves is no news');
});

// Catches: a short walk that failed and passed on its next try, taken for passed because GitHub's list of the newest tries leaves
// the failed one out, and a beta that stops because an answer it didn't need never came.
test('asking about several versions at once still finds the try that failed, and only waits for the answers it needs', async () => {
  const versions = [
    [40, 'd', null],
    [30, 'c', null],
    [20, 'b', null],
    [10, 'a', 'success'],
  ];
  const runs = runsOf(
    versions,
    versions.map(([n, sha]) => [n + 1, sha, 'success']),
  );
  const tried = (n, conclusion) => [{ name: host.SHORT_WALK, run_attempt: n, conclusion }];
  const again = (n) => jobsAs(WALKED).map((j) => ({ ...j, run_attempt: n }));
  const asked = [];
  const ask = async (p) => {
    const [, id, filter] = /runs\/(\d+)\/jobs\?filter=(\w+)/.exec(p) ?? [];
    if (!id) return { status: 200, body: JSON.stringify({ workflow_runs: Object.entries(runs).find(([judge]) => p.includes(judge))[1] }) };
    asked.push(`${id} ${filter}`);
    if (id === '20') throw new Error('no answer');
    const walks = { 40: filter === 'all' ? [...tried(1, 'failure'), ...again(2)] : again(2), 30: again(1) }[id];
    return { status: 200, body: JSON.stringify({ total_count: walks.length, jobs: walks }) };
  };
  const stray = [];
  const onStray = (e) => stray.push(e);
  process.on('unhandledRejection', onStray);
  const takes = [];
  const look = host.provenLook(ask, () => ({ served: 'a', fits: (sha) => takes.push(sha) }));
  assert.equal(await look.finished(), true);
  await new Promise((r) => setImmediate(r));
  process.off('unhandledRejection', onStray);
  assert.deepEqual(takes, ['c'], 'd failed once, so it is passed over');
  assert.deepEqual(stray, []);
  assert.deepEqual(
    asked.filter((a) => a.startsWith('30')),
    ['30 latest'],
    'a run of one try is asked about once',
  );
});

// Catches: a beta that stands behind main while nobody is on it, one that restarts its services under somebody's hands, one that
// holds back a change of the screens alone with them, and an ask for a move that waits all the same.
test('the newest goes at once; a restart waits twenty seconds after the last move of whoever is on, and an ask does not', async () => {
  const paths = home();
  const at = Date.parse('2026-11-23T09:59:50Z');
  const seconds = (n) => at + n * 1000;
  const moved = (time) => {
    const dir = path.join(paths.root, 'rewind', new Date(time).toISOString().slice(0, 13).replace('T', '-'));
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'index.ndjson'), `${JSON.stringify({ actor: 'a_1', startMs: time - 5_000, endMs: time })}\n`);
  };
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD }));
  fs.writeFileSync(paths.served, JSON.stringify({ good: OLD }));
  const changed = { [NEW]: ['apps/customer/src/next/a.tsx', 'packages/ui/src/b.tsx', 'services/svc-pay/src/c.test.ts'] };
  const gitWith = (_cwd, ...args) =>
    args[0] === 'merge-base'
      ? { status: args[2] === NEW && args[3] === THIRD ? 0 : 1 }
      : { status: 0, stdout: (changed[args.at(-1)] ?? []).join('\n') };
  const runs = runsOf([
    [30, THIRD, 'success'],
    [20, NEW, 'success'],
    [10, OLD, 'success'],
  ]);
  const takes = async (now, more = {}) => {
    const fits = host.mayTake(paths, OLD, { gitWith, now, disk: () => 0, ...more });
    const { sha, waits } = await provenHead(runs, OLD, { early: false, jobsOf: async () => [], fits });
    return [sha, waits];
  };
  changed[THIRD] = [...changed[NEW], 'services/svc-pay/src/c.ts'];
  assert.deepEqual(await takes(seconds(0)), [THIRD, null], 'nobody is on');
  moved(at);
  for (const file of [
    'services/svc-pay/src/c.ts',
    'packages/contracts/src/a.ts',
    'apps/customer/deployment/x.json',
    'tooling/scripts/a.mjs',
  ]) {
    changed[THIRD] = [...changed[NEW], file];
    assert.deepEqual(await takes(seconds(15)), [NEW, THIRD], `${file}, with somebody on, over the hour`);
  }
  assert.deepEqual(await takes(seconds(20)), [THIRD, null], 'twenty seconds without a move');
  moved(seconds(15));
  assert.deepEqual(await takes(seconds(20)), [NEW, THIRD], 'they went on');
  assert.deepEqual(await takes(seconds(20), { asked: true }), [THIRD, null], '`move`');
  askMove(paths, { sha: NEW });
  fs.rmSync(paths.moveNow);
  assert.deepEqual(await takes(seconds(20)), [THIRD, null], 'the first version that holds what was asked for');
  fs.rmSync(paths.wanted);
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'down', sha: OLD }));
  assert.deepEqual(await takes(seconds(20)), [THIRD, null], 'a beta that is down has nobody to disturb');

  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD }));
  const { io } = fakes(paths, { proven: { sha: NEW, run: 1, why: 'x', waits: THIRD }, at: new Date(seconds(20)).toISOString() });
  const end = await round(paths, io);
  assert.deepEqual(end.rests, { sha: THIRD, until: new Date(seconds(35)).toISOString() });
  assert.equal(host.nextRoundIn(end, 30, seconds(25)), 10_000, 'the round that takes it starts when their hands are off');
});

// Catches: a switch on a box that is full, which kept the door shut for 72 seconds and sign-in away (1 January 2027); and a busy box that
// keeps the beta from ever being the newest.
test('a restart waits while the box is busy, 20 minutes at most, and says so; a change of the screens, a repair by `move` and a beta that is down never do', async () => {
  const paths = home();
  const at = Date.parse('2026-11-23T09:00:00Z');
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD }));
  fs.writeFileSync(paths.served, JSON.stringify({ good: OLD }));
  const files = { [NEW]: 'services/svc-pay/src/c.ts', [THIRD]: 'services/svc-pay/src/c.ts' };
  const gitWith = (_cwd, ...args) => ({ status: args[0] === 'merge-base' ? 1 : 0, stdout: files[args.at(-1)] ?? '' });
  const may = (minute, sha, more = {}) => host.mayTake(paths, OLD, { gitWith, now: at + minute * 60_000, disk: () => 75.4, ...more })(sha);
  assert.equal(may(0, NEW, { disk: () => 50 }), true, 'a box that can do it');
  assert.equal(host.waitLine(paths), null);
  assert.equal(may(0, NEW), false);
  const words = /^2{9} waits for the box, .* the disk 75 % .* at 09:20 UTC in any case/;
  assert.match(host.waitLine(paths).replace(NEW.slice(0, 9), '2'.repeat(9)), words);
  assert.equal(may(1, NEW, { asked: true }), true, '`move`');
  files[THIRD] = 'apps/customer/src/next/a.tsx';
  assert.equal(may(1, THIRD), true, 'nothing restarts');
  files[THIRD] = files[NEW];

  const { io } = fakes(paths, { proven: { sha: OLD, run: 1, why: 'x', waits: NEW }, target: OLD, disk: 75, at: '2026-11-23T09:05:00Z' });
  const end = await round(paths, io);
  assert.deepEqual(end.rests, { sha: NEW, until: '2026-11-23T09:20:00.000Z' });
  assert.equal(may(19, THIRD), false, 'a newer one doesn’t begin the 20 minutes again');
  assert.equal(may(20, THIRD), true, 'then it goes, however busy the box is');
  await round(paths, fakes(paths, { at: '2026-11-23T09:20:00Z', disk: 75 }).io);
  assert.equal(host.waitLine(paths), null, 'nothing waits any more');
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'down', sha: OLD }));
  assert.equal(may(30, THIRD), true, 'a beta that is down has nobody to disturb');
});

// Catches: a tab somebody left open, which reports by itself every minute, and holds every restart back for hours (1 January 2027).
test('a tab left open is nobody; a press is somebody', () => {
  const paths = home();
  const at = Date.parse('2026-11-23T09:30:00Z');
  const store = new RewindStore({ dir: path.join(paths.root, 'rewind'), now: () => at });
  const tab = { sessionId: 'a'.repeat(24), actor: `a_${'b'.repeat(16)}` };
  const told = (ts, kind) => assert.equal(store.appendEvents({ ...tab, ts, events: [{ kind, ts }] }).written, 1, kind);
  told(at, 'ui.press');
  for (let minute = 1; minute <= 5; minute += 1) told(at + minute * 60_000, 'belief');
  told(at + 5 * 60_000, 'ui.visibility');
  assert.equal(host.handsOff(paths, at + 10_000), at + host.HANDS_OFF_MS, 'from the press, not from what the tab said since');
  assert.equal(host.handsOff(paths, at + 5 * 60_000), null);
  told(at + 6 * 60_000, 'ui.key');
  assert.equal(host.handsOff(paths, at + 6 * 60_000 + 10_000), at + 6 * 60_000 + host.HANDS_OFF_MS, 'they are back');
});

// Catches: a beta that stands still for as long as somebody trades on it, and one that restarts right under a press.
test('a restart takes the first twenty seconds without a move, and with people on all the time it goes after three minutes', () => {
  const paths = home();
  const at = Date.parse('2026-11-23T09:10:00Z');
  const tab = { sessionId: 'a'.repeat(24), actor: `a_${'b'.repeat(16)}` };
  const second = (n) => at + n * 1000;
  const press = (n) => {
    const ts = second(n);
    new RewindStore({ dir: path.join(paths.root, 'rewind'), now: () => ts }).appendEvents({
      ...tab,
      ts,
      events: [{ kind: 'ui.press', ts }],
    });
  };
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD }));
  const gitWith = (_cwd, ...args) => ({ status: args[0] === 'merge-base' ? 1 : 0, stdout: 'services/svc-pay/src/c.ts' });
  const may = (n, sha = NEW) => host.mayTake(paths, OLD, { gitWith, now: second(n), disk: () => 0 })(sha);
  press(0);
  assert.equal(may(1), false, 'not right under a press');
  assert.match(host.waitLine(paths), /waits for a moment in which nobody touches the app, .* at 09:13 UTC in any case/);
  press(15);
  assert.equal(may(21, THIRD), false, 'they went on');
  assert.equal(host.handsOff(paths, second(21)), second(35), 'the next round starts in that moment');
  assert.equal(may(35), true, 'twenty seconds without a move');
  press(175);
  assert.equal(may(180, THIRD), false);
  assert.equal(may(181, THIRD), true, 'then it goes, and a newer version didn’t begin the wait again');
});

// Catches: a restart that waits for somebody taken for main moving on, which ends a hold or a refusal, so the beta goes back to the
// version that broke testers or never came up, after every visit.
test('a version testers were taken off, or that never came up, stays away while somebody is on and after they left', async () => {
  for (const broke of ['held', 'refused']) {
    const paths = home();
    const passed = [
      [20, NEW, 'success'],
      [10, OLD, 'success'],
    ];
    const start = broke === 'held' ? NEW : OLD;
    fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: start }));
    fs.writeFileSync(paths.served, JSON.stringify({ good: start }));
    if (broke === 'held') askBack(paths, { sha: OLD, bad: NEW });
    const at = async (minute, head, more = {}) => {
      const { io } = fakes(paths, { head, at: new Date(Date.parse('2026-11-23T09:00:00Z') + minute * 60_000).toISOString(), ...more });
      const git = (cwd, ...args) =>
        args[0] === 'diff'
          ? { status: 0, stdout: 'services/svc-pay/src/a.ts' }
          : args[0] === 'merge-base'
            ? { status: 1 }
            : io.git(cwd, ...args);
      const proven = (served, { fits }) => provenHead(runsOf(passed), served, { early: false, jobsOf: async () => [], fits });
      const end = await round(paths, { ...io, git, proven });
      return [end.state, end.sha, (broke === 'held' ? end.held?.bad : end.refused?.sha) ?? null, end.rests?.sha ?? null];
    };
    const fails = { state: 'refused', ok: false, lines: ['FAIL x'] };
    const away = ['up', OLD, NEW, null];
    assert.deepEqual(await at(0, start, broke === 'held' ? {} : { checkFor: (sha) => (sha === NEW ? fails : PASS) }), away, broke);
    const hour = path.join(paths.root, 'rewind', '2026-11-23-09');
    fs.mkdirSync(hour, { recursive: true });
    fs.writeFileSync(path.join(hour, 'index.ndjson'), `${JSON.stringify({ endMs: Date.parse('2026-11-23T09:04:00Z') })}\n`);
    assert.deepEqual(await at(5, OLD), away, `${broke}, while somebody is on`);
    assert.deepEqual(await at(8, OLD), away, `${broke}, after they left`);
    passed.unshift([30, THIRD, 'success']);
    assert.deepEqual(await at(302, OLD), ['up', THIRD, null, null], 'main moved past it');
  }
});

test('#14660: `back` to a version that did not pass everything is refused: the ask ends and the beta stays', async () => {
  const no = (sha) => host.passedAll(sha, runsOf([[6, sha, 'failure']]), { jobsOf: async () => [] });
  const paths = home();
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: NEW, updatedAt: '2026-11-23T06:00:00Z' }));
  fs.writeFileSync(paths.served, JSON.stringify({ good: NEW, refused: null }));
  askBack(paths, { sha: OLD, bad: NEW });
  const { io, seen } = fakes(paths, { head: NEW, target: NEW, gate: no });
  const back = await round(paths, io);
  assert.ok(!steps(seen).includes('checkout'), 'the checkout does not move');
  assert.equal(back.sha, NEW);
  assert.equal(back.held ?? null, null);
  assert.equal(back.why, 'back to aaaaaaaaa is refused: real-app-journeys.yml ended failure on aaaaaaaaa (run 6)');
  assert.equal(fs.existsSync(paths.backTo), false, 'the ask is used once');
  assert.equal(JSON.parse(fs.readFileSync(paths.served, 'utf8')).held, undefined, 'no hold kept');
});

const invite = (paths) => {
  fs.writeFileSync(paths.invited, JSON.stringify({ kind: 'intafaced-beta-invited', tokens: { tester1: '2026-11-22T10:00:00Z' } }));
};
const steps = (seen) => seen.map((s) => s.step);

test('a moved commit that fails its check goes back to the last good commit, which it refuses until main moves past it', async () => {
  const paths = home();
  invite(paths);
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-22T08:00:00Z' }));
  const bad = { ok: false, lines: ['FAIL svc-x names https://api.real.xyz'] };
  const { io, seen } = fakes(paths, { checkFor: (sha) => (sha === NEW ? bad : PASS) });
  const end = await round(paths, io);
  assert.deepEqual(steps(seen).slice(0, 5), ['checkout', 'install', 'build', 'switch', 'check'], 'the new commit is tried first');
  assert.ok(steps(seen).slice(5).includes('stop'), 'the failed stack is stopped');
  const back = steps(seen).slice(steps(seen).lastIndexOf('checkout'));
  assert.deepEqual(back.slice(0, 4), ['checkout', 'install', 'launch', 'check'], 'then the last good one is started');
  assert.equal(back.at(-1), 'readied');
  for (const s of seen.slice(3)) assert.notEqual(s.shown, 'app', `${s.step}: testers never meet the failed build`);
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

test('`beta-host.mjs back`: the beta goes back to the named commit behind the updating page and is held there until main moves past the main of the ask (#11065)', async () => {
  const paths = home();
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: NEW, updatedAt: '2026-11-23T06:00:00Z' }));
  fs.writeFileSync(paths.served, JSON.stringify({ good: NEW, refused: null }));
  askBack(paths, { sha: OLD, bad: NEW });
  const { io, seen } = fakes(paths, { head: NEW, target: NEW });
  const end = await round(paths, io);
  assert.deepEqual(steps(seen).slice(0, 4), ['checkout', 'install', 'launch', 'check'], 'it moves, though main has not');
  for (const s of seen) assert.equal(s.shown, 'updating', `${s.step}: testers see the updating page until the commit is readied`);
  assert.equal(end.state, 'up');
  assert.equal(end.sha, OLD);
  assert.equal(end.mainAt, NEW);
  assert.deepEqual({ sha: end.held.sha, bad: end.held.bad, mainAt: end.held.mainAt }, { sha: OLD, bad: NEW, mainAt: NEW });
  assert.match(end.why, /held on aaaaaaaaa \(beta-host\.mjs back\): bbbbbbbbb broke testers; main waits until it moves past bbbbbbbbb/);
  assert.match(statusLine(readStatus(paths)), /^up: serves aaaaaaaaa; main is at bbbbbbbbb; held on aaaaaaaaa/);
  assert.equal(fs.existsSync(paths.backTo), false, 'the ask is used once');
  const again = await round(paths, fakes(paths, { head: OLD, target: NEW }).io);
  assert.equal(again.sha, OLD);
  assert.equal(again.held.sha, OLD);
  assert.match(again.why, /held on aaaaaaaaa/);
  const past = await round(paths, fakes(paths, { head: OLD, target: THIRD }).io);
  assert.equal(past.sha, THIRD);
  assert.equal(past.state, 'up');
  assert.equal(past.held ?? null, null);
  assert.equal(JSON.parse(fs.readFileSync(paths.served, 'utf8')).held, undefined, 'forgotten once main moved past it');
  assert.match(fs.readFileSync(paths.log, 'utf8'), /back: main moved past bbbbbbbbb to ccccccccc, so the hold on aaaaaaaaa ends/);
});

// Catches: the version somebody was promised gone by morning, because main moved, GitHub couldn't be read, or another chat asked for a newer one.
test('`beta-host.mjs hold`: the beta moves to that version without closing and takes nothing newer until the hold ends', async () => {
  const paths = home();
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T06:00:00Z' }));
  fs.writeFileSync(paths.served, JSON.stringify({ good: OLD, refused: null }));
  askHold(paths, { sha: NEW });
  const { io, seen } = fakes(paths, { head: OLD, target: THIRD });
  const taken = await round(paths, io);
  assert.deepEqual([taken.state, taken.sha, taken.held.sha], ['up', NEW, NEW], 'the named version, though main has a newer one');
  assert.ok(
    seen.every((s) => s.shown !== 'updating'),
    'nobody meets the updating page',
  );
  assert.equal(fs.existsSync(paths.moveNow), false, 'the ask that woke the supervisor is used once');
  const stays = async (what, more = {}) => {
    const { io, seen } = fakes(paths, { head: NEW, target: THIRD, ...more });
    const end = await round(paths, io);
    assert.deepEqual([end.state, end.sha, end.held?.sha], ['up', NEW, NEW], what);
    assert.ok(!steps(seen).includes('checkout'), `${what}: the checkout does not move`);
    return end;
  };
  const end = await stays('main moved on');
  assert.match(
    statusLine(end),
    /^up: serves bbbbbbbbb; main is at ccccccccc; held on bbbbbbbbb since .* no newer version comes until beta-host\.mjs hold --end/,
  );
  assert.match(fs.readFileSync(paths.log, 'utf8'), /hold: held on bbbbbbbbb/);
  assert.equal(JSON.parse(fs.readFileSync(paths.served, 'utf8')).held, undefined, 'only the one file holds it');
  await stays('main can not be read', { proven: { sha: null, why: "main's runs are unread" } });
  askMove(paths);
  askBack(paths, { sha: OLD, bad: NEW });
  await stays('another chat asked for a move and a way back');
  assert.deepEqual(
    [fs.existsSync(paths.moveNow), fs.existsSync(paths.backTo)],
    [false, false],
    'and neither waits for the end of the hold',
  );
  fs.writeFileSync(paths.hold, '{"sha": "bbb');
  await stays('a note that can not be read holds what serves');
  askHold(paths, { sha: null });
  assert.equal(readHold(paths), null);
  const after = await round(paths, fakes(paths, { head: NEW, target: THIRD }).io);
  assert.deepEqual([after.state, after.sha, after.held ?? null], ['up', THIRD, null], 'the hold ended');
});

// Catches: a held version that does not come up leaving the beta down, or tried again (the beta closed each time) at every step of main.
test('a held version that did not pass, or does not come up, leaves the beta on the version that works', async () => {
  const paths = home();
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T06:00:00Z' }));
  fs.writeFileSync(paths.served, JSON.stringify({ good: OLD, refused: null }));
  askHold(paths, { sha: NEW }, new Date('2026-11-23T08:00:00Z'));
  const closed = await round(paths, fakes(paths, { head: OLD, target: THIRD, gate: () => ({ ok: false, why: 'CI ended failure' }) }).io);
  assert.deepEqual([closed.state, closed.sha], ['up', OLD]);
  assert.match(closed.why, /the hold on bbbbbbbbb is refused: CI ended failure; the beta stays on aaaaaaaaa, and no newer version comes/);
  const fails = { state: 'refused', ok: false, lines: ['FAIL x'] };
  const only = (sha) => (sha === NEW ? fails : PASS);
  const broke = await round(paths, fakes(paths, { head: OLD, target: THIRD, checkFor: only }).io);
  assert.deepEqual([broke.state, broke.sha, broke.refused.sha], ['up', OLD, NEW]);
  const { io, seen } = fakes(paths, { head: OLD, target: 'd'.repeat(40), checkFor: only });
  const later = await round(paths, io);
  assert.deepEqual([later.state, later.sha, steps(seen).includes('checkout')], ['up', OLD, false], 'not tried again because main moved');
  assert.match(later.why, /held on bbbbbbbbb .*; that one is refused \(.*\), so the beta stays on aaaaaaaaa/);
  askHold(paths, { sha: NEW }, new Date('2026-11-23T10:00:00Z'));
  const again = await round(paths, fakes(paths, { head: OLD, target: THIRD }).io);
  assert.deepEqual([again.state, again.sha], ['up', NEW], 'asked anew, it is tried anew');
});

test('a version testers were sent back to that fails is down, never moved to the version that broke them', async () => {
  const paths = home();
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: NEW, updatedAt: '2026-11-23T06:00:00Z' }));
  fs.writeFileSync(paths.served, JSON.stringify({ good: NEW, refused: null }));
  askBack(paths, { sha: OLD, bad: NEW });
  const end = await round(paths, fakes(paths, { head: NEW, target: NEW, launch: 1 }).io);
  assert.deepEqual([end.state, end.sha, end.held.sha], ['down', OLD, OLD]);
});

test('a version that changes the supervisor itself and fails its check still goes back to the last good one (#11075)', async () => {
  const paths = home();
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-22T08:00:00Z' }));
  assert.equal((await round(paths, { ...fakes(paths).io, newer: () => true })).handover, true);
  const { io } = fakes(paths, { head: NEW, checkFor: (sha) => (sha === NEW ? { ok: false, lines: ['FAIL x'] } : PASS) });
  const end = await round(paths, { ...io, newer: () => false });
  assert.deepEqual([end.state, end.sha, end.refused.sha], ['up', OLD, NEW]);
});

test('a round that changes beta-front.mjs restarts the front, so testers meet the repaired one', () => {
  const paths = home();
  const file = path.join(paths.checkout, 'tooling', 'beta', 'beta-front.mjs');
  const sync = () => syncFront(paths, () => ({ status: 0 }));
  fs.mkdirSync(path.dirname(paths.frontUnit), { recursive: true });
  fs.writeFileSync(paths.frontUnit, 'an older unit');
  fs.writeFileSync(file, '// front v1');
  assert.deepEqual([sync(), sync()], ['install', 'keep']);
  const v1 = fs.readFileSync(paths.front, 'utf8');
  fs.writeFileSync(file, '// front v2');
  sync();
  assert.notEqual(fs.readFileSync(paths.front, 'utf8'), v1);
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

const portOpen = (port) =>
  new Promise((resolve) => {
    const s = net.connect({ host: '127.0.0.1', port });
    s.once('connect', () => (s.destroy(), resolve(true)));
    s.once('error', () => resolve(false));
    s.setTimeout(500, () => (s.destroy(), resolve(false)));
  });

const waitReady = (child) =>
  new Promise((resolve, reject) => {
    let buf = '';
    const onData = (chunk) => {
      buf += chunk;
      const m = /READY (\d+)/.exec(buf);
      if (m) {
        child.stdout.off('data', onData);
        child.off('exit', onExit);
        resolve(Number(m[1]));
      }
    };
    const onExit = (code) => {
      child.stdout.off('data', onData);
      reject(new Error(`fake docker exited (${code}) before listening: ${buf.trim() || 'no output'}`));
    };
    child.stdout.on('data', onData);
    child.once('exit', onExit);
  });

function makeFakeDocker(root) {
  const binDir = path.join(root, 'bin');
  const rowsDir = path.join(root, 'docker-containers');
  const dockerPath = path.join(binDir, 'docker');
  const program = path.join(binDir, 'docker-run.mjs');
  fs.mkdirSync(binDir, { recursive: true });
  fs.mkdirSync(rowsDir, { recursive: true });
  const script = `import fs from 'node:fs';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const args = process.argv.slice(2);
const labels = [];
for (let i = 1; i < args.length; i++) if (args[i] === '--label' && args[i + 1]) labels.push(args[++i]);
const cmd = args.at(-1) ?? '';
const m = /--port\\s+(\\d+)/.exec(cmd);
if (!m) { console.error('missing --port'); process.exit(2); }
const port = Number(m[1]);
const child = spawn(
  process.execPath,
  [
    '-e',
    'import("node:net").then((n) => { const s = n.createServer(); s.once("error", (e) => { process.stdout.write("FAILED " + e.code); process.exit(1); }); s.listen(' +
      port +
      ', "127.0.0.1", () => process.stdout.write("READY " + s.address().port)); })',
  ],
  { detached: true, stdio: ['ignore', 'pipe', 'ignore'] },
);
child.stdout.once('data', (chunk) => {
  const m = /READY (\\d+)/.exec(String(chunk));
  if (!m) { process.stdout.write(String(chunk)); process.exit(1); }
  child.stdout.destroy();
  child.unref();
  const id = crypto.randomBytes(6).toString('hex');
  fs.writeFileSync(${JSON.stringify(rowsDir)} + '/' + id, [child.pid + ' ' + m[1], ...labels, ''].join('\\n'));
  process.stdout.write('READY ' + m[1]);
});
const stop = () => { try { process.kill(child.pid, 'SIGKILL'); } catch {} process.exit(0); };
process.on('SIGTERM', stop).on('SIGINT', stop);
setInterval(() => { if (!alive(child.pid)) process.exit(0); }, 100);
`;
  fs.writeFileSync(program, script);
  // One file for each container: its pid and port, then its labels. Only a container that runs needs a Node.
  fs.writeFileSync(
    dockerPath,
    `#!/bin/sh
cd '${rowsDir}' || exit 1
# One that ended but was not collected yet holds no port any more, once the last of its threads is gone.
ended() { grep -qs '^State:.Z' "/proc/$1/status" && grep -qs '^Threads:.1$' "/proc/$1/status"; }
alive() { kill -0 "$1" 2>/dev/null && ! ended "$1"; }
case "$1" in
image) [ "$2" = inspect ] ;;
run) exec '${process.execPath}' '${program}' "$@" ;;
ps)
  for id in *; do
    [ -f "$id" ] || continue
    read -r pid port < "$id"
    alive "$pid" || { rm -f "$id"; continue; }
    named=1
    for arg in "$@"; do
      case "$arg" in label=*) grep -qxF -e "\${arg#label=}" "$id" || named=0 ;; esac
    done
    [ "$named" = 0 ] || echo "$id"
  done ;;
rm)
  shift
  for id in "$@"; do
    [ -f "$id" ] || continue
    read -r pid port < "$id"
    kill -9 "$pid" 2>/dev/null
    tries=100
    while alive "$pid" && [ "$tries" -gt 0 ]; do sleep 0.02; tries=$((tries - 1)); done
    rm -f "$id"
    echo "$id"
  done ;;
*) exit 1 ;;
esac
`,
  );
  fs.chmodSync(dockerPath, 0o755);
  const env = { ...process.env, PATH: `${binDir}:${process.env.PATH ?? ''}` };
  const sh = (cmd, args) => spawnSync(cmd, args, { encoding: 'utf8', env, timeout: 10_000 });
  const containers = () =>
    fs.readdirSync(rowsDir).map((id) => {
      const [pid, port] = fs.readFileSync(path.join(rowsDir, id), 'utf8').split('\n')[0].split(' ').map(Number);
      return { id, pid, port };
    });
  const cleanup = () => {
    for (const c of containers()) {
      try {
        process.kill(c.pid, 'SIGKILL');
      } catch {}
    }
  };
  return { env, sh, containers, cleanup };
}

// Catches: a repair of the TEST chain that is merged and never runs, because the chain stays up when the services change.
test('a change in the program of the TEST chain starts the chain anew, once', () => {
  const paths = home(),
    docker = makeFakeDocker(paths.root),
    program = path.join(paths.checkout, 'tooling', 'scripts', 'local-test-chain-once.mjs');
  const fresh = () => ensureAnvil(paths, docker.sh).fresh;
  assert.deepEqual([fresh(), fresh()], [true, false]);
  fs.mkdirSync(path.dirname(program), { recursive: true });
  fs.writeFileSync(program, 'export const repaired = true;');
  assert.deepEqual([fresh(), fresh()], [true, false]);
});

test('#12445: after a host kill leaves a beta TEST chain container on the slot port, the next round stops and replaces it; an unrelated process still refuses', async () => {
  const { stopLeftoverAnvils } = await import('./beta-host.mjs');
  const { startNewAnvil } = await import('../scripts/local-test-stack.mjs');
  const { CHAIN_PORTS } = await import('../scripts/local-test-chain.mjs');
  const paths = home();
  const docker = makeFakeDocker(paths.root);
  let port = 0;
  const children = [];
  const stranger = net.createServer();
  try {
    assert.equal(ensureAnvil(paths, docker.sh).fresh, true);
    const prevClient = spawn(paths.anvil, ['--host', '127.0.0.1', '--port', '0', '--chain-id', '84532'], {
      env: docker.env,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    children.push(prevClient);
    port = await waitReady(prevClient);
    assert.equal(await portOpen(port), true, 'previous beta container bound the slot port');
    const first = docker.containers().find((c) => c.port === port);
    assert.ok(first, 'previous beta container recorded');

    process.kill(prevClient.pid, 'SIGKILL');
    await new Promise((r) => prevClient.once('exit', r));
    assert.equal(await portOpen(port), true, 'leftover container still holds the port after host SIGKILL');
    const otherCopy = { ...paths, anvil: path.join(paths.root, 'other', 'anvil') };
    assert.deepEqual(stopLeftoverAnvils(otherCopy, { sh: docker.sh, alive: () => false }).stopped, [], "never another copy's chain");

    let refused = null;
    const launchRound = async (checkOk) => {
      const { io } = fakes(paths, {
        head: OLD,
        target: OLD,
        warmBefore: false,
        check: checkOk ? PASS : { ok: false, lines: ['FAIL the Customer page did not answer'] },
      });
      return round(paths, {
        ...io,
        anvil: (p) => ensureAnvil(p, docker.sh),
        ...(stopLeftoverAnvils ? { reapAnvil: (p) => stopLeftoverAnvils(p, { sh: docker.sh }) } : {}),
        run: async (_p, _cmd, args) => {
          if (!args.includes('launch')) return 0;
          refused = null;
          let nextClient = null;
          try {
            await startNewAnvil({}, paths.anvil, {
              alive: () => false,
              open: async (p) => (p === CHAIN_PORTS.anvil ? portOpen(port) : false),
              taken: (p, what) => {
                refused = `port ${p} (${what}) is held by a process this stack did not start`;
                throw new Error(refused);
              },
              dropRecord: () => {},
              start: () => {
                nextClient = spawn(paths.anvil, ['--host', '127.0.0.1', '--port', String(port), '--chain-id', '84532'], {
                  env: docker.env,
                  stdio: ['ignore', 'pipe', 'ignore'],
                });
                children.push(nextClient);
              },
            });
          } catch (err) {
            if (!refused) throw err;
          }
          if (refused) return 1;
          if (nextClient) {
            await waitReady(nextClient);
            assert.equal(await portOpen(port), true, 'replacement container bound the slot port');
          }
          return 0;
        },
      });
    };

    const recovered = await launchRound(true);
    assert.equal(refused, null, 'leftover beta container was stopped before startNewAnvil checked the port');
    assert.equal(recovered.state, 'up', `launch passes after replacing leftover container: ${recovered.reason}`);
    const replacement = docker.containers().find((c) => c.port === port);
    assert.ok(replacement, 'replacement container is running');
    assert.notEqual(replacement.id, first.id, 'the leftover container was replaced by a fresh one');
    assert.match(
      fs.readFileSync(paths.log, 'utf8'),
      new RegExp(`anvil: stopped 1 leftover TEST chain container\\(s\\) on slot ${BETA_SLOT} \\(${first.id}\\)`),
    );

    stopLeftoverAnvils(paths, { sh: docker.sh });
    assert.equal(await portOpen(port), false);
    await new Promise((resolve) => stranger.listen(port, '127.0.0.1', resolve));
    const blocked = await launchRound(false);
    assert.equal(blocked.state, 'refused');
    assert.match(refused ?? '', /is held by a process this stack did not start/);
    assert.equal(await portOpen(port), true, 'the unrelated process on the port was never touched');
  } finally {
    stranger.close();
    for (const c of children) {
      try {
        process.kill(c.pid, 'SIGKILL');
      } catch {}
    }
    docker.cleanup();
  }
});

test('a no-op switch skips redundant verify launch and unchanged deps skip pnpm install, while real restarts still verify', async () => {
  const paths = home();
  fs.writeFileSync(
    paths.status,
    JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T06:00:00Z', upSince: '2026-11-23T04:00:00Z' }),
  );
  fs.writeFileSync(path.join(paths.checkout, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n');
  fs.writeFileSync(path.join(paths.checkout, 'package.json'), '{"name":"root"}\n');
  fs.mkdirSync(path.join(paths.checkout, 'node_modules'), { recursive: true });
  fs.writeFileSync(path.join(paths.checkout, 'node_modules', '.modules.yaml'), 'hoistPattern: []\n');
  fs.writeFileSync(path.join(paths.state, 'deps-stamp.sha256'), `${host.depsHash(paths.checkout)}\n`);

  const noop = fakes(paths, { doorShuts: false });
  const end = await round(paths, noop.io);
  assert.deepEqual([end.state, end.sha, end.upSince], ['up', NEW, '2026-11-23T04:00:00Z']);
  assert.deepEqual(
    steps(noop.seen),
    ['checkout', 'build', 'switch', 'check', 'readied'],
    'skips both unchanged pnpm install and redundant verify launch',
  );
  assert.match(fs.readFileSync(paths.log, 'utf8'), /skipping verify launch/);

  const changedSettings = home();
  fs.writeFileSync(changedSettings.settings, 'LOCAL_STACK_USER_VENUE=practice\n');
  fs.writeFileSync(changedSettings.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T06:00:00Z' }));
  const full = fakes(changedSettings, { doorShuts: false });
  const pushOrder = [];
  const origRun = full.io.run;
  full.io.run = async (p, cmd, args) => {
    const step = cmd === 'pnpm' ? 'install' : (['launch', 'build', 'switch'].find((name) => args.includes(name)) ?? 'stop');
    pushOrder.push(step);
    return origRun(p, cmd, args);
  };
  full.io.pushGateway = async () => {
    pushOrder.push('pushGateway');
    return { ok: true, line: 'push-gateway: fake' };
  };
  const restarted = await round(changedSettings, full.io);
  assert.equal(restarted.state, 'up');
  assert.ok(steps(full.seen).includes('stop') && steps(full.seen).includes('launch'), 'changed settings still stop and verify launch');
  const stopIdx = pushOrder.lastIndexOf('stop');
  const launchIdx = pushOrder.indexOf('launch');
  const postStopPushIdx = pushOrder.indexOf('pushGateway', stopIdx + 1);
  assert.ok(
    stopIdx >= 0 && postStopPushIdx > stopIdx && postStopPushIdx < launchIdx,
    `pushGateway must restart after settle() stops the stack and before launch (got ${pushOrder.join(' -> ')})`,
  );
});

test('ensureVoiceAssets runs asynchronously without blocking, deduplicates in-flight work, and backs off on failure', () => {
  const paths = home();
  const tasks = new Map();
  const calls = [];
  let clock = 1_000;
  let prepared = false;
  const listeners = [];
  const fakeSpawn = (cmd, args) => {
    const handlers = {};
    calls.push([cmd, args]);
    const child = {
      once(ev, fn) {
        handlers[ev] = fn;
      },
    };
    listeners.push(handlers);
    return child;
  };

  const already = ensureVoiceAssets(paths, { spawnChild: fakeSpawn, ready: () => true, now: () => clock, tasks });
  assert.equal(already.ready, true);
  assert.equal(calls.length, 0);

  const script = path.join(paths.checkout, 'tooling', 'voice', 'prepare-assets.mjs');
  fs.mkdirSync(path.dirname(script), { recursive: true });
  fs.writeFileSync(script, '// stub\n');

  const first = ensureVoiceAssets(paths, { spawnChild: fakeSpawn, ready: () => prepared, now: () => clock, tasks });
  assert.equal(first.ready, false);
  assert.equal(first.pending, true);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0][1], [script, '--out', paths.voiceAssets]);

  // Second call while still running does not spawn another child.
  const dup = ensureVoiceAssets(paths, { spawnChild: fakeSpawn, ready: () => prepared, now: () => clock, tasks });
  assert.equal(dup.pending, true);
  assert.equal(calls.length, 1);

  // Failure triggers backoff so subsequent rounds do not retry immediately.
  listeners[0].exit(1, null);
  clock += 10_000;
  const backedOff = ensureVoiceAssets(paths, {
    spawnChild: fakeSpawn,
    ready: () => prepared,
    now: () => clock,
    backoffMs: 60_000,
    tasks,
  });
  assert.equal(backedOff.ready, false);
  assert.equal(backedOff.pending, false);
  assert.match(backedOff.line, /backed off/);
  assert.equal(calls.length, 1);

  // Once backoff elapses, a retry starts and completes cleanly.
  clock += 60_000;
  const retry = ensureVoiceAssets(paths, {
    spawnChild: fakeSpawn,
    ready: () => prepared,
    now: () => clock,
    backoffMs: 60_000,
    tasks,
  });
  assert.equal(retry.pending, true);
  assert.equal(calls.length, 2);
  prepared = true;
  listeners[1].exit(0, null);
  const done = ensureVoiceAssets(paths, { spawnChild: fakeSpawn, ready: () => prepared, now: () => clock, tasks });
  assert.equal(done.ready, true);
  assert.equal(calls.length, 2);
});
