/**
 * Generates the browser init script injected via `context.addInitScript` BEFORE any app script loads.
 *
 * Owns:
 *  - Deterministic virtual clock (`Date`, `Date.now`, `performance.now`, `setTimeout`, `setInterval`,
 *    `requestAnimationFrame`, and `AbortSignal.timeout`)
 *  - Single causal in-page queue for BOTH `window.fetch` AND `window.WebSocket`
 *  - Exact `http.headers` vs `http.body` vs `ws.in` micro-interleaving
 *  - Dynamic ID learning (`recordedId -> replayedId`) across HTTP & WS
 *  - `trpc-batch.ts` (`?batch=1`) array matching & `status: 304` handling
 *  - Synthetic auth/me/wallet projection rehydration (non-secret, ephemeral in-browser only)
 *  - Throwaway EVM trading key seeding & `agentAddress` / `signerAddress` rewriting
 *  - Live `Plug` belief hook (`Symbol.for('intafaced.beta.rewind.belief')`) and fault capture
 *
 * Exists ONLY inside offline replay browser contexts — never injected on the live beta.
 */

import { partsOf, withTimes } from './beta-rewind-answers.mjs';
import { ALLOWLISTED_QUERY_KEYS, questionOf } from './beta-rewind-scrub.mjs';

function serializeConfigForInitScript(config) {
  return JSON.stringify(config)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function buildSequencerInitScript(config) {
  const serialized = serializeConfigForInitScript(config);

  return `(() => {
  if (globalThis.__rewindSequencerInstalled) return;
  globalThis.__rewindSequencerInstalled = true;

  const CFG = ${serialized};
  const TAPE = CFG.tape;
  const BARRIER_TIMEOUT_MS = typeof CFG.barrierTimeoutMs === 'number' && CFG.barrierTimeoutMs > 0 ? CFG.barrierTimeoutMs : 1500;
  const STRICT_UNMATCHED = CFG.strict === true;
  const THROWAWAY = CFG.throwawayWallet || null;
  const SEED_TRADING_KEY = CFG.seedTradingKey === true;
  const ANSWERS = CFG.answers || null;

  // Save real browser primitives privately before installing virtual clock & network hooks.
  const RealDate = globalThis.Date;
  const realSetTimeout = globalThis.setTimeout.bind(globalThis);
  const realClearTimeout = globalThis.clearTimeout.bind(globalThis);
  const realFetch = typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null;
  const RealWebSocket = globalThis.WebSocket;
  const realConsoleError = typeof console !== 'undefined' && typeof console.error === 'function' ? console.error.bind(console) : () => {};

  const startedAtMs = typeof TAPE.startedAtMs === 'number' && Number.isFinite(TAPE.startedAtMs) ? TAPE.startedAtMs : RealDate.now();
  let virtualPerf = 0;
  let virtualNow = startedAtMs;
  let currentSeq = 0;

  // --- 1. Deterministic Virtual Clock + AbortSignal.timeout ---
  let nextTimerId = 1;
  const timers = new Map();

  function scheduleTimer(callback, delayMs, isInterval, isRaf, args) {
    const id = nextTimerId++;
    const rawDelay = Number(delayMs);
    const delay = Number.isFinite(rawDelay) && rawDelay > 0 ? rawDelay : 0;
    const interval = isInterval ? Math.max(1, delay) : 0;
    const duePerf = virtualPerf + (isRaf ? 16 : isInterval ? interval : delay);
    timers.set(id, { id, callback, args: args || [], duePerf, isInterval, interval, isRaf, active: true });
    return id;
  }

  function cancelTimer(id) {
    const entry = timers.get(id);
    if (entry) {
      entry.active = false;
      timers.delete(id);
    }
  }

  function nextDueTimer(targetPerf) {
    let best = null;
    for (const entry of timers.values()) {
      if (!entry.active) continue;
      if (entry.duePerf > targetPerf) continue;
      if (!best || entry.duePerf < best.duePerf || (entry.duePerf === best.duePerf && entry.id < best.id)) {
        best = entry;
      }
    }
    return best;
  }

  async function flushMicrotasks(rounds = 8) {
    for (let i = 0; i < rounds; i += 1) {
      await Promise.resolve();
    }
  }

  function VirtualDate(...args) {
    if (!(this instanceof VirtualDate)) {
      return new RealDate(virtualNow).toString();
    }
    if (args.length === 0) return new RealDate(virtualNow);
    return new RealDate(...args);
  }
  VirtualDate.prototype = RealDate.prototype;
  VirtualDate.now = () => virtualNow;
  VirtualDate.parse = RealDate.parse.bind(RealDate);
  VirtualDate.UTC = RealDate.UTC.bind(RealDate);
  Object.setPrototypeOf(VirtualDate, RealDate);
  try {
    globalThis.Date = VirtualDate;
  } catch {}

  try {
    Object.defineProperty(globalThis.performance, 'now', {
      value: () => virtualPerf,
      configurable: true,
      writable: true,
    });
  } catch {
    try {
      globalThis.performance.now = () => virtualPerf;
    } catch {}
  }

  // useHold compares event timestamps with performance.now(), including at release.
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) {
    globalThis.addEventListener(type, (event) => {
      Object.defineProperty(event, 'timeStamp', { value: virtualPerf, configurable: true });
    }, true);
  }

  globalThis.setTimeout = (fn, delay = 0, ...args) => {
    const cb = typeof fn === 'function' ? fn : () => {};
    return scheduleTimer(cb, delay, false, false, args);
  };
  globalThis.clearTimeout = (id) => cancelTimer(id);
  globalThis.setInterval = (fn, delay = 0, ...args) => {
    const cb = typeof fn === 'function' ? fn : () => {};
    return scheduleTimer(cb, delay, true, false, args);
  };
  globalThis.clearInterval = (id) => cancelTimer(id);
  globalThis.requestAnimationFrame = (cb) => scheduleTimer(cb, 16, false, true, []);
  globalThis.cancelAnimationFrame = (id) => cancelTimer(id);

  if (typeof globalThis.AbortSignal !== 'undefined' && typeof globalThis.AbortController !== 'undefined') {
    const virtualAbortTimeout = (ms) => {
      const controller = new AbortController();
      const delay = Math.max(0, Number(ms) || 0);
      scheduleTimer(
        () => {
          if (!controller.signal.aborted) {
            const err =
              typeof DOMException !== 'undefined'
                ? new DOMException('The operation timed out.', 'TimeoutError')
                : Object.assign(new Error('The operation timed out.'), { name: 'TimeoutError' });
            controller.abort(err);
          }
        },
        delay,
        false,
        false,
        [],
      );
      return controller.signal;
    };
    try {
      Object.defineProperty(globalThis.AbortSignal, 'timeout', {
        value: virtualAbortTimeout,
        configurable: true,
        writable: true,
      });
    } catch {
      try {
        globalThis.AbortSignal.timeout = virtualAbortTimeout;
      } catch {}
    }
  }

  // --- 2. Fault, Console, Divergence & Belief Capture ---
  const faults = [];
  const consoleErrors = [];
  const divergences = [];
  const beliefs = [];
  const externalBlocked = [];
  let beliefReader = null;

  const BELIEF_SYM = Symbol.for('intafaced.beta.rewind.belief');
  try {
    globalThis[BELIEF_SYM] = (reader) => {
      if (typeof reader === 'function') beliefReader = reader;
    };
  } catch {}

  function recordFault(faultKind, name, message, source = null, line = null, col = null) {
    faults.push({
      kind: 'fault',
      seq: currentSeq,
      tMs: virtualPerf,
      faultKind,
      name: String(name || 'Error'),
      message: String(message || ''),
      source: source ? String(source) : null,
      line: typeof line === 'number' ? line : null,
      col: typeof col === 'number' ? col : null,
    });
  }

  globalThis.__rewindReportBoundary = (name, message) => {
    recordFault('boundary', name || 'ErrorBoundary', message || 'Component boundary triggered');
  };

  globalThis.addEventListener('error', (event) => {
    const err = event && event.error;
    const name = (err && err.name) || 'Error';
    const message = (err && err.message) || (event && event.message) || 'Script error';
    recordFault('error', name, message, event && event.filename, event && event.lineno, event && event.colno);
  });

  globalThis.addEventListener('unhandledrejection', (event) => {
    const reason = event && event.reason;
    const name = (reason && typeof reason === 'object' && reason.name) || 'UnhandledRejection';
    const message = reason && reason.message !== undefined ? reason.message : String(reason);
    recordFault('rejection', name, message, null, null, null);
  });

  if (typeof console !== 'undefined') {
    console.error = (...args) => {
      const msg = args
        .map((a) => {
          if (a instanceof Error) return a.name + ': ' + a.message;
          if (typeof a === 'string') return a;
          try {
            return JSON.stringify(a);
          } catch {
            return String(a);
          }
        })
        .join(' ');
      consoleErrors.push({ seq: currentSeq, tMs: virtualPerf, message: msg });
      if (/The above error occurred in the|ErrorBoundary/i.test(msg)) {
        recordFault('boundary', 'ErrorBoundary', msg.slice(0, 300));
      }
      return realConsoleError(...args);
    };
  }

  // The beta's front marks a page that is recorded (beta-front.mjs), and the app draws one button more on it. Without the mark a press on it hits its neighbour.
  const marked = () => {
    if (globalThis.document?.documentElement?.dataset) globalThis.document.documentElement.dataset.felt = 'seen';
  };
  marked();
  globalThis.document?.addEventListener?.('readystatechange', marked);
  // The front takes a sentence there. Here nobody would, and the page would say that it didn't arrive.
  globalThis.addEventListener?.('intafaced:felt', (e) => e.detail?.answer?.(true));

  // --- 3. Initial Storage & Throwaway Trading Key Seeding ---
  try {
    if (globalThis.location && globalThis.location.origin && globalThis.location.origin !== 'null') {
      const initStore = TAPE.initialStorage || {};
      for (const [k, v] of Object.entries(initStore)) {
        if (typeof v === 'string') globalThis.localStorage.setItem(k, v);
      }
      if (THROWAWAY && SEED_TRADING_KEY && THROWAWAY.userId && THROWAWAY.address && THROWAWAY.privateKey) {
        const keptKey = 'intafaced.kept-trading-key:' + THROWAWAY.userId;
        const keptVal = JSON.stringify({
          address: THROWAWAY.address.toLowerCase(),
          privateKey: THROWAWAY.privateKey.toLowerCase(),
          session: THROWAWAY.sessionActionKey || 'session:replay:1',
        });
        globalThis.localStorage.setItem(keptKey, keptVal);
      }
    }
  } catch {}

  // --- 4. URL Normalization, Dynamic ID Learning & Payload Rewriting ---
  const SEMANTIC_QUERY_KEYS = new Set(['symbol', 'market', 'coin', 'interval', 'range', 'tab', 'room', 'side', 'view', 'every', 'depth', 'limit']);
  const DYNAMIC_ID_KEYS = new Set([
    'clientOrderId',
    'venueClientOrderId',
    'idempotencyKey',
    'actionKey',
    'prepareId',
    'requestId',
    'orderId',
    'venueOrderId',
    'clientId',
    'correlationId',
    'lane',
    'ticketId',
    'nonce',
  ]);
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const ORDER_KEY_RE = /^order:[^:]+:session:/;

  const idMap = new Map();

  function isPlainObj(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
  }

  function learnDynamicIds(recorded, actual, keyHint) {
    if (typeof recorded === 'string' && typeof actual === 'string') {
      if (recorded && actual && recorded !== actual && recorded !== '[REDACTED]') {
        if (
          (keyHint && DYNAMIC_ID_KEYS.has(keyHint)) ||
          (UUID_RE.test(recorded) && UUID_RE.test(actual)) ||
          (ORDER_KEY_RE.test(recorded) && ORDER_KEY_RE.test(actual))
        ) {
          idMap.set(recorded, actual);
        }
      }
      return;
    }
    if (Array.isArray(recorded) && Array.isArray(actual)) {
      const len = Math.min(recorded.length, actual.length);
      for (let i = 0; i < len; i += 1) learnDynamicIds(recorded[i], actual[i], keyHint);
      return;
    }
    if (isPlainObj(recorded) && isPlainObj(actual)) {
      for (const k of Object.keys(recorded)) {
        if (Object.hasOwn(actual, k)) {
          learnDynamicIds(recorded[k], actual[k], k);
        }
      }
    }
  }

  function substituteString(str) {
    if (idMap.has(str)) return idMap.get(str);
    let out = str;
    for (const [oldId, newId] of idMap.entries()) {
      if (oldId.length >= 6 && out.includes(oldId)) {
        out = out.split(oldId).join(newId);
      }
    }
    return out;
  }

  function rewritePayload(value, pathname, parentKey) {
    if (typeof value === 'string') {
      if (
        THROWAWAY &&
        THROWAWAY.address &&
        (parentKey === 'agentAddress' || parentKey === 'signerAddress') &&
        (pathname.includes('/venue/session') || pathname.includes('embeddedWallet.status') || pathname.includes('embeddedWallet.create') || pathname.includes('/venue/prepare') || pathname.includes('/venue/submit'))
      ) {
        return THROWAWAY.address.toLowerCase();
      }
      if (
        THROWAWAY &&
        THROWAWAY.sessionActionKey &&
        parentKey === 'actionKey' &&
        pathname.includes('/venue/session') &&
        (!value || value === '[REDACTED]')
      ) {
        return THROWAWAY.sessionActionKey;
      }
      // The address of the coin itself, blanked because it is called a token.
      if (THROWAWAY && THROWAWAY.address && parentKey === 'token' && value === '[REDACTED]' && pathname === '/api/v1/venue/status') {
        return THROWAWAY.address.toLowerCase();
      }
      return substituteString(value);
    }
    if (Array.isArray(value)) {
      return value.map((item) => rewritePayload(item, pathname, parentKey));
    }
    if (isPlainObj(value)) {
      const out = {};
      for (const [k, v] of Object.entries(value)) {
        out[k] = rewritePayload(v, pathname, k);
      }
      return out;
    }
    return value;
  }

  function toBase64Url(obj) {
    const json = JSON.stringify(obj);
    const bytes = new TextEncoder().encode(json);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
  }

  function buildSyntheticAuthEnvelope(proj) {
    if (!proj || proj.authenticated !== true || !proj.syntheticUserId) {
      return {
        statusOverride: 401,
        okOverride: false,
        body: {
          error: {
            message: 'Not signed in',
            code: -32001,
            data: { code: 'UNAUTHORIZED', httpStatus: 401 },
          },
        },
      };
    }
    const ttl = typeof proj.ttlSeconds === 'number' && proj.ttlSeconds > 0 ? proj.ttlSeconds : 900;
    const iat = Math.floor(virtualNow / 1000);
    const exp = iat + ttl;
    const headerSeg = toBase64Url({ alg: 'none', typ: 'JWT' });
    const payloadSeg = toBase64Url({
      sub: proj.syntheticUserId,
      tier: proj.tier || 'full',
      trd: proj.trd !== null && proj.trd !== undefined ? proj.trd : true,
      iat,
      exp,
    });
    const accessToken = headerSeg + '.' + payloadSeg + '.replay-offline-sig';
    return {
      body: {
        result: {
          data: {
            accessToken,
            expiresAt: new RealDate(virtualNow + ttl * 1000).toISOString(),
            userId: proj.syntheticUserId,
          },
        },
      },
    };
  }

  function buildSyntheticMeEnvelope(proj) {
    const uid = (proj && proj.syntheticUserId) || (THROWAWAY && THROWAWAY.userId) || '11111111-1111-4111-8111-111111111111';
    return {
      result: {
        data: {
          userId: uid,
          handle: (proj && proj.handle) || 'replay_user',
          ...(proj && typeof proj.emailVerified === 'boolean' ? { emailVerified: proj.emailVerified } : {}),
        },
      },
    };
  }

  function buildSyntheticWalletEnvelope(proj, isCreate) {
    const hasWallet = Boolean(proj && proj.hasWallet);
    const walletObj = hasWallet
      ? {
          address: (proj && proj.address) || (THROWAWAY && THROWAWAY.address) || '0x0000000000000000000000000000000000000001',
          providerWalletId: (proj && proj.walletId) || 'replay-wallet-1',
          provider: 'test',
          idempotencyKey: 'wallet:embedded:replay',
          createdAt: new RealDate(startedAtMs).toISOString(),
          test: true,
          holdsKey: false,
        }
      : null;
    if (isCreate) {
      return { result: { data: { wallet: walletObj, created: true } } };
    }
    return {
      result: {
        data: {
          provider: {
            id: 'test',
            displayName: 'TEST wallet',
            test: true,
            capabilities: { export: false, recovery: false },
            noPasskey: true,
          },
          wallet: walletObj,
          gasSponsor: { set: false, code: 'wallet.gas_sponsor_unset' },
        },
      },
    };
  }

  function parseTrpcBatchInfo(pathname, searchParams) {
    const m = /^\\/api\\/([a-z0-9-]+)\\/trpc\\/(.+)$/.exec(pathname);
    if (!m) return null;
    const isBatch = searchParams.get('batch') === '1' || m[2].includes(',');
    const procedures = m[2].split(',').filter(Boolean);
    return { module: m[1], procedures, isBatch };
  }

  function normalizeRequestDescriptor(method, rawUrl) {
    let parsed;
    try {
      parsed = new URL(rawUrl, globalThis.location ? globalThis.location.origin : 'http://127.0.0.1');
    } catch {
      return {
        method: String(method || 'GET').toUpperCase(),
        pathname: String(rawUrl || '/').split(/[?#]/)[0] || '/',
        semanticQuery: '',
        batchInfo: null,
        searchParams: new URLSearchParams(),
        sameOrigin: true,
      };
    }
    const sameOrigin = !globalThis.location || parsed.origin === globalThis.location.origin;
    const pathname = parsed.pathname || '/';
    const batchInfo = parseTrpcBatchInfo(pathname, parsed.searchParams);
    const parts = [];
    if (pathname === '/api/v1/together') {
      const asks = parsed.searchParams.getAll('ask').map((a) => a.split(/[?#]/)[0]);
      if (asks.length) parts.push('ask=' + asks.join(','));
    } else if (batchInfo && batchInfo.isBatch) {
      parts.push('batch=' + batchInfo.procedures.length);
    } else {
      for (const [k, v] of parsed.searchParams.entries()) {
        if (SEMANTIC_QUERY_KEYS.has(k)) parts.push(k + '=' + v);
      }
      parts.sort();
    }
    return {
      method: String(method || 'GET').toUpperCase(),
      pathname,
      semanticQuery: parts.join('&'),
      batchInfo,
      searchParams: parsed.searchParams,
      sameOrigin,
    };
  }

  function hydrateProjectedBody(pathname, body, ev, batchInfo, recordedBatch) {
    if (pathname === '/api/identity/trpc/auth.refresh' || pathname === '/api/identity/trpc/auth.outerLogin') {
      const proj = ev.authProjection || (isPlainObj(body) && typeof body.authenticated === 'boolean' ? body : null);
      if (proj) return buildSyntheticAuthEnvelope(proj);
    }
    if (pathname === '/api/identity/trpc/users.me' || pathname === '/api/identity/trpc/me') {
      if (isPlainObj(body) && 'syntheticUserId' in body && !('result' in body)) {
        return { body: buildSyntheticMeEnvelope(body) };
      }
    }
    if (pathname === '/api/protocol/trpc/embeddedWallet.status' || pathname === '/api/protocol/trpc/embeddedWallet.create') {
      const proj = ev.walletProjection || (isPlainObj(body) && typeof body.hasWallet === 'boolean' && !('result' in body) ? body : null);
      if (proj) return { body: buildSyntheticWalletEnvelope(proj, pathname.endsWith('.create')) };
    }
    if (pathname === '/api/v1/together' && isPlainObj(body) && Array.isArray(body.answers)) {
      const answers = body.answers.map((ans) => {
        if (!isPlainObj(ans)) return ans;
        if (ans.status === 304) {
          const { etag, asOf, reportedAt } = ans;
          return { status: 304, etag, asOf, reportedAt };
        }
        if (isPlainObj(ans.body) && typeof ans.body.authenticated === 'boolean') {
          const synth = buildSyntheticAuthEnvelope(ans.body);
          return { status: synth.statusOverride ?? ans.status ?? 200, body: synth.body };
        }
        if (isPlainObj(ans.body) && 'syntheticUserId' in ans.body && !('result' in ans.body)) {
          return { status: ans.status ?? 200, body: buildSyntheticMeEnvelope(ans.body) };
        }
        if (isPlainObj(ans.body) && typeof ans.body.hasWallet === 'boolean' && !('result' in ans.body)) {
          return { status: ans.status ?? 200, body: buildSyntheticWalletEnvelope(ans.body, false) };
        }
        return ans;
      });
      return { body: { ...body, answers } };
    }
    if (batchInfo && batchInfo.isBatch) {
      const expectedLen = batchInfo.procedures.length;
      if (Array.isArray(body) && body.length === expectedLen) {
        // The matcher also accepts reordered batches. Keep each projected error with its procedure,
        // consuming duplicates in their recorded order.
        const remaining = [...recordedBatch.procedures];
        return {
          body: batchInfo.procedures.map((proc) => {
            const index = remaining.indexOf(proc);
            remaining[index] = null;
            const item = body[index];
            if (isPlainObj(item) && 'syntheticUserId' in item && !('result' in item) && (proc === 'me' || proc === 'users.me')) {
              return buildSyntheticMeEnvelope(item);
            }
            return item;
          }),
        };
      }
      if (batchInfo.module === 'identity' && (body === undefined || ev.omitted)) {
        // Legacy identity tapes can contain only metadata. Never fabricate successful notification results.
        return {
          body: batchInfo.procedures.map((proc) => {
            if (proc === 'me' || proc === 'users.me') return buildSyntheticMeEnvelope(null);
            return { result: { data: {} } };
          }),
        };
      }
    }
    return { body };
  }

  // --- 5. Pre-Index Planned HTTP Starts & WS Opens ---
  const plannedStarts = [];
  const plannedStartsByRid = new Map();
  const tapeHttpPathSet = new Set();
  const warmSeedRids = new Set();

  if (TAPE.warmStart) {
    const bodyAtZero = new Set();
    for (const ev of TAPE.events) {
      if (ev.kind === 'http.body' && ev.tMs === 0) bodyAtZero.add(ev.rid);
    }
    for (const ev of TAPE.events) {
      if (ev.kind === 'http.start' && ev.tMs === 0 && bodyAtZero.has(ev.rid)) warmSeedRids.add(ev.rid);
    }
  }

  for (const ev of TAPE.events) {
    if (ev.kind === 'http.start') {
      const desc = normalizeRequestDescriptor(ev.method, ev.path);
      tapeHttpPathSet.add(desc.pathname);
      if (ANSWERS && ANSWERS.rids[ev.rid]) continue;
      const item = {
        seq: ev.seq,
        tMs: ev.tMs,
        rid: ev.rid,
        method: desc.method,
        pathname: desc.pathname,
        semanticQuery: desc.semanticQuery,
        batchInfo: desc.batchInfo,
        rawPath: ev.path,
        query: ev.query || null,
        reqBody: ev.reqBody,
        matched: false,
        isWarmSeed: warmSeedRids.has(ev.rid),
      };
      plannedStarts.push(item);
      plannedStartsByRid.set(ev.rid, item);
    }
  }

  const plannedWsOpens = [];
  const plannedWsByConn = new Map();
  const plannedWsOutsByConn = new Map();
  for (const ev of TAPE.events) {
    if (ev.kind === 'ws.open') {
      const pathname = String(ev.path || '/ws').split(/[?#]/)[0] || '/ws';
      const item = { seq: ev.seq, tMs: ev.tMs, connId: ev.connId, pathname, rawPath: ev.path, matched: false };
      plannedWsOpens.push(item);
      plannedWsByConn.set(ev.connId, item);
    } else if (ev.kind === 'ws.out') {
      let arr = plannedWsOutsByConn.get(ev.connId);
      if (!arr) {
        arr = [];
        plannedWsOutsByConn.set(ev.connId, arr);
      }
      arr.push({ seq: ev.seq, data: ev.data, matched: false });
    }
  }

  function createDeferred() {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => {
      resolve = res;
      reject = rej;
    });
    // Prevent spurious unhandledrejection warnings if a response body is never consumed by the page.
    promise.catch(() => {});
    return { promise, resolve, reject, settled: false };
  }

  function statusTextFor(status) {
    const map = { 200: 'OK', 201: 'Created', 204: 'No Content', 207: 'Multi-Status', 304: 'Not Modified', 400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 409: 'Conflict', 429: 'Too Many Requests', 500: 'Internal Server Error', 503: 'Service Unavailable' };
    return map[status] || '';
  }

  function buildFakeResponse(url, statusState, contentType, bodyDeferred, signal) {
    const headers = new Headers();
    if (contentType) headers.set('content-type', contentType);
    else if (statusState.status !== 204 && statusState.status !== 304) headers.set('content-type', 'application/json');

    let consumed = false;

    function awaitBodyText() {
      if (signal && signal.aborted) {
        return Promise.reject(signal.reason || new DOMException('Aborted', 'AbortError'));
      }
      return bodyDeferred.promise.then((payload) => {
        if (signal && signal.aborted) {
          throw signal.reason || new DOMException('Aborted', 'AbortError');
        }
        if (statusState.status === 204 || statusState.status === 205 || statusState.status === 304) return '';
        if (payload.body === undefined || payload.body === null) return '';
        return typeof payload.body === 'string' ? payload.body : JSON.stringify(payload.body);
      });
    }

    function makeInstance() {
      let localUsed = false;
      const resp = {
        url,
        get status() {
          return statusState.status;
        },
        get ok() {
          return statusState.ok;
        },
        get statusText() {
          return statusTextFor(statusState.status);
        },
        type: 'basic',
        redirected: false,
        headers,
        body: null,
        get bodyUsed() {
          return localUsed || consumed;
        },
        clone() {
          return makeInstance();
        },
        async text() {
          localUsed = true;
          consumed = true;
          return awaitBodyText();
        },
        async json() {
          const t = await resp.text();
          return JSON.parse(t);
        },
        async arrayBuffer() {
          const t = await resp.text();
          return new TextEncoder().encode(t).buffer;
        },
        async blob() {
          const t = await resp.text();
          return new Blob([t], { type: headers.get('content-type') || 'application/json' });
        },
      };
      return resp;
    }

    return makeInstance();
  }

  // --- 6. Fetch Interception & Causal Barriers ---
  const activeFetches = new Map();
  const releasedHeadersEarly = new Map();
  const releasedBodiesEarly = new Map();
  const releasedErrorsEarly = new Map();
  const fetchWaiters = new Map();

  function wakeFetchWaiter(rid) {
    const list = fetchWaiters.get(rid);
    if (list && list.length > 0) {
      fetchWaiters.delete(rid);
      for (const fn of list) fn();
    }
  }

  function waitForFetch(rid, timeoutMs) {
    if (activeFetches.has(rid)) return Promise.resolve(true);
    return new Promise((resolve) => {
      let done = false;
      const finish = (ok) => {
        if (done) return;
        done = true;
        realClearTimeout(timer);
        const list = fetchWaiters.get(rid);
        if (list) {
          const idx = list.indexOf(onReady);
          if (idx >= 0) list.splice(idx, 1);
          if (list.length === 0) fetchWaiters.delete(rid);
        }
        resolve(ok);
      };
      const onReady = () => finish(true);
      let list = fetchWaiters.get(rid);
      if (!list) {
        list = [];
        fetchWaiters.set(rid, list);
      }
      list.push(onReady);
      const timer = realSetTimeout(() => finish(activeFetches.has(rid)), timeoutMs);
    });
  }

  function shouldInterceptSameOrigin(desc) {
    if (desc.pathname.startsWith('/api/') || desc.pathname.startsWith('/__beta/')) return true;
    if (tapeHttpPathSet.has(desc.pathname)) return true;
    return false;
  }

  // A tape from before the parameters were kept says nothing about them.
  function sameSubject(asked, now) {
    if (!asked || Object.keys(asked).length === 0) return true;
    return ['symbol', 'market', 'coin', 'interval', 'every', 'range', 'side'].every((key) => (asked[key] ?? null) === now.get(key));
  }

  function matchPlannedStart(desc) {
    // 1. Exact match on (method, pathname, semanticQuery)
    for (const item of plannedStarts) {
      if (!item.matched && item.method === desc.method && item.pathname === desc.pathname && item.semanticQuery === desc.semanticQuery) {
        return item;
      }
    }
    // 2. Fallback match on (method, pathname), never with another market's or another chart's answer
    for (const item of plannedStarts) {
      if (!item.matched && item.method === desc.method && item.pathname === desc.pathname && sameSubject(item.query, desc.searchParams)) {
        return item;
      }
    }
    // 3. Fallback for trpc-batch where tape recorded same module + same procedure set in any order
    if (desc.batchInfo && desc.batchInfo.isBatch) {
      const wantSorted = [...desc.batchInfo.procedures].sort().join(',');
      for (const item of plannedStarts) {
        if (
          !item.matched &&
          item.method === desc.method &&
          item.batchInfo &&
          item.batchInfo.module === desc.batchInfo.module &&
          [...item.batchInfo.procedures].sort().join(',') === wantSorted
        ) {
          return item;
        }
      }
    }
    return null;
  }

  function releaseHeadersOnEntry(entry, ev) {
    if (entry.headersReleased) return;
    entry.headersReleased = true;
    if (entry.signal && entry.signal.aborted) {
      if (!entry.headersDeferred.settled) {
        entry.headersDeferred.settled = true;
        entry.headersDeferred.reject(entry.signal.reason || new DOMException('Aborted', 'AbortError'));
      }
      return;
    }
    const status = typeof ev.status === 'number' ? ev.status : 200;
    const ok = typeof ev.ok === 'boolean' ? ev.ok : status >= 200 && status < 400;
    entry.statusState = { status, ok };
    const response = buildFakeResponse(entry.url, entry.statusState, ev.contentType || null, entry.bodyDeferred, entry.signal);
    const retryAfter = ev.headers?.['retry-after'];
    if ((typeof retryAfter === 'string' || typeof retryAfter === 'number') && /^[0-9]+$/.test(retryAfter)) {
      response.headers.set('retry-after', String(retryAfter));
    }
    entry.response = response;
    if (!entry.headersDeferred.settled) {
      entry.headersDeferred.settled = true;
      entry.headersDeferred.resolve(response);
    }
  }

  function recordedReadError(ev) {
    const name = typeof ev.error === 'string' ? ev.error : ev.error.name;
    const message = ev.errorMessage ?? ev.error.message ?? '';
    const types = { Error, TypeError, SyntaxError, RangeError, ReferenceError, URIError, EvalError };
    if (Object.hasOwn(types, name)) return new types[name](message);
    return new DOMException(message, name || 'Error');
  }

  function releaseBodyOnEntry(entry, ev) {
    // A rejected read still has a Response. Only the body promise rejects, at this marker.
    if (ev.error) {
      if (!entry.headersReleased) releaseHeadersOnEntry(entry, ev);
      if (!entry.bodyDeferred.settled) {
        entry.bodyReleased = true;
        entry.bodyDeferred.settled = true;
        entry.bodyDeferred.reject(recordedReadError(ev));
      }
      return;
    }
    const hydrated = hydrateProjectedBody(entry.desc.pathname, ev.body, ev, entry.desc.batchInfo, entry.recordedBatch);
    const finalStatus = hydrated.statusOverride !== undefined ? hydrated.statusOverride : typeof ev.status === 'number' ? ev.status : 200;
    const finalOk = hydrated.okOverride !== undefined ? hydrated.okOverride : typeof ev.ok === 'boolean' ? ev.ok : finalStatus >= 200 && finalStatus < 400;
    const transformedBody = hydrated.body !== undefined ? rewritePayload(hydrated.body, entry.desc.pathname, null) : undefined;

    if (!entry.headersReleased) {
      releaseHeadersOnEntry(entry, { status: finalStatus, ok: finalOk, contentType: 'application/json' });
    } else if (entry.statusState && hydrated.statusOverride !== undefined) {
      entry.statusState.status = finalStatus;
      entry.statusState.ok = finalOk;
    }
    if (entry.bodyReleased) return;
    entry.bodyReleased = true;
    if (entry.signal && entry.signal.aborted) {
      if (!entry.bodyDeferred.settled) {
        entry.bodyDeferred.settled = true;
        entry.bodyDeferred.reject(entry.signal.reason || new DOMException('Aborted', 'AbortError'));
      }
      return;
    }
    if (!entry.bodyDeferred.settled) {
      entry.bodyDeferred.settled = true;
      entry.bodyDeferred.resolve({ status: finalStatus, ok: finalOk, body: transformedBody, omitted: ev.omitted || null });
    }
  }

  function releaseErrorOnEntry(entry, ev) {
    const err = typeof ev.error === 'string' && /^[a-zA-Z]*Error$/.test(ev.error)
      ? recordedReadError(ev)
      : new TypeError(ev.error || 'Failed to fetch');
    if (!entry.headersDeferred.settled) {
      entry.headersDeferred.settled = true;
      entry.headersDeferred.reject(err);
    }
    if (!entry.bodyDeferred.settled) {
      entry.bodyDeferred.settled = true;
      entry.bodyDeferred.reject(err);
    }
  }

  function parseRequestBody(rawBody) {
    if (typeof rawBody === 'string') {
      try {
        return JSON.parse(rawBody);
      } catch {
        return rawBody;
      }
    }
    return undefined;
  }

  function extractIdempotencyHeader(init, input) {
    try {
      const h = new Headers((init && init.headers) || (input && typeof input === 'object' && input.headers) || undefined);
      return h.get('idempotency-key') || h.get('x-idempotency-key') || h.get('x-request-id') || null;
    } catch {
      return null;
    }
  }

  // --- 6b. Answers by question (beta-rewind-answers.mjs) ---
  const questionOf = ${questionOf};
  const withTimes = ${withTimes};
  const partsOf = ${partsOf};
  const unkept = new Set(ANSWERS ? ANSWERS.unkept : []);
  const notKept = new Set();
  const given = new Set();

  function answerFor(rawUrl) {
    const question = questionOf(rawUrl, ${JSON.stringify([...ALLOWLISTED_QUERY_KEYS])});
    let all = ANSWERS.questions[question];
    if (!all && question.startsWith('/api/identity/')) return null;
    if (!all) {
      // The tape can lack a question's input, and "since a week ago" moves with the clock. Everything else has to be the
      // same: never another market's answer. Of several, the one whose time lies nearest.
      const bare = (name) => name.split(' input=')[0].replace(/ since=\\S+/, '');
      const since = (name) => Date.parse((/ since=(\\S+)/.exec(name) || [])[1]) || 0;
      const apart = (name) => Math.abs(since(name) - since(question));
      const names = Object.keys(ANSWERS.questions).filter((name) => bare(name) === bare(question));
      const least = Math.min(...names.map(apart));
      all = names.filter((name) => apart(name) === least).flatMap((name) => ANSWERS.questions[name]);
    }
    const far = (answer) => Math.abs(answer.askedMs - virtualPerf);
    const nearest = all.reduce((best, answer) => (best && far(best) <= far(answer) ? best : answer), null);
    // Asked again right away, a page got the next answer, not the same one twice.
    const next = given.has(nearest) ? all[all.indexOf(nearest) + 1] : undefined;
    const answer = next && next.askedMs - virtualPerf < 1000 ? next : nearest;
    given.add(answer);
    return answer;
  }

  /** It was answered, and the tape may not hold with what. Left open, so that the page doesn't claim a failure. */
  function leftOpen(desc, signal) {
    for (const part of partsOf(desc.pathname)) notKept.add(part);
    return new Promise((_, reject) => {
      if (signal) signal.addEventListener('abort', () => reject(signal.reason || new DOMException('Aborted', 'AbortError')), { once: true });
    });
  }

  function giveAnswer(rawUrl, desc, answer, signal) {
    if (answer.body === undefined && answer.status === 200 && !answer.error) return leftOpen(desc, signal);
    return new Promise((resolve, reject) => {
      if (signal) signal.addEventListener('abort', () => reject(signal.reason || new DOMException('Aborted', 'AbortError')), { once: true });
      const come = () => {
        if (answer.error) return reject(recordedReadError(answer));
        const body = answer.body === undefined ? { error: 'not_kept' } : withTimes(desc.pathname, ANSWERS.bodies[answer.body], answer.asOf, answer.reportedAt);
        const bodyDeferred = createDeferred();
        bodyDeferred.settled = true;
        bodyDeferred.resolve({ body: rewritePayload(body, desc.pathname, null) });
        const ok = answer.status >= 200 && answer.status < 300;
        resolve(buildFakeResponse(rawUrl, { status: answer.status, ok }, 'application/json', bodyDeferred, signal));
      };
      if (answer.cameMs > virtualPerf) scheduleTimer(come, answer.cameMs - virtualPerf, false, false, []);
      else come();
    });
  }

  // One tab asks who is signed in and tells the others, so the tape of another tab can lack that question. The replayed
  // page is alone and always asks: it gets what this tape knew at that time, or a moment later.
  const signIns = TAPE.events.flatMap((ev) => {
    if (ev.kind === 'http.body' && ev.authProjection) return [{ tMs: ev.tMs, proj: ev.authProjection }];
    const signedIn = ev.kind === 'belief' ? ev.signedIn : undefined;
    return typeof signedIn === 'boolean' ? [{ tMs: ev.tMs, proj: { authenticated: signedIn, syntheticUserId: buildSyntheticMeEnvelope(null).result.data.userId } }] : [];
  });
  function signInAt(tMs) {
    const soon = signIns.filter((one) => one.tMs > tMs && one.tMs <= tMs + 10000);
    const before = signIns.filter((one) => one.tMs <= tMs);
    const found = soon.find((one) => one.proj.authenticated) || before[before.length - 1] || signIns[0];
    return found ? found.proj : null;
  }

  globalThis.fetch = function rewindFetch(input, init) {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input && typeof input.url === 'string' ? input.url : String(input);
    const method = (init && init.method) || (input && typeof input === 'object' && input.method) || 'GET';
    const desc = normalizeRequestDescriptor(method, rawUrl);

    // Non-same-origin requests go straight to Chromium so Playwright's strict offline route barrier blocks them cleanly.
    if (!desc.sameOrigin) {
      return realFetch ? realFetch(input, init) : Promise.reject(new TypeError('Offline replay blocked external request'));
    }

    // Static assets (JS/CSS/images) served by our local offline static server pass through.
    if (!shouldInterceptSameOrigin(desc)) {
      return realFetch ? realFetch(input, init) : Promise.reject(new TypeError('Static fetch unavailable'));
    }

    const signal = (init && init.signal) || (input && typeof input === 'object' && input.signal) || null;
    if (signal && signal.aborted) {
      return Promise.reject(signal.reason || new DOMException('Aborted', 'AbortError'));
    }

    if (ANSWERS && desc.method === 'GET') {
      const bundled = desc.pathname === '/api/v1/together' || (desc.pathname.startsWith('/api/identity/') && partsOf(desc.pathname).length > 1);
      if (bundled) return giveAnswer(rawUrl, desc, { cameMs: 0, status: 404 }, signal);
      const answer = answerFor(rawUrl);
      if (answer) return giveAnswer(rawUrl, desc, answer, signal);
    }

    const matched = matchPlannedStart(desc);
    if (!matched && desc.method === 'GET' && partsOf(desc.pathname).every((part) => unkept.has(part))) return leftOpen(desc, signal);
    if (!matched && desc.pathname === '/api/identity/trpc/auth.refresh') {
      const known = signInAt(virtualPerf);
      if (known) {
        const envelope = buildSyntheticAuthEnvelope(known);
        const status = envelope.statusOverride || 200;
        const bodyDeferred = createDeferred();
        bodyDeferred.settled = true;
        bodyDeferred.resolve({ status, ok: status === 200, body: envelope.body });
        return Promise.resolve(buildFakeResponse(rawUrl, { status, ok: status === 200 }, 'application/json', bodyDeferred, signal));
      }
    }
    if (!matched) {
      divergences.push({
        kind: 'unmatched_request',
        seq: currentSeq,
        tMs: virtualPerf,
        method: desc.method,
        url: desc.pathname,
      });
      if (STRICT_UNMATCHED) {
        return Promise.reject(new Error('rewind_unmatched_request: ' + desc.method + ' ' + desc.pathname));
      }
      const bodyDeferred = createDeferred();
      bodyDeferred.settled = true;
      bodyDeferred.resolve({
        status: 503,
        ok: false,
        body: { error: 'rewind_unmatched_request', method: desc.method, path: desc.pathname },
      });
      return Promise.resolve(
        buildFakeResponse(rawUrl, { status: 503, ok: false }, 'application/json', bodyDeferred, signal),
      );
    }

    matched.matched = true;

    // Learn dynamic IDs from outbound JSON request body, query params, and idempotency headers.
    const actualReqBody = parseRequestBody(init && init.body);
    if (matched.reqBody !== undefined && actualReqBody !== undefined) {
      learnDynamicIds(matched.reqBody, actualReqBody, null);
    }
    const headerIdem = extractIdempotencyHeader(init, input);
    if (headerIdem && isPlainObj(matched.reqBody)) {
      const recKey = matched.reqBody.idempotencyKey || matched.reqBody.actionKey || matched.reqBody.clientOrderId;
      if (typeof recKey === 'string' && recKey !== headerIdem) learnDynamicIds(recKey, headerIdem, 'idempotencyKey');
    }
    if (matched.query) {
      const actualQueryObj = {};
      for (const [k, v] of desc.searchParams.entries()) actualQueryObj[k] = v;
      learnDynamicIds(matched.query, actualQueryObj, null);
    }

    const entry = {
      rid: matched.rid,
      recordedBatch: matched.batchInfo,
      url: rawUrl,
      desc,
      signal,
      headersDeferred: createDeferred(),
      bodyDeferred: createDeferred(),
      headersReleased: false,
      bodyReleased: false,
      response: null,
    };

    if (signal) {
      const onAbort = () => {
        const reason = signal.reason || new DOMException('Aborted', 'AbortError');
        if (!entry.headersDeferred.settled) {
          entry.headersDeferred.settled = true;
          entry.headersDeferred.reject(reason);
        }
        if (!entry.bodyDeferred.settled) {
          entry.bodyDeferred.settled = true;
          entry.bodyDeferred.reject(reason);
        }
      };
      signal.addEventListener('abort', onAbort, { once: true });
    }

    activeFetches.set(matched.rid, entry);

    // If headers/body/error were already stepped (e.g. warm-start seed at tMs = 0), release immediately.
    if (releasedErrorsEarly.has(matched.rid)) {
      releaseErrorOnEntry(entry, releasedErrorsEarly.get(matched.rid));
      releasedErrorsEarly.delete(matched.rid);
    } else {
      if (releasedHeadersEarly.has(matched.rid)) {
        releaseHeadersOnEntry(entry, releasedHeadersEarly.get(matched.rid));
        releasedHeadersEarly.delete(matched.rid);
      }
      if (releasedBodiesEarly.has(matched.rid)) {
        releaseBodyOnEntry(entry, releasedBodiesEarly.get(matched.rid));
        releasedBodiesEarly.delete(matched.rid);
      }
    }

    wakeFetchWaiter(matched.rid);
    return entry.headersDeferred.promise;
  };

  // --- 7. WebSocket Interception & Causal Barriers ---
  const activeSockets = new Map();
  const wsWaiters = new Map();

  function wakeWsWaiter(connId) {
    const list = wsWaiters.get(connId);
    if (list && list.length > 0) {
      wsWaiters.delete(connId);
      for (const fn of list) fn();
    }
  }

  function waitForWs(connId, timeoutMs) {
    if (activeSockets.has(connId)) return Promise.resolve(true);
    return new Promise((resolve) => {
      let done = false;
      const finish = (ok) => {
        if (done) return;
        done = true;
        realClearTimeout(timer);
        const list = wsWaiters.get(connId);
        if (list) {
          const idx = list.indexOf(onReady);
          if (idx >= 0) list.splice(idx, 1);
          if (list.length === 0) wsWaiters.delete(connId);
        }
        resolve(ok);
      };
      const onReady = () => finish(true);
      let list = wsWaiters.get(connId);
      if (!list) {
        list = [];
        wsWaiters.set(connId, list);
      }
      list.push(onReady);
      const timer = realSetTimeout(() => finish(activeSockets.has(connId)), timeoutMs);
    });
  }

  function matchPlannedWsOpen(pathname) {
    for (const item of plannedWsOpens) {
      if (!item.matched && item.pathname === pathname) return item;
    }
    for (const item of plannedWsOpens) {
      if (!item.matched) return item;
    }
    return null;
  }

  class RewindWebSocket extends EventTarget {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;

    constructor(url, protocols) {
      super();
      this.CONNECTING = 0;
      this.OPEN = 1;
      this.CLOSING = 2;
      this.CLOSED = 3;
      this.url = String(url);
      this.protocol = Array.isArray(protocols) ? protocols[0] || '' : typeof protocols === 'string' ? protocols : '';
      this.extensions = '';
      this.bufferedAmount = 0;
      this.binaryType = 'blob';
      this.readyState = 0;
      this.onopen = null;
      this.onmessage = null;
      this.onerror = null;
      this.onclose = null;
      this._connId = null;

      let parsed;
      try {
        parsed = new URL(this.url, globalThis.location ? globalThis.location.origin : 'http://127.0.0.1');
      } catch {
        parsed = null;
      }

      const sameHost = !globalThis.location || (parsed && parsed.host === globalThis.location.host);
      if (!sameHost) {
        externalBlocked.push({ url: this.url, kind: 'ws', seq: currentSeq, tMs: virtualPerf });
        this.readyState = 3;
        scheduleTimer(
          () => {
            this._emit('error', new Event('error'));
            this._emit('close', new CloseEvent('close', { code: 1006, reason: 'offline_blocked', wasClean: false }));
          },
          0,
          false,
          false,
          [],
        );
        return;
      }

      const pathname = (parsed && parsed.pathname) || '/ws';
      const matched = matchPlannedWsOpen(pathname);
      if (matched) {
        matched.matched = true;
        this._connId = matched.connId;
        activeSockets.set(matched.connId, this);
        wakeWsWaiter(matched.connId);
      } else {
        divergences.push({
          kind: 'ws_unmatched',
          seq: currentSeq,
          tMs: virtualPerf,
          url: pathname,
        });
      }
    }

    _emit(type, event) {
      const handler = this['on' + type];
      if (typeof handler === 'function') {
        try {
          handler.call(this, event);
        } catch (err) {
          recordFault('error', err && err.name, err && err.message);
        }
      }
      this.dispatchEvent(event);
    }

    send(data) {
      if (this.readyState !== 1) return;
      if (!this._connId) return;
      const list = plannedWsOutsByConn.get(this._connId);
      if (!list) return;
      const nextOut = list.find((entry) => !entry.matched);
      if (!nextOut) return;
      nextOut.matched = true;
      let parsedActual = data;
      if (typeof data === 'string') {
        try {
          parsedActual = JSON.parse(data);
        } catch {}
      }
      learnDynamicIds(nextOut.data, parsedActual, null);
    }

    close(code = 1000, reason = '') {
      if (this.readyState === 3) return;
      this.readyState = 3;
      this._emit('close', new CloseEvent('close', { code, reason, wasClean: true }));
    }
  }

  try {
    globalThis.WebSocket = RewindWebSocket;
  } catch {
    if (RealWebSocket) {
      // ignore read-only environments
    }
  }

  // --- 8. Visibility & Online Overrides ---
  let visibilityOverride = null;
  let onlineOverride = null;

  try {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get() {
        return visibilityOverride !== null ? visibilityOverride : 'visible';
      },
    });
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get() {
        return visibilityOverride === 'hidden';
      },
    });
  } catch {}

  try {
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      get() {
        return onlineOverride !== null ? onlineOverride : true;
      },
    });
  } catch {}

  // --- 9. Rewind Driver API (controlled by Node Playwright harness) ---
  async function advanceTo(targetTMs) {
    const goal = Number.isFinite(targetTMs) ? Math.max(virtualPerf, targetTMs) : virtualPerf;
    let fired = 0;
    const MAX_FIRES = 2000;

    while (fired < MAX_FIRES) {
      const next = nextDueTimer(goal);
      if (!next) break;
      fired += 1;
      virtualPerf = next.duePerf;
      virtualNow = startedAtMs + virtualPerf;

      if (next.isInterval) {
        next.duePerf = virtualPerf + next.interval;
      } else {
        next.active = false;
        timers.delete(next.id);
      }

      try {
        if (next.isRaf) next.callback(virtualPerf);
        else next.callback(...next.args);
      } catch (err) {
        recordFault('error', err && err.name, err && err.message);
      }
      await flushMicrotasks(6);
    }

    virtualPerf = goal;
    virtualNow = startedAtMs + virtualPerf;
    await flushMicrotasks(6);
    return { virtualPerf, virtualNow, fired };
  }

  function sampleBelief(seq, tMs) {
    if (typeof beliefReader !== 'function') return null;
    try {
      const snap = beliefReader();
      if (!snap) return null;
      const ev = {
        kind: 'belief',
        seq,
        tMs,
        ...snap,
      };
      beliefs.push(ev);
      return ev;
    } catch {
      return null;
    }
  }

  const missed = new Set();
  let lastRoute = TAPE.initialRoute;

  async function stepEvent(ev) {
    currentSeq = ev.seq;
    await advanceTo(ev.tMs);

    const standsIn = ANSWERS && typeof ev.rid === 'string' ? ANSWERS.rids[ev.rid] : undefined;
    if (standsIn) {
      // A group that failed as a whole left no questions behind, so nobody can be told of its failure.
      if (standsIn === 'together' && (ev.kind === 'http.error' || ev.status >= 400)) {
        divergences.push({ kind: 'failed_group_not_replayed', seq: ev.seq, tMs: ev.tMs, rid: ev.rid });
      }
      await flushMicrotasks(10);
      return { ok: true };
    }

    switch (ev.kind) {
      case 'http.start': {
        const planned = plannedStartsByRid.get(ev.rid);
        if (planned && planned.isWarmSeed) {
          // Warm-start seed requests are fulfilled on-demand without blocking if page does not issue them.
          return { ok: true, warmSeed: true };
        }
        const arrived = await waitForFetch(ev.rid, BARRIER_TIMEOUT_MS);
        if (!arrived) {
          divergences.push({
            kind: 'barrier_timeout',
            seq: ev.seq,
            tMs: ev.tMs,
            rid: ev.rid,
            expectedMethod: ev.method,
            expectedUrl: ev.path,
          });
          // Waited for once. If the page asks later after all, its answer is there.
          missed.add(ev.rid);
          return { ok: false, timedOut: true };
        }
        await flushMicrotasks(6);
        return { ok: true };
      }

      case 'http.headers': {
        const planned = plannedStartsByRid.get(ev.rid);
        let entry = activeFetches.get(ev.rid);
        if (!entry) {
          if ((planned && planned.isWarmSeed) || missed.has(ev.rid)) {
            releasedHeadersEarly.set(ev.rid, ev);
            return { ok: true, deferred: true };
          }
          const arrived = await waitForFetch(ev.rid, BARRIER_TIMEOUT_MS);
          entry = activeFetches.get(ev.rid);
          if (!arrived || !entry) {
            divergences.push({
              kind: 'barrier_timeout',
              seq: ev.seq,
              tMs: ev.tMs,
              rid: ev.rid,
              expectedUrl: planned ? planned.rawPath : ev.rid,
            });
            return { ok: false, timedOut: true };
          }
        }
        releaseHeadersOnEntry(entry, ev);
        await flushMicrotasks(10);
        return { ok: true };
      }

      case 'http.body': {
        const planned = plannedStartsByRid.get(ev.rid);
        let entry = activeFetches.get(ev.rid);
        if (!entry) {
          if ((planned && planned.isWarmSeed) || missed.has(ev.rid)) {
            releasedBodiesEarly.set(ev.rid, ev);
            return { ok: true, deferred: true };
          }
          const arrived = await waitForFetch(ev.rid, BARRIER_TIMEOUT_MS);
          entry = activeFetches.get(ev.rid);
          if (!arrived || !entry) {
            divergences.push({
              kind: 'barrier_timeout',
              seq: ev.seq,
              tMs: ev.tMs,
              rid: ev.rid,
              expectedUrl: planned ? planned.rawPath : ev.rid,
            });
            return { ok: false, timedOut: true };
          }
        }
        releaseBodyOnEntry(entry, ev);
        await flushMicrotasks(10);
        return { ok: true };
      }

      case 'http.error': {
        const planned = plannedStartsByRid.get(ev.rid);
        let entry = activeFetches.get(ev.rid);
        if (!entry) {
          if ((planned && planned.isWarmSeed) || missed.has(ev.rid)) {
            releasedErrorsEarly.set(ev.rid, ev);
            return { ok: true, deferred: true };
          }
          const arrived = await waitForFetch(ev.rid, BARRIER_TIMEOUT_MS);
          entry = activeFetches.get(ev.rid);
          if (!arrived || !entry) {
            divergences.push({
              kind: 'barrier_timeout',
              seq: ev.seq,
              tMs: ev.tMs,
              rid: ev.rid,
              expectedUrl: planned ? planned.rawPath : ev.rid,
            });
            return { ok: false, timedOut: true };
          }
        }
        releaseErrorOnEntry(entry, ev);
        await flushMicrotasks(10);
        return { ok: true };
      }

      case 'ws.open': {
        const arrived = await waitForWs(ev.connId, BARRIER_TIMEOUT_MS);
        const ws = activeSockets.get(ev.connId);
        if (!arrived || !ws) {
          divergences.push({
            kind: 'barrier_timeout',
            seq: ev.seq,
            tMs: ev.tMs,
            connId: ev.connId,
            expectedUrl: ev.path,
          });
          return { ok: false, timedOut: true };
        }
        if (ws.readyState === 0) {
          ws.readyState = 1;
          ws._emit('open', new Event('open'));
          await flushMicrotasks(8);
        }
        return { ok: true };
      }

      case 'ws.in': {
        let ws = activeSockets.get(ev.connId);
        if (!ws) {
          await waitForWs(ev.connId, BARRIER_TIMEOUT_MS);
          ws = activeSockets.get(ev.connId);
        }
        if (!ws) {
          divergences.push({
            kind: 'barrier_timeout',
            seq: ev.seq,
            tMs: ev.tMs,
            connId: ev.connId,
            expectedUrl: 'ws.in',
          });
          return { ok: false, timedOut: true };
        }
        if (ws.readyState === 0) {
          ws.readyState = 1;
          ws._emit('open', new Event('open'));
          await flushMicrotasks(4);
        }
        const rewritten = rewritePayload(ev.data, '/ws', null);
        const payload = typeof rewritten === 'string' ? rewritten : JSON.stringify(rewritten);
        ws._emit('message', new MessageEvent('message', { data: payload }));
        await flushMicrotasks(10);
        return { ok: true };
      }

      case 'ws.out':
        await flushMicrotasks(4);
        return { ok: true };

      case 'ws.close': {
        const ws = activeSockets.get(ev.connId);
        if (ws && ws.readyState !== 3) {
          ws.readyState = 3;
          ws._emit('close', new CloseEvent('close', { code: ev.code ?? 1000, reason: ev.reason ?? '', wasClean: true }));
          await flushMicrotasks(8);
        }
        return { ok: true };
      }

      case 'ws.error': {
        const ws = activeSockets.get(ev.connId);
        if (ws) {
          ws._emit('error', new Event('error'));
          await flushMicrotasks(8);
        }
        return { ok: true };
      }

      case 'ui.visibility': {
        visibilityOverride = ev.state === 'hidden' ? 'hidden' : 'visible';
        document.dispatchEvent(new Event('visibilitychange'));
        await flushMicrotasks(6);
        return { ok: true };
      }

      case 'ui.network': {
        onlineOverride = ev.online !== false;
        globalThis.dispatchEvent(new Event(onlineOverride ? 'online' : 'offline'));
        await flushMicrotasks(6);
        return { ok: true };
      }

      case 'ui.storage': {
        try {
          const area = ev.area === 'session' ? globalThis.sessionStorage : globalThis.localStorage;
          const oldValue = ev.key ? area.getItem(ev.key) : null;
          if (ev.op === 'clear') area.clear();
          else if (ev.op === 'remove' && ev.key) area.removeItem(ev.key);
          else if (ev.op === 'set' && ev.key && ev.value !== undefined) area.setItem(ev.key, ev.value);
          globalThis.dispatchEvent(
            new StorageEvent('storage', {
              key: ev.key ?? null,
              oldValue,
              newValue: ev.op === 'set' ? (ev.value ?? null) : null,
              storageArea: area,
            }),
          );
        } catch {}
        await flushMicrotasks(6);
        return { ok: true };
      }

      case 'ui.nav': {
        // A page that goes back gets there a moment later, outside the held clock. Sent there before that, it kept the page it was leaving (#21444).
        const start = globalThis.location.pathname;
        for (let i = 0; i < 25 && start !== String(ev.route).split(/[?#]/)[0] && globalThis.location.pathname === start; i += 1) {
          await new Promise((go) => realSetTimeout(go, 20));
        }
        const [here, there, from] = [globalThis.location.pathname, String(ev.route), lastRoute].map((one) => String(one).split(/[?#]/)[0]);
        lastRoute = there;
        // It ran ahead, to where the recorded page went right after this.
        const ahead = here !== there && TAPE.events.some((e) => e.kind === 'ui.nav' && e.seq > ev.seq && e.tMs <= ev.tMs + 1000 && String(e.route).split(/[?#]/)[0] === here);
        if (ahead) return { ok: true };
        // The page went somewhere by itself, and the recorded one didn't go there: an earlier press hit something else.
        if (here !== there && here !== from && !there.includes('REDACTED')) {
          divergences.push({ kind: 'other_page', seq: ev.seq, tMs: ev.tMs, recorded: there, replayed: here });
        }
        // It is there by itself. Going there again would leave a second step behind, and "back" would then lead nowhere.
        if (here === there && [...new URLSearchParams(String(ev.route).split('?')[1])].every(([k, v]) => new URLSearchParams(globalThis.location.search).get(k) === v)) {
          await flushMicrotasks(8);
          return { ok: true };
        }
        try {
          if (ev.navKind === 'replace') globalThis.history.replaceState(null, '', ev.route);
          else globalThis.history.pushState(null, '', ev.route);
          globalThis.dispatchEvent(new PopStateEvent('popstate'));
        } catch {}
        await flushMicrotasks(8);
        return { ok: true };
      }

      case 'belief': {
        const snap = sampleBelief(ev.seq, ev.tMs);
        return { ok: true, belief: snap };
      }

      case 'fault':
      case 'session.coord':
        await flushMicrotasks(4);
        return { ok: true };

      default:
        await flushMicrotasks(4);
        return { ok: true };
    }
  }

  async function stepBatch(events, stopOnFirstFault = false) {
    const results = [];
    for (let i = 0; i < events.length; i += 1) {
      const ev = events[i];
      const res = await stepEvent(ev);
      results.push({ seq: ev.seq, tMs: ev.tMs, kind: ev.kind, ok: res?.ok !== false });
      if (stopOnFirstFault && (faults.length > 0 || divergences.length > 0)) {
        return { results, processedCount: i + 1, faultDetected: true };
      }
    }
    return { results, processedCount: events.length, faultDetected: false };
  }

  globalThis.__rewindDriver = {
    advanceTo,
    flushMicrotasks,
    stepEvent,
    stepBatch,
    sampleBelief,
    setCurrentSeq(seq) {
      currentSeq = seq;
    },
    readCurrentBelief() {
      if (typeof beliefReader !== 'function') return null;
      try {
        return beliefReader();
      } catch {
        return null;
      }
    },
    snapshot() {
      return {
        virtualPerf,
        virtualNow,
        currentSeq,
        faults: faults.slice(),
        consoleErrors: consoleErrors.slice(),
        divergences: divergences.slice(),
        beliefs: beliefs.slice(),
        externalBlocked: externalBlocked.slice(),
        idMapSize: idMap.size,
        learnedIds: Object.fromEntries(idMap.entries()),
        notKept: [...notKept].sort(),
        finalBelief: typeof beliefReader === 'function' ? (() => { try { return beliefReader(); } catch { return null; } })() : null,
      };
    },
  };
})();
`;
}
