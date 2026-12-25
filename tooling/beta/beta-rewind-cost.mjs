// Synthetic Chromium benchmark. No beta connection, installation, credentials or saved tapes.
// Alternate the order to reduce warmup bias. Report actual measurements, never gate a merge on timing.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { launchReplayBrowser } from './beta-rewind.mjs';
import { REWIND_INGEST_PATH, REWIND_PROBE_PATH, REWIND_PROBE_SCRIPT, withRewindProbe } from './beta-rewind-probe.mjs';
import { RewindStore } from './beta-rewind-store.mjs';
import { createRewindWorker } from './beta-rewind-worker.mjs';

const html = '<!doctype html><html data-money-mode="test"><head></head><body><button data-testid="quote">Refresh</button></body></html>';
const rawUrl = '/api/v1/venue/tickers';
const actor = 'a_0000000000000001';
const canaryContext = { viewerEmail: 'test@example.invalid', viewerToken: 'synthetic-viewer' };
const round = (n) => Number(n.toFixed(3));

function diskBytes(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).reduce((sum, entry) => {
    const file = path.join(dir, entry.name);
    return sum + (entry.isDirectory() ? diskBytes(file) : fs.statSync(file).size);
  }, 0);
}

async function measure(browser, cdp, enabled) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rewind-cost-'));
  const worker = enabled ? createRewindWorker({ dir }) : null;
  let requests = 0;
  let reads = 0;
  const uploaded = Promise.withResolvers();
  const server = http.createServer(async (req, res) => {
    if (req.url === '/') {
      res.setHeader('content-type', 'text/html');
      return res.end(withRewindProbe(html, enabled));
    }
    if (req.url === REWIND_PROBE_PATH) {
      res.setHeader('content-type', 'text/javascript');
      return res.end(REWIND_PROBE_SCRIPT);
    }
    if (req.url === REWIND_INGEST_PATH) {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = Buffer.concat(chunks);
      const { events, header, sessionId } = JSON.parse(body.toString());
      worker.appendEvents({ events, header, sessionId, actor, canaryContext, approxBytes: body.length });
      reads += events.filter((e) => e.kind === 'http.body').length;
      if (reads === 80) uploaded.resolve();
      return res.end();
    }
    if (req.url === rawUrl) {
      requests++;
      const tickers = Array.from({ length: 12 }, (_, i) => ({
        symbol: 'TEST-' + i,
        bid: '42.' + requests,
        ask: '43.' + requests,
      }));
      const rawBodyBuffer = Buffer.from(JSON.stringify({ tickers }));
      res.setHeader('content-type', 'application/json');
      res.end(rawBodyBuffer);
      const rid = req.headers['x-beta-rid'];
      if (worker && rid) {
        worker.storeHttpBody({
          sessionId: rid.split('.')[0],
          actor,
          rid,
          rawUrl,
          status: 200,
          ok: true,
          contentType: 'application/json',
          rawBodyBuffer,
          canaryContext,
        });
      }
      return;
    }
    res.writeHead(404);
    res.end();
  });
  const page = await browser.newPage();
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    await page.goto('http://127.0.0.1:' + server.address().port);
    await worker?.flush();
    const cpu = async () => {
      const { processInfo } = await cdp.send('SystemInfo.getProcessInfo');
      const { user, system } = process.cpuUsage();
      return { node: (user + system) / 1e6, browser: processInfo.reduce((s, p) => s + p.cpuTime, 0) };
    };
    const start = await cpu();
    const t0 = performance.now();
    const press = await page.evaluate(async (url) => {
      const button = document.querySelector('button');
      const samples = [];
      const t = performance.now();
      let mark;
      globalThis[Symbol.for('intafaced.beta.rewind.belief')]?.(() => ({
        route: '/desk',
        product: 'desk',
        positions: [],
        quote: { symbol: 'TEST-0', mark },
      }));
      for (let i = 0; i < 80; i++) {
        const before = performance.now();
        button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1 }));
        button.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1 }));
        samples.push(performance.now() - before);
        const answer = await (await fetch(url)).json();
        mark = answer.tickers[0].bid;
        await new Promise((resolve) => setTimeout(resolve, Math.max(0, t + (i + 1) * 250 - performance.now())));
      }
      return samples;
    }, rawUrl);
    // Allow the last periodic upload to finish. Count this drain in CPU cost, not in workload time.
    const elapsed = (performance.now() - t0) / 1000;
    if (enabled) {
      const timeout = setTimeout(() => uploaded.reject(new Error('missing final body event')), 8000);
      try {
        await uploaded.promise;
      } finally {
        clearTimeout(timeout);
      }
    }
    const drained = await worker?.flush();
    const end = await cpu();
    assert.equal(requests, 80);
    if (worker) {
      assert.ok(drained.ok && !drained.dropped && !drained.tripped);
      const store = new RewindStore({ dir });
      const sessions = store.listSessions();
      assert.equal(sessions.length, 1);
      const tape = store.loadSessionTape(sessions[0].sessionId);
      assert.equal(tape.events.filter((e) => e.kind === 'ui.press').length, press.length);
      assert.equal(tape.events.filter((e) => e.kind === 'http.body').length, requests);
      assert.equal(Object.keys(tape.httpByRid).length, requests);
    }
    const files = fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).length;
    return { enabled, elapsed, node: end.node - start.node, browser: end.browser - start.browser, size: diskBytes(dir), files, press };
  } finally {
    await page.close();
    server.close();
    await worker?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function summarize(samples) {
  const total = (key) => samples.reduce((s, r) => s + r[key], 0);
  const seconds = total('elapsed');
  const press = samples.flatMap((s) => s.press).sort((a, b) => a - b);
  return {
    pressP50Ms: round(press[Math.floor(press.length / 2)]),
    pressP95Ms: round(press[Math.floor(press.length * 0.95)]),
    nodeCorePct: round((100 * total('node')) / seconds),
    chromiumCorePct: round((100 * total('browser')) / seconds),
    totalCorePct: round((100 * (total('browser') + total('node'))) / seconds),
    tapeMBPerHour: round((3600 * total('size')) / seconds / 1e6),
    filesPerPhase: total('files') / samples.length,
  };
}

const browser = await launchReplayBrowser();
try {
  const cdp = await browser.newBrowserCDPSession();
  const rows = [];
  for (const enabled of [false, true, true, false]) rows.push(await measure(browser, cdp, enabled));
  const off = summarize(rows.filter((s) => !s.enabled));
  const on = summarize(rows.filter((s) => s.enabled));
  const delta = Object.fromEntries(Object.keys(on).map((k) => [k, round(on[k] - off[k])]));
  console.log('REWIND cost at 4 synthetic presses and 4 ticker reads per second', JSON.stringify({ off, on, delta }));
} finally {
  await browser.close();
}
