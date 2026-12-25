import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { serveCustomer, staticCacheControl } from './local-test-site.mjs';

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
