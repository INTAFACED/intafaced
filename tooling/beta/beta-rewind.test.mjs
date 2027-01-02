// tooling-tests: first. Runs headless Chromium replay fixtures (~20 s on CI).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createECDH, randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { buildAnswers } from './beta-rewind-answers.mjs';
import { makeBaseTape, makeTempDir, removeTempDirs, writeDistApp } from './beta-rewind-fixtures.mjs';
import { loadFlightEngine, readTapeFile, sessionRecordToFlightTape } from './beta-rewind-flight.mjs';
import { REWIND_INGEST_PATH, REWIND_PROBE_PATH, REWIND_PROBE_SCRIPT, withRewindProbe } from './beta-rewind-probe.mjs';
import { actorHash, assertZeroLeaks, scrubTogetherResponse, syntheticUserId } from './beta-rewind-scrub.mjs';
import { RewindStore } from './beta-rewind-store.mjs';
import { createRewindWorker } from './beta-rewind-worker.mjs';
import {
  formatReport,
  generateThrowawayWallet,
  keccak256,
  launchReplayBrowser,
  main as rewindMain,
  parseCliArgs,
  parseRelativeTime,
  replayTape,
  resolveReplay,
  resolveSession,
  runWhatIf,
  saidDuring,
  typedWords,
} from './beta-rewind.mjs';

let sharedBrowser = null;

before(async () => {
  sharedBrowser = await launchReplayBrowser();
});

after(async () => {
  if (sharedBrowser) {
    try {
      await sharedBrowser.close();
    } catch {}
    sharedBrowser = null;
  }
  removeTempDirs();
});

// ============================================================================
// 0. Unit checks: Keccak-256 / throwaway wallet / CLI parsing / live-dir guard
// ============================================================================
test('keccak256 and generateThrowawayWallet derive exact cryptographic secp256k1 EVM addresses', () => {
  const emptyHash = keccak256(Buffer.alloc(0)).toString('hex');
  assert.equal(emptyHash, 'c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470');

  const scalarOne = Buffer.alloc(32, 0);
  scalarOne[31] = 1;
  const ecdh = createECDH('secp256k1');
  ecdh.setPrivateKey(scalarOne);
  const ethAddrOne = `0x${keccak256(ecdh.getPublicKey().subarray(1)).subarray(12).toString('hex')}`;
  assert.equal(ethAddrOne, '0x7e5f4552091a69125d5dfcb7b8c2659029395bdf');

  const w1 = generateThrowawayWallet('deterministic-seed-A');
  const w2 = generateThrowawayWallet('deterministic-seed-A');
  const w3 = generateThrowawayWallet('deterministic-seed-B');
  assert.equal(w1.address, w2.address);
  assert.equal(w1.privateKey, w2.privateKey);
  assert.notEqual(w1.address, w3.address);
  assert.match(w1.address, /^0x[0-9a-f]{40}$/);
  assert.match(w1.privateKey, /^0x[0-9a-f]{64}$/);
});

test('parseCliArgs, parseRelativeTime, and refuseLiveFilesUnderTest work cleanly', async () => {
  const parsed = parseCliArgs([
    '--session',
    'sess_123',
    '--against',
    'today',
    '--compare',
    '--speed',
    '8',
    '--window',
    '90',
    '--swap',
    '4,5',
    '--delay',
    '6:250',
    '--drop',
    '7',
    '--override',
    '8:{"size":"5"}',
    '--emit-test',
    '/tmp/out.test.mjs',
    '--json',
  ]);
  assert.equal(parsed.session, 'sess_123');
  assert.equal(parsed.against, 'today');
  assert.equal(parsed.compare, true);
  assert.equal(parsed.speed, 8);
  assert.equal(parsed.windowSec, 90);
  assert.equal(parsed.emitTest, '/tmp/out.test.mjs');
  assert.equal(parsed.json, true);
  assert.deepEqual(parsed.perturbations, [
    { kind: 'swap', seqA: 4, seqB: 5 },
    { kind: 'delay', seq: 6, deltaMs: 250 },
    { kind: 'drop', seq: 7 },
    { kind: 'override', seq: 8, patch: { size: '5' } },
  ]);

  const now = 1_760_000_600_000;
  assert.equal(parseRelativeTime('10m', now), now - 10 * 60_000);
  assert.equal(parseRelativeTime('2h', now), now - 2 * 3_600_000);
  assert.equal(parseRelativeTime('30s', now), now - 30_000);
  assert.equal(parseRelativeTime('2026-12-25T00:00:00Z', now), Date.parse('2026-12-25T00:00:00Z'));

  // Under node --test, touching the default ~/.intafaced/beta/rewind directory MUST be refused.
  assert.throws(() => resolveSession(), /would touch live beta files/);

  // Counterfactual --what-if returns an actionable error when venue-practice dist is absent.
  const fallbackEngine = await loadFlightEngine({ preferFallback: true });
  assert.equal(fallbackEngine.engineSource, 'fallback');
  assert.equal(fallbackEngine.counterfactualAvailable, false);
  await assert.rejects(
    () => fallbackEngine.replayFlightCounterfactual(makeBaseTape([]), { decisionB: { kind: 'hold' } }),
    /venue-practice/i,
  );
});

// ============================================================================
// 1. 20/20 DETERMINISTIC OUT-OF-ORDER RACE TESTS (Go/No-Go gate!)
// ============================================================================
test('20/20 deterministic race: stale http.body vs newer ws.in fill reproduces 20/20 and disappears under --swap', async () => {
  const raceDist = writeDistApp(`<!doctype html>
<html data-money-mode="test">
<body>
  <div id="status">booting</div>
  <script>
    const state = { size: '0', sawFill: false };
    const BELIEF_SYM = Symbol.for('intafaced.beta.rewind.belief');
    if (typeof globalThis[BELIEF_SYM] === 'function') {
      globalThis[BELIEF_SYM](() => ({
        route: '/desk',
        product: 'desk',
        mode: 'live',
        signedIn: true,
        account: { equity: '1000', cash: '1000', free: '900' },
        positions: state.size !== '0'
          ? [{ symbol: 'BTC-PERP', side: 'long', size: state.size, entry: '50000', mark: '50100', unrealisedPnl: '100' }]
          : [],
        ordersCount: 0,
        openOrderIds: [],
        holdsCount: 0,
        copyAt: 'none',
        market: 'BTC-PERP',
        quote: { symbol: 'BTC-PERP', mark: '50100', bid: '50099', ask: '50101' },
      }));
    }

    const ws = new WebSocket('/ws/live');
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.type === 'fill') {
        state.sawFill = true;
        state.size = msg.size;
        document.getElementById('status').textContent = 'size=' + state.size;
      }
    };

    (async () => {
      const res = await fetch('/api/v1/venue/positions');
      const data = await res.json();
      const prevSize = state.size;
      state.size = data.positions[0].size;
      document.getElementById('status').textContent = 'size=' + state.size;
      if (state.sawFill && prevSize === '2' && state.size === '1') {
        throw new Error('StalePollOverwrite: poll reverted BTC-PERP size from 2 to 1');
      }
    })();
  </script>
</body>
</html>`);

  const tape = makeBaseTape([
    { kind: 'http.start', seq: 1, tMs: 10, rid: 'r-poll', method: 'GET', path: '/api/v1/venue/positions' },
    { kind: 'ws.open', seq: 2, tMs: 12, connId: 'ws-1', path: '/ws/live' },
    { kind: 'http.headers', seq: 3, tMs: 20, rid: 'r-poll', status: 200, ok: true, contentType: 'application/json' },
    { kind: 'ws.in', seq: 4, tMs: 30, connId: 'ws-1', data: { type: 'fill', symbol: 'BTC-PERP', size: '2' } },
    { kind: 'http.body', seq: 5, tMs: 40, rid: 'r-poll', status: 200, ok: true, body: { positions: [{ symbol: 'BTC-PERP', size: '1' }] } },
    {
      kind: 'fault',
      seq: 6,
      tMs: 41,
      faultKind: 'rejection',
      name: 'Error',
      message: 'StalePollOverwrite: poll reverted BTC-PERP size from 2 to 1',
    },
    {
      kind: 'belief',
      seq: 7,
      tMs: 50,
      route: '/desk',
      product: 'desk',
      mode: 'live',
      signedIn: true,
      account: { equity: '1000', cash: '1000', free: '900' },
      positions: [{ symbol: 'BTC-PERP', side: 'long', size: '1', entry: '50000', mark: '50100', unrealisedPnl: '100' }],
      ordersCount: 0,
      openOrderIds: [],
      holdsCount: 0,
      copyAt: 'none',
      market: 'BTC-PERP',
      quote: { symbol: 'BTC-PERP', mark: '50100', bid: '50099', ask: '50101' },
    },
  ]);

  let reproducedCount = 0;
  for (let wave = 0; wave < 4; wave += 1) {
    const batch = await Promise.all(
      Array.from({ length: 5 }, () =>
        replayTape({
          tape,
          distDir: raceDist,
          browser: sharedBrowser,
          captureScreenshots: false,
        }),
      ),
    );
    for (const res of batch) {
      if (res.verdict.reproduced && res.faults.length === 1 && res.finalBelief?.positions?.[0]?.size === '1') {
        reproducedCount += 1;
      }
    }
  }
  assert.equal(reproducedCount, 20, `expected 20/20 deterministic race reproduction, got ${reproducedCount}/20`);

  // Now flip ONLY the causal order of seq 4 (ws.in fill) and seq 5 (http.body poll) via --swap 4,5!
  const swapped = await replayTape({
    tape,
    distDir: raceDist,
    perturbations: [{ kind: 'swap', seqA: 4, seqB: 5 }],
    browser: sharedBrowser,
    captureScreenshots: false,
  });
  assert.equal(swapped.faults.length, 0, 'swapping poll before fill must eliminate the stale overwrite fault');
  assert.equal(swapped.verdict.reproduced, false);
  assert.equal(swapped.finalBelief?.positions?.[0]?.size, '2');
});

test('20/20 deterministic race: http.headers order A,B with reversed http.body order B,A reproduces 20/20 and fixes with --swap', async () => {
  const headersBodyRaceDist = writeDistApp(`<!doctype html>
<html data-money-mode="test">
<body>
  <div id="out"></div>
  <script>
    const headerOrder = [];
    const bodyOrder = [];
    let currentSize = '0';

    const BELIEF_SYM = Symbol.for('intafaced.beta.rewind.belief');
    if (typeof globalThis[BELIEF_SYM] === 'function') {
      globalThis[BELIEF_SYM](() => ({
        route: '/desk',
        product: 'desk',
        mode: headerOrder.join(',') + '|' + bodyOrder.join(','),
        signedIn: true,
        account: { equity: '1000', cash: '1000', free: '1000' },
        positions: [{ symbol: 'ETH-PERP', side: 'long', size: currentSize, entry: '3000', mark: '3010', unrealisedPnl: '10' }],
        ordersCount: 0,
        openOrderIds: [],
        holdsCount: 0,
        copyAt: 'none',
        market: 'ETH-PERP',
        quote: { symbol: 'ETH-PERP', mark: '3010', bid: '3009', ask: '3011' },
      }));
    }

    async function load(tab) {
      const res = await fetch('/api/v1/venue/positions?tab=' + tab);
      headerOrder.push(tab);
      const data = await res.json();
      bodyOrder.push(tab);
      currentSize = data.size;
      document.getElementById('out').textContent = headerOrder.join(',') + '|' + bodyOrder.join(',') + ':' + currentSize;
    }

    load('A');
    load('B');
  </script>
</body>
</html>`);

  const tape = makeBaseTape([
    { kind: 'http.start', seq: 1, tMs: 10, rid: 'rA', method: 'GET', path: '/api/v1/venue/positions?tab=A' },
    { kind: 'http.start', seq: 2, tMs: 11, rid: 'rB', method: 'GET', path: '/api/v1/venue/positions?tab=B' },
    { kind: 'http.headers', seq: 3, tMs: 20, rid: 'rA', status: 200, ok: true, contentType: 'application/json' },
    { kind: 'http.headers', seq: 4, tMs: 25, rid: 'rB', status: 200, ok: true, contentType: 'application/json' },
    { kind: 'http.body', seq: 5, tMs: 30, rid: 'rB', status: 200, ok: true, body: { size: '2' } },
    { kind: 'http.body', seq: 6, tMs: 40, rid: 'rA', status: 200, ok: true, body: { size: '1' } },
    {
      kind: 'belief',
      seq: 7,
      tMs: 50,
      route: '/desk',
      product: 'desk',
      mode: 'A,B|B,A',
      signedIn: true,
      account: { equity: '1000', cash: '1000', free: '1000' },
      positions: [{ symbol: 'ETH-PERP', side: 'long', size: '1', entry: '3000', mark: '3010', unrealisedPnl: '10' }],
      ordersCount: 0,
      openOrderIds: [],
      holdsCount: 0,
      copyAt: 'none',
      market: 'ETH-PERP',
      quote: { symbol: 'ETH-PERP', mark: '3010', bid: '3009', ask: '3011' },
    },
  ]);

  let hits = 0;
  for (let wave = 0; wave < 4; wave += 1) {
    const batch = await Promise.all(
      Array.from({ length: 5 }, () =>
        replayTape({
          tape,
          distDir: headersBodyRaceDist,
          browser: sharedBrowser,
          captureScreenshots: false,
        }),
      ),
    );
    for (const res of batch) {
      if (res.verdict.reproduced && res.finalBelief?.mode === 'A,B|B,A' && res.finalBelief?.positions?.[0]?.size === '1') {
        hits += 1;
      }
    }
  }
  assert.equal(hits, 20, `expected 20/20 headers(A,B)/body(B,A) micro-interleaving, got ${hits}/20`);

  // Swap seq 5 and seq 6 so body A resolves before body B (fresh B wins!)
  const fixed = await replayTape({
    tape,
    distDir: headersBodyRaceDist,
    perturbations: [{ kind: 'swap', seqA: 5, seqB: 6 }],
    browser: sharedBrowser,
    captureScreenshots: false,
  });
  assert.equal(fixed.finalBelief?.mode, 'A,B|A,B');
  assert.equal(fixed.finalBelief?.positions?.[0]?.size, '2');
  assert.equal(fixed.verdict.reproduced, false);
});

// ============================================================================
// 2. Throwaway trading key + agentAddress rewrite + dynamic ID learning +
//    synthetic auth projection + trpc-batch (?batch=1) + status 304
// ============================================================================
test('throwaway trading key, agentAddress rewrite, dynamic ID learning, synthetic auth, trpc-batch, and 304', async () => {
  const salt = randomBytes(32);
  const synUid = syntheticUserId(salt, `user_${randomBytes(6).toString('hex')}`);
  const recordedOldOrderId = randomUUID();
  const recordedOldAgentAddr = `0x${randomBytes(20).toString('hex')}`;

  const tradingDist = writeDistApp(`<!doctype html>
<html data-money-mode="test">
<body>
  <div id="state">init</div>
  <script>
    const result = {
      authOk: false,
      batchOk: false,
      status304Ok: false,
      agentMatched: false,
      httpOrderIdMatched: false,
      wsOrderIdMatched: false,
    };

    const BELIEF_SYM = Symbol.for('intafaced.beta.rewind.belief');
    if (typeof globalThis[BELIEF_SYM] === 'function') {
      globalThis[BELIEF_SYM](() => ({
        route: '/desk',
        product: 'desk',
        mode: JSON.stringify(result),
        signedIn: result.authOk,
        account: { equity: '500', cash: '500', free: '500' },
        positions: [],
        ordersCount: result.httpOrderIdMatched && result.wsOrderIdMatched ? 1 : 0,
        openOrderIds: [],
        holdsCount: 0,
        copyAt: 'none',
        market: 'BTC-PERP',
        quote: null,
      }));
    }

    (async () => {
      // 1. Synthetic auth projection hydration (non-secret JWT)
      const authRes = await fetch('/api/identity/trpc/auth.refresh', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      const authJson = await authRes.json();
      const token = authJson.result.data.accessToken;
      const uid = authJson.result.data.userId;
      const claims = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
      result.authOk = claims.sub === uid && claims.tier === 'full' && claims.trd === true && claims.exp > Math.floor(Date.now() / 1000);

      // 2. trpc-batch (?batch=1) returning array of matching length even when recorded as meta_only
      const batchRes = await fetch('/api/identity/trpc/me,handle.get?batch=1');
      const batchJson = await batchRes.json();
      result.batchOk = Array.isArray(batchJson) && batchJson.length === 2 && batchJson[0].result.data.handle === 'replay_user';

      // 3. status: 304 inside /api/v1/together and standalone
      const togRes = await fetch('/api/v1/together?ask=/api/v1/venue/markets');
      const togJson = await togRes.json();
      const solo304 = await fetch('/api/v1/venue/status');
      const soloText = await solo304.text();
      result.status304Ok = togJson.answers[0].status === 304 && solo304.status === 304 && soloText === '';

      // 4. Throwaway trading key matches rewritten agentAddress in /api/v1/venue/session
      const keptRaw = localStorage.getItem('intafaced.kept-trading-key:' + uid);
      const kept = keptRaw ? JSON.parse(keptRaw) : null;
      const sessRes = await fetch('/api/v1/venue/session?owner=' + (kept ? kept.address : '0x0'));
      const sessJson = await sessRes.json();
      result.agentMatched = Boolean(kept && sessJson.current.agentAddress.toLowerCase() === kept.address.toLowerCase());

      // 5. Dynamic ID learning across POST /api/v1/venue/submit + subsequent ws.in fill
      const freshOrderId = crypto.randomUUID();
      const ws = new WebSocket('/ws/live');
      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.clientOrderId === freshOrderId) {
          result.wsOrderIdMatched = true;
        }
      };

      const subRes = await fetch('/api/v1/venue/submit', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': freshOrderId },
        body: JSON.stringify({ clientOrderId: freshOrderId, symbol: 'BTC-PERP', size: '0.5' }),
      });
      const subJson = await subRes.json();
      result.httpOrderIdMatched = subJson.outcome.accepted === true && subJson.clientOrderId === freshOrderId;
      document.getElementById('state').textContent = JSON.stringify(result);
    })();
  </script>
</body>
</html>`);

  const tape = makeBaseTape([
    { kind: 'http.start', seq: 1, tMs: 5, rid: 'r-auth', method: 'POST', path: '/api/identity/trpc/auth.refresh' },
    {
      kind: 'http.body',
      seq: 2,
      tMs: 10,
      rid: 'r-auth',
      status: 200,
      ok: true,
      authProjection: { authenticated: true, syntheticUserId: synUid, tier: 'full', trd: true, ttlSeconds: 900 },
    },
    // Recorded batch path has ?batch=1 stripped by scrubRoute and meta_only omitted body!
    { kind: 'http.start', seq: 3, tMs: 15, rid: 'r-batch', method: 'GET', path: '/api/identity/trpc/me,handle.get' },
    { kind: 'http.body', seq: 4, tMs: 20, rid: 'r-batch', status: 207, ok: true, omitted: 'not_allowlisted' },
    { kind: 'http.start', seq: 5, tMs: 22, rid: 'r-tog', method: 'GET', path: '/api/v1/together?ask=/api/v1/venue/markets' },
    { kind: 'http.body', seq: 6, tMs: 25, rid: 'r-tog', status: 200, ok: true, body: { answers: [{ status: 304 }] } },
    { kind: 'http.start', seq: 7, tMs: 26, rid: 'r-304', method: 'GET', path: '/api/v1/venue/status' },
    { kind: 'http.headers', seq: 8, tMs: 27, rid: 'r-304', status: 304, ok: false },
    { kind: 'http.body', seq: 9, tMs: 28, rid: 'r-304', status: 304, ok: false },
    { kind: 'http.start', seq: 10, tMs: 30, rid: 'r-sess', method: 'GET', path: '/api/v1/venue/session' },
    {
      kind: 'http.body',
      seq: 11,
      tMs: 35,
      rid: 'r-sess',
      status: 200,
      ok: true,
      body: {
        venueId: 'practice',
        owner: recordedOldAgentAddr,
        keptInBrowser: true,
        current: {
          sessionId: '[REDACTED]',
          actionKey: 'session:user:live-1',
          agentAddress: recordedOldAgentAddr,
          state: 'live',
        },
      },
    },
    { kind: 'ws.open', seq: 12, tMs: 40, connId: 'ws-ord', path: '/ws/live' },
    {
      kind: 'http.start',
      seq: 13,
      tMs: 45,
      rid: 'r-submit',
      method: 'POST',
      path: '/api/v1/venue/submit',
      reqBody: { clientOrderId: recordedOldOrderId, symbol: 'BTC-PERP', size: '0.5' },
    },
    {
      kind: 'http.body',
      seq: 14,
      tMs: 50,
      rid: 'r-submit',
      status: 200,
      ok: true,
      body: { clientOrderId: recordedOldOrderId, outcome: { definite: true, accepted: true } },
    },
    {
      kind: 'ws.in',
      seq: 15,
      tMs: 60,
      connId: 'ws-ord',
      data: { type: 'order_ack', clientOrderId: recordedOldOrderId, status: 'filled' },
    },
  ]);

  const res = await replayTape({
    tape,
    distDir: tradingDist,
    browser: sharedBrowser,
    captureScreenshots: false,
  });

  assert.equal(res.faults.length, 0, `unexpected faults: ${JSON.stringify(res.faults)}`);
  assert.equal(res.divergences.length, 0, `unexpected divergences: ${JSON.stringify(res.divergences)}`);
  assert.ok(res.finalBelief, 'expected belief reader to attach');
  const parsedMode = JSON.parse(res.finalBelief.mode);
  assert.equal(parsedMode.authOk, true, 'synthetic auth JWT should hydrate cleanly');
  assert.equal(parsedMode.batchOk, true, 'trpc-batch ?batch=1 should receive exact array length');
  assert.equal(parsedMode.status304Ok, true, 'status 304 should work both solo and inside /api/v1/together');
  assert.equal(parsedMode.agentMatched, true, 'agentAddress must rewrite to throwaway trading key address');
  assert.equal(parsedMode.httpOrderIdMatched, true, 'dynamic ID learning must rewrite HTTP response orderId');
  assert.equal(parsedMode.wsOrderIdMatched, true, 'dynamic ID learning must rewrite WS message orderId');
  assert.notEqual(res.throwawayAddress, recordedOldAgentAddr.toLowerCase());
  assert.ok(Object.hasOwn(res.learnedIds, recordedOldOrderId), 'learnedIds must record oldId -> newId mapping');
});

// ============================================================================
// 3. AbortSignal.timeout Virtual Clock & Hold-to-Close (ui.hold)
// ============================================================================
test('AbortSignal.timeout virtual clock and 600ms hold-to-close replay 60s virtual time deterministically', async () => {
  const holdDist = writeDistApp(`<!doctype html>
<html data-money-mode="test">
<body>
  <button data-testid="hold-close-btn" style="width:160px;height:48px;">Hold to Close</button>
  <script>
    const state = { timedOut: false, timeoutAtPerf: null, holdCompleted: false, holdElapsed: 0 };
    const BELIEF_SYM = Symbol.for('intafaced.beta.rewind.belief');
    if (typeof globalThis[BELIEF_SYM] === 'function') {
      globalThis[BELIEF_SYM](() => ({
        route: '/desk',
        product: 'desk',
        mode: JSON.stringify(state),
        signedIn: true,
        account: { equity: '100', cash: '100', free: '100' },
        positions: state.holdCompleted ? [] : [{ symbol: 'SOL-PERP', side: 'long', size: '10', entry: '150', mark: '150', unrealisedPnl: '0' }],
        ordersCount: 0,
        openOrderIds: [],
        holdsCount: 0,
        copyAt: 'none',
        market: 'SOL-PERP',
        quote: null,
      }));
    }

    // 5000ms AbortSignal.timeout on a slow fetch
    fetch('/api/v1/venue/orders/open', { signal: AbortSignal.timeout(5000) }).catch((err) => {
      if (err && err.name === 'TimeoutError') {
        state.timedOut = true;
        state.timeoutAtPerf = Math.round(performance.now());
      }
    });

    // 600ms Hold-to-Close button driven by pointerdown + RAF + performance.now()
    const btn = document.querySelector('[data-testid="hold-close-btn"]');
    let holding = false;
    let downAt = 0;
    let rafId = 0;
    function tick() {
      if (!holding) return;
      const elapsed = performance.now() - downAt;
      state.holdElapsed = Math.round(elapsed);
      if (elapsed >= 600) {
        holding = false;
        state.holdCompleted = true;
        return;
      }
      rafId = requestAnimationFrame(tick);
    }
    btn.addEventListener('pointerdown', () => {
      holding = true;
      downAt = performance.now();
      rafId = requestAnimationFrame(tick);
    });
    window.addEventListener('pointerup', () => {
      holding = false;
      cancelAnimationFrame(rafId);
    });
  </script>
</body>
</html>`);

  const tape = makeBaseTape([
    { kind: 'http.start', seq: 1, tMs: 0, rid: 'r-slow', method: 'GET', path: '/api/v1/venue/orders/open' },
    // Hold begins at 60s virtual time (well past the 5000ms AbortSignal.timeout!) and holds for 700ms!
    {
      kind: 'ui.hold',
      seq: 2,
      tMs: 60_000,
      downMs: 60_000,
      upMs: 60_700,
      durationMs: 700,
      cancelled: false,
      target: { tag: 'button', testId: 'hold-close-btn' },
    },
    {
      kind: 'belief',
      seq: 3,
      tMs: 60_800,
      route: '/desk',
      product: 'desk',
      mode: JSON.stringify({ timedOut: true, timeoutAtPerf: 5000, holdCompleted: true, holdElapsed: 608 }),
      signedIn: true,
      account: { equity: '100', cash: '100', free: '100' },
      positions: [],
      ordersCount: 0,
      openOrderIds: [],
      holdsCount: 0,
      copyAt: 'none',
      market: 'SOL-PERP',
      quote: null,
    },
  ]);

  const startWall = Date.now();
  const res = await replayTape({
    tape,
    distDir: holdDist,
    browser: sharedBrowser,
    captureScreenshots: false,
  });
  const wallMs = Date.now() - startWall;

  assert.equal(res.virtualEndMs, 60_800);
  assert.ok(res.stepElapsedMs < 5000, `60.8s virtual clock stepping should finish in <5s real time (took ${res.stepElapsedMs}ms)`);
  assert.ok(wallMs < 15_000, `60.8s virtual clock replay should finish well faster than real time (took ${wallMs}ms)`);
  const parsed = JSON.parse(res.finalBelief.mode);
  assert.equal(parsed.timedOut, true, 'AbortSignal.timeout(5000) must fire under virtual clock');
  assert.equal(parsed.timeoutAtPerf, 5000, 'AbortSignal.timeout must fire at exact virtual 5000ms');
  assert.equal(parsed.holdCompleted, true, '600ms hold-to-close must complete via virtual clock RAF');
  assert.equal(res.finalBelief.positions.length, 0);
});

// ============================================================================
// 4. Strict Offline Isolation (external HTTP & WS blocked)
// ============================================================================
test('strict offline isolation blocks external HTTP and WebSocket requests cleanly', async () => {
  const exfilDist = writeDistApp(`<!doctype html>
<html data-money-mode="test">
<body>
  <script>
    const status = { fetchBlocked: false, wsBlocked: false };
    const BELIEF_SYM = Symbol.for('intafaced.beta.rewind.belief');
    if (typeof globalThis[BELIEF_SYM] === 'function') {
      globalThis[BELIEF_SYM](() => ({
        route: '/',
        product: 'home',
        mode: JSON.stringify(status),
        signedIn: false,
        account: { equity: null, cash: null, free: null },
        positions: [],
        ordersCount: 0,
        openOrderIds: [],
        holdsCount: 0,
        copyAt: 'none',
        market: null,
        quote: null,
      }));
    }

    // Chromium rejects fetch on its own clock. Let the replay barrier wait for
    // both callbacks before sampling the page, even on a busy runner (#18411).
    function signalIfReady() {
      if (status.fetchBlocked && status.wsBlocked) void fetch('/api/v1/venue/status');
    }
    fetch('https://example.invalid/exfil').catch(() => {
      status.fetchBlocked = true;
      signalIfReady();
    });

    const ws = new WebSocket('wss://example.invalid/exfil');
    ws.onerror = () => {
      status.wsBlocked = true;
      signalIfReady();
    };
  </script>
</body>
</html>`);

  const tape = makeBaseTape([
    { kind: 'http.start', seq: 1, tMs: 1, rid: 'ready', method: 'GET', path: '/api/v1/venue/status' },
    { kind: 'http.body', seq: 2, tMs: 2, rid: 'ready', status: 200, ok: true, body: {} },
    {
      kind: 'belief',
      seq: 3,
      tMs: 100,
      route: '/',
      product: 'home',
      mode: JSON.stringify({ fetchBlocked: true, wsBlocked: true }),
      signedIn: false,
      account: { equity: null, cash: null, free: null },
      positions: [],
      ordersCount: 0,
      openOrderIds: [],
      holdsCount: 0,
      copyAt: 'none',
      market: null,
      quote: null,
    },
  ]);

  const res = await replayTape({
    tape,
    distDir: exfilDist,
    browser: sharedBrowser,
    captureScreenshots: false,
  });

  const parsed = JSON.parse(res.finalBelief.mode);
  assert.equal(parsed.fetchBlocked, true, 'external fetch must be blocked');
  assert.equal(parsed.wsBlocked, true, 'external WebSocket must be blocked');
  assert.deepEqual(res.divergences, [], 'both callbacks must run before the replay barrier expires');
  assert.equal(res.verdict.reproduced, true, res.verdict.summary);
  assert.ok(
    res.blockedExternalRequests.some((r) => r.url.includes('https://example.invalid/exfil')),
    'Playwright offline barrier must log blocked external HTTP request',
  );
  assert.ok(
    res.blockedExternalRequests.some((r) => r.url.includes('wss://example.invalid/exfil')),
    'offline barrier must log blocked external WS request',
  );
});

// ============================================================================
// 5. Unmatched Request & Barrier Timeout on Repaired Code (no hang!)
// ============================================================================
test('repaired code skipping old request finishes promptly with honest divergence and reproduced=false', async () => {
  const repairedDist = writeDistApp(`<!doctype html>
<html data-money-mode="test">
<body>
  <div id="ok">repaired</div>
  <script>
    fetch('/api/v1/venue/clean-v2').then((r) => r.json()).catch(() => {});
  </script>
</body>
</html>`);

  const tape = makeBaseTape([
    { kind: 'http.start', seq: 1, tMs: 10, rid: 'r-old', method: 'GET', path: '/api/v1/venue/legacy-buggy' },
    { kind: 'http.body', seq: 2, tMs: 20, rid: 'r-old', status: 500, ok: false, body: { error: 'boom' } },
    { kind: 'fault', seq: 3, tMs: 25, faultKind: 'error', name: 'TypeError', message: 'Cannot read properties of undefined' },
  ]);

  const startWall = Date.now();
  const res = await replayTape({
    tape,
    distDir: repairedDist,
    barrierTimeoutMs: 200,
    browser: sharedBrowser,
    captureScreenshots: false,
  });
  const wallMs = Date.now() - startWall;

  assert.ok(wallMs < 5000, `repaired code divergence must not hang (took ${wallMs}ms)`);
  assert.equal(res.verdict.reproduced, false);
  assert.equal(res.faults.length, 0);
  assert.ok(
    res.divergences.some((d) => d.kind === 'unmatched_request' && d.url === '/api/v1/venue/clean-v2'),
    'must report unmatched_request honestly',
  );
  assert.ok(
    res.divergences.some((d) => d.kind === 'barrier_timeout' && d.expectedUrl === '/api/v1/venue/legacy-buggy'),
    'must report barrier_timeout honestly',
  );
});

// Catches: a time-only report picking the owner's longer tab, shifting by the
// first upload delay, or showing a later interaction after the reported fault.
test('time-only replay ends at the reported moment and ignores a later tab and a late release', () => {
  const rewindDir = makeTempDir('rewind-moment-');
  const store = new RewindStore({ dir: rewindDir });
  const t0 = 1_760_000_000_000;
  const env = { BETA_OWNER_EMAIL: 'owner@example.invalid' };
  const event = (kind, tMs, extra = {}) => ({ kind, tMs, ts: t0 + tMs, ...extra });
  const header = { servedCommit: 'deadbeef', route: '/desk' };
  store.appendEvents({
    sessionId: 'long_tab',
    actor: actorHash(store.getSalt(), env.BETA_OWNER_EMAIL),
    header,
    ts: t0 + 15_000,
    events: [event('ui.press', 100), event('fault', 10_000)],
  });
  store.appendEvents({
    sessionId: 'short_tab',
    actor: actorHash(store.getSalt(), 'tester'),
    header,
    ts: t0 + 4_500,
    events: [
      event('ui.press', 900),
      event('fault', 2_000, { message: 'render failed' }),
      event('ui.hold', 2_200, { downMs: 1_500, upMs: 2_200 }),
      event('ui.nav', 3_000, { route: '/' }),
    ],
  });
  const opts = { rewindDir, env, at: '10m', nowMs: t0 + 602_000 };
  const { tape } = resolveReplay(opts);
  assert.equal(tape.sessionId, 'short_tab');
  assert.equal(tape.startedAtMs, t0);
  assert.deepEqual(
    tape.events.map((e) => e.kind),
    ['ui.press', 'fault'],
  );
  const at = new Date(t0 + 2_000).toISOString();
  assert.deepEqual(resolveReplay({ ...opts, sessionId: tape.sessionId, at }).tape, tape);
  assert.throws(() => resolveReplay({ ...opts, nowMs: t0 + 900_000 }), /no recording/);
  assert.throws(() => resolveReplay({ ...opts, nowMs: t0 }), /no recording/);
});

// Catches: "that was weird just now" from the owner opening somebody else's
// visit, or the tab they left open instead of the one they were using.
test("the owner's last moment is their own, on the tab they used", () => {
  const betaDir = makeTempDir('rewind-owner-');
  const rewindDir = path.join(betaDir, 'rewind');
  const store = new RewindStore({ dir: rewindDir });
  const t0 = 1_760_000_000_000;
  const visit = (sessionId, who, events) =>
    store.appendEvents({
      sessionId,
      actor: actorHash(store.getSalt(), who),
      header: { servedCommit: 'deadbeef', route: '/desk' },
      ts: t0 + events.at(-1)[1],
      events: events.map(([kind, tMs]) => ({ kind, tMs, ts: t0 + tMs })),
    });
  visit('left_open', 'owner@example.invalid', [
    ['ui.press', 1_000],
    ['ui.visibility', 400_000],
  ]);
  visit('in_use', 'owner@example.invalid', [
    ['ui.press', 200_000],
    ['ui.press', 300_000],
  ]);
  visit('stranger', 'tester@example.invalid', [
    ['ui.press', 299_000],
    ['fault', 405_000],
  ]);
  const opts = { rewindDir, env: {}, who: 'owner', nowMs: t0 + 420_000 };
  assert.throws(() => resolveReplay(opts), /nobody is named as the owner here: .*owner\.json/);
  fs.writeFileSync(path.join(betaDir, 'owner.json'), JSON.stringify({ emails: ['owner@example.invalid'] }));

  const mine = resolveReplay(opts);
  assert.equal(mine.tape.sessionId, 'in_use');
  assert.deepEqual(
    mine.others.map((one) => one.sessionId),
    ['left_open'],
  );
  assert.equal(mine.ownersVisit, true);
  assert.equal(resolveReplay({ ...opts, at: '2m' }).tape.sessionId, 'in_use');
  const anybody = resolveReplay({ ...opts, who: null, at: '10s' });
  assert.deepEqual([anybody.tape.sessionId, anybody.ownersVisit], ['stranger', false]);
  assert.throws(
    () => resolveReplay({ ...opts, at: new Date(t0 + 900_000).toISOString() }),
    new RegExp(`no recording .* their last one ended ${new Date(t0 + 400_000).toISOString()}`),
  );
});

// ============================================================================
// 6. Honest warmStart Slicing + RewindStore Bridge + Session Resolution
// ============================================================================
test('RewindStore bridge synthesizes server-only httpByRid, slices long sessions with warmStart=true, and verifies beliefs', async () => {
  const rewindDir = makeTempDir('rewind-store-');
  const store = new RewindStore({ dir: rewindDir });
  const salt = store.getSalt();
  const ownerEmail = `owner_${randomBytes(4).toString('hex')}@example.invalid`;
  const ownerActor = actorHash(salt, ownerEmail);
  const sessionId = `sess_${randomBytes(5).toString('hex')}`;
  const t0 = 1_760_000_000_000;

  // Store a server-only early-question auth.refresh (no client http.start!) plus pre-cutoff price & post-cutoff belief
  store.appendEvents({
    sessionId,
    actor: ownerActor,
    ts: t0,
    header: { servedCommit: 'deadbeef', route: '/desk?symbol=BTC-PERP', viewport: { width: 1280, height: 800, dpr: 1 } },
    events: [
      { kind: 'ws.open', seq: 1, ts: t0 + 1000, connId: 'ws-m', path: '/ws/marks' },
      { kind: 'ws.in', seq: 2, ts: t0 + 5000, connId: 'ws-m', data: { type: 'snapshot', marks: { 'BTC-PERP': '50000' } } },
      // 220 seconds later (past 180s full-session threshold -> triggers honest warmStart!)
      { kind: 'ws.in', seq: 3, ts: t0 + 220_000, connId: 'ws-m', data: { type: 'update', marks: { 'BTC-PERP': '51234' } } },
      {
        kind: 'belief',
        seq: 4,
        ts: t0 + 221_000,
        route: '/desk',
        product: 'desk',
        mode: 'live',
        signedIn: false,
        account: { equity: null, cash: null, free: null },
        positions: [],
        ordersCount: 0,
        openOrderIds: [],
        holdsCount: 0,
        copyAt: 'none',
        market: 'BTC-PERP',
        quote: { symbol: 'BTC-PERP', mark: '51234', bid: null, ask: null },
      },
    ],
  });

  // Server-only httpByRid entry (e.g. early-question.ts fired before client probe)
  store.storeHttpBody({
    sessionId,
    actor: ownerActor,
    rid: 'srv-early-1',
    method: 'GET',
    rawUrl: '/api/v1/venue/markets',
    status: 200,
    ok: true,
    contentType: 'application/json',
    rawBodyBuffer: Buffer.from(JSON.stringify({ value: [{ symbol: 'BTC-PERP', mark: '50000' }] }), 'utf8'),
    ts: t0 + 500,
    servedCommit: 'deadbeef',
  });

  const resolved = resolveSession({ rewindDir, who: ownerEmail, at: new Date(t0 + 100_000).toISOString() });
  assert.equal(resolved.tape.sessionId, sessionId);
  assert.ok(
    resolved.tape.events.some((e) => e.kind === 'http.start' && e.rid === 'srv-early-1' && e.path === '/api/v1/venue/markets'),
    'server-only httpByRid must synthesize http.start',
  );
  assert.ok(
    resolved.tape.events.some((e) => e.kind === 'http.body' && e.rid === 'srv-early-1' && e.body?.value?.[0]?.symbol === 'BTC-PERP'),
    'server-only httpByRid must synthesize hydrated http.body',
  );

  // Also verify standalone .json tape roundtrip via readTapeFile
  const tapeJsonPath = path.join(makeTempDir('rewind-tape-'), 'tape.json');
  fs.writeFileSync(tapeJsonPath, JSON.stringify(resolved.tape), 'utf8');
  const reloaded = readTapeFile(tapeJsonPath);
  assert.equal(reloaded.sessionId, sessionId);

  // Verify sessionRecordToFlightTape refuses any tape containing a raw secret / email
  assert.throws(
    () =>
      sessionRecordToFlightTape({
        sessionId: 'sess_bad',
        actor: ownerActor,
        events: [{ kind: 'fault', seq: 1, ts: t0, faultKind: 'error', name: 'Error', message: `leaked ${ownerEmail}` }],
      }),
    /rewind secret leak detected/,
  );

  const warmDist = writeDistApp(`<!doctype html>
<html data-money-mode="test">
<body>
  <script>
    let mark = null;
    const BELIEF_SYM = Symbol.for('intafaced.beta.rewind.belief');
    if (typeof globalThis[BELIEF_SYM] === 'function') {
      globalThis[BELIEF_SYM](() => ({
        route: '/desk',
        product: 'desk',
        mode: 'live',
        signedIn: false,
        account: { equity: null, cash: null, free: null },
        positions: [],
        ordersCount: 0,
        openOrderIds: [],
        holdsCount: 0,
        copyAt: 'none',
        market: 'BTC-PERP',
        quote: mark ? { symbol: 'BTC-PERP', mark, bid: null, ask: null } : null,
      }));
    }
    const ws = new WebSocket('/ws/marks');
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.marks && msg.marks['BTC-PERP']) mark = msg.marks['BTC-PERP'];
    };
  </script>
</body>
</html>`);

  const res = await replayTape({
    tape: resolved.tape,
    distDir: warmDist,
    windowMs: 60_000,
    maxFullSessionMs: 180_000,
    browser: sharedBrowser,
    captureScreenshots: false,
  });

  assert.equal(res.warmStart, true, '221s session with 180s threshold must set warmStart: true');
  assert.equal(res.verdict.reproduced, true, res.verdict.summary);
  assert.equal(res.verdict.matchedReason, 'belief');
  assert.equal(res.finalBelief?.quote?.mark, '51234');
});

// ============================================================================
// 8. Artifacts (before.png / fault.png / end.png / verdict.json / timeline.json),
//    Real-Money Refusal, CLI --list, and Wall-Clock Budget (< 15s)
// ============================================================================
test('captures before/fault/end PNGs + zero-leak verdict/timeline well under 60s budget and refuses real-money builds', async () => {
  const realMoneyDist = writeDistApp(`<!doctype html><html data-money-mode="real"><body>real</body></html>`);
  await assert.rejects(
    () => replayTape({ tape: makeBaseTape([]), distDir: realMoneyDist, browser: sharedBrowser, captureScreenshots: false }),
    /refusing offline replay against real-money build/,
  );

  const crashDist = writeDistApp(`<!doctype html>
<html data-money-mode="test">
<body>
  <h1 style="font-family:sans-serif;">Desk</h1>
  <button data-testid="boom-btn">Trigger</button>
  <script>
    document.querySelector('[data-testid="boom-btn"]').addEventListener('click', () => {
      document.body.style.background = '#fee';
      throw new Error('DeskVisualFault');
    });
  </script>
</body>
</html>`);

  const outDir = path.join(makeTempDir('rewind-artifacts-'), 'run-1');
  const tape = makeBaseTape([
    { kind: 'ui.press', seq: 1, tMs: 25, target: { tag: 'button', testId: 'boom-btn' } },
    { kind: 'fault', seq: 2, tMs: 30, faultKind: 'error', name: 'Error', message: 'DeskVisualFault' },
  ]);

  // Run with standalone browser launch (cold start) to measure true wall-clock budget!
  const startWall = Date.now();
  const res = await replayTape({
    tape,
    distDir: crashDist,
    outDir,
    captureScreenshots: true,
  });
  const wallMs = Date.now() - startWall;

  assert.ok(wallMs < 60_000, `cold-start end-to-end replay with screenshots must finish under 60s budget (took ${wallMs}ms)`);
  assert.ok(res.stepElapsedMs < 15_000, `replay stepping must finish under 15s (took ${res.stepElapsedMs}ms)`);
  assert.equal(res.verdict.reproduced, true);
  assert.ok(res.screenshots.before && fs.existsSync(res.screenshots.before), 'before.png must exist');
  assert.ok(res.screenshots.fault && fs.existsSync(res.screenshots.fault), 'fault.png must exist');
  assert.ok(res.screenshots.end && fs.existsSync(res.screenshots.end), 'end.png must exist');
  assert.ok(fs.statSync(res.screenshots.before).size > 100);
  assert.ok(fs.statSync(res.screenshots.fault).size > 100);
  assert.ok(fs.statSync(res.screenshots.end).size > 100);
  assert.ok(fs.existsSync(path.join(outDir, 'verdict.json')));
  assert.ok(fs.existsSync(path.join(outDir, 'timeline.json')));

  const verdictJson = fs.readFileSync(path.join(outDir, 'verdict.json'), 'utf8');
  assertZeroLeaks(verdictJson, { allowedSessionId: res.sessionId });
  assert.equal(JSON.parse(verdictJson).verdict.reproduced, true);

  // Verify CLI --list and --what-if error path cleanly via main()
  const listDir = makeTempDir('rewind-cli-');
  const store = new RewindStore({ dir: listDir });
  store.appendEvents({
    sessionId: 'sess_cli_list',
    actor: actorHash(store.getSalt(), 'tester@example.invalid'),
    ts: 1_760_000_000_000,
    header: { servedCommit: 'cafebabe', route: '/desk' },
    events: [{ kind: 'ui.nav', seq: 1, ts: 1_760_000_001_000, route: '/desk', navKind: 'push' }],
  });
  const listExit = await rewindMain(['--dir', listDir, '--list', '--json']);
  assert.equal(listExit, 0);

  await assert.rejects(() => runWhatIf({ tape, whatIf: { kind: 'hold' } }), /venue-practice|no recorded prices/i);
});

// Catches: the CLI fallback missing a browser fault solely because the probe embeds the name in the message.
test('probe error and rejection signatures match the driver, preserving the fault class and source', async () => {
  const engine = await loadFlightEngine({ preferFallback: true });
  const recorded = sessionRecordToFlightTape({
    events: [
      { kind: 'fault', source: 'error', message: 'Uncaught TypeError: stale  price' },
      { kind: 'fault', source: 'rejection', message: 'Error: stale bid' },
    ],
  });
  const error = { kind: 'fault', seq: 1, faultKind: 'error', name: 'TypeError', message: 'stale price' };
  const rejection = { kind: 'fault', seq: 2, faultKind: 'rejection', name: 'Error', message: 'stale bid' };
  const matches = (replayed) => engine.computeVerdict({ recorded, replayed, elapsedMs: 1 }).reproduced;
  assert.equal(matches([error, rejection]), true);
  assert.equal(matches([{ ...error, name: 'RangeError' }, rejection]), false);
  assert.equal(matches([error, { ...rejection, faultKind: 'error' }]), false);
});

// Catches: joined server bytes resolving before a browser rejection, or a failed read rejecting fetch itself.
test('retry delay arrives with headers, a socket price arrives next and only then do reads reject', async () => {
  const distDir = writeDistApp(`<!doctype html><html data-money-mode="test"><script>
    const log = [];
    let equity = null;
    const ws = new WebSocket('/ws');
    ws.onmessage = event => {
      equity = JSON.parse(event.data).equity;
      log.push([performance.now(), 'price']);
    };
    for (const path of ['status', 'markets', 'positions']) {
      fetch('/api/v1/venue/' + path).then(async response => {
        log.push([performance.now(), response.status, response.headers.get('retry-after'), response.headers.get('x-extra')]);
        try { await response.json(); log.push('unexpected success'); }
        catch (e) { log.push([performance.now(), e.name, e.message, e instanceof DOMException, e instanceof TypeError]); }
      }, e => log.push([performance.now(), 'fetch', e.name]));
    }
    globalThis[Symbol.for('intafaced.beta.rewind.belief')](() => ({
      route: '/desk', product: 'desk', mode: JSON.stringify(log), signedIn: true, account: { equity, cash: null, free: null },
    }));
  </script></html>`);
  const equity = '9007199254740993.000001';
  const log = [
    [10, 429, '7', null],
    [12, 200, null, null],
    [15, 'price'],
    [20, 'AbortError', '', true, false],
    [25, 'TypeError', '', false, true],
    [30, 'fetch', 'AbortError'],
  ];
  const snapshot = {
    route: '/desk',
    product: 'desk',
    mode: JSON.stringify(log),
    signedIn: true,
    account: { equity, cash: null, free: null },
  };
  const server = (rid) => ({ type: 'http_body', tMs: 5, rid, status: 200, body: { ignored: true } });
  const tape = {
    events: [
      { kind: 'http.start', tMs: 1, rid: 'one', path: '/api/v1/venue/status' },
      { kind: 'http.start', tMs: 2, rid: 'two', path: '/api/v1/venue/markets' },
      { kind: 'http.start', tMs: 3, rid: 'three', path: '/api/v1/venue/positions' },
      { kind: 'ws.open', tMs: 4, connId: 'ws-1', path: '/ws' },
      server('one'),
      server('three'),
      { kind: 'http.headers', tMs: 10, rid: 'one', status: 429, headers: { 'retry-after': '7', 'x-extra': 'ignored' } },
      { kind: 'http.headers', tMs: 12, rid: 'two', status: 200, headers: { 'retry-after': 'invalid' } },
      { kind: 'ws.in', tMs: 15, connId: 'ws-1', frame: { type: 'update', equity } },
      { kind: 'http.body', tMs: 20, rid: 'one', error: 'AbortError', errorMessage: '', body: { ignored: true } },
      { kind: 'http.body', tMs: 25, rid: 'two', error: { name: 'TypeError', message: '' } },
      { kind: 'http.error', tMs: 30, rid: 'three', error: 'AbortError' },
      { kind: 'belief', tMs: 35, snapshot },
    ],
    httpByRid: { one: server('one'), two: server('two'), three: server('three') },
  };
  const result = await replayTape({ tape, distDir, browser: sharedBrowser });
  assert.deepEqual(result.divergences, []);
  assert.deepEqual(JSON.parse(result.finalBelief.mode), log);
  assert.equal(result.finalBelief.account.equity, equity);
  assert.equal(result.verdict.reproduced, true);
  const engine = await loadFlightEngine({ preferFallback: true });
  const changed = { ...result.beliefs[0], account: { ...snapshot.account, equity: '9007199254740993.000002' } };
  assert.equal(engine.compareBeliefs([result.tape.events.at(-1)], [changed])[0].field, 'account.equity');
});

// Catches: losing a 304 validator and forcing the customer to fetch a new price instead of refreshing its clock.
test('the customer batch reader reuses the exact price with the new time on a cached answer', async () => {
  const js = (file) => stripTypeScriptTypes(fs.readFileSync(new URL(file, import.meta.url), 'utf8'));
  const distDir = writeDistApp(
    `<!doctype html><html data-money-mode="test">
    <script type="importmap">{"imports":{"@intafaced/contracts/guards":"/guards.js"}}</script>
    <script type="module">
      import { gatherer } from '/together.js';
      const gather = gatherer(url => fetch(url));
      const send = async (url, token) => (await gather(url, token)) ?? fetch(url); // as shared/api.ts does
      const read = () => Promise.all(['tickers', 'positions'].map(part => send('/api/v1/venue/' + part, 'fixture')));
      let mode = 'pending';
      globalThis[Symbol.for('intafaced.beta.rewind.belief')](() => ({ mode }));
      read().then(read).then(async ([price, positions]) => {
        mode = JSON.stringify([await price.json(), await positions.json()]);
      });
    </script></html>`,
    { 'together.js': js('../../apps/customer/src/shared/together.ts'), 'guards.js': js('../../packages/contracts/src/guards.ts') },
  );
  const store = new RewindStore({ dir: makeTempDir('rewind-cached-') });
  const sessionId = 'sess_cached';
  const actor = actorHash(store.getSalt(), 'fixture');
  const price = '42.0000000000000001';
  const asOf = '2026-12-25T07:08:09.012Z';
  const reportedAt = '2026-12-25T07:08:10.123Z';
  const etag = 'W/"' + randomBytes(8).toString('hex') + '"';
  const rawUrl = '/api/v1/together?ask=/api/v1/venue/tickers&ask=/api/v1/venue/positions';
  const events = [];
  for (const [i, answer] of [
    { status: 200, etag, body: { price, asOf: '2026-12-25T07:07:00Z', reportedAt: '2026-12-25T07:07:01Z' } },
    { status: 304, etag, asOf, reportedAt },
  ].entries()) {
    const rid = 'read-' + i;
    const rawBodyBuffer = Buffer.from(JSON.stringify({ answers: [answer, { status: 200, body: { positions: [] } }] }));
    const url = i ? rawUrl + '&inm=0:' + etag.replaceAll('"', '%22') : rawUrl.replaceAll('ask=/api/', 'ask=%2Fapi%2F');
    assert.ok(store.storeHttpBody({ actor, sessionId, rid, rawUrl: url, status: 200, rawBodyBuffer }).stored);
    events.push(
      { kind: 'http.start', rid, tMs: i * 10 + 1, path: '/api/v1/together' },
      { kind: 'http.headers', rid, tMs: i * 10 + 2, status: 200 },
      { kind: 'http.body', rid, tMs: i * 10 + 3, status: 200 },
    );
  }
  const { httpByRid } = store.loadSessionTape(sessionId);
  assert.ok(!JSON.stringify(httpByRid).includes(etag.slice(3, -1)));
  const result = await replayTape({ tape: { events, httpByRid }, distDir, browser: sharedBrowser });
  assert.deepEqual(result.divergences, []);
  assert.deepEqual(result.faults, []);
  assert.deepEqual(JSON.parse(result.finalBelief.mode), [{ price, asOf, reportedAt }, { positions: [] }]);
});

// Catches: a replayed page that groups its reads otherwise than the recorded one and so gets no answer, another market's
// chart, or an answer from after the moment (project-state#5648).
test('every question of a bundled read gets its own answer, however the replayed page groups them', async () => {
  const js = (file) => stripTypeScriptTypes(fs.readFileSync(new URL(file, import.meta.url), 'utf8'));
  const distDir = writeDistApp(
    `<!doctype html><html data-money-mode="test">
    <script type="importmap">{"imports":{"@intafaced/contracts/guards":"/guards.js"}}</script>
    <script type="module">
      import { gatherer } from '/together.js';
      const gather = gatherer(url => fetch(url));
      const send = async (url, token) => (await gather(url, token)) ?? fetch(url); // as shared/api.ts does
      const said = {};
      globalThis[Symbol.for('intafaced.beta.rewind.belief')](() => ({ mode: JSON.stringify(said) }));
      const read = async (name, part) => {
        const response = await send('/api/v1/venue/' + part, 'fixture');
        said[name] = [response.status, (await response.json()).value];
      };
      read('eth', 'candles?symbol=ETH-PERP&interval=1h&limit=2');
      read('btc', 'candles?symbol=BTC-PERP&interval=1h&limit=2');
      read('sol', 'candles?symbol=SOL-PERP&interval=1h&limit=2');
      read('closed', 'fee-tier');
      read('week', 'fills?since=2026-12-19T14:38:09.000Z');
      read('ever', 'fills?since=1970-01-01T00:00:00.000Z');
      read('private', 'deposits');
      fetch('/api/bank/trpc/spaces.list,ownMoves.list').then((r) => { said.bank = r.status; }, () => { said.bank = 'failed'; });
      fetch('/api/bank/trpc/payYourself.summary').then((r) => { said.away = r.status; });
      setTimeout(() => read('later', 'candles?symbol=ETH-PERP&interval=1h&limit=2'), 2000);
    </script></html>`,
    { 'together.js': js('../../apps/customer/src/shared/together.ts'), 'guards.js': js('../../packages/contracts/src/guards.ts') },
  );
  const store = new RewindStore({ dir: makeTempDir('rewind-questions-') });
  const sessionId = 'sess_questions';
  const actor = actorHash(store.getSalt(), 'fixture');
  const chart = (symbol) => `/api/v1/venue/candles?symbol=${symbol}&interval=1h&limit=2`;
  const ok = (value) => ({ status: 200, body: { value } });
  const groups = [
    [
      [chart('BTC-PERP'), ok('btc 1')],
      ['/api/v1/venue/deposits', ok('not kept')],
    ],
    [
      ['/api/v1/venue/fee-tier', { status: 503, body: { value: 'away' } }],
      [chart('ETH-PERP'), ok('eth 1')],
    ],
    [
      [chart('ETH-PERP'), ok('eth 2')],
      [chart('BTC-PERP'), ok('btc 2')],
    ],
    [
      ['/api/v1/venue/fills?since=1970-01-01T00:00:00.000Z', ok('ever')],
      ['/api/v1/venue/fills?since=2026-12-19T14:38:01.000Z', ok('week')],
    ],
  ];
  const events = [];
  for (const [i, group] of groups.entries()) {
    const rid = 'group-' + i;
    const tMs = [1, 2, 2001, 2][i];
    const rawUrl = '/api/v1/together?' + group.map(([url]) => 'ask=' + encodeURIComponent(url)).join('&');
    const rawBodyBuffer = Buffer.from(JSON.stringify({ answers: group.map(([, answer]) => answer) }));
    assert.ok(store.storeHttpBody({ actor, sessionId, rid, rawUrl, status: 200, rawBodyBuffer }).stored);
    events.push(
      { kind: 'http.start', rid, tMs, path: '/api/v1/together' },
      { kind: 'http.headers', rid, tMs: tMs + 40, status: 200 },
      { kind: 'http.body', rid, tMs: tMs + 40, status: 200 },
    );
  }
  // Private reads: the tape holds that they were answered, never with what.
  for (const [rid, names, status] of [
    ['bank-0', 'spaces.list', 200],
    ['bank-1', 'ownMoves.list,offers.list', 200],
    ['bank-2', 'payYourself.summary', 500],
  ]) {
    const rawUrl = '/api/bank/trpc/' + names;
    store.storeHttpBody({ actor, sessionId, rid, rawUrl, status, rawBodyBuffer: Buffer.from('[{"result":{"data":"not kept"}}]') });
    events.push(
      { kind: 'http.start', rid, tMs: 3, path: rawUrl },
      { kind: 'http.headers', rid, tMs: 44, status },
      { kind: 'http.body', rid, tMs: 44, status },
    );
  }
  events.push({ kind: 'ui.nav', tMs: 2100, route: '/desk' });
  const { httpByRid } = store.loadSessionTape(sessionId);
  const result = await replayTape({ tape: { events, httpByRid }, distDir, browser: sharedBrowser });
  const said = JSON.parse(result.finalBelief.mode);
  assert.deepEqual(said.eth, [200, 'eth 1']);
  assert.deepEqual(said.btc, [200, 'btc 1']);
  assert.deepEqual(said.later, [200, 'eth 2']);
  assert.deepEqual(said.closed, [503, 'away']);
  assert.deepEqual(said.week, [200, 'week'], 'a week ago moves with the clock');
  assert.deepEqual(said.ever, [200, 'ever']);
  assert.deepEqual(said.sol, [503, null], "never another market's answer");
  assert.equal(said.private, undefined, 'never a failure or a value the page did not see');
  assert.equal(said.bank, undefined, 'nor in a group of its own');
  assert.equal(said.away, 500, 'a failure the page did see is played again');
  assert.deepEqual(result.notKept, ['/api/bank/trpc/ownMoves.list', '/api/bank/trpc/spaces.list', '/api/v1/venue/deposits']);
  assert.match(formatReport(result), /no error was recorded here, so judge the picture/);
  assert.match(formatReport(result), /loading or missing in the picture: .*\/api\/v1\/venue\/deposits/);
  assert.ok(result.divergences.some((d) => d.kind === 'unmatched_request' && d.url.startsWith('/api/v1/venue/candles')));
});

// Catches: a report that lets "can't be read" pass for what the person saw, where the replay alone lacks the copied account (#19243).
test("the report names the parts that are not the person's screen when the copied account is not on the tape", async () => {
  const url = '/api/trade/trpc/accountCopy.get';
  const distDir = writeDistApp(`<!doctype html><html data-money-mode="test"><script type="module">
      let mode = 'loading';
      globalThis[Symbol.for('intafaced.beta.rewind.belief')](() => ({ mode }));
      // as shared/api.ts does: an answer that doesn't come is given up after fifteen seconds
      const stop = new AbortController();
      setTimeout(() => stop.abort(new Error('Request timed out')), 15000);
      fetch('${url}', { signal: stop.signal }).then((r) => r.json()).then(() => { mode = 'figures'; }, () => { mode = 'unread'; });
    </script></html>`);
  const none = { reading: null, stands: '7', traded: false, copy: null, refused: null };
  const replayed = async (name, data) => {
    const store = new RewindStore({ dir: makeTempDir(`rewind-${name}-`) });
    const sessionId = `sess_${name}`;
    const events = [
      { kind: 'http.start', rid: 'copy', tMs: 1, path: url },
      { kind: 'http.headers', rid: 'copy', tMs: 40, status: 200 },
      { kind: 'http.body', rid: 'copy', tMs: 40, status: 200 },
      // A question with its parameters, as every tape of the app has.
      { kind: 'http.start', rid: 'chart', tMs: 1, path: '/api/v1/venue/candles', query: { symbol: 'BTC-PERP' } },
      { kind: 'ui.nav', tMs: 16_000, route: '/money' },
    ];
    const rawBodyBuffer = Buffer.from(JSON.stringify({ result: { data } }));
    store.storeHttpBody({ actor: actorHash(store.getSalt(), 'fixture'), sessionId, rid: 'copy', rawUrl: url, status: 200, rawBodyBuffer });
    const { httpByRid } = store.loadSessionTape(sessionId);
    const result = await replayTape({ tape: { events, httpByRid }, distDir, browser: sharedBrowser });
    return { mode: result.finalBelief.mode, report: formatReport(result) };
  };
  // Both wait real seconds for an answer that doesn't come, so they wait together.
  const [copied, own] = await Promise.all([replayed('copied', { ...none, copy: { address: null } }), replayed('own', none)]);
  assert.equal(copied.mode, 'unread');
  assert.match(copied.report, /NOT THE PERSON'S SCREEN: the total, the account boxes, the chart of everything, What you own/);
  assert.equal(own.mode, 'figures');
  assert.doesNotMatch(own.report, /NOT THE PERSON'S SCREEN/);
});

// Catches: the Reconnecting screen instead of the moment, for a person with a second tab open: that tab asked who is signed in,
// so this one's tape lacks the question. And another market's candles on a page that asks its reads one by one (#19192).
test('a tape without the sign-in question replays as the person was, and a chart never gets another market', async () => {
  const distDir = writeDistApp(`<!doctype html><html data-money-mode="test"><script type="module">
      const said = {};
      globalThis[Symbol.for('intafaced.beta.rewind.belief')](() => ({ signedIn: said.who === 200, mode: JSON.stringify(said) }));
      const ask = () => fetch('/api/identity/trpc/auth.refresh', { method: 'POST', body: '{}' });
      const chart = async (symbol) => (await (await fetch('/api/v1/venue/chart-candles?symbol=' + symbol + '&interval=1h')).json()).value;
      said.who = (await ask()).status;
      said.eth = (await chart('ETH-PERP')) ?? 'none';
      said.btc = await chart('BTC-PERP');
      said.again = (await ask()).status;
    </script></html>`);
  const replay = async (signedIn) => {
    const events = [
      { kind: 'http.start', rid: 'btc', tMs: 5, path: '/api/v1/venue/chart-candles', query: { symbol: 'BTC-PERP', interval: '1h' } },
      { kind: 'http.headers', rid: 'btc', tMs: 40, status: 200 },
      { kind: 'http.body', rid: 'btc', tMs: 40, status: 200, body: { value: 'btc candles' } },
      { kind: 'belief', tMs: 60, snapshot: { route: '/desk', signedIn: false } },
      { kind: 'belief', tMs: 2000, snapshot: { route: '/desk', signedIn } },
    ];
    return replayTape({ tape: { events }, distDir, browser: sharedBrowser });
  };
  for (const [signedIn, status] of [
    [true, 200],
    [false, 401],
  ]) {
    const result = await replay(signedIn);
    assert.deepEqual(JSON.parse(result.finalBelief.mode), { who: status, eth: 'none', btc: 'btc candles', again: status });
    assert.equal(result.finalBelief.signedIn, signedIn);
    assert.ok(!result.divergences.some((d) => d.url === '/api/identity/trpc/auth.refresh'));
    assert.doesNotMatch(formatReport(result), /NOT THE MOMENT/);
    assert.match(formatReport({ ...result, beliefs: [] }), /NOT THE MOMENT/);
  }
});

// Catches: a replay whose press hits another market than the person's did, handed over as the moment (project-state#5648).
test('the starred markets come back, and a press that lands elsewhere is called out', async () => {
  const distDir = writeDistApp(`<!doctype html><html data-money-mode="test"><body><script type="module">
    const ask = (names, input) => fetch('/api/identity/trpc/' + names + '?input=' + encodeURIComponent(JSON.stringify(input)));
    const stars = { namespace: 'trade.watchlists' };
    const bundle = await ask('me,preferences.get', { 1: stars });
    const [, list] = bundle.ok ? await bundle.json() : [null, await (await ask('preferences.get', stars)).json()];
    const starred = list.result.data.value[0].sections[0].symbols;
    const rows = [...starred, 'ZEC-PERP'].map((symbol) => {
      const row = document.createElement('button');
      row.textContent = symbol;
      row.onclick = () => history.pushState(null, '', '/coin/' + symbol);
      return row;
    });
    document.body.append(...rows);
  </script></body></html>`);
  const replay = (value) => {
    const body = { stars: { namespace: 'trade.watchlists', version: 1, value } };
    const list = (symbols) => [{ sections: [{ symbols }] }];
    body.stars.value = list(value);
    const events = [
      { kind: 'http.start', seq: 1, rid: 'a', tMs: 1, method: 'GET', path: '/api/identity/trpc/me,preferences.get' },
      { kind: 'http.headers', seq: 2, rid: 'a', tMs: 2, status: 200, ok: true },
      { kind: 'http.body', seq: 3, rid: 'a', tMs: 2, status: 200, ok: true, body },
      { kind: 'ui.press', seq: 4, tMs: 50, target: { tag: 'button', cssPath: 'body > button:nth-of-type(1)' }, durationMs: 1, movedPx: 0 },
      { kind: 'ui.nav', seq: 5, tMs: 60, route: '/coin/SOL-PERP' },
    ];
    return replayTape({ tape: makeBaseTape(events, { initialRoute: '/home' }), distDir, browser: sharedBrowser });
  };
  const same = await replay(['SOL-PERP']);
  assert.deepEqual(same.divergences, []);
  assert.doesNotMatch(formatReport(same), /WRONG PAGE/);
  const other = await replay([]);
  const [told] = other.divergences.filter((d) => d.kind === 'other_page');
  assert.deepEqual([told.recorded, told.replayed], ['/coin/SOL-PERP', '/coin/ZEC-PERP']);
  assert.match(formatReport(other), /WRONG PAGE: .*now \/coin\/ZEC-PERP, recorded \/coin\/SOL-PERP.* not the moment/);
});

// Catches: a replay that shows an empty Search, or a page nobody opened, where somebody sent us a sentence (#21444).
test('a sentence they sent stands in Search again, and an Enter after words nobody kept is left out', async () => {
  const distDir = writeDistApp(`<!doctype html><html data-money-mode="test"><body><input id="find"><output></output><script>
    const out = document.querySelector('output');
    document.querySelector('#find').onkeydown = (e) => {
      if (e.key !== 'Enter') return;
      const words = e.target.value;
      if (!words) throw new Error('took the first suggestion');
      dispatchEvent(new CustomEvent('intafaced:felt', { detail: { words, answer: (ok) => {
        out.textContent = (ok ? 'Sent: ' : 'It did not reach us: ') + words;
        if (words !== 'weird: the stop jumped') throw new Error('other words');
        throw new Error('sent');
      } } }));
    };
  </script></body></html>`);
  const target = { tag: 'input', cssPath: '#find' };
  const words = 'weird: the stop jumped';
  const startedAtMs = 1_760_000_000_000;
  const input = (seq, length) => ({ kind: 'ui.input', seq, tMs: 100 + seq * 10, redacted: true, length, target });
  const tape = makeBaseTape(
    [input(1, 1), input(2, 7), input(3, words.length), { kind: 'ui.key', seq: 4, tMs: 200, key: 'Enter', target }],
    { startedAtMs },
  );
  const replay = (said) => replayTape({ tape, said, distDir, browser: sharedBrowser });
  const sent = await replay([{ time: startedAtMs + 260, words }]);
  assert.deepEqual(sent.divergences, []);
  assert.deepEqual(
    sent.faults.map((f) => /other words|sent/.exec(f.message)?.[0]),
    ['sent'],
  );
  const unknown = await replay([]);
  assert.deepEqual(unknown.faults, []);
  assert.deepEqual(
    unknown.divergences.map((d) => [d.kind, d.seq]),
    [['words_not_kept', 1]],
  );
  assert.match(formatReport(unknown), /WORDS LEFT OUT/);
  assert.doesNotMatch(formatReport(unknown), /A PRESS WAS LOST/);
});

test('each sentence takes only its own typing, and only its sender gets it back', () => {
  const at = { cssPath: '#find' };
  const input = (seq, tMs, length) => ({ kind: 'ui.input', seq, tMs, redacted: true, length, target: at });
  const enter = (seq, tMs) => ({ kind: 'ui.key', seq, tMs, key: 'Enter' });
  const events = [input(1, 100, 3), enter(2, 200), input(3, 5_000, 2), input(4, 5_100, 5), enter(5, 5_200), input(6, 5_900, 1)];
  assert.deepEqual(
    [...typedWords(events, [{ atMs: 5_300, words: 'weird' }])],
    [
      [3, 'we'],
      [4, 'weird'],
    ],
  );
  const dir = path.join(makeTempDir('rewind-said-'), 'rewind');
  fs.mkdirSync(dir);
  const salt = new RewindStore({ dir }).getSalt();
  const line = (viewer, words) => JSON.stringify({ time: 7, viewer, words });
  fs.writeFileSync(path.join(dir, '..', 'felt.log'), [line('one', 'weird: mine'), line('two', 'weird: theirs'), 'torn'].join('\n'));
  assert.deepEqual(saidDuring({ actor: actorHash(salt, 'one') }, dir), [{ time: 7, words: 'weird: mine' }]);
});

test('a press meets the page at rest, and a page that goes back by itself is not sent there twice', async () => {
  const distDir = writeDistApp(`<!doctype html><html data-money-mode="test"><body><style>
    #sheet { position: fixed; inset: 0; background: #222 } #x { position: absolute; top: 10px; right: 10px; width: 40px; height: 40px }
    </style><button id="under" style="position:fixed;top:10px;right:10px;width:40px;height:40px">under</button><script>
    history.replaceState(null, '', '/home');
    history.pushState(null, '', '/coin/BTC-PERP');
    document.querySelector('#under').onclick = () => { throw new Error('pressed what lay under it'); };
    const sheet = Object.assign(document.createElement('div'), { id: 'sheet', innerHTML: '<button id="x">x</button>' });
    const later = (ms) => sheet.animate([], { duration: ms }).finished;
    sheet.querySelector('#x').onclick = () => {
      if (coming.playState === 'running') throw new Error('pressed while it came in');
      later(150).then(() => history.back());
    };
    let went = 0;
    addEventListener('popstate', () => { sheet.remove(); if (++went > 1 || history.length > 3) throw new Error('sent twice'); });
    document.body.append(sheet);
    const coming = sheet.animate([{ opacity: 1 }, { opacity: 1 }], { duration: 1500 });
  </script></body></html>`);
  const events = [
    { kind: 'ui.nav', seq: 1, tMs: 5, route: '/home' },
    { kind: 'ui.nav', seq: 2, tMs: 8, route: '/coin/BTC-PERP' },
    { kind: 'ui.press', seq: 3, tMs: 9_000, target: { tag: 'button', cssPath: '#x', x: 1250, y: 30 }, durationMs: 1, movedPx: 0 },
    { kind: 'ui.nav', seq: 4, tMs: 9_050, route: '/home' },
  ];
  const result = await replayTape({ tape: makeBaseTape(events, { initialRoute: '/desk' }), distDir, browser: sharedBrowser });
  assert.deepEqual(result.faults, []);
  assert.deepEqual(result.divergences, []);
});

// Catches: a visit of an hour that no longer fits in memory, so that its moment can't be shown; and a moment that lost what
// was read only once, at the start (project-state#5648).
test('of a long visit only the bodies near the moment are loaded, and the last answer to everything older', () => {
  const t0 = Date.parse('2026-12-26T10:00:00Z');
  const store = new RewindStore({ dir: makeTempDir('rewind-long-'), now: () => t0 + 3_600_000 });
  const sessionId = 'sess_long';
  const actor = actorHash(store.getSalt(), 'fixture');
  const filler = 'x '.repeat(4000);
  const put = (rid, ts, asks) => {
    const rawUrl = '/api/v1/together?' + asks.map(([url]) => 'ask=' + encodeURIComponent(url)).join('&');
    const answers = asks.map(([, value]) => ({ status: 200, body: { value, filler } }));
    const { stored } = store.storeHttpBody({
      actor,
      sessionId,
      rid,
      rawUrl,
      status: 200,
      rawBodyBuffer: Buffer.from(JSON.stringify({ answers })),
      ts,
    });
    assert.ok(stored);
  };
  const [once, polled] = ['/api/v1/venue/status', '/api/v1/venue/tickers'];
  put('first', t0, [[once, 'once'], [polled, 0]]); // prettier-ignore
  for (let i = 1; i <= 50; i++) put('poll-' + i, t0 + i * 60_000, [[polled, i]]);
  const moment = { untilMs: t0 + 30 * 60_000 + 1000, bodiesForMs: 120_000 };
  const { httpByRid } = store.loadSessionTape(sessionId, moment);
  const loaded = Object.keys(httpByRid).filter((rid) => httpByRid[rid].body !== undefined);
  assert.deepEqual(loaded.sort(), ['first', 'poll-28', 'poll-29', 'poll-30']);
  assert.equal(Object.keys(httpByRid).length, 51, 'every event is still there');
  assert.equal(Object.values(store.loadSessionTape(sessionId).httpByRid).filter((one) => one.body).length, 51);
});

// Catches: a chart that stops at the price of a minute ago, because the page was sent only its last bar; and a bar put onto
// a chart it does not belong to (project-state#5648).
test('a chart that came back as its last bar stands on the chart before it, or not at all', () => {
  const rows = Array.from({ length: 32 }, (_, i) => ({ t: i, close: `${100 + i}` }));
  const end = (close) => ({ asOf: 'later', value: [{ t: 31, close }] });
  const tape = (answers) =>
    answers.flatMap(([asked, answer], i) => {
      const ask = encodeURIComponent('/api/v1/venue/candles?symbol=ETH-PERP&interval=1h&limit=32');
      const body = scrubTogetherResponse('/api/v1/together?ask=' + ask, { answers: [answer] }, { salt: randomBytes(32), sessionId: 's' });
      const rid = 'r' + i;
      return [
        { kind: 'http.start', rid, tMs: asked, method: 'GET', path: '/api/v1/together' },
        { kind: 'http.body', rid, tMs: asked + 5, status: 200, body },
      ];
    });
  const closes = (answers) => {
    const { bodies, questions } = buildAnswers(tape(answers));
    const [all] = Object.values(questions);
    return all.map(({ body }) => (body === undefined ? null : [bodies[body].value.length, bodies[body].value.at(-1).close]));
  };
  const full = { status: 200, body: { asOf: 'then', value: rows } };
  const bar = (close, rowCount = 32) => ({ status: 200, rowCount, candleEnd: end(close) });
  assert.deepEqual(closes([[0, full], [10, bar('7')], [20, bar('8')]]), [[32, '131'], [32, '7'], [32, '8']]); // prettier-ignore
  assert.deepEqual(closes([[0, full], [10, bar('7', 33)]]), [[32, '131'], null]); // prettier-ignore
  assert.deepEqual(closes([[0, bar('7')]]), [null]);
});

// Catches: a replayed desk without its markets, or with the prices of an hour ago, because the page was sent only the
// figures that moved; and moves put onto a list they don't follow on (#19383).
test('the figures that moved stand on the ones before them, and the page gets all of them whatever it holds', () => {
  const version = (turn) => `0b4bd9e4-6a5e-4a6c-9f0a-2f6f3b1f7c11.${turn}`;
  const read = (turn, since, value) => ({
    status: 200,
    body: { asOf: 't' + turn, version: version(turn), since: since === null ? null : version(since), rules: 'r', value },
  });
  const tape = (answers) =>
    answers.flatMap(([since, answer], i) => {
      const ask = '/api/v1/venue/market-figures' + (since === null ? '' : '?since=' + version(since));
      const url = '/api/v1/together?ask=' + encodeURIComponent(ask);
      const body = scrubTogetherResponse(url, { answers: [answer] }, { salt: randomBytes(32), sessionId: 's' });
      return [
        { kind: 'http.start', rid: 'r' + i, tMs: i * 10, method: 'GET', path: '/api/v1/together' },
        { kind: 'http.body', rid: 'r' + i, tMs: i * 10 + 5, status: 200, body },
      ];
    });
  const rowsOf = ({ count, fields }) =>
    Array.from({ length: count }, (_, i) =>
      Object.entries(fields)
        .flatMap(([way, { values, of }]) => {
          const at = of ? of[i] : values.length === 1 ? 0 : i;
          return at === null ? [] : [way + '=' + values[at]];
        })
        .join(' '),
    );
  const told = (answers) => {
    const { bodies, questions } = buildAnswers(tape(answers));
    assert.deepEqual(Object.keys(questions), ['/api/v1/venue/market-figures'], 'one question, whatever the page holds');
    return Object.values(questions)[0].map(({ body }) => {
      if (body === undefined) return null;
      assert.equal(bodies[body].since, null);
      return [bodies[body].version, ...rowsOf(bodies[body].value)];
    });
  };
  const all = read(0, null, {
    count: 3,
    fields: {
      symbol: { values: ['A', 'B', 'C'] },
      'mark.value': { values: ['1', '2'], of: [0, 1, 0] },
      rate: { values: ['5'], of: [null, 0, 0] },
    },
  });
  const first = read(1, 0, { 'mark.value': { skip: [0, 1], values: ['7', '9'] } });
  const second = read(2, 1, { rate: { skip: [2], values: ['6'] }, 'mark.value': { skip: [1], values: ['8'] } });
  assert.deepEqual(told([[null, all], [0, first], [1, second], [2, read(2, 2, {})]]), [
    [version(0), 'symbol=A mark.value=1', 'symbol=B mark.value=2 rate=5', 'symbol=C mark.value=1 rate=5'],
    [version(1), 'symbol=A mark.value=7', 'symbol=B mark.value=2 rate=5', 'symbol=C mark.value=9 rate=5'],
    [version(2), 'symbol=A mark.value=7', 'symbol=B mark.value=8 rate=5', 'symbol=C mark.value=9 rate=6'],
    [version(2), 'symbol=A mark.value=7', 'symbol=B mark.value=8 rate=5', 'symbol=C mark.value=9 rate=6'],
  ]); // prettier-ignore
  assert.deepEqual(
    told([
      [null, all],
      [1, second],
    ])[1],
    null,
  );
  assert.deepEqual(
    told([
      [null, all],
      [0, read(1, 0, { 'mark.value': { skip: [3], values: ['7'] } })],
    ])[1],
    null,
  );
  assert.deepEqual(told([[0, first]]), [null]);
});

// Catches: a projected partial notification failure going to the other caller if their requests swap order.
test('the customer notification batcher receives the projected per-procedure result and error', async () => {
  const js = (file) => stripTypeScriptTypes(fs.readFileSync(new URL(file, import.meta.url), 'utf8'));
  const distDir = writeDistApp(
    `<!doctype html><html data-money-mode="test">
    <script type="importmap">{"imports":{"@intafaced/contracts/guards":"/guards.js"}}</script>
    <script type="module">
      import { trpcBatcher } from '/batch.js';
      const send = trpcBatcher((url, _, signal) => fetch(url, { signal }));
      const ask = proc => send('/api/notify/trpc/' + proc, undefined, 'include', new AbortController().signal);
      let mode = 'pending';
      globalThis[Symbol.for('intafaced.beta.rewind.belief')](() => ({ mode }));
      Promise.all([ask('inbox.unreadCount'), ask('alerts.list')]).then(async ([unread, alerts]) => {
        mode = JSON.stringify([unread.status, (await unread.json()).result.data.count, alerts.status, (await alerts.json()).error.data.code]);
      });
    </script></html>`,
    { 'batch.js': js('../../apps/customer/src/shared/trpc-batch.ts'), 'guards.js': js('../../packages/contracts/src/guards.ts') },
  );
  const tape = {
    events: [
      { kind: 'http.start', rid: 'batch', tMs: 1, path: '/api/notify/trpc/alerts.list,inbox.unreadCount' },
      { kind: 'http.headers', rid: 'batch', tMs: 2, status: 207 },
      { kind: 'http.body', rid: 'batch', tMs: 3, status: 207 },
    ],
    httpByRid: {
      batch: { status: 207, body: [{ error: { data: { code: 'FORBIDDEN', httpStatus: 403 } } }, { result: { data: { count: 3 } } }] },
    },
  };
  const result = await replayTape({ tape, distDir, browser: sharedBrowser });
  assert.deepEqual(result.divergences, []);
  assert.deepEqual(result.faults, []);
  assert.deepEqual(JSON.parse(result.finalBelief.mode), [200, 3, 403, 'FORBIDDEN']);
});

// Catches: advancing to release before the pointer leaves, or dispatching a price change before the press that preceded it.
test('a hold moves out before the timer fires, receives a price and returns to its recorded release point', async () => {
  const distDir = writeDistApp(`<!doctype html><html data-money-mode="test">
    <button style="position:absolute;left:200px;top:100px;width:100px;height:60px" data-testid="hold">Hold</button>
    <script>
      const events = [];
      const button = document.querySelector('button');
      let timer;
      button.onpointerdown = e => {
        button.setPointerCapture(e.pointerId);
        events.push(['down', e.clientX, e.clientY, e.timeStamp]);
        timer = setTimeout(() => events.push('completed'), 650);
      };
      button.onpointermove = e => {
        if (!e.buttons) return;
        events.push(['move', e.clientX, e.clientY, e.timeStamp]);
        if (e.clientX < 186) clearTimeout(timer);
      };
      button.onpointerup = e => events.push(['up', e.clientX, e.clientY, e.timeStamp]);
      new WebSocket('/ws').onmessage = e => events.push(['price', JSON.parse(e.data).mark, performance.now()]);
      globalThis[Symbol.for('intafaced.beta.rewind.belief')](() => ({ mode: JSON.stringify(events) }));
    </script></html>`);
  const tape = {
    events: [
      { kind: 'ws.open', seq: 1, tMs: 5, connId: 'w', path: '/ws' },
      { kind: 'ws.in', seq: 2, tMs: 350, connId: 'w', data: { mark: '34.500' } },
      {
        kind: 'ui.hold',
        seq: 3,
        tMs: 800,
        target: { testId: 'hold', x: 210, y: 115 },
        downMs: 100,
        upMs: 800,
        peakDx: -40,
        peakDy: 25,
        peakAtMs: 200,
        endDx: 0,
        endDy: 0,
        cancelled: false,
      },
    ],
  };
  const result = await replayTape({ tape, distDir, browser: sharedBrowser });
  assert.deepEqual(result.divergences, []);
  assert.deepEqual(JSON.parse(result.finalBelief.mode), [
    ['down', 210, 115, 100],
    ['move', 170, 140, 200],
    ['price', '34.500', 350],
    ['move', 210, 115, 800],
    ['up', 210, 115, 800],
  ]);
});

// Catches: a working replay of hand-written events hiding a broken browser-to-CLI handoff.
test('a picture the browser refuses once is taken again; a lasting refusal or another error still fails (#19742)', async () => {
  const distDir = writeDistApp('<!doctype html><html data-money-mode="test"><body>ok</body></html>');
  const refusal = 'page.screenshot: Protocol error (Page.captureScreenshot): Unable to capture screenshot';
  // The real browser, except that its first pictures fail.
  const replayWith = async (message, failures) => {
    let takes = 0;
    const browser = {
      newContext: async (options) => {
        const context = await sharedBrowser.newContext(options);
        const newPage = context.newPage.bind(context);
        context.newPage = async () => {
          const page = await newPage();
          const screenshot = page.screenshot.bind(page);
          page.screenshot = async (shot) => {
            takes += 1;
            if (takes <= failures) throw new Error(message);
            return screenshot(shot);
          };
          return page;
        };
        return context;
      },
    };
    const run = replayTape({ tape: makeBaseTape([]), distDir, outDir: makeTempDir('rewind-refused-'), browser });
    const [outcome] = await Promise.allSettled([run]);
    return { ...outcome, takes };
  };

  const once = await replayWith(refusal, 1);
  assert.equal(once.status, 'fulfilled', String(once.reason));
  assert.ok(fs.statSync(once.value.screenshots.before).size > 100);
  assert.ok(fs.statSync(once.value.screenshots.end).size > 100);
  assert.equal(once.takes, 3, 'one refused take, then before.png and end.png');

  const lasting = await replayWith(refusal, Infinity);
  assert.match(String(lasting.reason), /Unable to capture screenshot/);
  assert.equal(lasting.takes, 3);

  const other = await replayWith('page.screenshot: Target crashed', Infinity);
  assert.match(String(other.reason), /Target crashed/);
  assert.equal(other.takes, 1);
});

test('a browser press and a price fault are found from the time alone in a cold offline CLI', async (t) => {
  const dir = makeTempDir('rewind-moment-cli-');
  const commit = 'abcd1234';
  const build = path.join(dir, 'builds', commit);
  fs.mkdirSync(build, { recursive: true });
  const html = `<!doctype html><html data-money-mode="test"><head></head><body>
    <button disabled data-testid="review">Review</button><output></output>
    <script>
      const button = document.querySelector('button');
      const output = document.querySelector('output');
      fetch('/api/v1/venue/tickers').then(r => r.json()).then(({ bid }) => {
        output.textContent = bid;
        button.disabled = false;
      });
      button.onclick = () => { throw new Error('stale quote ' + output.textContent); };
    </script></body></html>`;
  fs.writeFileSync(path.join(build, 'index.html'), html);
  const worker = createRewindWorker({ dir });
  const page = await sharedBrowser.newPage();
  t.after(async () => {
    await page.close();
    await worker.close();
  });
  const actor = actorHash(new RewindStore({ dir }).getSalt(), 'synthetic');
  const arrival = Promise.withResolvers();
  const bid = '42.0001';
  await page.route('**/*', async (route) => {
    const req = route.request();
    const rawUrl = new URL(req.url()).pathname;
    if (rawUrl === '/desk') return route.fulfill({ contentType: 'text/html', body: withRewindProbe(html, true) });
    if (rawUrl === REWIND_PROBE_PATH) return route.fulfill({ contentType: 'text/javascript', body: REWIND_PROBE_SCRIPT });
    if (rawUrl === '/api/v1/venue/tickers') {
      const rid = req.headers()['x-beta-rid'];
      const body = JSON.stringify({ bid });
      worker.storeHttpBody({ actor, sessionId: rid.split('.')[0], rid, rawUrl, status: 200, rawBodyBuffer: Buffer.from(body) });
      return route.fulfill({ contentType: 'application/json', body });
    }
    if (rawUrl === REWIND_INGEST_PATH) {
      const { header, events, sessionId } = req.postDataJSON();
      worker.appendEvents({ actor, sessionId, events, header: header && { ...header, servedCommit: commit } });
      if (events.some((ev) => ev.kind === 'fault')) arrival.resolve();
      return route.fulfill({ status: 204 });
    }
    return route.abort();
  });
  await page.goto('http://127.0.0.1/desk');
  const seen = page.waitForEvent('pageerror');
  await page.getByTestId('review').click();
  const fault = await seen;
  assert.equal(fault.message, 'stale quote ' + bid);
  const at = await page.evaluate(() => new Date().toISOString());
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  const timeout = setTimeout(() => arrival.reject(new Error('missing browser fault upload')), 8000);
  try {
    await arrival.promise;
  } finally {
    clearTimeout(timeout);
  }
  assert.ok((await worker.flush()).ok);
  const cli = path.join(import.meta.dirname, 'beta-rewind.mjs');
  const report = JSON.parse(
    execFileSync(process.execPath, [cli, '--dir', dir, '--at', at, '--json'], { encoding: 'utf8', timeout: 60_000 }),
  );
  assert.equal(report.servedCommit, commit);
  assert.equal(report.distDir, build);
  assert.equal(report.verdict.reproduced, true);
  assert.ok(report.faults.some((f) => f.message.includes(fault.message)));
  assert.deepEqual(report.divergences, []);
  assert.ok(fs.existsSync(report.screenshots.fault));
});

test('replayTape serves distDir offline through CDP route fulfillment without opening a loopback TCP server (#18754)', async () => {
  const distDir = writeDistApp(`<!doctype html>
<html data-money-mode="test">
<body>
  <div id="loaded">ok</div>
  <script src="/assets/check.js"></script>
</body>
</html>`);
  fs.mkdirSync(path.join(distDir, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(distDir, 'assets', 'check.js'), 'document.getElementById("loaded").textContent = "asset-ok";\n');

  const origCreateServer = http.createServer;
  let tcpServerCalls = 0;
  http.createServer = (...args) => {
    tcpServerCalls += 1;
    return origCreateServer(...args);
  };
  try {
    const res = await replayTape({
      tape: makeBaseTape([]),
      distDir,
      browser: sharedBrowser,
      captureScreenshots: false,
    });
    assert.equal(tcpServerCalls, 0, 'replayTape must fulfill same-origin files via CDP without opening a loopback TCP server');
    assert.equal(res.verdict.reproduced, true);
  } finally {
    http.createServer = origCreateServer;
  }
});
