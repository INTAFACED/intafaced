// A round's logic, driven with fakes (#10299, #10294): the tester sees the old stack or the updating page until the new
// stack passes its checks and is readied, and the status file reads `updating` all that time.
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
  BETA_MOVE_AT,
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
  readied,
  round,
  slotStart,
  statusLine,
  syncFront,
  venueReadied,
} from './beta-host.mjs';
import * as host from './beta-host.mjs';
import { frontApp, holdOf } from './beta-front.mjs';
import { readKernelStart } from '../scripts/local-test-state.mjs';

const OLD = 'a'.repeat(40);
/**
 * The paid-signature ceiling these rounds run under (`round`'s io `paidCeiling`), so each test names its wallet provider
 * rather than reading the live setting: set, new wallets are made at the owner's provider; the walkers' stay on TEST.
 */
const CEILING = 400;
/** The marker a launch on the beta's own settings writes (BETA_STACK_SETTINGS) under `ceiling`; blank, the TEST provider. */
const settingsFor = (ceiling) =>
  `LOCAL_STACK_PUBLIC_ORIGIN=https://beta.intafaced.com LOCAL_STACK_USER_VENUE=hl-testnet LOCAL_STACK_LIVE_TEST_NETWORK=on LOCAL_STACK_DESK_OUTSIDE_SOURCES=on LOCAL_STACK_TEST_MARKETS=off LOCAL_STACK_VALUATION_PRICES=test LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET=${ceiling === null ? 'test' : 'turnkey'} LOCAL_STACK_EMBEDDED_WALLET_WALKERS=zenyoda${ceiling === null ? '' : ` LOCAL_STACK_PAID_SIGNATURES_PER_MONTH=${ceiling}`} LOCAL_STACK_CUSTODY_LAYER=off LOCAL_STACK_PROFILE=launch-desk LOCAL_STACK_CHAIN_HISTORY=3600 LOCAL_STACK_WS_MAX_CONNECTIONS=1000 LOCAL_STACK_WS_PER_IP_MAX_CONNECTIONS=1000 LOCAL_STACK_VENUE_CONNECTION_TTL_SECONDS=86400`;
const SETTINGS = settingsFor(CEILING);
const NEW = 'b'.repeat(40);
const THIRD = 'c'.repeat(40);
const PASS = { ok: true, lines: ['ok   the Customer page carries the TEST banner ("TEST FUNDS")'] };

function home() {
  const dir = removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), 'beta-round-')));
  const paths = betaPaths(dir);
  fs.mkdirSync(path.join(paths.checkout, 'tooling', 'beta'), { recursive: true });
  fs.writeFileSync(path.join(paths.checkout, '.git'), 'gitdir: x\n');
  fs.mkdirSync(paths.state, { recursive: true });
  fs.writeFileSync(paths.screening, '{}');
  // The running stack is already on the beta's own settings; the settings tests below take this away.
  fs.writeFileSync(paths.settings, `${SETTINGS}\n`);
  return paths;
}
const readStatus = (paths) => JSON.parse(fs.readFileSync(paths.status, 'utf8'));

/** Fakes for one round. `seen` records the status file and what the front shows at every outside step. */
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
    seen.push({ step, state: s?.state ?? null, shown: holdOf(s) ?? 'app' });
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
      // The stack answers, but the venue's prices never come (#12396): the venue is down, not the stack.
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
  // svc-trade's reply on a custody-off stack with the beta's venue (27 Nov 2026, slot 0, LOCAL_STACK_CUSTODY_LAYER=off).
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
  // The same stack's own-book reads: every market unpriced, so the custody-on gate would never ready the beta.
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
  // The next round, on the custody-off stack the launch started: nothing moves again.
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
  // The new commit waits its full time, then the round goes back to the last good one (#11029), which here never
  // readies either: each waits the full time, and the round ends down.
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

// ── The front during a round ────────────────────────────────────────────────

async function withFront(fn) {
  const dir = removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), 'beta-front-')));
  const statusFile = path.join(dir, 'status.json');
  const app = http.createServer((req, res) => {
    if (req.url.startsWith('/api/')) return res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}');
    res
      .writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      .end('<html><head><title>app</title></head><body>TEST FUNDS</body></html>');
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

// ── The front follows main (#10294) ─────────────────────────────────────────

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

  // A failed restart is tried again next round.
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
  // The next round finds the stack on its settings and restarts nothing.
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
  // The marker #10603's launch wrote: the venue alone, so svc-trade still runs with the TEST listings on its board.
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
  // The marker #10614's launch wrote: venue and TEST markets off, so svc-ops still returns valuation.prices_unset.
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
  // The marker the beta wrote before the profile: every service of the stack ran.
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
  // The marker the beta wrote while it made new wallets at the owner's provider, whose free signatures our walks spent.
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
  // The marker the beta wrote before passkeys took its public name.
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

// ── Each merge reaches the beta in the next round ──────────────────────────────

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

test("the beta moves only to the head of main's newest finished journeys run, never to a main no run finished on", async () => {
  const paths = home();
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T08:30:00Z' }));
  const run = (sha) => ({ sha, run: 7, why: "the head of run 7, main's newest finished journeys run" });
  // Main is at NEW; the newest finished run is on THIRD, a commit before it: the beta moves to THIRD.
  const moved = await round(paths, fakes(paths, { proven: run(THIRD) }).io);
  assert.equal(moved.sha, THIRD);
  assert.equal(moved.mainAt, NEW);
  assert.match(moved.why, /the head of run 7/);
  // The newest finished run is on the commit served, or none is read: no move.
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

// ── A move never adds a money red (#14660) ──────────────────────────────────────────────────────────────

/**
 * Run 21298 on 3a7508e (7 Dec 2026), as the beta met it: J-agents-21 #3, a money step, failed there. Over a build whose
 * run passed it, the move is refused; over a build whose run failed it too (run 21263 on 2ad26d109, the build the beta
 * served then), it adds no money red and goes ahead. J-charts-desk-01 #1 stands for a step the money guard calls not money.
 */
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
  // The build the beta served on 7 Dec: run 21263 failed J-agents-21 #3 as well, so the move adds no money red. Its
  // passes come from run 21298's own stored history, so only one file is read.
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
  // A step the money guard does not know is money.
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

// ── While testers are on: a daily slot, on demand, and back to the last good commit (#11029) ──────────────

/** Testers are on: someone invited has opened the TEST mailbox (beta-invited.mjs invited.json). */
const invite = (paths) =>
  fs.writeFileSync(paths.invited, JSON.stringify({ kind: 'intafaced-beta-invited', tokens: { tester1: '2026-11-22T10:00:00Z' } }));
const steps = (seen) => seen.map((s) => s.step);

test('moveDue: nobody invited follows main; with testers, main moves once a day at the slot, or when asked', () => {
  const now = Date.parse('2026-11-23T09:00:00Z');
  assert.equal(BETA_MOVE_AT, '20:00');
  assert.equal(new Date(slotStart(now)).toISOString(), '2026-11-22T20:00:00.000Z');
  assert.equal(new Date(slotStart(Date.parse('2026-11-23T20:00:00Z'))).toISOString(), '2026-11-23T20:00:00.000Z');
  assert.equal(moveDue({ testers: 0, now, updatedAt: '2026-11-23T08:59:00Z' }).due, true);
  assert.match(moveDue({ testers: 0, now, updatedAt: '2026-11-23T08:59:00Z' }).why, /nobody is invited/);
  const held = moveDue({ testers: 2, now, updatedAt: '2026-11-23T06:00:00Z' });
  assert.equal(held.due, false);
  assert.match(held.why, /2 invited testers seen in the last 24 hours: main waits for the daily slot at 20:00 UTC/);
  const stale = moveDue({ testers: 0, invited: 1, now, updatedAt: '2026-11-23T08:59:00Z' });
  assert.equal(stale.due, true, 'invited, but nobody seen in the last 24 hours (#11046)');
  assert.match(stale.why, /with each merge: 1 invited, none seen in the last 24 hours/);
  assert.equal(moveDue({ testers: 2, now, updatedAt: '2026-11-22T19:59:00Z' }).due, true, 'not moved since the last slot');
  assert.match(moveDue({ testers: 2, now, updatedAt: '2026-11-22T19:59:00Z' }).why, /the daily slot/);
  assert.equal(moveDue({ testers: 2, now, updatedAt: '2026-11-23T06:00:00Z', asked: true }).due, true);
  assert.match(moveDue({ testers: 2, now, updatedAt: '2026-11-23T06:00:00Z', asked: true }).why, /on demand/);
  assert.equal(moveDue({ testers: 2, now, updatedAt: '2026-11-23T06:00:00Z', at: '09:00' }).due, true, 'a slot set by BETA_MOVE_AT');
  assert.throws(() => slotStart(now, '25:00'), /BETA_MOVE_AT/);
  assert.equal(decide({ screening: true, head: 'a', target: 'b', due: false }), 'launch');
  assert.equal(decide({ screening: true, head: 'a', target: 'b', refused: 'b' }), 'launch');
  assert.equal(decide({ screening: true, head: 'a', target: 'b', refused: 'c' }), 'update');
});

test('with testers on, a merge between slots does not reach them: the stack stays up on its commit, and status says why', async () => {
  const paths = home();
  invite(paths);
  fs.writeFileSync(
    paths.status,
    JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T06:00:00Z', upSince: '2026-11-23T06:05:00Z' }),
  );
  const { io, seen } = fakes(paths);
  const end = await round(paths, io);
  assert.ok(!steps(seen).includes('checkout'), 'the checkout does not move');
  for (const s of seen) assert.deepEqual([s.state, s.shown], ['up', 'app'], s.step);
  assert.equal(end.state, 'up');
  assert.equal(end.sha, OLD);
  assert.equal(end.mainAt, NEW);
  assert.equal(end.upSince, '2026-11-23T06:05:00Z', 'no restart, so no tab reloads');
  assert.match(end.why, /1 invited tester seen in the last 24 hours: main waits for the daily slot at 20:00 UTC/);
  assert.match(
    statusLine(readStatus(paths)),
    /^up: serves aaaaaaaaa; main is at bbbbbbbbb; 1 invited tester seen in the last 24 hours: main waits/,
  );
});

test('a viewer last seen 25 hours ago holds nothing: the beta moves with the merge (#11046)', async () => {
  const paths = home();
  fs.writeFileSync(paths.invited, JSON.stringify({ kind: 'intafaced-beta-invited', tokens: { tester1: '2026-11-22T08:00:00Z' } }));
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T06:00:00Z' }));
  const { io, seen } = fakes(paths);
  const end = await round(paths, io);
  assert.ok(steps(seen).includes('checkout'), 'the checkout moves to main');
  assert.equal(end.sha, NEW);
  assert.match(end.why, /moved to main bbbbbbbbb with each merge: 1 invited, none seen in the last 24 hours/);
});

test('with testers on, the first round after the daily slot moves to main', async () => {
  const paths = home();
  invite(paths);
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-22T08:00:00Z' }));
  const { io, seen } = fakes(paths);
  const end = await round(paths, io);
  assert.ok(steps(seen).includes('checkout'));
  assert.equal(end.state, 'up');
  assert.equal(end.sha, NEW);
  assert.match(end.why, /moved to main bbbbbbbbb at the daily slot/);
});

test('on demand: `beta-host.mjs move` moves to main at the next round, between slots, once', async () => {
  const paths = home();
  invite(paths);
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T06:00:00Z' }));
  askMove(paths, new Date('2026-11-23T08:58:00Z'));
  assert.ok(fs.existsSync(paths.moveNow));
  const { io, seen } = fakes(paths);
  const end = await round(paths, io);
  assert.ok(steps(seen).includes('checkout'));
  assert.equal(end.sha, NEW);
  assert.match(end.why, /on demand/);
  assert.equal(fs.existsSync(paths.moveNow), false, 'the ask is used once');
  // The next merge waits for the slot again.
  const again = await round(paths, fakes(paths, { head: NEW, target: THIRD }).io);
  assert.equal(again.sha, NEW);
  assert.match(again.why, /waits for the daily slot/);
});

test('a move to a main that changes the supervisor is launched by the new copy, with its settings, and still goes back when it fails (#11075)', async () => {
  const paths = home();
  invite(paths);
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-22T08:00:00Z' }));
  fs.writeFileSync(paths.served, JSON.stringify({ good: OLD, refused: null }));
  // The running copy: the checkout moved to a main whose beta-host.mjs is newer, so it launches nothing itself.
  const first = fakes(paths);
  const handed = await round(paths, { ...first.io, newer: () => true });
  assert.deepEqual(steps(first.seen), ['checkout', 'install'], "no stop and no launch with the old copy's settings");
  assert.equal(handed.handover, true);
  assert.equal(readStatus(paths).state, 'updating', 'testers see the updating page while the new copy starts');
  assert.equal(JSON.parse(fs.readFileSync(paths.served, 'utf8')).handover, NEW);
  // The new copy: the checkout is on the moved commit. Its launch fails its check, so it goes back as a move does.
  const bad = { ok: false, lines: ['FAIL svc-x names https://api.real.xyz'] };
  const second = fakes(paths, { head: NEW, target: NEW, checkFor: (sha) => (sha === NEW ? bad : PASS) });
  const end = await round(paths, { ...second.io, newer: () => false });
  assert.equal(end.sha, OLD, 'back on the last good commit');
  assert.equal(end.refused.sha, NEW);
  assert.equal(JSON.parse(fs.readFileSync(paths.served, 'utf8')).handover, undefined, 'the handover is used once');
  // Had it come up, it is the new good commit.
  const paths2 = home();
  fs.writeFileSync(paths2.status, JSON.stringify({ state: 'updating', sha: OLD, target: NEW }));
  fs.writeFileSync(paths2.served, JSON.stringify({ good: OLD, refused: null, handover: NEW }));
  const ok = await round(paths2, { ...fakes(paths2, { head: NEW, target: NEW }).io, newer: () => false });
  assert.equal(ok.state, 'up');
  assert.equal(ok.sha, NEW);
  assert.equal(JSON.parse(fs.readFileSync(paths2.served, 'utf8')).good, NEW);
  // Main moved on before the new copy's round, and no move is due: a failed relaunch of the handed-over commit never
  // refuses the newer main, which nobody tried.
  const paths3 = home();
  invite(paths3);
  fs.writeFileSync(paths3.status, JSON.stringify({ state: 'updating', sha: OLD, target: NEW, updatedAt: '2026-11-23T08:59:00Z' }));
  fs.writeFileSync(paths3.served, JSON.stringify({ good: OLD, refused: null, handover: NEW }));
  const moved = fakes(paths3, { head: NEW, target: THIRD, checkFor: (sha) => (sha === NEW ? bad : PASS) });
  const stays = await round(paths3, { ...moved.io, newer: () => false });
  assert.notEqual(stays.refused?.sha, THIRD, 'the newer main is not refused');
  assert.equal(stays.sha, NEW, 'the plain relaunch of the handed-over commit ran, no move');
  assert.ok(!steps(moved.seen).includes('checkout'), 'the checkout never moved, so this is not the update path');
});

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
  // Main has not moved: the refused commit is not tried again, even on demand or at the slot.
  askMove(paths);
  const held = await round(paths, fakes(paths, { head: OLD, target: NEW }).io);
  assert.equal(held.sha, OLD);
  assert.equal(held.refused.sha, NEW);
  assert.match(held.why, /main bbbbbbbbb is refused/);
  // Main moves past it: the next due move tries the new main.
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
  // NEW came up and broke testers; main is still on it.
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
  // Main has not moved: every round keeps the held commit, though nobody is invited (which would follow each merge).
  const again = await round(paths, fakes(paths, { head: OLD, target: NEW }).io);
  assert.equal(again.sha, OLD);
  assert.equal(again.held.sha, OLD);
  assert.match(again.why, /held on aaaaaaaaa/);
  // Main moves past it: the hold ends and the beta follows main again.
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
  // The next round on the same commit keeps it up, without the updating page.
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
  // Read at run time, so this file loads on the code before the fix and fails here by its own assert.
  const { readiedNow = async () => ({}) } = await import('./beta-host.mjs');
  let reply;
  const server = http.createServer((_req, res) => res.writeHead(reply.status).end(reply.body));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const read = async (status, body) => {
    reply = { status, body: typeof body === 'string' ? body : JSON.stringify(body) };
    return readiedNow(`http://127.0.0.1:${server.address().port}/`, 'off');
  };
  try {
    // The beta's own reply on 3 Dec 2026, while the venue's test network answered 502.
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
  // Read at run time, so this file loads on the code before the fix and fails here by its own assert.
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

/** Resolves with the port the fake container bound (`--port 0` asks the OS for a free one, so no two tests race for it). */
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

/**
 * Stand-in `docker` CLI that runs detached TCP listeners as containers: a SIGKILL of `docker run` leaves the listener
 * holding its port (just as dockerd keeps anvil alive when earlyoom kills the beta host), while `ps -aq --filter
 * label=…` and `rm -f` inspect and kill only matching containers.
 */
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
      } catch {
        // already dead
      }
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
    // The race of the flaky run, made certain: the container's port is held by someone else when it binds.
    await new Promise((resolve) => held.listen(0, '127.0.0.1', resolve));
    await assert.rejects(start(held.address().port), /FAILED EADDRINUSE/);
    // Port 0 is what the tests use instead: two containers, two distinct ports, both bound and recorded.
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
      } catch {
        // already dead
      }
    }
    docker.cleanup();
  }
});

test('#12445: after a host kill leaves a beta TEST chain container on the slot port, the next round stops and replaces it; an unrelated process still refuses', async () => {
  // Read new exports at run time, so this file loads on the code before the fix and fails here by its own assert.
  const { stopLeftoverAnvils } = await import('./beta-host.mjs');
  const { startNewAnvil } = await import('../scripts/local-test-stack.mjs');
  const { CHAIN_PORTS } = await import('../scripts/local-test-chain.mjs');
  const paths = home();
  const docker = makeFakeDocker(paths.root);
  let port = 0;
  const children = [];
  const stranger = net.createServer();
  try {
    // Previous beta round writes its labelled anvil launcher and starts a container holding the slot port.
    assert.equal(ensureAnvil(paths, docker.sh).fresh, true);
    // Port 0: the OS picks a free slot port, held from here on by this container and then its replacement.
    const prevClient = spawn(paths.anvil, ['--host', '127.0.0.1', '--port', '0', '--chain-id', '84532'], {
      env: docker.env,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    children.push(prevClient);
    port = await waitReady(prevClient);
    assert.equal(await portOpen(port), true, 'previous beta container bound the slot port');
    const first = docker.containers().find((c) => c.port === port);
    assert.ok(first, 'previous beta container recorded');

    // Simulate earlyoom killing the host process / docker client: the container outlives it on the port.
    process.kill(prevClient.pid, 'SIGKILL');
    await new Promise((r) => prevClient.once('exit', r));
    assert.equal(await portOpen(port), true, 'leftover container still holds the port after host SIGKILL');

    // A beta round runs stopLeftoverAnvils before launching the stack, so startNewAnvil sees the port free and replaces it.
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

    // Stop the replacement container, then put an unrelated process on the same port: the launch must still refuse.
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
      } catch {
        // already dead
      }
    }
    docker.cleanup();
  }
});

test('#12445: stopLeftoverAnvils ignores strangers (unlabeled, other dir, other slot) and never stops containers while chain is alive', async () => {
  // Read new exports at run time, so this file loads on the code before the fix and fails here by its own assert.
  const { ANVIL_DIR_LABEL, ANVIL_SLOT_LABEL, chainAlive, stopLeftoverAnvils } = await import('./beta-host.mjs');
  assert.equal(typeof stopLeftoverAnvils, 'function', 'beta-host.mjs exports stopLeftoverAnvils');
  assert.equal(typeof chainAlive, 'function', 'beta-host.mjs exports chainAlive');
  const paths = home();
  const docker = makeFakeDocker(paths.root);
  const children = [];
  try {
    assert.equal(ensureAnvil(paths, docker.sh).fresh, true);
    // Each container binds port 0 and reports the port the OS gave it (#14488: ports picked first could be taken before the bind).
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

    // None of the three strangers match this beta's anvil directory + slot.
    assert.deepEqual(stopLeftoverAnvils(paths, { sh: docker.sh }), { stopped: [], line: null });
    for (const p of [pUnlabeled, pOtherDir, pOtherSlot]) assert.equal(await portOpen(p), true, `stranger on ${p} kept running`);

    // Start this beta's own container, and record a live chain supervisor process: stopLeftoverAnvils must leave it alone.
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

    // Once the chain process dies, the same container is recognized as leftover and stopped, while strangers stay untouched.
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
      } catch {
        // already dead
      }
    }
    docker.cleanup();
  }
});

test("a keep moves the beta to a commit of main and holds it while a tester's day runs there, then main moves (project-state#4286)", async () => {
  // The clock of fakes(): 2026-11-23 09:00 UTC. Nobody invited, so without the keep each round follows main.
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
  // `keep <sha> now`: the next round lets it go and follows main.
  askKeep(paths, { sha: OLD, until: '2026-11-23T08:59:00Z' }, at);
  const freed = await round(paths, fakes(paths, { head: OLD, target: NEW }).io);
  assert.equal(freed.sha, NEW);
  assert.equal(freed.kept ?? null, null);
  assert.equal(fs.existsSync(paths.keep), false, 'a spent keep is removed');

  // A keep on another commit of main (the launch candidate) moves the beta there, though main is newer, and keeps it.
  const other = home();
  fs.writeFileSync(other.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T06:00:00Z' }));
  askKeep(other, { sha: THIRD, until: '2026-11-24T10:00:00Z', by: 'the launch candidate' }, at);
  const went = await round(other, fakes(other, { head: OLD, target: NEW }).io);
  assert.equal(went.sha, THIRD, 'moved to the kept commit, not main');
  assert.match(went.why, /^kept on ccccccccc until 2026-11-24 10:00 UTC for the launch candidate/);
  assert.equal((await round(other, fakes(other, { head: THIRD, target: NEW }).io)).sha, THIRD, 'and stays while main moves on');
  // A kept commit that fails to come up is refused, and the keep goes: the beta follows main again.
  const bad = home();
  fs.writeFileSync(bad.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T06:00:00Z' }));
  fs.writeFileSync(bad.served, JSON.stringify({ good: OLD, refused: { sha: THIRD, reason: 'x' } }));
  askKeep(bad, { sha: THIRD, until: '2026-11-24T10:00:00Z' }, at);
  const after = await round(bad, fakes(bad, { head: OLD, target: NEW }).io);
  assert.equal(after.sha, NEW);
  assert.equal(fs.existsSync(bad.keep), false);

  // A move on demand ends a keep.
  const asked = home();
  fs.writeFileSync(asked.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T06:00:00Z' }));
  askKeep(asked, { sha: OLD, until: '2026-11-24T10:00:00Z' }, at);
  askMove(asked);
  const moved = await round(asked, fakes(asked, { head: OLD, target: NEW }).io);
  assert.equal(moved.sha, NEW);
  assert.match(moved.why, /on demand/);
  assert.equal(fs.existsSync(asked.keep), false);

  // No ask freezes the beta past KEEP_MAX_H hours from when it was made, whatever its `until`.
  const stuck = home();
  fs.writeFileSync(stuck.status, JSON.stringify({ state: 'up', sha: OLD, updatedAt: '2026-11-23T06:00:00Z' }));
  askKeep(stuck, { sha: OLD, until: '2027-01-01T00:00:00Z' }, new Date(Date.parse('2026-11-23T09:00:00Z') - KEEP_MAX_H * 3_600_000));
  assert.equal((await round(stuck, fakes(stuck, { head: OLD, target: NEW }).io)).sha, NEW);
});

test('a keep written mid-wait starts the next round within 15 s; a keep the last round read waits out the interval (#14577)', async () => {
  // The serve loop's wait between rounds; before #14577 it was inline and woke only for a move or a move back.
  const { waitForRound } = host;
  assert.equal(typeof waitForRound, 'function', 'the wait between rounds is its own function, so a keep can wake it');
  const paths = home();
  const at = new Date('2026-11-23T08:00:00Z');
  const ms = 30 * 60_000;
  // A fake clock the wait's sleeps advance; `onSleep` runs at each one, as another process would between them.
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

  // The keep the last round already read (written before it started) does not wake the wait.
  askKeep(paths, { sha: OLD, until: '2026-11-24T10:00:00Z' }, at);
  const old = new Date(Date.now() - 60_000);
  fs.utimesSync(paths.keep, old, old);
  assert.equal((await run(Date.now())).took, ms, 'an old keep waits the whole interval');

  // A keep asked two minutes into the wait starts the next round at the next look, within 15 s.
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
