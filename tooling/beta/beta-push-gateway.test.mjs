import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { generateVAPIDKeys } from 'web-push';
import {
  ALLOWED_PUSH_KINDS,
  buildWirePayload,
  createPushGatewayServer,
  ensurePushSecrets,
  isAllowedPushHostname,
  isPublicIp,
  parsePushEndpoint,
  parsePushSubscription,
  PushIdempotencyStore,
  sendEncryptedWebPush,
} from './beta-push-gateway.mjs';

function makeClientKeys() {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  return {
    p256dh: ecdh.getPublicKey().toString('base64url'),
    auth: crypto.randomBytes(16).toString('base64url'),
  };
}

function makeSub(endpoint) {
  return JSON.stringify({ endpoint, keys: makeClientKeys() });
}

async function postJson(url, { headers = {}, body }) {
  return await new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = http.request(
      {
        hostname: u.hostname,
        port: u.port,
        path: u.pathname,
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({ status: res.statusCode, json: text ? JSON.parse(text) : null });
        });
      },
    );
    req.on('error', reject);
    req.end(typeof body === 'string' ? body : JSON.stringify(body));
  });
}

test('closed browser vendor host allowlist permits only Google, Mozilla, Apple, and Microsoft over HTTPS:443', () => {
  const allowed = [
    'https://fcm.googleapis.com/fcm/send/abc123',
    'https://jmt17.google.com/fcm/send/brave-device-1',
    'https://android.googleapis.com/gcm/send/xyz',
    'https://updates.push.services.mozilla.com/wpush/v2/tok',
    'https://push.services.mozilla.com/wpush/v2/tok',
    'https://web.push.apple.com/QBS123456',
    'https://api.push.apple.com/3/device/abc',
    'https://wns2-bl2p.notify.windows.com/w/?token=abc',
    'https://db5p.notify.windows.com/w/?token=xyz',
  ];
  for (const endpoint of allowed) {
    assert.ok(parsePushEndpoint(endpoint), `expected allowed: ${endpoint}`);
  }

  const blocked = [
    'http://fcm.googleapis.com/fcm/send/abc', // plain HTTP
    'https://fcm.googleapis.com:8443/fcm/send/abc', // non-443 port
    'https://user:pass@fcm.googleapis.com/fcm/send/abc', // credentials in URL
    'https://fcm.googleapis.com/', // empty path
    'https://fcm.googleapis.com.evil.com/fcm/send/abc', // suffix bypass
    'https://evilnotify.windows.com/w/?token=abc', // missing dot boundary
    'https://a.b.notify.windows.com/w/?token=abc', // nested subdomain
    'https://127.0.0.1/push',
    'https://localhost/push',
    'https://169.254.169.254/latest/meta-data/',
    'https://[::1]/push',
    'https://example.com/push',
    'https://fcm.googleapis.com./fcm/send/abc', // trailing dot
  ];
  for (const endpoint of blocked) {
    assert.equal(parsePushEndpoint(endpoint), null, `expected blocked: ${endpoint}`);
  }
  assert.equal(isAllowedPushHostname('127.0.0.1'), false);
  assert.equal(isAllowedPushHostname(''), false);
});

test('isPublicIp rejects loopback, private, link-local, metadata, CGNAT, ULA, and IPv4-mapped private IPv6', () => {
  for (const bad of [
    '127.0.0.1',
    '10.0.0.1',
    '172.16.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '192.0.2.1',
    '::1',
    '::',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    '::ffff:127.0.0.1',
    '::ffff:169.254.169.254',
    '::ffff:10.0.0.5',
    '64:ff9b::127.0.0.1',
    '2001:db8::1',
  ]) {
    assert.equal(isPublicIp(bad), false, `expected non-public: ${bad}`);
  }
  for (const good of ['142.250.190.10', '34.117.59.81', '17.188.166.10', '2607:f8b0:4005:80b::200e']) {
    assert.equal(isPublicIp(good), true, `expected public: ${good}`);
  }
});

test('buildWirePayload carries only screen sentence and safe same-site href, never private metadata', () => {
  const payload = buildWirePayload({
    kind: 'trade.urgent.no_stop',
    title: 'BTC has no stop',
    body: 'BTC has no stop. Its worst day this year would cost you $41.85.',
    data: { href: '/trade/futures?symbol=BTC-PERP&stop=1', userId: 'secret-user', notificationId: 'n-1' },
  });
  assert.deepEqual(payload, {
    title: 'BTC has no stop',
    body: 'BTC has no stop. Its worst day this year would cost you $41.85.',
    href: '/trade/futures?symbol=BTC-PERP&stop=1',
  });

  // Unsafe external or protocol-relative href is dropped.
  const evil = buildWirePayload({
    kind: 'trade.urgent.no_stop',
    title: 'BTC has no stop',
    body: 'BTC has no stop.',
    data: { href: 'https://evil.example/steal' },
  });
  assert.deepEqual(evil, { title: 'BTC has no stop', body: 'BTC has no stop.' });
  assert.equal('href' in evil, false);

  // Amounts travel only beside the text without them, and a danger is never one that can wait.
  const fill = { title: 'Order filled', body: 'buy 2 ETH', quiet: { title: 'Order filled', body: 'buy •••• ETH' }, calm: true };
  assert.deepEqual(buildWirePayload(fill), {
    title: 'Order filled',
    body: 'buy •••• ETH',
    full: { title: 'Order filled', body: 'buy 2 ETH' },
    calm: true,
  });

  // The rest of the wire payload is strictly { title, body, href? } — never adds kind or extra metadata even for verify.
  const verify = buildWirePayload({
    title: 'Confirm notifications',
    body: 'Code 123456',
    data: { href: null, userId: 'u-1' },
  });
  assert.deepEqual(verify, { title: 'Confirm notifications', body: 'Code 123456' });
  assert.equal('kind' in verify, false);

  // A time that the text names goes along for the device to write in its own, and nothing that the text doesn't say already.
  const body = 'It can leave from 1 January 2027 at 11:24 UTC.';
  const moment = { text: '1 January 2027 at 11:24 UTC', at: 1_798_802_640_000 };
  assert.deepEqual(buildWirePayload({ title: 'T', body, moment: { ...moment, account: 'secret' } }), { title: 'T', body, moment });
  for (const bad of [
    null,
    'x',
    {},
    { ...moment, at: 'soon' },
    { ...moment, at: -1 },
    { ...moment, text: '' },
    { ...moment, text: 'secret' },
  ])
    assert.deepEqual(buildWirePayload({ title: 'T', body, moment: bad }), { title: 'T', body });

  // Control characters in href are stripped.
  const crlf = buildWirePayload({
    title: 'T',
    body: 'B',
    data: { href: '/trade/futures?symbol=BTC-PERP\r\nX-Injected: 1' },
  });
  assert.deepEqual(crlf, { title: 'T', body: 'B' });
});

test('the gateway takes exactly the kinds the service sends to a phone', () => {
  const file = new URL('../../services/svc-notify/src/channels/channel.ts', import.meta.url);
  const list = /const PHONE_KINDS[^{]*\{([^}]*)\}/.exec(fs.readFileSync(file, 'utf8'))?.[1] ?? '';
  const kinds = [...list.matchAll(/^\s*'([^']+)':/gm)].map((one) => one[1]);
  assert.ok(kinds.length > 10);
  assert.deepEqual([...ALLOWED_PUSH_KINDS].sort(), kinds.sort());
});

test('ensurePushSecrets creates VAPID keypair and token once with mode 0600 and reuses them', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-push-secrets-'));
  try {
    const file = path.join(dir, 'push-gateway.json');
    const first = await ensurePushSecrets(file);
    assert.ok(first.publicKey.length >= 60);
    assert.ok(first.privateKey.length >= 30);
    assert.ok(first.token.length >= 32);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);

    const second = await ensurePushSecrets(file);
    assert.deepEqual(second, first);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('sendEncryptedWebPush uses maintained web-push RFC 8291/8292 encryption, pins validated IP, and rejects DNS rebinding', async () => {
  const vapid = { ...generateVAPIDKeys(), subject: 'mailto:beta-push@intafaced.com' };
  const sub = parsePushSubscription(makeSub('https://fcm.googleapis.com/fcm/send/test-device-1'));
  assert.ok(sub);

  // DNS rebinding to private IP must fail before any HTTPS request is made.
  let called = 0;
  const rebound = await sendEncryptedWebPush({
    subscription: sub,
    wirePayload: { title: 'BTC has no stop', body: 'BTC has no stop.' },
    vapid,
    lookup: async () => [{ address: '127.0.0.1', family: 4 }],
    requestImpl: () => {
      called += 1;
      throw new Error('must not connect');
    },
  });
  assert.equal(rebound.ok, false);
  assert.equal(rebound.status, 422);
  assert.equal(rebound.code, 'non_public_ip');
  assert.equal(called, 0);

  // Valid public IP sends encrypted aes128gcm ciphertext with VAPID Authorization header.
  let capturedOpts = null;
  let capturedBody = null;
  const ok = await sendEncryptedWebPush({
    subscription: sub,
    wirePayload: { title: 'BTC has no stop', body: 'BTC has no stop. Its worst day this year would cost you $41.85.' },
    vapid,
    lookup: async () => [{ address: '142.250.190.10', family: 4 }],
    requestImpl: (opts, cb) => {
      capturedOpts = opts;
      const chunks = [];
      return {
        on() {},
        write(b) {
          chunks.push(Buffer.isBuffer(b) ? b : Buffer.from(b));
        },
        end() {
          capturedBody = Buffer.concat(chunks);
          const handlers = {};
          const res = {
            statusCode: 201,
            on(ev, fn) {
              handlers[ev] = fn;
            },
            destroy() {},
          };
          cb(res);
          handlers.end?.();
        },
      };
    },
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.status, 201);
  assert.equal(capturedOpts.hostname, 'fcm.googleapis.com');
  assert.equal(capturedOpts.servername, 'fcm.googleapis.com');
  assert.equal(capturedOpts.headers['Content-Encoding'], 'aes128gcm');
  assert.match(String(capturedOpts.headers.Authorization), /^vapid t=/);
  // Ciphertext must NOT contain the plaintext sentence.
  assert.equal(capturedBody.toString('utf8').includes('BTC has no stop'), false);

  // Upstream 504 Gateway Timeout is ambiguous: must NOT mark definitelyUnsent so reservation stays locked.
  const gwTimeout = await sendEncryptedWebPush({
    subscription: sub,
    wirePayload: { title: 'BTC has no stop', body: 'BTC has no stop.' },
    vapid,
    lookup: async () => [{ address: '142.250.190.10', family: 4 }],
    requestImpl: (_opts, cb) => ({
      on() {},
      write() {},
      end() {
        const handlers = {};
        cb({
          statusCode: 504,
          on(ev, fn) {
            handlers[ev] = fn;
          },
          destroy() {},
        });
        handlers.end?.();
      },
    }),
  });
  assert.equal(gwTimeout.ok, false);
  assert.equal(gwTimeout.definitelyUnsent, false);
});

test('gateway enforces auth, closed host list, idempotency across retries/restarts/crashes, 404/410 mapping, and secret-free logs', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-push-gw-'));
  const dedupFile = path.join(dir, 'dedup.jsonl');
  const secrets = await ensurePushSecrets(path.join(dir, 'secrets.json'));
  const logs = [];
  const calls = [];
  let mode = 'ok';
  let releaseFirst = null;
  let firstStarted = null;
  const startedPromise = new Promise((resolve) => {
    firstStarted = resolve;
  });

  const dedupStore = new PushIdempotencyStore(dedupFile);
  const server = createPushGatewayServer({
    secrets,
    dedupStore,
    log: (line) => logs.push(line),
    sendPush: async (args) => {
      calls.push(args);
      if (mode === '404') return { ok: false, gone: true, status: 410, upstreamStatus: 404, definitelyUnsent: true };
      if (mode === '410') return { ok: false, gone: true, status: 410, upstreamStatus: 410, definitelyUnsent: true };
      if (mode === 'timeout') return { ok: false, retryable: true, status: 504, code: 'upstream_timeout' };
      if (calls.length === 1) {
        firstStarted?.();
        await new Promise((resolve) => {
          releaseFirst = resolve;
        });
      }
      return { ok: true, status: 201, id: `msg-${calls.length}` };
    },
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const goodSub = makeSub('https://fcm.googleapis.com/fcm/send/real-device-token-secret');

  try {
    // Wrong token -> 401
    const unauth = await postJson(`${baseUrl}/push`, {
      headers: { authorization: 'Bearer wrong', 'idempotency-key': 'k-unauth' },
      body: { channel: 'push', kind: 'trade.urgent.no_stop', to: goodSub, title: 'T', body: 'B' },
    });
    assert.equal(unauth.status, 401);

    // Non-urgent or missing kind -> 422 kind_not_allowed, zero outbound sends
    for (const badKind of [undefined, 'wallet.received', 'transfer.received', 'news.product', 'trade.urgent.promo']) {
      const refused = await postJson(`${baseUrl}/push`, {
        headers: { authorization: `Bearer ${secrets.token}`, 'idempotency-key': `k-bad-kind-${String(badKind)}` },
        body: { channel: 'push', ...(badKind === undefined ? {} : { kind: badKind }), to: goodSub, title: 'Filled', body: 'Filled 1 BTC' },
      });
      assert.equal(refused.status, 422, `expected 422 for kind=${String(badKind)}`);
      assert.equal(refused.json.error, 'kind_not_allowed');
    }
    assert.equal(calls.length, 0);

    // SSRF host -> 422, zero outbound sends
    const ssrf = await postJson(`${baseUrl}/push`, {
      headers: { authorization: `Bearer ${secrets.token}`, 'idempotency-key': 'k-ssrf' },
      body: { channel: 'push', kind: 'trade.urgent.no_stop', to: makeSub('https://internal.corp/steal'), title: 'T', body: 'B' },
    });
    assert.equal(ssrf.status, 422);
    assert.equal(ssrf.json.error, 'endpoint_not_allowed');
    assert.equal(calls.length, 0);

    // Concurrent + sequential retries with the same Idempotency-Key send strictly ONCE
    const at = Date.now() - 3_600_000;
    const reqBody = {
      at,
      channel: 'push',
      to: goodSub,
      kind: 'trade.urgent.no_stop',
      severity: 'action',
      title: 'BTC has no stop',
      body: 'BTC has no stop. Its worst day this year would cost you $41.85.',
      data: { href: '/trade/futures?symbol=BTC-PERP&stop=1', userId: 'private-user' },
    };
    const p1 = postJson(`${baseUrl}/push`, {
      headers: { authorization: `Bearer ${secrets.token}`, 'idempotency-key': 'k-once' },
      body: reqBody,
    });
    await startedPromise;
    const p2 = postJson(`${baseUrl}/push`, {
      headers: { authorization: `Bearer ${secrets.token}`, 'idempotency-key': 'k-once' },
      body: reqBody,
    });
    // Also exercise direct in-flight coalescing before releasing p1.
    const coalesced = dedupStore.runOnce('k-once', async () => {
      throw new Error('must not run work while k-once is in flight');
    });
    releaseFirst?.();
    const [r1, r2, rCoalesced] = await Promise.all([p1, p2, coalesced]);
    assert.equal(r1.status, 201);
    assert.ok(r2.status === 200 || r2.status === 201);
    assert.equal(rCoalesced.status, 201);
    assert.equal(calls.length, 1);
    // Catches: a missing stop that a phone never hears of because it was off for 61 minutes, and one that it tells late as if it were now.
    assert.equal(calls[0].ttlSeconds, 3 * 86_400);
    assert.equal(calls[0].wirePayload.at, at);

    const r3 = await postJson(`${baseUrl}/push`, {
      headers: { authorization: `Bearer ${secrets.token}`, 'idempotency-key': 'k-once' },
      body: reqBody,
    });
    assert.equal(r3.status, 200);
    assert.equal(r3.json.deduplicated, true);
    assert.equal(calls.length, 1);

    // Restart with fresh PushIdempotencyStore loaded from disk still dedupes k-once even weeks later (no expiry)
    const reloaded = new PushIdempotencyStore(dedupFile, { now: () => Date.now() + 30 * 24 * 60 * 60_000 });
    assert.equal(reloaded.getAccepted('k-once'), 'msg-1');

    // Crash/timeout after send started: pending reservation stays durable on disk, retry returns 409 (indeterminate, never 200), zero duplicate sends.
    mode = 'timeout';
    const beforeTimeoutCalls = calls.length;
    const rTimeout = await postJson(`${baseUrl}/push`, {
      headers: { authorization: `Bearer ${secrets.token}`, 'idempotency-key': 'k-crash-mid-send' },
      body: reqBody,
    });
    assert.equal(rTimeout.status, 504);
    assert.equal(calls.length, beforeTimeoutCalls + 1);
    const reloadedAfterCrash = new PushIdempotencyStore(dedupFile);
    assert.equal(reloadedAfterCrash.getAccepted('k-crash-mid-send'), null);
    mode = 'ok';
    const rAfterTimeout = await postJson(`${baseUrl}/push`, {
      headers: { authorization: `Bearer ${secrets.token}`, 'idempotency-key': 'k-crash-mid-send' },
      body: reqBody,
    });
    assert.equal(rAfterTimeout.status, 409);
    assert.equal(rAfterTimeout.json.error, 'delivery_outcome_unknown');
    assert.equal(calls.length, beforeTimeoutCalls + 1);

    // Torn trailing journal line from an interrupted crash is repaired before appending so the next reservation is never corrupted.
    const tornFile = path.join(dir, 'torn.jsonl');
    fs.writeFileSync(
      tornFile,
      `${JSON.stringify({ key: 'k-before', id: 'id-1', state: 'accepted', at: 1 })}\n{"key":"k-torn","state":"pend`,
      { mode: 0o600 },
    );
    const repaired = new PushIdempotencyStore(tornFile);
    assert.equal(repaired.getAccepted('k-before'), 'id-1');
    let nextSends = 0;
    const firstAfterRepair = await repaired.runOnce('k-after-repair', async () => {
      nextSends += 1;
      return { accepted: false, definitelyUnsent: false, response: { status: 504, body: { error: 'upstream_timeout' } } };
    });
    assert.equal(firstAfterRepair.status, 504);
    const afterRestart = new PushIdempotencyStore(tornFile);
    const secondAfterRepair = await afterRestart.runOnce('k-after-repair', async () => {
      nextSends += 1;
      return { accepted: true, id: 'dup', response: { status: 201, body: { id: 'dup' } } };
    });
    assert.equal(secondAfterRepair.status, 409);
    assert.equal(nextSends, 1);

    // Corrupt complete line in the journal fails closed (throws) instead of silently starting empty.
    const corruptFile = path.join(dir, 'corrupt.jsonl');
    fs.writeFileSync(corruptFile, 'not-valid-json\n', { mode: 0o600 });
    assert.throws(() => new PushIdempotencyStore(corruptFile), /corrupt push idempotency journal/);

    // Upstream 404 and 410 both return HTTP 410 so svc-notify deletes the dead subscription
    mode = '404';
    const r404 = await postJson(`${baseUrl}/push`, {
      headers: { authorization: `Bearer ${secrets.token}`, 'idempotency-key': 'k-404' },
      body: reqBody,
    });
    assert.equal(r404.status, 410);
    assert.equal(r404.json.error, 'subscription_gone');

    mode = '410';
    const r410 = await postJson(`${baseUrl}/push`, {
      headers: { authorization: `Bearer ${secrets.token}`, 'idempotency-key': 'k-410' },
      body: reqBody,
    });
    assert.equal(r410.status, 410);

    // Verification code (`notify.channel.verify`) and `trade.urgent.forced_close` are allowed; wire payload never leaks `kind`.
    mode = 'ok';
    const beforeAllowed = calls.length;
    const rVerify = await postJson(`${baseUrl}/push`, {
      headers: { authorization: `Bearer ${secrets.token}`, 'idempotency-key': 'k-verify' },
      body: {
        channel: 'push',
        kind: 'notify.channel.verify',
        severity: 'action',
        to: goodSub,
        title: 'Confirm this address',
        body: 'Your confirmation code is 654321. It expires in 15 minutes.',
        data: { href: null, kind: 'notify.channel.verify', notificationId: 'verify:u:push' },
      },
    });
    assert.equal(rVerify.status, 201);
    assert.deepEqual(calls[beforeAllowed].wirePayload, {
      title: 'Confirm this address',
      body: 'Your confirmation code is 654321. It expires in 15 minutes.',
    });

    const rForced = await postJson(`${baseUrl}/push`, {
      headers: { authorization: `Bearer ${secrets.token}`, 'idempotency-key': 'k-forced' },
      body: { ...reqBody, kind: 'trade.urgent.forced_close' },
    });
    assert.equal(rForced.status, 201);

    // Logs must never leak token, privateKey, endpoint, title, or body
    const joined = logs.join('\n');
    for (const secret of [secrets.token, secrets.privateKey, 'real-device-token-secret', 'BTC has no stop', '$41.85']) {
      assert.equal(joined.includes(secret), false, `log leaked sensitive value: ${secret}`);
    }
  } finally {
    await new Promise((r) => server.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
