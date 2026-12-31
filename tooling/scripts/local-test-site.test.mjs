import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { SITES, serveCustomer, staticCacheControl } from './local-test-site.mjs';

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.on('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

test('staticCacheControl caches hashed assets, coins, brand and manifest while keeping HTML and control files no-store', () => {
  assert.equal(staticCacheControl('/assets/app-123.js'), 'public, max-age=31536000, immutable');
  assert.equal(staticCacheControl('/coins/btc.svg'), 'public, max-age=86400');
  assert.equal(staticCacheControl('/voice/ggml-small-q5_1.bin'), 'public, max-age=86400');
  assert.equal(staticCacheControl('/brand/favicon.svg'), 'public, max-age=3600');
  assert.equal(staticCacheControl('/manifest.webmanifest'), 'public, max-age=3600');
  assert.equal(staticCacheControl('/push-sw.js'), 'no-store');
  assert.equal(staticCacheControl('/customer-deployment.json'), 'no-store');
  assert.equal(staticCacheControl('/index.html'), 'no-store');
});

test('serveCustomer sends cacheable headers for /assets/, /coins/, /brand/, /manifest.webmanifest and no-store for HTML and errors', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'local-test-site-cache-'));
  mkdirSync(join(dir, 'assets'), { recursive: true });
  mkdirSync(join(dir, 'brand'), { recursive: true });
  mkdirSync(join(dir, 'coins'), { recursive: true });
  writeFileSync(join(dir, 'index.html'), '<!doctype html><html><body>app</body></html>');
  writeFileSync(join(dir, 'assets', 'app-abc.js'), 'export const ok = 1;');
  writeFileSync(join(dir, 'brand', 'favicon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
  writeFileSync(join(dir, 'coins', 'btc.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
  writeFileSync(join(dir, 'manifest.webmanifest'), '{"name":"INTAFACED"}');
  writeFileSync(join(dir, 'push-sw.js'), '// sw');

  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const server = serveCustomer(port, {
    label: 'Customer',
    origin,
    dist: () => ({ dir, error: null }),
    headers: () => ({}),
  });
  await new Promise((resolve) => (server.listening ? resolve() : server.once('listening', resolve)));

  try {
    for (const [pathname, expectedStatus, expectedCache] of [
      ['/assets/app-abc.js', 200, 'public, max-age=31536000, immutable'],
      ['/coins/btc.svg', 200, 'public, max-age=86400'],
      ['/brand/favicon.svg', 200, 'public, max-age=3600'],
      ['/manifest.webmanifest', 200, 'public, max-age=3600'],
      ['/push-sw.js', 200, 'no-store'],
      ['/', 200, 'no-store'],
      ['/assets/missing.js', 404, 'no-store'],
    ]) {
      const res = await fetch(`${origin}${pathname}`);
      await res.arrayBuffer();
      assert.equal(res.status, expectedStatus, pathname);
      assert.equal(res.headers.get('cache-control'), expectedCache, pathname);
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
});

test('serveCustomer serves /voice/* with isolated wasm CSP, streams from voice asset dir, and 404s missing files', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'local-test-site-voice-dist-'));
  const voiceDir = mkdtempSync(join(tmpdir(), 'local-test-site-voice-assets-'));
  mkdirSync(join(dir, 'voice'), { recursive: true });
  writeFileSync(join(dir, 'index.html'), '<!doctype html><html><body>app</body></html>');
  writeFileSync(join(dir, 'voice', 'worker.js'), 'export const worker = 1;');
  writeFileSync(join(voiceDir, 'ggml-small-q5_1.bin'), 'model-bytes');

  const prev = process.env.INTAFACED_VOICE_ASSETS_DIR;
  process.env.INTAFACED_VOICE_ASSETS_DIR = voiceDir;
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const server = serveCustomer(port, {
    label: 'Customer',
    origin,
    dist: () => ({ dir, error: null }),
    headers: () => ({ 'content-security-policy': "default-src 'self'; script-src 'self'" }),
  });
  await new Promise((resolve) => (server.listening ? resolve() : server.once('listening', resolve)));

  try {
    const workerRes = await fetch(`${origin}/voice/worker.js`);
    assert.equal(workerRes.status, 200);
    assert.equal(await workerRes.text(), 'export const worker = 1;');
    assert.match(workerRes.headers.get('content-security-policy') ?? '', /script-src 'self' 'wasm-unsafe-eval'/);
    assert.match(workerRes.headers.get('content-security-policy') ?? '', /connect-src 'self'/);
    assert.equal(workerRes.headers.get('cache-control'), 'public, max-age=86400');

    const modelRes = await fetch(`${origin}/voice/ggml-small-q5_1.bin`);
    assert.equal(modelRes.status, 200);
    assert.equal(await modelRes.text(), 'model-bytes');
    assert.equal(modelRes.headers.get('content-type'), 'application/octet-stream');

    const missing = await fetch(`${origin}/voice/nope.bin`);
    assert.equal(missing.status, 404);
    assert.equal(await missing.text(), '');

    const root = await fetch(`${origin}/`);
    assert.equal(root.status, 200);
    assert.doesNotMatch(root.headers.get('content-security-policy') ?? '', /wasm-unsafe-eval/);
  } finally {
    if (prev === undefined) delete process.env.INTAFACED_VOICE_ASSETS_DIR;
    else process.env.INTAFACED_VOICE_ASSETS_DIR = prev;
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
    rmSync(voiceDir, { recursive: true, force: true });
  }
});

// Catches: a browser that hangs up while its live line is still being opened, which ended the server that hands out the app, for everybody.
test('a browser that hangs up while its line opens leaves the server standing', { timeout: 10_000 }, async () => {
  const upstream = createServer(() => {});
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  const asked = new Promise((resolve) => upstream.once('connection', resolve));
  const before = process.env.CUSTOMER_WS_URL;
  process.env.CUSTOMER_WS_URL = `http://127.0.0.1:${upstream.address().port}`;
  const port = await freePort();
  const server = serveCustomer(port, SITES.customer);
  await new Promise((resolve) => (server.listening ? resolve() : server.once('listening', resolve)));
  try {
    const gone = new Promise((resolve) => server.once('upgrade', (_req, socket) => socket.once('close', resolve)));
    const browser = connect(port, '127.0.0.1', () =>
      browser.write(`GET /ws/live HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`),
    );
    const line = await asked;
    browser.resetAndDestroy();
    await gone;
    assert.equal(server.listening, true);
    // The line behind it goes as well, so that nothing is left open for somebody who isn't there.
    await new Promise((resolve) => (line.destroyed ? resolve() : line.resume().once('close', resolve)));
  } finally {
    if (before === undefined) delete process.env.CUSTOMER_WS_URL;
    else process.env.CUSTOMER_WS_URL = before;
    await new Promise((resolve) => server.close(resolve));
    await new Promise((resolve) => upstream.close(resolve));
  }
});
