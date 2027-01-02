import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes, randomInt } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { brotliCompressSync, gunzipSync, gzipSync } from 'node:zlib';
import { signedJwt, testLogin } from './beta-login.test-util.mjs';
import { OWN_CODE_PATH, appRequestHeaders, frontApp, viewerToken } from './beta-front.mjs';
import { archiveServedBuild, betaPaths, frontFingerprint, frontUnitText, serveMailbox, syncFront } from './beta-host.mjs';
import { purgeRevokedRewindTapes } from './beta-invited.mjs';
import { REWIND_INGEST_PATH, REWIND_PROBE_HASH, REWIND_PROBE_PATH, REWIND_PROBE_SCRIPT, withRewindProbe } from './beta-rewind-probe.mjs';
import { REDACTED, actorHash, scrubEvent, scrubHttpExchange } from './beta-rewind-scrub.mjs';
import {
  LIVE_REWIND_DIR,
  RETENTION_MS,
  RewindStore,
  hostRecords,
  hourKeyOf,
  rewindOptedIn,
  standInAddresses,
} from './beta-rewind-store.mjs';

const PUBLIC_WALLET_ADDR = '0x71C7656EC7ab88b098defB751B7401B5f6d8976F';
const TEST_HTML =
  '<!doctype html><html><head><meta charset="utf-8"><script src="/assets/boot-abc123.js"></script></head><body><div data-money-mode="test"></div><div id="root"></div></body></html>';
const REAL_HTML =
  '<!doctype html><html><head><meta charset="utf-8"><script src="/assets/boot-abc123.js"></script></head><body><div data-money-mode="real"></div><div id="root"></div></body></html>';

function makeTempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-front-rewind-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const makeAccessJwt = signedJwt;

function accessHeaders(email) {
  return { cookie: `CF_Authorization=${makeAccessJwt({ email })}` };
}

function serviceHeaders() {
  return { 'cf-access-jwt-assertion': makeAccessJwt({ common_name: `${randomBytes(8).toString('hex')}.access`, sub: '', type: 'app' }) };
}

function listen(server) {
  return new Promise((resolve) =>
    server.listening ? resolve(server.address().port) : server.listen(0, '127.0.0.1', () => resolve(server.address().port)),
  );
}

function request(port, reqPath, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const buf =
      body === undefined
        ? undefined
        : Buffer.isBuffer(body)
          ? body
          : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body), 'utf8');
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method,
        path: reqPath,
        headers: {
          host: 'beta.intafaced.com',
          ...(buf !== undefined ? { 'content-type': 'application/json', 'content-length': buf.byteLength } : {}),
          ...headers,
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const raw = Buffer.concat(chunks);
          resolve({ status: res.statusCode, headers: res.headers, raw, text: raw.toString('utf8') });
        });
      },
    );
    req.on('error', reject);
    if (buf !== undefined) req.write(buf);
    req.end();
  });
}

function buildRuntimeSecrets(email, viewerSlug) {
  const randHex = (n) => randomBytes(n).toString('hex');
  const realUserId = '11111111-2222-4333-8444-555555555555';
  const jwt = makeAccessJwt({ sub: realUserId, tier: 'full', trd: true, email, iat: 1_798_170_000, exp: 1_798_173_600 });
  const signerTicket = `${'stkt'}_${randHex(12)}`;
  const apiKey = `${'ifc'}_${randHex(12)}`;
  const hexPriv = `0x${randHex(32)}`;
  const pemPriv = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const userPwd = `P${randHex(6)}!9a`;
  // Twelve digits, the most the mailbox hands out: six also stand by chance in a time or an id on the tape (#19470). No time in ms holds
  // these before 2052, and the scrubber, which blanks codes of 4 to 8 digits, can't hide a leaked one from the search.
  const mailedCode = `59${String(randomInt(10 ** 10)).padStart(10, '0')}`;
  const testEmail = `${viewerSlug}.1@local-test.invalid`;
  return { email, viewerSlug, testEmail, realUserId, jwt, signerTicket, apiKey, hexPriv, pemPriv, userPwd, mailedCode };
}

// Every secret here is made up, so a failure may show the text around the hit.
function assertNotOnDisk({ file, text }, name, secret) {
  const at = text.indexOf(secret);
  const around = at === -1 ? '' : JSON.stringify(text.slice(Math.max(0, at - 80), at + secret.length + 80));
  assert.equal(at, -1, `planted secret ${name} leaked into ${file} at ${at}: ${around}`);
}

function collectAllDiskText(dir) {
  const chunks = [];
  const walk = (cur) => {
    for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (entry.name === 'salt') continue;
      const buf = fs.readFileSync(full);
      chunks.push({ file: full, text: buf.toString('utf8') });
      if (entry.name.endsWith('.gz')) {
        chunks.push({ file: `${full} (gunzipped)`, text: gunzipSync(buf).toString('utf8') });
      }
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return chunks;
}

// Catches: the recorder or the build archive going off unseen when the box is set up again (25 December 2026), or staying on beside real money or production.
test("the front's unit switches the recorder on, and real money, production or an off switch in the host's environment keeps both off", (t) => {
  const paths = betaPaths(makeTempDir(t));
  const line = 'Environment=BETA_REWIND=1 INTAFACED_MONEY_MODE=test APP_ENV=beta';
  const unit = frontUnitText(paths, {});
  assert.equal(hostRecords({}), true);
  assert.ok(unit.slice(unit.indexOf('[Service]'), unit.indexOf('[Install]')).split('\n').includes(line));
  for (const env of [
    { INTAFACED_MONEY_MODE: 'real' },
    { INTAFACED_MONEY_MODE: '' },
    { APP_ENV: 'production' },
    { BETA_REWIND: '0' },
    { BETA_REWIND: 'off' },
  ]) {
    assert.equal(hostRecords(env), false, JSON.stringify(env));
    assert.equal(frontUnitText(paths, env).includes('Environment='), false, JSON.stringify(env));
  }
});

// Catches: unconfigured beta collecting a page, a stale tab's beacon, or a tagged API response.
test('recording and build archiving need an explicit beta test opt-in', async (t) => {
  const enabled = { APP_ENV: 'beta', INTAFACED_MONEY_MODE: 'test', BETA_REWIND: '1' };
  assert.equal(rewindOptedIn(enabled), true);
  for (const key of Object.keys(enabled)) assert.equal(rewindOptedIn({ ...enabled, [key]: undefined }), false);
  assert.equal(rewindOptedIn({ ...enabled, APP_ENV: 'production' }), false);
  assert.equal(rewindOptedIn({ ...enabled, INTAFACED_MONEY_MODE: 'real' }), false);
  assert.equal(rewindOptedIn({ ...enabled, BETA_REWIND: '0' }), false);

  const dir = makeTempDir(t);
  const upstream = http.createServer((req, res) => {
    const api = req.url.startsWith('/api/');
    res.writeHead(200, { 'content-type': api ? 'application/json' : 'text/html' });
    res.end(api ? '{}' : TEST_HTML);
  });
  const front = frontApp({ ...testLogin, upstream: await listen(upstream), dir });
  const port = await listen(front);
  t.after(async () => {
    await front.closeRewind();
    front.close();
    upstream.close();
  });
  const headers = accessHeaders('alice@example.org');
  const page = await request(port, '/trade', { headers: { ...headers, accept: 'text/html' } });
  assert.equal(page.status, 200);
  assert.ok(page.text.includes('/assets/boot-abc123.js'));
  assert.equal(page.text.includes(REWIND_PROBE_PATH), false);
  assert.equal((await request(port, REWIND_PROBE_PATH, { headers })).status, 404);
  const sessionId = randomBytes(12).toString('hex');
  const body = { sessionId, events: [{ kind: 'ui.press', t: 1, seq: 1 }] };
  assert.equal((await request(port, REWIND_INGEST_PATH, { method: 'POST', headers, body })).status, 204);
  const api = await request(port, '/api/v1/venue/positions', { headers: { ...headers, 'x-beta-rid': sessionId + '.1' } });
  assert.equal(api.status, 200);
  await front.flushRewind();
  assert.equal(fs.existsSync(path.join(dir, 'rewind')), false);
});

// Catches: non-POST methods on /__beta/rewind falling through to the app or exposing a read/delete door, or immutable caching breaking on the probe script (project-state#5648).
test('rewind ingest rejects non-POST with 405 and probe script serves immutable write-only JS', async (t) => {
  const dir = makeTempDir(t);
  const upstreamHits = [];
  const upstream = http.createServer((req, res) => {
    upstreamHits.push(`${req.method} ${req.url}`);
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('upstream');
  });
  const front = frontApp({
    ...testLogin,
    upstream: await listen(upstream),
    dir,
    rewindEnabled: true,
    statusFile: '/nonexistent/status.json',
  });
  const port = await listen(front);
  t.after(async () => {
    await front.closeRewind();
    front.close();
    upstream.close();
  });

  for (const [method, p] of [
    ['GET', REWIND_INGEST_PATH],
    ['DELETE', REWIND_INGEST_PATH],
    ['HEAD', REWIND_INGEST_PATH],
    ['GET', `${REWIND_INGEST_PATH}/sessions`],
    ['GET', '/__beta/rewind-wronghash.js'],
  ]) {
    const res = await request(port, p, { method, headers: accessHeaders('alice@example.org') });
    assert.equal(res.status, 405, `${method} ${p}`);
    assert.equal(res.headers.allow, 'POST', `${method} ${p}`);
  }
  assert.equal(
    (await request(port, `${REWIND_INGEST_PATH}/unknown`, { method: 'POST', headers: accessHeaders('alice@example.org'), body: '{}' }))
      .status,
    404,
  );
  assert.equal(upstreamHits.length, 0, 'no /__beta/rewind* request may ever fall through to upstream');

  const scriptRes = await request(port, REWIND_PROBE_PATH);
  assert.equal(scriptRes.status, 200);
  assert.equal(scriptRes.headers['content-type'], 'text/javascript; charset=utf-8');
  assert.equal(scriptRes.headers['cache-control'], 'public, max-age=31536000, immutable');
  assert.equal(scriptRes.text, REWIND_PROBE_SCRIPT);
  assert.match(REWIND_PROBE_HASH, /^[0-9a-f]{12}$/);
  assert.equal(REWIND_PROBE_PATH, `/__beta/rewind-${REWIND_PROBE_HASH}.js`);
  assert.equal(scriptRes.text.includes('__rewind'), false, 'must never expose a window.__rewind buffer');
  assert.doesNotThrow(() => new Function(REWIND_PROBE_SCRIPT), 'probe script must parse cleanly');

  const badMethod = await request(port, REWIND_PROBE_PATH, { method: 'POST', body: '{}' });
  assert.equal(badMethod.status, 405);
  assert.equal(badMethod.headers.allow, 'GET, HEAD');

  // Unauthenticated and service-token POSTs to /__beta/rewind are refused with 403.
  assert.equal((await request(port, REWIND_INGEST_PATH, { method: 'POST', body: '{}' })).status, 403);
  assert.equal((await request(port, REWIND_INGEST_PATH, { method: 'POST', headers: serviceHeaders(), body: '{}' })).status, 403);

  // Oversized POST payload (> 256 KiB) is refused with 413.
  const huge = 'x'.repeat(260 * 1024);
  assert.equal(
    (await request(port, REWIND_INGEST_PATH, { method: 'POST', headers: accessHeaders('alice@example.org'), body: huge })).status,
    413,
  );
});

// Catches: probe injection leaking onto real-money pages, /?try previews, tour sessions, service-walker, unauthenticated views, or bypassing BETA_REWIND=0 / BETA_REWIND_VIEWERS (project-state#5648).
test('probe tag is injected immediately after <head> ONLY for eligible test-mode human beta pages', async (t) => {
  assert.equal(withRewindProbe(REAL_HTML, true), REAL_HTML);
  assert.equal(withRewindProbe(TEST_HTML, false), TEST_HTML);
  const injectedDirect = withRewindProbe(TEST_HTML, true);
  assert.ok(injectedDirect.includes(`<head><script src="${REWIND_PROBE_PATH}" defer></script>`));
  assert.ok(
    injectedDirect.indexOf(REWIND_PROBE_PATH) < injectedDirect.indexOf('/assets/boot-abc123.js'),
    'probe tag stays first in <head> with defer so it never blocks HTML parsing and still runs before the app module',
  );
  assert.equal(withRewindProbe(injectedDirect, true), injectedDirect, 'idempotent');

  const dir = makeTempDir(t);
  const tryDir = path.join(dir, 'tries', 'demo-1', 'site');
  fs.mkdirSync(tryDir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'tries', 'demo-1', 'try.json'), JSON.stringify({ at: new Date().toISOString() }));
  fs.writeFileSync(path.join(tryDir, 'index.html'), TEST_HTML);

  let htmlToServe = TEST_HTML;
  const upstream = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(htmlToServe);
  });
  const front = frontApp({
    ...testLogin,
    upstream: await listen(upstream),
    dir,
    rewindEnabled: true,
    statusFile: '/nonexistent/status.json',
  });
  const port = await listen(front);
  t.after(async () => {
    await front.closeRewind();
    front.close();
    upstream.close();
  });

  const getPage = (p = '/trade', headers = {}) => request(port, p, { headers: { accept: 'text/html', ...headers } });

  // Eligible authenticated human viewer on test-mode HTML gets the deferred probe first in <head>.
  const okRes = await getPage('/trade', accessHeaders('alice@example.org'));
  assert.equal(okRes.status, 200);
  assert.ok(okRes.text.includes(`<head><script src="${REWIND_PROBE_PATH}" defer></script>`));
  assert.ok(okRes.text.indexOf(REWIND_PROBE_PATH) < okRes.text.indexOf('/assets/boot-abc123.js'));
  assert.ok(okRes.text.indexOf(REWIND_PROBE_PATH) < okRes.text.indexOf('/__beta/watch.js'));

  // NEVER injected when data-money-mode="real".
  htmlToServe = REAL_HTML;
  const realRes = await getPage('/trade', accessHeaders('alice@example.org'));
  assert.equal(realRes.text.includes(REWIND_PROBE_PATH), false);
  htmlToServe = TEST_HTML;

  // NEVER injected when /?try preview is active.
  const tryRes = await getPage('/trade?try=demo-1', accessHeaders('alice@example.org'));
  assert.equal(tryRes.text.includes(REWIND_PROBE_PATH), false);

  // NEVER injected when tour cookie is active.
  const tourRes = await getPage('/trade', { cookie: `${accessHeaders('alice@example.org').cookie}; intafaced_tour=1` });
  assert.equal(tourRes.text.includes(REWIND_PROBE_PATH), false);

  // NEVER injected for SERVICE_VIEWER.
  const svcRes = await getPage('/trade', serviceHeaders());
  assert.equal(svcRes.text.includes(REWIND_PROBE_PATH), false);

  // NEVER injected when unauthenticated.
  const anonRes = await getPage('/trade', {});
  assert.equal(anonRes.text.includes(REWIND_PROBE_PATH), false);

  // NEVER injected when BETA_REWIND=0 kill switch is set.
  const prevFlag = process.env.BETA_REWIND;
  const prevViewers = process.env.BETA_REWIND_VIEWERS;
  try {
    process.env.BETA_REWIND = '0';
    assert.equal((await getPage('/trade', accessHeaders('alice@example.org'))).text.includes(REWIND_PROBE_PATH), false);
    delete process.env.BETA_REWIND;

    // Viewer allowlist permits listed email/token and excludes unlisted viewers.
    process.env.BETA_REWIND_VIEWERS = 'alice@example.org';
    assert.equal((await getPage('/trade', accessHeaders('alice@example.org'))).text.includes(REWIND_PROBE_PATH), true);
    assert.equal((await getPage('/trade', accessHeaders('bob@example.org'))).text.includes(REWIND_PROBE_PATH), false);
  } finally {
    if (prevFlag === undefined) delete process.env.BETA_REWIND;
    else process.env.BETA_REWIND = prevFlag;
    if (prevViewers === undefined) delete process.env.BETA_REWIND_VIEWERS;
    else process.env.BETA_REWIND_VIEWERS = prevViewers;
  }
});

// Catches: browser probe leaking secrets on globalThis, mutating fetch init, skipping belief hook self-deletion, misclassifying press vs hold, or overflowing the 58 KB sendBeacon cap (project-state#5648).
test('REWIND_PROBE_SCRIPT is write-only, wraps fetch/WS/UI safely, honors one-shot belief hook, and caps beacons at 58 KB', async () => {
  const flushes = [];
  const beacons = [];
  const origFetchCalls = [];
  const winListeners = {};
  const docListeners = {};
  const intervals = [];
  const timeouts = [];
  let perfNow = 100;
  let testMarkerPresent = true;
  let wsInstance = null;

  class FakeHeaders {
    constructor(init) {
      this.map = new Map();
      if (init instanceof FakeHeaders) {
        for (const [k, v] of init.map) this.map.set(k, v);
      } else if (init && typeof init === 'object') {
        for (const [k, v] of Object.entries(init)) this.map.set(k.toLowerCase(), String(v));
      }
    }
    set(k, v) {
      this.map.set(k.toLowerCase(), String(v));
    }
    get(k) {
      return this.map.get(k.toLowerCase()) ?? null;
    }
  }

  class FakeWebSocket {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;
    constructor(url) {
      this.url = url;
      this.listeners = {};
      this.sent = [];
      wsInstance = this;
    }
    addEventListener(type, fn) {
      (this.listeners[type] ??= []).push(fn);
    }
    emit(type, ev) {
      for (const fn of this.listeners[type] ?? []) fn(ev);
    }
    send(data) {
      this.sent.push(data);
    }
  }

  const fakeResponse = (jsonBody) => {
    const res = {
      status: 200,
      ok: true,
      headers: new FakeHeaders({ 'content-type': 'application/json; charset=utf-8' }),
      json: () => Promise.resolve(jsonBody),
      text: () => Promise.resolve(JSON.stringify(jsonBody)),
      arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
      blob: () => Promise.resolve({}),
      clone: () => fakeResponse(jsonBody),
    };
    return res;
  };

  const privateDetail = randomBytes(12).toString('hex');
  const timeout = Object.assign(new Error(privateDetail), { name: 'TimeoutError' });
  const rejectedRead = Promise.reject(timeout);
  rejectedRead.catch(() => {});

  const sandbox = {
    console,
    URL,
    URLSearchParams,
    Uint8Array,
    TextEncoder,
    Symbol,
    Object,
    Array,
    Map,
    Set,
    Math,
    Date,
    JSON,
    String,
    Number,
    Boolean,
    RegExp,
    Promise,
    Headers: FakeHeaders,
    Blob: class FakeBlob {
      constructor(parts, opts) {
        this.textVal = parts.join('');
        this.type = opts?.type;
      }
    },
    crypto: {
      getRandomValues: (arr) => {
        const b = randomBytes(arr.length);
        arr.set(b);
        return arr;
      },
    },
    performance: { now: () => perfNow },
    location: {
      origin: 'https://beta.intafaced.com',
      host: 'beta.intafaced.com',
      href: 'https://beta.intafaced.com/trade',
      pathname: '/trade',
      search: '?symbol=BTC-PERP&token=drop-me&market=' + 'x'.repeat(40),
    },
    innerWidth: 1440,
    innerHeight: 900,
    devicePixelRatio: 2,
    history: {
      pushState(_s, _t, u) {
        if (typeof u === 'string') sandbox.location.pathname = u.split(/[?#]/)[0];
      },
      replaceState(_s, _t, u) {
        if (typeof u === 'string') sandbox.location.pathname = u.split(/[?#]/)[0];
      },
    },
    document: {
      readyState: 'complete',
      hidden: false,
      activeElement: null,
      querySelector: (sel) => (sel === '[data-money-mode="test"]' && testMarkerPresent ? {} : null),
      addEventListener: (type, fn) => (docListeners[type] ??= []).push(fn),
    },
    navigator: {
      sendBeacon: (url, body) => {
        beacons.push({ url, raw: body.textVal ?? body });
        return true;
      },
    },
    setInterval: (fn, ms) => {
      intervals.push({ fn, ms });
      return intervals.length;
    },
    clearInterval: () => {},
    setTimeout: (fn, ms) => {
      timeouts.push({ fn, ms });
      return timeouts.length;
    },
    clearTimeout: () => {},
    addEventListener: (type, fn) => (winListeners[type] ??= []).push(fn),
    fetch: (input, init) => {
      if (input === REWIND_INGEST_PATH) {
        flushes.push(JSON.parse(init.body));
        return Promise.resolve({ ok: true, status: 204 });
      }
      origFetchCalls.push({ input, init });
      if (input.endsWith('/slow')) {
        const response = fakeResponse({});
        response.headers.set('retry-after', '30');
        response.headers.set('x-private', privateDetail);
        response.text = () => rejectedRead;
        return Promise.resolve(response);
      }
      return Promise.resolve(fakeResponse({ positions: [] }));
    },
    WebSocket: FakeWebSocket,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  const beforeKeys = new Set(Object.getOwnPropertyNames(sandbox));
  vm.runInNewContext(REWIND_PROBE_SCRIPT, sandbox);
  const addedKeys = Object.getOwnPropertyNames(sandbox).filter((k) => !beforeKeys.has(k));
  assert.deepEqual(addedKeys, [], 'probe must not add any named properties onto window/globalThis');

  // One-shot belief hook registers once and deletes itself from globalThis.
  const sym = Symbol.for('intafaced.beta.rewind.belief');
  const hook = sandbox[sym];
  assert.equal(typeof hook, 'function');
  let beliefState = { route: '/trade', product: 'desk', signedIn: true, positions: [] };
  hook(() => beliefState);
  assert.equal(sandbox[sym], undefined, 'belief hook deletes itself immediately after first registration');

  // Wrapped fetch attaches x-beta-rid without mutating caller init and instruments json() + clone().
  const callerInit = { method: 'GET', headers: { accept: 'application/json' } };
  const apiRes = await sandbox.fetch('/api/v1/venue/positions?symbol=BTC-PERP&token=should_drop', callerInit);
  assert.equal(callerInit.headers['x-beta-rid'], undefined, 'caller init.headers must not be mutated');
  assert.equal(origFetchCalls.length, 1);
  const sentRid = origFetchCalls[0].init.headers.get('x-beta-rid');
  assert.match(sentRid, /^[0-9a-f]{24}\.1$/);
  const cloned = apiRes.clone();
  assert.deepEqual(await cloned.json(), { positions: [] });

  // Non-API and cross-origin fetches are ignored.
  await sandbox.fetch('/__beta/state');
  await sandbox.fetch('https://other.example/api/v1/venue/positions');
  assert.equal(origFetchCalls[1].init, undefined);
  assert.equal(origFetchCalls[2].init, undefined);

  const slow = await sandbox.fetch('/api/v1/slow');
  const slowRid = origFetchCalls[3].init.headers.get('x-beta-rid');
  const read = slow.text();
  assert.equal(read, rejectedRead);
  await assert.rejects(read, (err) => err === timeout);

  // Wrapped WebSocket records allowlisted ws.in/ws.out and strips auth tokens.
  const ws = new sandbox.WebSocket('wss://beta.intafaced.com/ws?token=secret_query');
  wsInstance.emit('open', {});
  ws.send(JSON.stringify({ type: 'subscribe', channel: 'book', symbol: 'BTC-PERP', authToken: 'drop-me' }));
  ws.send(JSON.stringify({ type: 'authenticate', token: 'drop-entire-frame' }));
  wsInstance.emit('message', { data: JSON.stringify({ type: 'book', symbol: 'BTC-PERP', bid: '90000.5', email: 'alice@example.org' }) });
  wsInstance.emit('message', { data: JSON.stringify({ type: 'auth', token: 'drop-entire-in-frame' }) });

  // Pointer press (<180ms) vs hold (>=180ms).
  const btn = {
    tagName: 'BUTTON',
    textContent: 'Close position',
    getAttribute: (a) => (a === 'data-testid' ? 'close-btn' : null),
    closest: (s) => (s.includes('button') ? btn : null),
  };
  for (const fn of winListeners.pointerdown) fn({ pointerId: 1, clientX: 10, clientY: 20, target: btn });
  perfNow += 50;
  for (const fn of winListeners.pointerup) fn({ pointerId: 1, clientX: 11, clientY: 20, target: btn });
  for (const fn of winListeners.pointerdown) fn({ pointerId: 2, clientX: 10, clientY: 20, target: btn });
  perfNow += 320;
  for (const fn of winListeners.pointerup) fn({ pointerId: 2, clientX: 14, clientY: 23, target: btn });

  const down = perfNow;
  for (const fn of winListeners.pointerdown) fn({ pointerId: 3, clientX: 10, clientY: 20, target: btn });
  perfNow += 100;
  for (const fn of winListeners.pointermove) fn({ pointerId: 3, clientX: 65, clientY: 20 });
  perfNow += 50;
  for (const fn of winListeners.pointermove) fn({ pointerId: 3, clientX: 10, clientY: 20 });
  perfNow += 580;
  for (const fn of winListeners.pointerup) fn({ pointerId: 3, clientX: 10, clientY: 20, target: btn });

  // Input redaction on password vs numeric trade size.
  const pwdInput = {
    tagName: 'INPUT',
    type: 'password',
    name: 'password',
    value: 'SensitiveValue123',
    getAttribute: (a) => (a === 'type' ? 'password' : null),
    closest: () => null,
  };
  const sizeInput = {
    tagName: 'INPUT',
    type: 'text',
    name: 'size',
    value: '0.25',
    getAttribute: (a) => (a === 'data-testid' ? 'order-size' : null),
    closest: () => null,
  };
  for (const fn of winListeners.input) fn({ target: pwdInput });
  for (const fn of winListeners.input) fn({ target: sizeInput });
  const planted = String(100_000 + (randomBytes(3).readUIntBE(0, 3) % 900_000));
  const unlabeled = { ...sizeInput, name: '', value: '1234', getAttribute: () => null };
  const decimal = { ...unlabeled, value: '0.012', getAttribute: (a) => (a === 'inputmode' ? 'decimal' : null) };
  for (const fn of winListeners.input) {
    fn({ target: unlabeled });
    fn({ target: { ...sizeInput, value: planted } });
    fn({ target: decimal });
    fn({ target: { ...pwdInput, name: privateDetail, getAttribute: () => privateDetail } });
  }
  for (const fn of winListeners.keydown) fn({ key: 'a', target: pwdInput });
  for (const fn of docListeners.visibilitychange) fn();
  // Cloudflare's own script, which our page refuses, is no fault of ours; our own missing file and a thrown error are.
  for (const fn of winListeners.error) {
    fn({ target: { tagName: 'SCRIPT', src: 'https://measuring.example.invalid/beacon.js' } });
    fn({ target: { tagName: 'SCRIPT', src: `${sandbox.location.origin}/assets/desk.js` } });
    fn({ target: sandbox, message: 'Uncaught TypeError: stale price', filename: `${sandbox.location.origin}/assets/app.js` });
  }

  // Belief sampling: emits once on initial sample, zero on unchanged repeat, emits again when changed.
  const beliefInterval = intervals.find((x) => x.ms === 2000);
  beliefInterval.fn();
  beliefInterval.fn();
  beliefState = { route: '/trade', product: 'desk', signedIn: true, positions: [{ symbol: 'BTC-PERP' }] };
  beliefInterval.fn();

  // Trigger fetch flush and assert recorded events.
  sandbox.innerWidth = 960;
  const flushInterval = intervals.find((x) => x.ms === 2500);
  flushInterval.fn();
  assert.equal(flushes.length, 1);
  const evs = flushes[0].events;
  // Catches: a link to one market that replays as another page (#21444), and an address that brings more than its page.
  assert.equal(flushes[0].header?.route, '/trade?symbol=BTC-PERP');
  assert.equal(scrubEvent({ kind: 'ui.nav', seq: 1, ts: 1, route: flushes[0].header.route }).route, '/trade?symbol=BTC-PERP');
  assert.equal(flushes[0].header.viewport.width, 1440, 'the first upload keeps the initial screen size');
  assert.ok(evs.some((e) => e.kind === 'http.start' && e.rid === sentRid && e.query.symbol === 'BTC-PERP' && !('token' in e.query)));
  assert.ok(evs.some((e) => e.kind === 'http.headers' && e.rid === sentRid && e.status === 200));
  assert.ok(evs.some((e) => e.kind === 'http.body' && e.rid === sentRid));
  const retry = evs.find((e) => e.kind === 'http.headers' && e.rid === slowRid);
  assert.deepEqual(retry.headers, { 'retry-after': '30' });
  assert.equal(JSON.stringify(flushes).includes(privateDetail), false);
  const rejected = evs.filter((e) => e.kind === 'http.body' && e.rid === slowRid);
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].error, 'TimeoutError');
  assert.equal(rejected[0].ok, false);
  assert.equal(rejected[0].errorMessage, '');
  const unsafeHeaders = { ...retry, headers: { 'retry-after': '123456', 'x-private': privateDetail } };
  assert.equal(scrubEvent(unsafeHeaders).headers, undefined);
  assert.deepEqual(scrubEvent(retry).headers, retry.headers);
  assert.ok(evs.some((e) => e.kind === 'ws.open' && e.path === '/ws'));
  const wsOut = evs.filter((e) => e.kind === 'ws.out');
  assert.equal(wsOut.length, 1);
  assert.equal(wsOut[0].frame.authToken, undefined);
  const wsIn = evs.filter((e) => e.kind === 'ws.in');
  assert.equal(wsIn.length, 1);
  assert.equal(wsIn[0].frame.email, undefined);
  assert.ok(evs.some((e) => e.kind === 'ui.press' && e.durationMs === 50 && e.target.label === 'Close position'));
  assert.ok(evs.some((e) => e.kind === 'ui.hold' && e.durationMs === 320 && e.cancelled === false));
  const drag = evs.find((e) => e.kind === 'ui.hold' && e.durationMs === 730);
  assert.deepEqual([drag.peakDx, drag.peakDy, drag.peakAtMs, drag.endDx, drag.endDy, drag.movedPx], [55, 0, down + 100, 0, 0, 55]);
  const inputs = evs.filter((e) => e.kind === 'ui.input');
  assert.equal(inputs[0].redacted, true);
  assert.equal(inputs[0].length, 'SensitiveValue123'.length);
  assert.equal('value' in inputs[0], false);
  assert.equal(inputs[1].value, '0.25');
  assert.equal(inputs[1].allowlistedTradeField, true);
  assert.equal(inputs[2].redacted, true);
  assert.equal(inputs[3].redacted, true);
  assert.equal(scrubEvent(inputs[4]).value, '0.012');
  assert.deepEqual(inputs[5].target, { tag: 'input' });
  assert.ok(inputs.every((input) => input.value !== planted));
  assert.equal(scrubEvent({ ...inputs[1], value: planted }).value, undefined);
  assert.equal(scrubEvent({ ...inputs[1], value: privateDetail }).value, undefined);
  assert.equal(scrubEvent({ ...inputs[1], target: {} }).value, undefined);
  assert.deepEqual(
    evs.filter((e) => e.kind === 'fault').map((e) => [e.message, e.filename]),
    [
      ['A file did not load', '/assets/desk.js'],
      ['Uncaught TypeError: stale price', '/assets/app.js'],
    ],
  );
  assert.ok(evs.some((e) => e.kind === 'ui.visibility' && e.state === 'visible'));
  assert.ok(evs.some((e) => e.kind === 'ui.key' && e.key === '[REDACTED]' && e.redacted === true));
  assert.equal(evs.filter((e) => e.kind === 'belief').length, 2, 'idle repeat emits zero duplicate belief events');

  // Exceeding 128 buffered events schedules an immediate async flush (0ms timeout) without blocking the event handler.
  const timeoutsBeforeBurst = timeouts.length;
  for (let i = 0; i < 130; i += 1) {
    sandbox.history.pushState({}, '', `/trade/burst-${i}`);
  }
  const immediateFlushTimeout = timeouts.slice(timeoutsBeforeBurst).find((x) => x.ms === 0);
  assert.ok(immediateFlushTimeout, 'exceeding 128 events schedules immediate flush');
  immediateFlushTimeout.fn();
  assert.equal(flushes.length, 2, 'scheduled immediate flush posts buffered burst');

  // Beacon cap <= 58 KB drops oldest events so the tail always fits.
  for (let i = 0; i < 400; i += 1) {
    sandbox.history.pushState({}, '', `/trade/market-${i}-${'a'.repeat(120)}`);
  }
  for (const fn of winListeners.pagehide) fn();
  assert.equal(beacons.length, 1);
  assert.ok(Buffer.byteLength(beacons[0].raw, 'utf8') <= 58 * 1024, 'beacon payload stays <= 58 KB');

  // Runtime double-check stops recording when [data-money-mode="test"] is absent at DOMContentLoaded.
  const noMarkerFlushes = [];
  let dclCb = null;
  const noMarkerBox = {
    ...sandbox,
    document: {
      readyState: 'loading',
      hidden: false,
      querySelector: () => null,
      addEventListener: (type, fn) => {
        if (type === 'DOMContentLoaded') dclCb = fn;
      },
    },
    addEventListener: () => {},
    setInterval: (fn, ms) => (ms === 2500 ? (noMarkerBox._flush = fn) : null),
    fetch: (input, init) => {
      if (input === REWIND_INGEST_PATH) noMarkerFlushes.push(init.body);
      return Promise.resolve({ ok: true, status: 204 });
    },
  };
  noMarkerBox.window = noMarkerBox;
  noMarkerBox.globalThis = noMarkerBox;
  vm.runInNewContext(REWIND_PROBE_SCRIPT, noMarkerBox);
  dclCb();
  noMarkerBox._flush?.();
  assert.equal(noMarkerFlushes.length, 0, 'missing test marker stops recording and never flushes');
});

// Catches: losing a partial notification outage or copying the alert details while recording it.
test('only notification batch status and counts survive, including the partial failure of one read', () => {
  const detail = randomBytes(16).toString('hex');
  const resBody = [
    { result: { data: { items: [{ id: detail }, { title: detail }], recipient: detail } } },
    { error: { message: detail, data: { httpStatus: 503, path: detail } } },
  ];
  const projected = [{ result: { data: { items: [{}, {}] } } }, { error: { data: { httpStatus: 503 } } }];
  for (const names of ['alerts.list,inbox.unreadCount', 'notify.alerts,notify.unreadCount']) {
    const path = '/api/notify/trpc/' + names;
    const rawUrl = path + '?batch=1&input=' + detail;
    const exchange = scrubHttpExchange({ method: 'GET', rawUrl, resBody });
    assert.deepEqual(exchange.resBody, projected);
    assert.equal(JSON.stringify(exchange).includes(detail), false);
    assert.equal(scrubHttpExchange({ method: 'GET', rawUrl: path, resBody }).mode, 'meta_only');
    assert.equal(scrubHttpExchange({ method: 'GET', rawUrl, resBody: [resBody[0]] }).resBody, null);
  }
  const unknown = '/api/notify/trpc/notify.alerts,notify.unknown?batch=1';
  assert.equal(scrubHttpExchange({ method: 'GET', rawUrl: unknown, resBody }).mode, 'meta_only');
});

// Catches: x-beta-rid leaking to upstream, cross-viewer rid/session spoofing poisoning another viewer's tape, or any planted secret surviving end-to-end Brotli/gzip HTTP tap + event ingest (project-state#5648).
test('end-to-end proxy tap scrubs Brotli/gzip responses, strips x-beta-rid, blocks cross-viewer spoofing, and persists zero secrets', async (t) => {
  const dir = makeTempDir(t);
  const rewindDir = path.join(dir, 'rewind');
  const aliceEmail = 'alice.rewind@example.org';
  const aliceToken = viewerToken(aliceEmail);
  const bobEmail = 'bob.rewind@example.org';
  const s = buildRuntimeSecrets(aliceEmail, aliceToken);

  fs.writeFileSync(path.join(dir, 'served.json'), JSON.stringify({ good: 'abcdef123456' }));

  // Set up TEST mailbox for /__beta/code?for=... verification (must be ignored by rewind!).
  const mailHome = makeTempDir(t);
  const mailPaths = betaPaths(mailHome);
  fs.mkdirSync(mailPaths.state, { recursive: true });
  fs.writeFileSync(
    path.join(mailPaths.state, 'email-outbox.log'),
    `LOCAL-TEST purpose=signup-code email=${aliceEmail} expires=2099-01-01T00:00:00.000Z code=${s.mailedCode}\n`,
  );
  const mailbox = serveMailbox(mailPaths, 0, { walletProvider: 'turnkey' });
  const mailPort = await listen(mailbox);

  const seenHeaders = [];
  const upstream = http.createServer((req, res) => {
    seenHeaders.push({ url: req.url, headers: { ...req.headers } });
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      if (req.url.startsWith('/api/v1/venue/positions')) {
        const body = brotliCompressSync(
          Buffer.from(
            JSON.stringify({
              positions: [{ symbol: 'BTC-PERP', size: '1.75', owner: PUBLIC_WALLET_ADDR }],
              debug: `${s.email} ${s.apiKey} ${s.hexPriv}`,
            }),
          ),
        );
        res.writeHead(200, { 'content-type': 'application/json', 'content-encoding': 'br' });
        return void res.end(body);
      }
      if (req.url.startsWith('/api/v1/together')) {
        const body = gzipSync(
          Buffer.from(
            JSON.stringify({
              answers: [
                { status: 200, body: { positions: [{ symbol: 'ETH-USD', size: '4.0' }], leak: s.testEmail } },
                { status: 200, body: { accessToken: s.jwt, password: s.userPwd } },
              ],
            }),
          ),
        );
        res.writeHead(200, { 'content-type': 'application/json', 'content-encoding': 'gzip' });
        return void res.end(body);
      }
      if (req.url.startsWith('/api/protocol/trpc/embeddedWallet.status')) {
        const body = brotliCompressSync(
          Buffer.from(
            JSON.stringify({
              result: {
                data: {
                  provider: { chainId: 8453 },
                  wallet: { providerWalletId: 'wal_99', address: PUBLIC_WALLET_ADDR, signerTicket: s.signerTicket, holdsKey: false },
                },
              },
            }),
          ),
        );
        res.writeHead(200, { 'content-type': 'application/json', 'content-encoding': 'br' });
        return void res.end(body);
      }
      if (req.url.startsWith('/api/identity/trpc/auth.refresh')) {
        const body = gzipSync(
          Buffer.from(
            JSON.stringify({
              result: { data: { accessToken: s.jwt, userId: s.realUserId, email: s.email } },
            }),
          ),
        );
        res.writeHead(200, { 'content-type': 'application/json', 'content-encoding': 'gzip' });
        return void res.end(body);
      }
      if (req.url.startsWith('/api/v1/venue/submit')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        return void res.end(JSON.stringify({ accepted: true, orderId: 'ord_42' }));
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{}');
    });
  });

  const front = frontApp({
    ...testLogin,
    upstream: await listen(upstream),
    mailUpstream: mailPort,
    rewindEnabled: true,
    dir,
    rewindDir,
    statusFile: '/nonexistent/status.json',
  });
  const port = await listen(front);
  t.after(async () => {
    await front.closeRewind();
    front.close();
    upstream.close();
    mailbox.close();
  });

  // Unit check: appRequestHeaders strips x-beta-rid.
  assert.equal(appRequestHeaders({ 'x-beta-rid': 'abcdef0123456789.1', accept: '*/*' })['x-beta-rid'], undefined);

  const sessionId = randomBytes(12).toString('hex');
  const aliceH = accessHeaders(aliceEmail);
  const bobH = accessHeaders(bobEmail);

  // 1. Alice sends initial client events including masked ui.input, trade ui.input, storage.seed, http.start, belief, and fault.
  const ingestRes = await request(port, REWIND_INGEST_PATH, {
    method: 'POST',
    headers: aliceH,
    body: {
      sessionId,
      header: { route: `/trade?symbol=BTC-PERP&email=${encodeURIComponent(s.email)}`, viewport: { width: 1280, height: 800, dpr: 2 } },
      events: [
        {
          kind: 'http.start',
          seq: 1,
          tMs: 10,
          ts: Date.now(),
          rid: `${sessionId}.1`,
          method: 'GET',
          path: '/api/v1/venue/positions',
          query: { symbol: 'BTC-PERP' },
        },
        {
          kind: 'ui.input',
          seq: 2,
          tMs: 20,
          ts: Date.now(),
          target: { tag: 'input', name: 'password' },
          redacted: true,
          length: s.userPwd.length,
        },
        { kind: 'ui.input', seq: 3, tMs: 25, ts: Date.now(), target: { tag: 'input', name: 'secretNote' }, value: s.pemPriv },
        {
          kind: 'ui.input',
          seq: 4,
          tMs: 30,
          ts: Date.now(),
          target: { tag: 'input', testId: 'size' },
          allowlistedTradeField: true,
          value: '1.75',
        },
        {
          kind: 'storage.seed',
          seq: 5,
          tMs: 35,
          ts: Date.now(),
          area: 'localStorage',
          key: 'intafaced.kept-trading-key:u1',
          value: s.hexPriv,
        },
        { kind: 'storage.seed', seq: 6, tMs: 36, ts: Date.now(), area: 'localStorage', key: 'intafaced.look.scheme', value: 'dark' },
        {
          kind: 'belief',
          seq: 7,
          tMs: 40,
          ts: Date.now(),
          snapshot: {
            route: '/trade',
            product: 'desk',
            mode: 'test',
            signedIn: true,
            account: { equity: '1000.00', cash: '500.00', free: '750.00' },
            positions: [{ symbol: 'BTC-PERP', side: 'long', size: '1.75', entry: '90000', mark: '91000', unrealisedPnl: '1750' }],
            ordersCount: 0,
            openOrderIds: [],
            holdsCount: 0,
            copyAt: 'none',
            market: 'BTC-PERP',
            quote: { symbol: 'BTC-PERP', mark: '91000', bid: '90999', ask: '91001' },
          },
        },
      ],
    },
  });
  assert.equal(ingestRes.status, 204);

  // 2. Cross-viewer spoofing: Bob attempting to append to Alice's sessionId gets 403!
  const spoofIngest = await request(port, REWIND_INGEST_PATH, {
    method: 'POST',
    headers: bobH,
    body: { sessionId, events: [{ kind: 'ui.nav', seq: 99, route: '/poisoned' }] },
  });
  assert.equal(spoofIngest.status, 403);

  // Cross-viewer spoofing on API x-beta-rid must also be ignored and NEVER write into Alice's tape!
  const spoofApi = await request(port, '/api/v1/venue/positions', {
    headers: { ...bobH, 'x-beta-rid': `${sessionId}.99` },
  });
  assert.equal(spoofApi.status, 200);

  // 3. Alice's real proxied API requests (Brotli, gzip, projections, together, submit POST, and ignored /__beta/code).
  assert.equal((await request(port, '/api/v1/venue/positions', { headers: { ...aliceH, 'x-beta-rid': `${sessionId}.1` } })).status, 200);
  assert.equal(
    (
      await request(port, '/api/v1/together?ask=%2Fapi%2Fv1%2Fvenue%2Fpositions&ask=%2Fapi%2Fidentity%2Ftrpc%2Fauth.login', {
        headers: { ...aliceH, 'x-beta-rid': `${sessionId}.2` },
      })
    ).status,
    200,
  );
  assert.equal(
    (await request(port, '/api/protocol/trpc/embeddedWallet.status', { headers: { ...aliceH, 'x-beta-rid': `${sessionId}.3` } })).status,
    200,
  );
  assert.equal(
    (
      await request(port, '/api/identity/trpc/auth.refresh', {
        method: 'POST',
        headers: { ...aliceH, 'x-beta-rid': `${sessionId}.4` },
        body: { refreshToken: s.apiKey },
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await request(port, '/api/v1/venue/submit', {
        method: 'POST',
        headers: { ...aliceH, 'x-beta-rid': `${sessionId}.5` },
        body: { symbol: 'BTC-PERP', size: '0.5', signature: s.hexPriv, signerTicket: s.signerTicket },
      })
    ).status,
    200,
  );

  // /__beta/code?for=... returns Alice's own code to her browser, NEVER recorded in rewind.
  const codeRes = await request(port, `${OWN_CODE_PATH}?for=${encodeURIComponent(aliceEmail)}&purpose=signup-code`, {
    headers: { ...aliceH, 'x-beta-rid': `${sessionId}.6` },
  });
  assert.equal(codeRes.status, 200);
  assert.equal(JSON.parse(codeRes.text).code, s.mailedCode);

  // Every single request that reached upstream must have had x-beta-rid stripped!
  assert.ok(seenHeaders.length >= 6);
  for (const h of seenHeaders) {
    assert.equal(h.headers['x-beta-rid'], undefined, `x-beta-rid leaked upstream on ${h.url}`);
  }

  const flushed = await front.flushRewind();
  assert.equal(flushed.ok, true);

  // Verify ZERO planted secret bytes exist ANYWHERE on disk (raw or gunzipped)!
  const disk = collectAllDiskText(rewindDir);
  assert.ok(disk.length > 0);
  for (const { file, text } of disk) {
    for (const [name, secret] of Object.entries(s)) {
      assertNotOnDisk({ file, text }, name, secret);
    }
    assert.equal(text.includes('/poisoned'), false, `spoofed event from bob leaked into ${file}`);
  }

  // Reconstruct full tape and verify joined events + projected/allowlisted HTTP bodies!
  const store = new RewindStore({ dir: rewindDir });
  const tape = store.loadSessionTape(sessionId);
  assert.ok(tape);
  assert.equal(tape.header.servedCommit, 'abcdef123456');
  assert.equal(tape.header.route, '/trade?symbol=BTC-PERP');
  assert.equal(tape.httpByRid[`${sessionId}.99`], undefined, 'bob spoofed rid was ignored');
  assert.equal(tape.httpByRid[`${sessionId}.6`], undefined, '/__beta/code was never tapped');

  // Joined client http.start event has server Brotli response body attached!
  const joinedPos = tape.events.find((e) => e.kind === 'http.start' && e.rid === `${sessionId}.1`);
  assert.equal(joinedPos.body.positions[0].symbol, 'BTC-PERP');
  const standIn = standInAddresses(store.getSalt(), PUBLIC_WALLET_ADDR);
  assert.match(standIn, /^0x[0-9a-f]{40}$/);
  assert.equal(joinedPos.body.positions[0].owner, standIn);
  assert.equal(joinedPos.body.debug, `${REDACTED} ${REDACTED} ${REDACTED}`);

  // Together response scrubbed per-ask independently.
  const together = tape.httpByRid[`${sessionId}.2`].body;
  assert.equal(together.answers[0].body.positions[0].symbol, 'ETH-USD');
  assert.equal(together.answers[0].body.leak, REDACTED);
  assert.deepEqual(together.answers[1], { status: 200, omitted: true, reason: 'not_allowlisted' });

  // Wallet projection dropped signerTicket. The address is the same stand-in as in the positions, and its own is nowhere on disk.
  const wallet = tape.httpByRid[`${sessionId}.3`].body;
  assert.equal(wallet.address, standIn);
  for (const { file, text } of disk) assert.equal(text.toLowerCase().includes(PUBLIC_WALLET_ADDR.toLowerCase()), false, file);
  assert.equal('signerTicket' in wallet, false);

  // Auth refresh projection dropped JWT/email, kept tier/trd.
  const auth = tape.httpByRid[`${sessionId}.4`].body;
  assert.equal(auth.authenticated, true);
  assert.equal(auth.tier, 'full');
  assert.equal(auth.trd, true);

  // Submit POST kept safe fields and redacted signature/signerTicket.
  const submit = tape.httpByRid[`${sessionId}.5`];
  assert.equal(submit.reqBody.symbol, 'BTC-PERP');
  assert.equal(submit.reqBody.signature, REDACTED);
  assert.equal(submit.reqBody.signerTicket, REDACTED);

  // Client ui.input & storage.seed scrubbing preserved fields & masked secrets cleanly.
  const uiInputs = tape.events.filter((e) => e.kind === 'ui.input');
  assert.equal(uiInputs.length, 3);
  assert.equal(uiInputs[0].redacted, true);
  assert.equal(uiInputs[0].length, s.userPwd.length);
  assert.equal(uiInputs[1].redacted, true);
  assert.equal('value' in uiInputs[1], false);
  assert.equal(uiInputs[2].value, '1.75');
  const storageSeeds = tape.events.filter((e) => e.kind === 'storage.seed');
  assert.equal(storageSeeds.length, 1);
  assert.equal(storageSeeds[0].key, 'intafaced.look.scheme');

  // Verify scrubEvent directly handles ui.input and storage.seed.
  assert.equal(scrubEvent({ kind: 'storage.seed', area: 'localStorage', key: 'forbidden', value: 'x' }), null);
  const directInput = scrubEvent({ kind: 'ui.input', seq: 1, tMs: 5, ts: 10, target: { tag: 'input' }, value: 'secret' });
  assert.equal(directInput.kind, 'ui.input');
  assert.equal(directInput.redacted, true);
  assert.equal('value' in directInput, false);
});

// Catches: frontApp touching live ~/.intafaced/beta/rewind under node --test (project-state#5648).
test('frontApp refuses live rewindDir under node --test', (t) => {
  const dir = makeTempDir(t);
  assert.throws(() => frontApp({ dir, rewindDir: LIVE_REWIND_DIR }), /live beta's rewindDir /);
});

// Catches: scrubber/probe/store/worker updates failing to restart intafaced-beta-front.service, or archiveServedBuild failing to archive/prune 7-day builds (project-state#5648).
test('syncFront fingerprint tracks rewind sibling files and archiveServedBuild archives and prunes 7-day builds', (t) => {
  const home = makeTempDir(t);
  const paths = betaPaths(home);
  const betaDir = path.join(paths.checkout, 'tooling', 'beta');
  fs.mkdirSync(betaDir, { recursive: true });
  fs.mkdirSync(path.dirname(paths.frontUnit), { recursive: true });

  const frontFile = path.join(betaDir, 'beta-front.mjs');
  const scrubFile = path.join(betaDir, 'beta-rewind-scrub.mjs');
  fs.writeFileSync(frontFile, '// front v1\n');
  fs.writeFileSync(paths.frontUnit, 'old unit');

  const fpOnlyFront = frontFingerprint(paths.checkout);
  assert.match(fpOnlyFront, /^[0-9a-f]{64}$/);
  assert.equal(
    syncFront(paths, () => ({ status: 0 })),
    'install',
  );
  assert.equal(
    syncFront(paths, () => ({ status: 0 })),
    'keep',
  );

  // Adding or editing beta-rewind-scrub.mjs changes the fingerprint and forces a restart.
  fs.writeFileSync(scrubFile, '// scrub v1\n');
  const fpWithScrub1 = frontFingerprint(paths.checkout);
  assert.notEqual(fpWithScrub1, fpOnlyFront);
  assert.equal(
    syncFront(paths, () => ({ status: 0 })),
    'restart',
  );
  assert.equal(
    syncFront(paths, () => ({ status: 0 })),
    'keep',
  );

  fs.writeFileSync(scrubFile, '// scrub v2\n');
  const fpWithScrub2 = frontFingerprint(paths.checkout);
  assert.notEqual(fpWithScrub2, fpWithScrub1);
  assert.equal(
    syncFront(paths, () => ({ status: 0 })),
    'restart',
  );

  // archiveServedBuild archives apps/customer/dist with meta.json and prunes builds older than 7 days.
  const distDir = path.join(paths.checkout, 'apps', 'customer', 'dist');
  fs.mkdirSync(path.join(distDir, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(distDir, 'index.html'), TEST_HTML);
  fs.writeFileSync(path.join(distDir, 'assets', 'app-123.js'), 'console.log(1);');

  const now = Date.UTC(2026, 11, 25, 12, 0, 0);
  const oldSha = '111111111111';
  const freshSha = '222222222222';
  const curSha = '333333333333';

  const buildsDir = path.join(paths.root, 'rewind', 'builds');
  fs.mkdirSync(path.join(buildsDir, oldSha), { recursive: true, mode: 0o700 });
  fs.writeFileSync(
    path.join(buildsDir, oldSha, 'meta.json'),
    JSON.stringify({ sha: oldSha, archivedAt: new Date(now - RETENTION_MS - 60_000).toISOString() }),
  );
  fs.mkdirSync(path.join(buildsDir, freshSha), { recursive: true, mode: 0o700 });
  fs.writeFileSync(
    path.join(buildsDir, freshSha, 'meta.json'),
    JSON.stringify({ sha: freshSha, archivedAt: new Date(now - RETENTION_MS + 3_600_000).toISOString() }),
  );

  const res = archiveServedBuild(paths, curSha, { now });
  assert.equal(res.archived, true);
  assert.equal(res.dir, path.join(buildsDir, curSha));
  assert.deepEqual(res.prunedBuilds, [oldSha]);
  assert.equal(fs.existsSync(path.join(buildsDir, oldSha)), false, 'build older than 7 days is pruned');
  assert.equal(fs.existsSync(path.join(buildsDir, freshSha)), true, 'build within 7 days survives');
  assert.equal(fs.existsSync(path.join(buildsDir, curSha, 'index.html')), true);
  assert.equal(fs.existsSync(path.join(buildsDir, curSha, 'assets', 'app-123.js')), true);
  assert.equal(fs.statSync(path.join(buildsDir, curSha)).mode & 0o777, 0o700);
  const meta = JSON.parse(fs.readFileSync(path.join(buildsDir, curSha, 'meta.json'), 'utf8'));
  assert.equal(meta.sha, curSha);
  assert.equal(meta.archivedAt, new Date(now).toISOString());
});

// Catches: a fast browser clock extending retention after recording stops (project-state#5648).
test('an idle beta expires old recordings by receipt time without archiving another build', (t) => {
  const paths = betaPaths(makeTempDir(t));
  const dir = path.join(paths.root, 'rewind');
  const dist = path.join(paths.checkout, 'apps', 'customer', 'dist');
  fs.mkdirSync(dist, { recursive: true });
  fs.writeFileSync(path.join(dist, 'index.html'), TEST_HTML);
  const now = Date.UTC(2026, 11, 25, 9);
  const expired = now - RETENTION_MS - 3_600_000;
  const fresh = now - RETENTION_MS + 3_600_000;
  const store = new RewindStore({ dir });
  for (const ts of [expired, fresh]) {
    const result = store.appendEvents({
      actor: 'a_0000000000000001',
      sessionId: 'idle_fixture',
      ts,
      events: [{ kind: 'ui.press', ts: now + 60_000 }],
    });
    assert.equal(result.hourKey, hourKeyOf(ts));
  }
  const result = archiveServedBuild(paths, null, { now });
  assert.equal(result.archived, false);
  assert.equal(fs.existsSync(path.join(dir, 'builds')), false);
  assert.deepEqual(result.prunedRewind.deletedHours, [hourKeyOf(expired)]);
  assert.equal(fs.existsSync(path.join(dir, hourKeyOf(expired))), false);
  assert.equal(fs.existsSync(path.join(dir, hourKeyOf(fresh))), true);
});

// Catches: revoking a viewer failing to delete their rewind tapes, deleting another viewer's tapes, or creating rewind/ when rewind was never used (project-state#5648).
test('purgeRevokedRewindTapes deletes viewer A tapes while preserving viewer B and skips missing rewindDir', (t) => {
  const unusedDir = path.join(makeTempDir(t), 'rewind');
  const aliceToken = viewerToken('alice@example.org');
  const bobToken = viewerToken('bob@example.org');

  const skipped = purgeRevokedRewindTapes(unusedDir, aliceToken);
  assert.equal(skipped.skipped, true);
  assert.equal(fs.existsSync(unusedDir), false, 'must never create rewindDir on revoke when rewind was unused');

  const rewindDir = path.join(makeTempDir(t), 'rewind');
  const store = new RewindStore({ dir: rewindDir });
  const salt = store.getSalt();
  const actorA = actorHash(salt, aliceToken);
  const actorB = actorHash(salt, bobToken);
  const ts = Date.UTC(2026, 11, 25, 10, 30, 0);

  store.appendEvents({ sessionId: 'aaaaaaaaaaaaaaaaaaaaaaaa', actor: actorA, ts, events: [{ kind: 'ui.nav', route: '/trade' }] });
  store.storeHttpBody({
    sessionId: 'aaaaaaaaaaaaaaaaaaaaaaaa',
    actor: actorA,
    rid: 'aaaaaaaaaaaaaaaaaaaaaaaa.1',
    rawUrl: '/api/v1/venue/positions',
    status: 200,
    ok: true,
    contentType: 'application/json',
    rawBodyBuffer: Buffer.from(JSON.stringify({ positions: [{ symbol: 'BTC-PERP', size: '1' }] })),
    ts,
  });

  store.appendEvents({ sessionId: 'bbbbbbbbbbbbbbbbbbbbbbbb', actor: actorB, ts, events: [{ kind: 'ui.nav', route: '/home' }] });
  store.storeHttpBody({
    sessionId: 'bbbbbbbbbbbbbbbbbbbbbbbb',
    actor: actorB,
    rid: 'bbbbbbbbbbbbbbbbbbbbbbbb.1',
    rawUrl: '/api/v1/venue/positions',
    status: 200,
    ok: true,
    contentType: 'application/json',
    rawBodyBuffer: Buffer.from(JSON.stringify({ positions: [{ symbol: 'ETH-USD', size: '2' }] })),
    ts,
  });

  const purged = purgeRevokedRewindTapes(rewindDir, aliceToken);
  assert.equal(purged.skipped, false);
  assert.equal(purged.deletedSessions, 1);
  assert.equal(purged.deletedBlobs, 1);
  assert.equal(store.loadSessionTape('aaaaaaaaaaaaaaaaaaaaaaaa'), null);
  assert.ok(store.loadSessionTape('bbbbbbbbbbbbbbbbbbbbbbbb'));
  assert.equal(
    store.loadSessionTape('bbbbbbbbbbbbbbbbbbbbbbbb').httpByRid['bbbbbbbbbbbbbbbbbbbbbbbb.1'].body.positions[0].symbol,
    'ETH-USD',
  );
});
