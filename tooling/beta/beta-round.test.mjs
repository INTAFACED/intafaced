import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import { removedAtExit } from '../scripts/temp-dir.test-util.mjs';
import path from 'node:path';
import test from 'node:test';
import {
  BETA_SLOT,
  READY_WAIT_MS,
  KEEP_MAX_H,
  askBack,
  askKeep,
  askMove,
  betaPaths,
  decide,
  ensureAnvil,
  frontAction,
  frontUnitText,
  moveDue,
  provenHead,
  quietNow,
  readied,
  round,
  statusLine,
  syncFront,
  takeTestedBuild,
  venueReadied,
} from './beta-host.mjs';
import * as host from './beta-host.mjs';
import { frontApp, holdOf, holdPage } from './beta-front.mjs';
import { readKernelStart } from '../scripts/local-test-state.mjs';

const OLD = 'a'.repeat(40);
const CEILING = 400;
const settingsFor = (ceiling) =>
  `LOCAL_STACK_PUBLIC_ORIGIN=https://beta.intafaced.com LOCAL_STACK_USER_VENUE=hl-testnet LOCAL_STACK_VENUE_LISTINGS=traded LOCAL_STACK_LIVE_TEST_NETWORK=on LOCAL_STACK_DESK_OUTSIDE_SOURCES=on LOCAL_STACK_TEST_MARKETS=off LOCAL_STACK_HOSTS=off LOCAL_STACK_SUPPORT_OFFICIAL_CHANNELS=off LOCAL_STACK_SUPPORT_MULE_POLICY=off LOCAL_STACK_TRADE_DEVELOPER_HOSTS=off LOCAL_STACK_TRADE_DEVELOPER_REGIONAL_RULE=off LOCAL_STACK_TRADE_DEVELOPER_DATA_TERMS=off LOCAL_STACK_TRADE_DEVELOPER_BOT_POLICY=off LOCAL_STACK_VALUATION_PRICES=test LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET=${ceiling === null ? 'test' : 'turnkey'} LOCAL_STACK_EMBEDDED_WALLET_WALKERS=zenyoda${ceiling === null ? '' : ` LOCAL_STACK_PAID_SIGNATURES_PER_MONTH=${ceiling}`} LOCAL_STACK_CUSTODY_LAYER=off LOCAL_STACK_PROFILE=launch-desk LOCAL_STACK_CHAIN_HISTORY=3600 LOCAL_STACK_WS_MAX_CONNECTIONS=1000 LOCAL_STACK_WS_PER_IP_MAX_CONNECTIONS=1000 LOCAL_STACK_VENUE_CONNECTION_TTL_SECONDS=86400 LOCAL_STACK_IDENTITY_REFRESH_RECOVERY_SECONDS=600 LOCAL_STACK_SUPPORT_ATTACHMENT_LIMITS=test`;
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
    readyAfter = 0,
    warmBefore = true,
    chainNew = false,
    paidCeiling = CEILING,
    checkoutFails = null,
    installFails = null,
    buildExit = () => 0,
    newer = false,
    pricesMissing = false,
  } = {},
) {
  let clock = Date.parse('2026-11-23T09:00:00Z');
  let current = head;
  let calls = 0;
  const launches = [launch].flat();
  const seen = [];
  const look = (step) => {
    const s = fs.existsSync(paths.status) ? readStatus(paths) : null;
    seen.push({ step, state: s?.state ?? null, shown: holdOf(s) ?? 'app', phase: s?.phase ?? null, took: s?.took ?? null });
  };
  const io = {
    paidCeiling,
    proven: () => proven,
    gate,
    newer: () => newer,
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
      const step = cmd === 'pnpm' ? 'install' : (['launch', 'build'].find((name) => args.includes(name)) ?? 'stop');
      look(step);
      if (step === 'install' && current === installFails) return 1;
      // Without `--beside` the script refuses to build next to a running stack.
      if (step === 'build') return args.includes('--beside') ? buildExit(current) : 2;
      return step === 'launch' ? (launches.length > 1 ? launches.shift() : launches[0]) : 0;
    },
    anvil: () => ({ line: 'anvil: fake', fresh: chainNew }),
    reapAnvil: () => ({ stopped: [], line: null }),
    takeBuild: async () => false,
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

test("readied with custody off reads the venue's own prices, since our own book's markets have none at launch (#11019)", () => {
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
    why: "2 of 2 of the venue's markets (hyperliquid-testnet) have a price",
  });
  assert.equal(venueReadied(JSON.stringify({ venueId: 'x', value: { A: { last: null } } })).ok, false);
  assert.equal(venueReadied(JSON.stringify({ code: 'trade.user_venue_off' })).ok, false);
  assert.equal(venueReadied(null).ok, false);
  assert.equal(
    readied({ markets: JSON.stringify([{ symbol: 'BTC/USDC', test: false }]), tickers: JSON.stringify({ 'BTC/USDC': { last: null } }) }).ok,
    false,
  );
});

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

// Catches: testers locked out while the next version is built (project-state#5207: about three hours on 22 December).
test('an update round: the old version serves until the new one is built, and the front shows its updating page only from the launch until the new stack is readied', async () => {
  const paths = home();
  fs.writeFileSync(
    paths.status,
    JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T06:00:00Z', upSince: '2026-11-23T04:00:00Z' }),
  );
  const { io, seen } = fakes(paths, { readyAfter: 4 });
  const end = await round(paths, io);
  assert.deepEqual(
    seen.map((s) => `${s.step}: ${s.shown}`),
    ['checkout: app', 'install: app', 'build: app', 'launch: updating', 'check: updating', ...Array(5).fill('readied: updating')],
  );
  assert.equal(end.state, 'up');
  assert.equal(end.sha, NEW);
  assert.equal(end.upSince, '2026-11-23T09:00:40.000Z', 'up since the new stack was readied, not since before the update');
  assert.equal(holdOf(readStatus(paths)), null, 'the app is shown once it is up');
});

// Catches: the hold page showing a made-up step or duration when beta-host stops writing phase or took, or writes
// them at the wrong point of the round; only the round's own fakes see the status between steps.
test("an update's hold page reads the box: building until the stack launches, then going live, and the next update says how long this one took (#15411)", async () => {
  const paths = home();
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T06:00:00Z' }));
  const first = fakes(paths, { readyAfter: 4, warmBefore: false });
  const end = await round(paths, first.io);
  assert.deepEqual(
    first.seen.map((s) => `${s.step}:${s.phase}`),
    [
      'checkout:building',
      'install:building',
      'launch:going-live',
      'check:going-live',
      'readied:going-live',
      'readied:going-live',
      'readied:going-live',
      'readied:going-live',
      'readied:going-live',
    ],
  );
  assert.ok(
    first.seen.every((s) => s.took === null),
    'no update has been timed before this one',
  );
  const page = holdPage('updating', { state: 'updating', phase: 'building', since: '2026-11-23T09:00:00Z' });
  assert.match(page, /<dt>Usually takes<\/dt><dd>Not timed yet<\/dd>/);
  assert.match(page, /<li class="now" aria-current="step">Built<\/li><li class="todo">Going live<\/li>/);
  assert.match(page, /<dt>Started<\/dt><dd><time datetime="2026-11-23T09:00:00.000Z" data-local>09:00 UTC<\/time><\/dd>/);
  assert.equal(end.state, 'up');
  assert.equal(end.took, 40, 'from the updating status being written to the stack readied, on the fake clock');

  const second = fakes(paths, { head: NEW, target: THIRD, proven: { sha: THIRD, run: 2, why: 'run 2' }, readyAfter: 0 });
  await round(paths, second.io);
  assert.equal(second.seen[0].took, 40, "the next update's status carries the last one's time");
  const live = holdPage('updating', { state: 'updating', phase: 'going-live', since: '2026-11-23T10:00:00Z', took: 40 });
  assert.match(live, /<dt>Usually takes<\/dt><dd>About a minute<\/dd>/);
  assert.match(live, /<li class="done">Built<\/li><li class="now" aria-current="step">Going live<\/li>/);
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
  } = {}) => ({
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
    { runs: [{ id: 7, event: 'push', conclusion: 'failure' }] },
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

  assert.equal(await takeTestedBuild(paths, NEW, taking()), true);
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
    assert.deepEqual([shown, steps(seen).slice(2, 4)], [null, ['build', 'launch']], 'the old version serves while the build is fetched');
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
      ['checkout: app', 'install: app', 'build: app', 'checkout: app', 'install: app', 'build: app', 'launch: updating'],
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
  for (const status of cut)
    for (const target of [NEW, THIRD]) {
      const paths = home();
      fs.writeFileSync(paths.status, JSON.stringify({ ...status, updatedAt: '2026-11-23T08:30:00Z' }));
      fs.writeFileSync(paths.served, JSON.stringify({ good: OLD, refused: null }));
      invite(paths, '2026-11-23T08:58:00Z');
      const { io } = fakes(paths, { head: NEW, target, checkFor: (sha) => (sha === NEW ? { ok: false, lines: ['FAIL x'] } : PASS) });
      const end = await round(paths, io);
      assert.deepEqual([end.state, end.sha], ['up', OLD], `${status.state}, main ${target.slice(0, 1)}`);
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

test('files left half built are built beside the version that serves, and the page closes for the restart', async () => {
  const paths = home();
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T06:00:00Z' }));
  fs.writeFileSync(path.join(paths.state, 'build-stamp.json'), JSON.stringify({ head: null }));
  const { io, seen } = fakes(paths, { target: OLD });
  const end = await round(paths, io);
  assert.deepEqual(
    seen.slice(0, 2).map((s) => `${s.step}: ${s.shown}`),
    ['build: app', 'launch: updating'],
  );
  assert.deepEqual([end.state, end.sha], ['up', OLD]);
});

test('a version kept from before `build --beside` is built in its launch', async () => {
  const paths = home();
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T06:00:00Z' }));
  const { io, seen } = fakes(paths, { buildExit: () => 2 });
  const end = await round(paths, io);
  assert.deepEqual(steps(seen).slice(0, 4), ['checkout', 'install', 'build', 'launch']);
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
    ['build: app', 'launch: updating'],
  );
  assert.deepEqual([end.state, end.sha], ['up', NEW]);
});

// Catches: a fix that waits for the night because one tester is using the app, and a tester closed out mid-use by every merge.
test('while a tester uses the app a new version waits for a quiet five minutes, and never longer than an hour after the last move', async () => {
  const paths = home();
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T08:30:00Z' }));
  invite(paths, '2026-11-23T08:58:00Z');
  const { io, seen } = fakes(paths);
  const end = await round(paths, io);
  assert.ok(!steps(seen).includes('checkout'), 'the checkout does not move');
  assert.deepEqual([end.sha, end.waits], [OLD, NEW]);
  assert.match(end.why, /1 invited tester is using the app: main waits for a quiet moment/);
  const at = (time) => quietNow(paths, Date.parse(`2026-11-23T${time}Z`));
  assert.equal(at('09:02:00'), false, 'still in use');
  assert.equal(at('09:04:00'), true, 'quiet for over five minutes');
  invite(paths, '2026-11-23T09:28:00Z');
  assert.equal(at('09:29:00'), false);
  assert.equal(at('09:30:00'), true, 'an hour after the last move');
  invite(paths, '2026-11-23T08:50:00Z');
  const moved = await round(paths, fakes(paths).io);
  assert.deepEqual([moved.sha, moved.waits], [NEW, undefined]);
  assert.equal(at('10:00:00'), false, 'nothing waits any more');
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

test('a launch on a stack that was up and readied (same commit) stays up: no updating page every half hour', async () => {
  const paths = home();
  fs.writeFileSync(
    paths.status,
    JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T08:00:00Z', upSince: '2026-11-23T04:00:00Z' }),
  );
  const { io, seen } = fakes(paths, { target: OLD });
  const end = await round(paths, io);
  for (const s of seen) assert.deepEqual([s.state, s.shown], ['up', 'app'], s.step);
  assert.equal(end.state, 'up');
  assert.equal(end.upSince, '2026-11-23T04:00:00Z');
});

test('a launch that finds the stack not readied (a crash, a stop by hand) reads updating until it is', async () => {
  const paths = home();
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T08:00:00Z' }));
  const { io, seen } = fakes(paths, { target: OLD, warmBefore: false });
  const end = await round(paths, io);
  assert.deepEqual(
    seen.map((s) => s.state),
    ['updating', 'updating', 'updating'],
  );
  assert.equal(end.state, 'up');
});

test('readied: a market that is not a TEST pair has a last price; the TEST pairs alone, blank prices or no answer are not', () => {
  const markets = JSON.stringify([
    { symbol: 'BTC/USDT', test: false },
    { symbol: 'TNEW/USDT', test: true },
  ]);
  assert.equal(readied({ markets, tickers: JSON.stringify({ 'BTC/USDT': { last: '65569.02' } }) }).ok, true);
  assert.equal(readied({ markets, tickers: JSON.stringify({ 'TNEW/USDT': { last: '1.2' } }) }).ok, false);
  assert.equal(readied({ markets, tickers: JSON.stringify({ 'BTC/USDT': { last: null } }) }).ok, false);
  assert.equal(readied({ markets: JSON.stringify([{ symbol: 'TNEW/USDT', test: true }]), tickers: '{}' }).ok, false);
  assert.equal(readied({ markets: null, tickers: null }).ok, false);
  assert.equal(readied({ markets: '<html>', tickers: '{}' }).ok, false);
});

async function withFront(fn) {
  const dir = removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), 'beta-front-')));
  const statusFile = path.join(dir, 'status.json');
  const app = http.createServer((req, res) => {
    if (req.url.startsWith('/api/')) return res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}');
    res
      .writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      .end(
        '<html><head><title>app</title></head><body><div id="local-test-stack-banner" hidden aria-hidden="true" data-money-mode="test"></div></body></html>',
      );
  });
  await new Promise((r) => app.listen(0, '127.0.0.1', r));
  const front = frontApp({ upstream: app.address().port, dir, statusFile, cacheMs: 0 });
  await new Promise((r) => front.listen(0, '127.0.0.1', r));
  const port = front.address().port;
  const get = (url, accept = 'text/html') =>
    new Promise((resolve, reject) =>
      http
        .get({ host: '127.0.0.1', port, path: url, headers: { host: 'beta.intafaced.com', accept } }, (res) => {
          let body = '';
          res.setEncoding('utf8');
          res.on('data', (c) => (body += c));
          res.on('end', () => resolve({ status: res.statusCode, body, headers: res.headers }));
        })
        .on('error', reject),
    );
  const setState = (state) => fs.writeFileSync(statusFile, JSON.stringify({ state }));
  try {
    await fn({ get, setState, stopApp: () => new Promise((r) => app.close(r)) });
  } finally {
    front.close();
    app.close();
  }
}

test('the front: the app while up (with the watch script), the updating page while updating, the closed page when the app refuses', async () => {
  await withFront(async ({ get, setState, stopApp }) => {
    setState('up');
    let r = await get('/home');
    assert.equal(r.status, 200);
    assert.match(r.body, /<script src="\/__beta\/watch\.js" defer><\/script><\/head>/);
    assert.equal(Number(r.headers['content-length']), Buffer.byteLength(r.body));
    assert.deepEqual(JSON.parse((await get('/__beta/state', '*/*')).body), { hold: null, changed: null });
    assert.equal((await get('/__beta/watch.js', '*/*')).status, 200);

    setState('updating');
    r = await get('/home');
    assert.equal(r.status, 503);
    assert.match(r.body, /Updating the beta/);
    assert.match(r.headers['content-security-policy'], /default-src 'none'/);
    assert.deepEqual(
      JSON.parse((await get('/__beta/state', '*/*')).body),
      { hold: 'updating', changed: null },
      'an open tab reloads onto the page',
    );
    assert.equal((await get('/api/v1/tickers', 'application/json')).status, 200, 'calls still reach the old stack while it serves');

    setState('up');
    await stopApp();
    r = await get('/home');
    assert.equal(r.status, 503, 'a refused app is the closed page, never a browser error');
    assert.match(r.body, /The beta is resting/);
    assert.equal((await get('/api/v1/tickers', 'application/json')).status, 502);
  });
});

test('the front runs from the beta checkout: a round that changes beta-front.mjs restarts it; a round that does not leaves it running', () => {
  const paths = home();
  const file = path.join(paths.checkout, 'tooling', 'beta', 'beta-front.mjs');
  const calls = [];
  const systemctl = (...args) => (calls.push(args.join(' ')), { status: 0 });

  assert.equal(syncFront(paths, systemctl), 'none', 'no front installed: nothing to do');
  assert.deepEqual(calls, []);

  fs.mkdirSync(path.dirname(paths.frontUnit), { recursive: true });
  fs.writeFileSync(paths.frontUnit, '[Service]\nExecStart=/usr/bin/node /home/x/.intafaced/beta/public/front.mjs\n');
  fs.writeFileSync(file, '// front v1\n');
  assert.equal(syncFront(paths, systemctl), 'install');
  assert.equal(fs.readFileSync(paths.frontUnit, 'utf8'), frontUnitText(paths));
  assert.match(frontUnitText(paths), new RegExp(`WorkingDirectory=${paths.checkout}\\n`));
  assert.match(frontUnitText(paths), /ExecStart=\/bin\/bash -lc 'exec node tooling\/beta\/beta-front\.mjs'/);
  assert.deepEqual(calls.splice(0), ['daemon-reload', 'restart intafaced-beta-front.service']);

  assert.equal(syncFront(paths, systemctl), 'keep');
  assert.deepEqual(calls, []);

  fs.writeFileSync(file, '// front v2\n');
  assert.equal(syncFront(paths, systemctl), 'restart');
  assert.deepEqual(calls.splice(0), ['restart intafaced-beta-front.service']);
  assert.equal(syncFront(paths, systemctl), 'keep');

  fs.writeFileSync(file, '// front v3\n');
  assert.equal(
    syncFront(paths, () => ({ status: 1 })),
    'restart',
  );
  assert.equal(syncFront(paths, systemctl), 'restart');
  assert.equal(frontAction({ unitOnDisk: 'a', unitWanted: 'a', startedOn: 'h', fileHash: null }), 'none');
});

test('the first round with a TEST chain stops the running stack and starts it whole on the chain, behind the updating page (#10305)', async () => {
  const paths = home();
  fs.writeFileSync(
    paths.status,
    JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T08:30:00Z', upSince: '2026-11-23T04:00:00Z' }),
  );
  const { io, seen } = fakes(paths, { head: OLD, target: OLD, chainNew: true });
  const end = await round(paths, io);
  assert.deepEqual(
    seen.map((s) => s.step),
    ['stop', 'stop', 'launch', 'check', 'readied', 'readied'],
  );
  for (const s of seen) assert.deepEqual([s.state, s.shown], ['updating', 'updating'], s.step);
  assert.equal(end.state, 'up');
  assert.notEqual(end.upSince, '2026-11-23T04:00:00Z', 'up since the restart onto the chain');
});

test('a round on a stack already on its chain restarts nothing', async () => {
  const paths = home();
  fs.writeFileSync(
    paths.status,
    JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T08:30:00Z', upSince: '2026-11-23T04:00:00Z' }),
  );
  const { io, seen } = fakes(paths, { head: OLD, target: OLD });
  const end = await round(paths, io);
  assert.ok(!seen.some((s) => s.step === 'stop'));
  assert.equal(end.upSince, '2026-11-23T04:00:00Z');
});

test('the first round wanting the Hyperliquid test network stops the stack on the stand-in venue and starts it whole there, behind the updating page (#10603)', async () => {
  const paths = home();
  fs.rmSync(paths.settings);
  fs.writeFileSync(
    paths.status,
    JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T08:30:00Z', upSince: '2026-11-23T04:00:00Z' }),
  );
  const { io, seen } = fakes(paths, { head: OLD, target: OLD });
  const end = await round(paths, io);
  assert.deepEqual(
    seen.map((s) => s.step),
    ['stop', 'stop', 'launch', 'check', 'readied', 'readied'],
  );
  for (const s of seen) assert.deepEqual([s.state, s.shown], ['updating', 'updating'], s.step);
  assert.equal(end.state, 'up');
  assert.equal(fs.readFileSync(paths.settings, 'utf8'), `${SETTINGS}\n`, 'the launch records the settings it started on');
  const again = fakes(paths, { head: OLD, target: OLD });
  await round(paths, again.io);
  assert.ok(!again.seen.some((s) => s.step === 'stop'));
});

test('a launch that fails leaves the settings unrecorded, so the next round restarts onto them again', async () => {
  const paths = home();
  fs.writeFileSync(paths.settings, 'LOCAL_STACK_USER_VENUE=on\n');
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T08:30:00Z' }));
  const { io, seen } = fakes(paths, { head: OLD, target: OLD, launch: 1 });
  const end = await round(paths, io);
  assert.equal(end.state, 'down');
  assert.ok(
    seen.some((s) => s.step === 'stop'),
    'a marker naming another venue restarts the stack',
  );
  assert.equal(fs.readFileSync(paths.settings, 'utf8'), 'LOCAL_STACK_USER_VENUE=on\n');
});

test("a stack on the beta's venue that still lists the journeys' TEST markets is stopped and started whole without them (#10599)", async () => {
  const paths = home();
  fs.writeFileSync(paths.settings, 'LOCAL_STACK_USER_VENUE=hl-testnet\n');
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T08:30:00Z' }));
  const { io, seen } = fakes(paths, { head: OLD, target: OLD });
  const end = await round(paths, io);
  assert.equal(end.state, 'up');
  assert.ok(
    seen.some((s) => s.step === 'stop'),
    'a marker without the TEST markets setting restarts the stack',
  );
  assert.equal(fs.readFileSync(paths.settings, 'utf8'), `${SETTINGS}\n`);
});

test('a stack without TEST valuation prices is stopped and started whole with them so Home and Money show a total (#10632)', async () => {
  const paths = home();
  fs.writeFileSync(paths.settings, 'LOCAL_STACK_USER_VENUE=hl-testnet LOCAL_STACK_TEST_MARKETS=off\n');
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T08:30:00Z' }));
  const { io, seen } = fakes(paths, { head: OLD, target: OLD });
  const end = await round(paths, io);
  assert.equal(end.state, 'up');
  assert.ok(
    seen.some((s) => s.step === 'stop'),
    'a marker without LOCAL_STACK_VALUATION_PRICES=test restarts the stack',
  );
  assert.equal(fs.readFileSync(paths.settings, 'utf8'), `${SETTINGS}\n`);
});

test('a stack running every service is stopped and started whole on the launch desk profile (#11075)', async () => {
  const paths = home();
  fs.writeFileSync(paths.settings, `${SETTINGS.replace(' LOCAL_STACK_PROFILE=launch-desk', '')}\n`);
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-27T08:30:00Z' }));
  const { io, seen } = fakes(paths, { head: OLD, target: OLD });
  const end = await round(paths, io);
  assert.equal(end.state, 'up');
  assert.ok(
    seen.some((s) => s.step === 'stop'),
    'a marker without LOCAL_STACK_PROFILE=launch-desk restarts the stack, so the services it leaves off stop',
  );
  assert.equal(fs.readFileSync(paths.settings, 'utf8'), `${SETTINGS}\n`);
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

test('a round 30 minutes after the last update still moves to a moved main, and round.log names both commits', async () => {
  const paths = home();
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T08:30:00Z' }));
  const { io, seen } = fakes(paths);
  const end = await round(paths, io);
  assert.ok(
    seen.some((s) => s.step === 'checkout'),
    'the checkout moves',
  );
  assert.equal(end.state, 'up');
  assert.equal(end.sha, NEW);
  assert.equal(end.updatedAt, '2026-11-23T09:00:00.000Z');
  assert.match(fs.readFileSync(paths.log, 'utf8'), /round: update \(checkout aaaaaaaaa, main bbbbbbbbb\)/);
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
test("provenHead: main's newest version that passed the walks and CI, whatever is still running or red after it", () => {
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
  const got = provenHead(runsOf(journeys, ci), 'a');
  assert.deepEqual([got.sha, got.run], ['b', 20]);
  for (const missing of [[], [[9, 'c', null]], [[9, 'c', 'cancelled']]])
    assert.equal(provenHead(runsOf([[30, 'c', 'success']], missing)).sha, null, 'CI has to have passed too');
  const rerun = runsOf([
    [31, 'c', 'failure'],
    [30, 'c', 'success'],
  ]);
  assert.equal(provenHead(rerun).sha, null, 'the newest run on a version speaks for it');
});

// Catches: a version counting as proven while one of its machines never sent its report: `provenHead` reads only how the
// journeys run ended, so that run has to end red.
test('the journeys run ends red when a machine sent no report or was red', () => {
  const workflow = fs.readFileSync(new URL('../../.github/workflows/real-app-journeys.yml', import.meta.url), 'utf8');
  const step = workflow.split('- name: Red when a shard was red or sent no report\n')[1].split(/\n {6}\S/)[0];
  assert.match(step, /if: always\(\)/);
  assert.doesNotMatch(step, /continue-on-error/);
  const script = step.split('run: |\n')[1];
  const ends = (reports, shards) => {
    const temp = removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), 'beta-shards-')));
    fs.mkdirSync(path.join(temp, 'blobs'));
    for (let i = 0; i < reports; i++) fs.writeFileSync(path.join(temp, 'blobs', `${i}.zip`), '');
    const env = { ...process.env, RUNNER_TEMP: temp, SHARDS_RESULT: shards, SHARD_COUNT: '3' };
    return spawnSync('bash', ['-e', '-c', script], { env }).status;
  };
  assert.equal(ends(3, 'success'), 0);
  assert.equal(ends(2, 'success'), 1, 'one machine sent no report');
  assert.equal(ends(3, 'failure'), 1, 'one machine was red');
});

// Catches: a re-run of the served version's checks taking the beta back to an older version.
test('provenHead never goes past the version served', () => {
  const got = provenHead(
    runsOf([
      [50, 'e', 'failure'],
      [40, 'd', null],
      [30, 'c', 'success'],
    ]),
    'd',
  );
  assert.equal(got.sha, 'd');
  assert.match(got.why, /none after it on main has passed everything yet/);
});

// Catches: the beta sleeping through a version whose CI ended after its walks.
test('a new version wakes the beta when the last of its checks passes, and only then', async () => {
  let runs = runsOf([[30, 'c', 'success']]);
  const look = host.provenLook(async (p) => ({
    status: 200,
    tag: null,
    body: JSON.stringify({ workflow_runs: Object.entries(runs).find(([judge]) => p.includes(judge))[1] }),
  }));
  await look.mark();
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
});

test('#14660: `back` and `keep` to a version that did not pass everything are refused: the ask ends and the beta stays', async () => {
  const no = (sha) => host.passedAll(sha, runsOf([[6, sha, 'failure']]));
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

  const other = home();
  fs.writeFileSync(other.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T06:00:00Z' }));
  askKeep(other, { sha: THIRD, until: '2026-11-24T10:00:00Z', by: 'the launch candidate' }, new Date('2026-11-23T08:00:00Z'));
  const keep = await round(other, fakes(other, { head: OLD, target: OLD, gate: no }).io);
  assert.equal(keep.sha, OLD);
  assert.equal(keep.kept ?? null, null);
  assert.equal(keep.why, 'keep to ccccccccc is refused: real-app-journeys.yml ended failure on ccccccccc (run 6)');
  assert.equal(fs.existsSync(other.keep), false, 'the keep is removed');
  assert.match(fs.readFileSync(other.log, 'utf8'), /keep to ccccccccc is refused/);
});

const invite = (paths, used = '2026-11-23T08:30:00Z') => {
  fs.writeFileSync(paths.invited, JSON.stringify({ kind: 'intafaced-beta-invited', tokens: { tester1: '2026-11-22T10:00:00Z' } }));
  fs.writeFileSync(paths.seen, JSON.stringify({ tokens: { tester1: used } }));
};
const steps = (seen) => seen.map((s) => s.step);

test('moveDue: main moves with each merge while nobody uses the app, else an hour after the last move, or when asked', () => {
  const now = Date.parse('2026-11-23T09:00:00Z');
  const ask = (of) => moveDue({ testers: 2, now, updatedAt: '2026-11-23T08:59:00Z', ...of });
  assert.match(ask({ testers: 0 }).why, /nobody is invited/);
  assert.match(ask({ testers: 0, invited: 1 }).why, /with each merge: 1 invited, none is using the app/);
  assert.match(ask({}).why, /2 invited testers are using the app: main waits for a quiet moment, at most an hour after the last move/);
  assert.match(ask({ updatedAt: '2026-11-23T08:00:00Z' }).why, /an hour after the last move/);
  assert.match(ask({ asked: true }).why, /on demand/);
  const due = [
    { testers: 0 },
    { testers: 0, invited: 1 },
    {},
    { updatedAt: '2026-11-23T08:00:01Z' },
    { updatedAt: '2026-11-23T08:00:00Z' },
  ];
  assert.deepEqual(
    [...due, { updatedAt: undefined }, { asked: true }].map((of) => ask(of).due),
    [true, true, false, false, true, true, true],
  );
  assert.equal(decide({ screening: true, head: 'a', target: 'b', due: false }), 'launch');
  assert.equal(decide({ screening: true, head: 'a', target: 'b', refused: 'b' }), 'launch');
  assert.equal(decide({ screening: true, head: 'a', target: 'b', refused: 'c' }), 'update');
});

test('while a tester uses the app a merge does not reach them: the stack stays up on its commit, and status says why', async () => {
  const paths = home();
  invite(paths, '2026-11-23T08:58:00Z');
  fs.writeFileSync(
    paths.status,
    JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T08:30:00Z', upSince: '2026-11-23T06:05:00Z' }),
  );
  const { io, seen } = fakes(paths);
  const end = await round(paths, io);
  assert.ok(!steps(seen).includes('checkout'), 'the checkout does not move');
  for (const s of seen) assert.deepEqual([s.state, s.shown], ['up', 'app'], s.step);
  assert.equal(end.state, 'up');
  assert.equal(end.sha, OLD);
  assert.equal(end.mainAt, NEW);
  assert.equal(end.upSince, '2026-11-23T06:05:00Z', 'no restart, so no tab reloads');
  assert.match(end.why, /1 invited tester is using the app: main waits for a quiet moment/);
  assert.match(statusLine(readStatus(paths)), /^up: serves aaaaaaaaa; main is at bbbbbbbbb; 1 invited tester is using the app: main waits/);
});

test('a tester who last used the app two hours ago holds nothing: the beta moves with the merge (#11046)', async () => {
  const paths = home();
  invite(paths, '2026-11-23T07:00:00Z');
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T06:00:00Z' }));
  const { io, seen } = fakes(paths);
  const end = await round(paths, io);
  assert.ok(steps(seen).includes('checkout'), 'the checkout moves to main');
  assert.equal(end.sha, NEW);
  assert.match(end.why, /moved to main bbbbbbbbb with each merge: 1 invited, none is using the app/);
});

test('while a tester uses the app, main still moves an hour after the last move', async () => {
  const paths = home();
  invite(paths, '2026-11-23T08:58:00Z');
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T08:00:00Z' }));
  const { io, seen } = fakes(paths);
  const end = await round(paths, io);
  assert.ok(steps(seen).includes('checkout'));
  assert.equal(end.state, 'up');
  assert.equal(end.sha, NEW);
  assert.match(end.why, /moved to main bbbbbbbbb an hour after the last move/);
});

test('on demand: `beta-host.mjs move` moves to main at the next round, once', async () => {
  const paths = home();
  invite(paths, '2026-11-23T08:58:00Z');
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T08:30:00Z' }));
  askMove(paths, new Date('2026-11-23T08:58:00Z'));
  assert.ok(fs.existsSync(paths.moveNow));
  const { io, seen } = fakes(paths);
  const end = await round(paths, io);
  assert.ok(steps(seen).includes('checkout'));
  assert.equal(end.sha, NEW);
  assert.match(end.why, /on demand/);
  assert.equal(fs.existsSync(paths.moveNow), false, 'the ask is used once');
  const again = await round(paths, fakes(paths, { head: NEW, target: THIRD }).io);
  assert.equal(again.sha, NEW);
  assert.match(again.why, /waits for a quiet moment/);
});

test('a move to a main that changes the supervisor is launched by the new copy, with its settings, and still goes back when it fails (#11075)', async () => {
  const paths = home();
  invite(paths);
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-22T08:00:00Z' }));
  fs.writeFileSync(paths.served, JSON.stringify({ good: OLD, refused: null }));
  const first = fakes(paths);
  const handed = await round(paths, { ...first.io, newer: () => true });
  assert.deepEqual(steps(first.seen), ['checkout', 'install'], "no stop and no launch with the old copy's settings");
  assert.equal(handed.handover, true);
  assert.equal(readStatus(paths).state, 'up', 'the old version serves while the new copy starts');
  assert.equal(JSON.parse(fs.readFileSync(paths.served, 'utf8')).handover, NEW);
  const bad = { ok: false, lines: ['FAIL svc-x names https://api.real.xyz'] };
  const second = fakes(paths, { head: NEW, target: NEW, checkFor: (sha) => (sha === NEW ? bad : PASS) });
  const end = await round(paths, { ...second.io, newer: () => false });
  assert.equal(end.sha, OLD, 'back on the last good commit');
  assert.equal(end.refused.sha, NEW);
  assert.equal(JSON.parse(fs.readFileSync(paths.served, 'utf8')).handover, undefined, 'the handover is used once');
  const paths2 = home();
  fs.writeFileSync(paths2.status, JSON.stringify({ state: 'updating', sha: OLD, target: NEW }));
  fs.writeFileSync(paths2.served, JSON.stringify({ good: OLD, refused: null, handover: NEW }));
  const ok = await round(paths2, { ...fakes(paths2, { head: NEW, target: NEW }).io, newer: () => false });
  assert.equal(ok.state, 'up');
  assert.equal(ok.sha, NEW);
  assert.equal(JSON.parse(fs.readFileSync(paths2.served, 'utf8')).good, NEW);
  const paths3 = home();
  invite(paths3, '2026-11-23T08:58:00Z');
  fs.writeFileSync(paths3.status, JSON.stringify({ state: 'updating', sha: OLD, target: NEW, updatedAt: '2026-11-23T08:59:00Z' }));
  fs.writeFileSync(paths3.served, JSON.stringify({ good: OLD, refused: null, handover: NEW }));
  const moved = fakes(paths3, { head: NEW, target: THIRD, checkFor: (sha) => (sha === NEW ? bad : PASS) });
  const stays = await round(paths3, { ...moved.io, newer: () => false });
  assert.deepEqual([stays.state, stays.sha], ['up', OLD], 'back on the last good commit, not left stopped because main moved on');
  assert.equal(stays.refused.sha, NEW, 'the version that failed is refused, never the newer main');
  assert.equal(steps(moved.seen).filter((s) => s === 'checkout').length, 1, 'only the way back moved the checkout');
});

test('a moved commit that fails its check goes back to the last good commit, which it refuses until main moves past it', async () => {
  const paths = home();
  invite(paths);
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-22T08:00:00Z' }));
  const bad = { ok: false, lines: ['FAIL svc-x names https://api.real.xyz'] };
  const { io, seen } = fakes(paths, { checkFor: (sha) => (sha === NEW ? bad : PASS) });
  const end = await round(paths, io);
  assert.deepEqual(steps(seen).slice(0, 5), ['checkout', 'install', 'build', 'launch', 'check'], 'the new commit is tried first');
  assert.ok(steps(seen).slice(5).includes('stop'), 'the failed stack is stopped');
  const back = steps(seen).slice(steps(seen).lastIndexOf('checkout'));
  assert.deepEqual(back.slice(0, 4), ['checkout', 'install', 'launch', 'check'], 'then the last good one is started');
  assert.equal(back.at(-1), 'readied');
  for (const s of seen.slice(3)) assert.equal(s.shown, 'updating', `${s.step}: testers see the updating page, never the failed build`);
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

test('a moved commit whose launch fails goes back too; a good commit that fails the same way, or none known, is down', async () => {
  const paths = home();
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T06:00:00Z' }));
  const { io } = fakes(paths, { launch: 1 });
  const end = await round(paths, io);
  assert.equal(end.state, 'down', 'the good commit fails the same way here, so it stays down');
  assert.equal(end.refused.sha, NEW);
  const fresh = home();
  const first = await round(fresh, fakes(fresh, { launch: 1 }).io);
  assert.equal(first.state, 'down');
  assert.equal(first.sha, NEW, 'no last good commit: nothing to go back to');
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

test('a hold ends on demand (`beta-host.mjs move`); a held commit that fails is down, never sent back to the commit that broke testers', async () => {
  const paths = home();
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: NEW, updatedAt: '2026-11-23T06:00:00Z' }));
  askBack(paths, { sha: OLD, bad: NEW });
  await round(paths, fakes(paths, { head: NEW, target: NEW }).io);
  askMove(paths);
  const moved = await round(paths, fakes(paths, { head: OLD, target: NEW }).io);
  assert.equal(moved.sha, NEW);
  assert.equal(moved.held ?? null, null);
  assert.match(moved.why, /on demand/);

  const failing = home();
  fs.writeFileSync(failing.status, JSON.stringify({ state: 'up', sha: NEW, updatedAt: '2026-11-23T06:00:00Z' }));
  fs.writeFileSync(failing.served, JSON.stringify({ good: NEW, refused: null }));
  askBack(failing, { sha: OLD, bad: NEW });
  const { io, seen } = fakes(failing, { head: NEW, target: NEW, launch: 1 });
  const down = await round(failing, io);
  assert.equal(down.state, 'down');
  assert.equal(down.sha, OLD);
  assert.equal(steps(seen).filter((s) => s === 'checkout').length, 1, 'no go-back onto the bad commit');
  assert.equal(down.held.sha, OLD, 'the hold stands, so the next round tries the named commit again');
});

test('`beta-host.mjs back` takes only a commit on main, other than the one served, and defaults to the one before it', () => {
  const home = removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), 'beta-back-')));
  const paths = betaPaths(home);
  const g = (...args) => {
    const r = spawnSync('git', ['-C', paths.checkout, ...args], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  fs.mkdirSync(paths.checkout, { recursive: true });
  g('init', '--quiet');
  const commit = (m) => (
    g('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--quiet', '--allow-empty', '-m', m),
    g('rev-parse', 'HEAD')
  );
  const first = commit('first');
  const second = commit('second');
  g('update-ref', 'refs/remotes/origin/main', second);
  g('switch', '--quiet', '-c', 'side');
  const side = commit('side');
  const cli = (...args) =>
    spawnSync(process.execPath, [path.join(import.meta.dirname, 'beta-host.mjs'), 'back', ...args], {
      encoding: 'utf8',
      env: { ...process.env, HOME: home },
    });
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: second }));
  const off = cli(side);
  assert.equal(off.status, 1);
  assert.match(off.stderr, /is not on main/);
  assert.match(cli(second).stderr, /already serves/);
  assert.match(cli('nope').stderr, /nope is not a commit/);
  assert.match(cli('--all').stderr, /--all is not a commit: name a commit, not an option/);
  assert.equal(fs.existsSync(paths.backTo), false, 'a refused ask asks nothing');
  const ok = cli();
  assert.equal(ok.status, 0, ok.stderr);
  const ask = JSON.parse(fs.readFileSync(paths.backTo, 'utf8'));
  assert.deepEqual({ sha: ask.sha, bad: ask.bad }, { sha: first, bad: second });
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
  const now = Date.parse('2026-12-22T18:20:00Z');
  const kept = (until) => nextRoundIn({ state: 'up', kept: { until } }, 30, now);
  assert.equal(kept('2026-12-22T18:25:00Z'), 5 * 60_000 + 1000, 'the beta moves on as soon as a keep runs out');
  assert.deepEqual([kept('2026-12-22T19:25:00Z'), kept('2026-12-22T18:19:00Z')], [30 * 60_000, 30 * 60_000]);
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
  const dbFile = path.join(root, 'docker-containers.json');
  const dockerPath = path.join(binDir, 'docker');
  fs.mkdirSync(binDir, { recursive: true });
  fs.writeFileSync(dbFile, '[]');
  const script = `#!${process.execPath}
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
const db = ${JSON.stringify(dbFile)};
const read = () => { try { return JSON.parse(fs.readFileSync(db, 'utf8')); } catch { return []; } };
const write = (rows) => fs.writeFileSync(db, JSON.stringify(rows));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const args = process.argv.slice(2);
if (args[0] === 'image' && args[1] === 'inspect') process.exit(0);
if (args[0] === 'run') {
  const labels = {};
  for (let i = 1; i < args.length; i++) {
    if (args[i] === '--label' && args[i + 1]) {
      const kv = args[++i];
      const eq = kv.indexOf('=');
      if (eq > 0) labels[kv.slice(0, eq)] = kv.slice(eq + 1);
    }
  }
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
    const rows = read().filter((r) => alive(r.pid));
    rows.push({ id, pid: child.pid, labels, port: Number(m[1]) });
    write(rows);
    process.stdout.write('READY ' + m[1]);
  });
  const stop = () => { try { process.kill(child.pid, 'SIGKILL'); } catch {} process.exit(0); };
  process.on('SIGTERM', stop).on('SIGINT', stop);
  setInterval(() => { if (!alive(child.pid)) process.exit(0); }, 100);
} else if (args[0] === 'ps') {
  const want = [];
  for (let i = 1; i < args.length; i++) {
    if (args[i] === '--filter' && args[i + 1]?.startsWith('label=')) {
      const kv = args[++i].slice('label='.length);
      const eq = kv.indexOf('=');
      if (eq > 0) want.push([kv.slice(0, eq), kv.slice(eq + 1)]);
    }
  }
  const live = read().filter((r) => alive(r.pid));
  write(live);
  for (const r of live) {
    if (want.every(([k, v]) => r.labels?.[k] === v)) console.log(r.id);
  }
  process.exit(0);
} else if (args[0] === 'rm') {
  const ids = new Set(args.slice(1).filter((a) => !a.startsWith('-')));
  const rows = read();
  const keep = [];
  for (const r of rows) {
    if (ids.has(r.id)) {
      try { process.kill(r.pid, 'SIGKILL'); } catch {}
      const until = Date.now() + 2000;
      while (alive(r.pid) && Date.now() < until) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
      console.log(r.id);
    } else if (alive(r.pid)) {
      keep.push(r);
    }
  }
  write(keep);
  process.exit(0);
} else {
  process.exit(1);
}
`;
  fs.writeFileSync(dockerPath, script);
  fs.chmodSync(dockerPath, 0o755);
  const env = { ...process.env, PATH: `${binDir}:${process.env.PATH ?? ''}` };
  const sh = (cmd, args) => spawnSync(cmd, args, { encoding: 'utf8', env, timeout: 10_000 });
  const containers = () => JSON.parse(fs.readFileSync(dbFile, 'utf8'));
  const cleanup = () => {
    for (const c of containers()) {
      try {
        process.kill(c.pid, 'SIGKILL');
      } catch {}
    }
  };
  return { env, sh, containers, cleanup };
}

test('#14488: the fake docker binds the port the OS gives it, and a port already taken fails with its reason, not a silent exit', async () => {
  const paths = home();
  const docker = makeFakeDocker(paths.root);
  const children = [];
  const held = net.createServer();
  try {
    const start = (port) => {
      const c = spawn('docker', ['run', '--rm', 'img', `anvil --port ${port}`], { env: docker.env, stdio: ['ignore', 'pipe', 'ignore'] });
      children.push(c);
      return waitReady(c);
    };
    await new Promise((resolve) => held.listen(0, '127.0.0.1', resolve));
    await assert.rejects(start(held.address().port), /FAILED EADDRINUSE/);
    const a = await start(0);
    const b = await start(0);
    assert.notEqual(a, b);
    for (const p of [a, b]) assert.equal(await portOpen(p), true, `container bound ${p}`);
    assert.deepEqual(
      docker
        .containers()
        .map((c) => c.port)
        .sort(),
      [a, b].sort(),
    );
  } finally {
    held.close();
    for (const c of children) {
      try {
        process.kill(c.pid, 'SIGKILL');
      } catch {}
    }
    docker.cleanup();
  }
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

test('#12445: stopLeftoverAnvils ignores strangers (unlabeled, other dir, other slot) and never stops containers while chain is alive', async () => {
  const { ANVIL_DIR_LABEL, ANVIL_SLOT_LABEL, chainAlive, stopLeftoverAnvils } = await import('./beta-host.mjs');
  assert.equal(typeof stopLeftoverAnvils, 'function', 'beta-host.mjs exports stopLeftoverAnvils');
  assert.equal(typeof chainAlive, 'function', 'beta-host.mjs exports chainAlive');
  const paths = home();
  const docker = makeFakeDocker(paths.root);
  const children = [];
  try {
    assert.equal(ensureAnvil(paths, docker.sh).fresh, true);
    const startFakeContainer = async (args) => {
      const c = spawn('docker', args, { env: docker.env, stdio: ['ignore', 'pipe', 'ignore'] });
      children.push(c);
      const port = await waitReady(c);
      assert.equal(await portOpen(port), true, `container bound ${port}`);
      return port;
    };

    const pUnlabeled = await startFakeContainer(['run', '--rm', 'img', 'anvil --port 0']);
    const pOtherDir = await startFakeContainer([
      'run',
      '--rm',
      '--label',
      `${ANVIL_DIR_LABEL}=/tmp/some-other-beta`,
      '--label',
      `${ANVIL_SLOT_LABEL}=${BETA_SLOT}`,
      'img',
      'anvil --port 0',
    ]);
    const pOtherSlot = await startFakeContainer([
      'run',
      '--rm',
      '--label',
      `${ANVIL_DIR_LABEL}=${path.resolve(paths.root)}`,
      '--label',
      `${ANVIL_SLOT_LABEL}=${BETA_SLOT + 1}`,
      'img',
      'anvil --port 0',
    ]);

    assert.deepEqual(stopLeftoverAnvils(paths, { sh: docker.sh }), { stopped: [], line: null });
    for (const p of [pUnlabeled, pOtherDir, pOtherSlot]) assert.equal(await portOpen(p), true, `stranger on ${p} kept running`);

    const ownClient = spawn(paths.anvil, ['--host', '127.0.0.1', '--port', '0', '--chain-id', '84532'], {
      env: docker.env,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    children.push(ownClient);
    const pOwn = await waitReady(ownClient);
    assert.equal(await portOpen(pOwn), true);

    const chainArgv = [process.execPath, '-e', 'setInterval(() => {}, 1000)'];
    const liveChain = spawn(chainArgv[0], chainArgv.slice(1), { stdio: 'ignore' });
    children.push(liveChain);
    fs.mkdirSync(path.join(paths.state, 'run'), { recursive: true });
    fs.writeFileSync(
      path.join(paths.state, 'run', 'processes.json'),
      JSON.stringify({
        chain: {
          pid: liveChain.pid,
          argv: chainArgv,
          startedAt: new Date().toISOString(),
          kernelStart: readKernelStart(liveChain.pid) ?? undefined,
        },
      }),
    );
    assert.equal(chainAlive(paths), true);
    assert.deepEqual(stopLeftoverAnvils(paths, { sh: docker.sh }), { stopped: [], line: null });
    assert.equal(await portOpen(pOwn), true, 'live chain container is never stopped');

    process.kill(liveChain.pid, 'SIGKILL');
    await new Promise((r) => liveChain.once('exit', r));
    assert.equal(chainAlive(paths), false);
    const reaped = stopLeftoverAnvils(paths, { sh: docker.sh });
    assert.equal(reaped.stopped.length, 1);
    assert.equal(await portOpen(pOwn), false, 'leftover beta container stopped once chain died');
    for (const p of [pUnlabeled, pOtherDir, pOtherSlot]) assert.equal(await portOpen(p), true, `stranger on ${p} still untouched`);
  } finally {
    for (const c of children) {
      try {
        process.kill(c.pid, 'SIGKILL');
      } catch {}
    }
    docker.cleanup();
  }
});

test("a keep moves the beta to a commit of main and holds it while a tester's day runs there, then main moves (project-state#4286)", async () => {
  const at = new Date('2026-11-23T08:00:00Z');
  const paths = home();
  fs.writeFileSync(
    paths.status,
    JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T06:00:00Z', upSince: '2026-11-23T06:00:00Z' }),
  );
  askKeep(paths, { sha: OLD, until: '2026-11-24T10:00:00Z', by: 'tester 202611230800' }, at);
  const kept = await round(paths, fakes(paths, { head: OLD, target: NEW }).io);
  assert.equal(kept.sha, OLD, 'main waits while the tester is live on the commit served');
  assert.deepEqual(kept.kept, { sha: OLD, until: '2026-11-24T10:00:00.000Z', by: 'tester 202611230800' });
  assert.match(kept.why, /^kept on aaaaaaaaa until 2026-11-24 10:00 UTC for tester 202611230800 \(beta-host\.mjs move ends it\)$/);
  assert.match(statusLine(readStatus(paths)), /^up: serves aaaaaaaaa; main is at bbbbbbbbb; kept on aaaaaaaaa/);
  askKeep(paths, { sha: OLD, until: '2026-11-23T08:59:00Z' }, at);
  const freed = await round(paths, fakes(paths, { head: OLD, target: NEW }).io);
  assert.equal(freed.sha, NEW);
  assert.equal(freed.kept ?? null, null);
  assert.equal(fs.existsSync(paths.keep), false, 'a spent keep is removed');

  const other = home();
  fs.writeFileSync(other.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T06:00:00Z' }));
  askKeep(other, { sha: THIRD, until: '2026-11-24T10:00:00Z', by: 'the launch candidate' }, at);
  const went = await round(other, fakes(other, { head: OLD, target: NEW }).io);
  assert.equal(went.sha, THIRD, 'moved to the kept commit, not main');
  assert.match(went.why, /^kept on ccccccccc until 2026-11-24 10:00 UTC for the launch candidate/);
  assert.equal((await round(other, fakes(other, { head: THIRD, target: NEW }).io)).sha, THIRD, 'and stays while main moves on');
  const bad = home();
  fs.writeFileSync(bad.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T06:00:00Z' }));
  fs.writeFileSync(bad.served, JSON.stringify({ good: OLD, refused: { sha: THIRD, reason: 'x' } }));
  askKeep(bad, { sha: THIRD, until: '2026-11-24T10:00:00Z' }, at);
  const after = await round(bad, fakes(bad, { head: OLD, target: NEW }).io);
  assert.equal(after.sha, NEW);
  assert.equal(fs.existsSync(bad.keep), false);

  const asked = home();
  fs.writeFileSync(asked.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T06:00:00Z' }));
  askKeep(asked, { sha: OLD, until: '2026-11-24T10:00:00Z' }, at);
  askMove(asked);
  const moved = await round(asked, fakes(asked, { head: OLD, target: NEW }).io);
  assert.equal(moved.sha, NEW);
  assert.match(moved.why, /on demand/);
  assert.equal(fs.existsSync(asked.keep), false);

  const stuck = home();
  fs.writeFileSync(stuck.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T06:00:00Z' }));
  askKeep(stuck, { sha: OLD, until: '2027-01-01T00:00:00Z' }, new Date(Date.parse('2026-11-23T09:00:00Z') - KEEP_MAX_H * 3_600_000));
  assert.equal((await round(stuck, fakes(stuck, { head: OLD, target: NEW }).io)).sha, NEW);
});

test('a keep written mid-wait starts the next round within 15 s; a keep the last round read waits out the interval (#14577)', async () => {
  const { waitForRound } = host;
  assert.equal(typeof waitForRound, 'function', 'the wait between rounds is its own function, so a keep can wake it');
  const paths = home();
  const at = new Date('2026-11-23T08:00:00Z');
  const ms = 30 * 60_000;
  const run = async (since, onSleep = () => {}) => {
    let t = 0;
    let wrote = null;
    await waitForRound(paths, {
      ms,
      since,
      clock: () => t,
      sleep: async (d) => {
        if (onSleep(t)) wrote = t;
        t += d;
      },
    });
    return { took: t, wrote };
  };

  askKeep(paths, { sha: OLD, until: '2026-11-24T10:00:00Z' }, at);
  const old = new Date(Date.now() - 60_000);
  fs.utimesSync(paths.keep, old, old);
  assert.equal((await run(Date.now())).took, ms, 'an old keep waits the whole interval');

  const since = Date.now();
  const { took, wrote } = await run(since, (t) => {
    if (t !== 120_000) return false;
    askKeep(paths, { sha: NEW, until: '2026-11-24T10:00:00Z', by: 'the launch candidate' }, at);
    return true;
  });
  assert.equal(wrote, 120_000);
  assert.ok(took - wrote <= 15_000, `the round started ${took - wrote} ms after the keep`);
  assert.ok(took < ms);
});
