// Does a browser give back what it keeps? Real Safari (safaridriver), and Playwright's WebKit with and without a disk. node measure/cachetest.mjs
import { execSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { webkit } from 'playwright-core';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const server = http.createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end('<title>keeps</title>here'); });
await new Promise((up) => server.listen(4599, '127.0.0.1', up));
const url = 'http://127.0.0.1:4599/';
// As the app does it, and other ways beside it.
const puts = `(async () => {
  const c = await caches.open('store.a'), out = {};
  for (const [name, size] of [['small', 9000], ['large', 600000]]) {
    const bytes = crypto.getRandomValues(new Uint8Array(size > 65536 ? 65536 : size)), parts = []; for (let n = 0; n < size; n += bytes.length) parts.push(bytes);
    const blob = new Blob(parts, { type: 'image/png' });
    await c.put('/kept/' + name + '-blob', new Response(blob));
    await c.put('/kept/' + name + '-buffer', new Response(await blob.arrayBuffer(), { headers: { 'content-type': 'image/png' } }));
  }
  return 'put';
})()`;
const looks = `(async () => {
  const out = {};
  for (const name of ['small-blob', 'small-buffer', 'large-blob', 'large-buffer']) {
    const file = '/kept/' + name, size = async (f) => { try { const r = await f(); return r ? (await r.blob()).size : 'nothing'; } catch (e) { return String(e).slice(0, 80); } };
    out[name] = { asApp: await size(() => caches.match(file, { cacheName: 'store.a' })), open: await size(async () => (await caches.open('store.a')).match(file)), all: await size(() => caches.match(file)) };
  }
  out.keys = (await (await caches.open('store.a')).keys()).length; out.names = await caches.keys();
  return JSON.stringify(out);
})()`;
async function real() {
  try { execSync('sudo safaridriver --enable', { stdio: 'inherit' }); } catch (e) { console.log('enable', String(e).slice(0, 200)); }
  const d = spawn('safaridriver', ['-p', '4600'], { stdio: 'inherit' }); await wait(3000);
  const ask = async (method, at, body) => { const r = await fetch('http://127.0.0.1:4600' + at, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); const j = await r.json(); if (!r.ok) throw new Error(JSON.stringify(j).slice(0, 400)); return j.value; };
  try {
    const { sessionId, capabilities } = await ask('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'safari' } } }), s = '/session/' + sessionId;
    console.log('REAL SAFARI', capabilities.browserVersion);
    await ask('POST', s + '/timeouts', { script: 30000 });
    const run = (js) => ask('POST', s + '/execute/async', { script: `const done = arguments[arguments.length - 1]; ${js}.then(done, (e) => done('FAILED ' + e));`, args: [] });
    await ask('POST', s + '/url', { url }); console.log('SAFARI', await run(puts)); console.log('SAFARI same page', await run(looks));
    await ask('POST', s + '/url', { url: url + 'again' }); console.log('SAFARI next page', await run(looks));
    await ask('DELETE', s);
  } catch (e) { console.log('SAFARI ERROR', String(e).slice(0, 500)); }
  d.kill();
}
await real();
execSync('node measure/node_modules/playwright-core/cli.js install webkit', { stdio: 'inherit' });
for (const disk of [true, false]) {
  const b = disk ? null : await webkit.launch(), c = disk ? await webkit.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'wk-'))) : await b.newContext();
  let p = await c.newPage(); await p.goto(url); await p.evaluate(puts); console.log('SAFARI webkit disk', disk, 'same page', await p.evaluate(looks));
  const q = await c.newPage(); await p.close(); await q.goto(url); console.log('SAFARI webkit disk', disk, 'next page', await q.evaluate(looks));
  await c.close(); await b?.close();
}
server.close(); process.exit(0);
