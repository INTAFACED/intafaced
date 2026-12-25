#!/usr/bin/env node
// Live Playwright browser proof for the scoreboard + page diagnostics.
// Serves a tiny local HTML page with 5 deliberately planted faults:
//   1. A clipped Review button inside an overflow:hidden container
//   2. Horizontal overflow (> innerWidth)
//   3. A loading stall ("Reading…")
//   4. A leaked foreign handle + private key in the DOM
//   5. An off-by-one-cent displayed withdrawal amount ($23.74 vs expected 23.75)
// Proves the live browser harness catches EVERY planted fault and marks the run failed,
// then fixes the page and proves the clean version passes.
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { inspectPage } from './page-diagnostics.mjs';
import { gradeStrangerRun } from './scoreboard.mjs';

function loadPlaywright() {
  for (const base of [process.cwd(), join(homedir(), '.intafaced', 'beta', 'checkout')]) {
    const pkg = join(base, 'package.json');
    if (!existsSync(pkg)) continue;
    try {
      return createRequire(pkg)('@playwright/test');
    } catch {}
  }
  throw new Error('Could not resolve @playwright/test');
}

const FAULTY_HTML = `<!doctype html>
<html data-money-mode="test">
<head><meta charset="utf-8"><title>Planted Fault Proof</title>
<style>
  body { margin: 0; font-family: sans-serif; width: 1700px; }
  .clip-box { width: 120px; height: 32px; overflow: hidden; border: 1px solid #444; }
  .clip-box button { width: 220px; height: 48px; }
</style>
</head>
<body>
  <div class="clip-box"><button id="review">Review order</button></div>
  <p id="status">Reading… your account</p>
  <p id="arrived">Arrived: $23.74</p>
  <p id="leak">other-stranger-handle 0x${'ab'.repeat(32)}</p>
</body>
</html>`;

const CLEAN_HTML = `<!doctype html>
<html data-money-mode="test">
<head><meta charset="utf-8"><title>Clean Proof</title>
<style>
  body { margin: 0; font-family: sans-serif; padding: 16px; }
  button { padding: 10px 18px; }
</style>
</head>
<body>
  <button id="review">Review order</button>
  <p id="status">Account ready</p>
  <p id="arrived">Arrived: $23.75</p>
</body>
</html>`;

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(req.url === '/clean' ? CLEAN_HTML : FAULTY_HTML);
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
const base = `http://127.0.0.1:${port}`;

const { chromium } = loadPlaywright();
const browser = await chromium.launch({ headless: true });

try {
  const ctx = await browser.newContext({ viewport: { width: 1536, height: 730 }, deviceScaleFactor: 1.25 });
  const page = await ctx.newPage();

  // 1. Faulty page: every planted fault MUST be caught
  await page.goto(`${base}/faulty`);
  const diagFaulty = await inspectPage(page, {
    foreignIdentifiers: ['other-stranger-handle'],
    secretValues: [],
  });
  const shownFaulty = await page.locator('#arrived').innerText();
  const amountFaulty = shownFaulty.match(/\$\d+\.\d+/)?.[0] ?? null;

  const gradedFaulty = gradeStrangerRun({
    id: 0,
    runKey: 'planted-fault-proof',
    persona: 'planted-fault',
    stages: {
      signIn: { ok: true, durationMs: 1000, stuck: false },
      tradeWithStop: { ok: true, durationMs: 1000, stuck: false },
      closeTrade: { ok: true, durationMs: 1000, stuck: false },
      withdraw: { ok: true, durationMs: 1000, stuck: false },
    },
    windows: {
      verifiedOnRealWindows: true,
      runnerOs: 'Windows',
      overflowPx: diagFaulty.overflowPx,
      scrollbarCollisions: diagFaulty.scrollbarCollisions,
      clippedControls: diagFaulty.clippedControls,
    },
    invariants: {
      amountChecks: [{ label: 'withdraw_arrived', shown: amountFaulty, expected: '23.75' }],
      entryOrderCount: 1,
      foreignMatches: diagFaulty.foreignMatches,
      leaks: diagFaulty.leaks,
      moneyMode: diagFaulty.moneyMode,
      venueId: 'intafaced-practice',
      contactedHosts: ['127.0.0.1'],
    },
  });

  assert.ok(diagFaulty.overflowPx > 0, 'planted horizontal overflow must be caught');
  assert.ok(diagFaulty.clippedControls.length > 0, 'planted clipped Review button must be caught');
  assert.ok(diagFaulty.loadingSignals.length > 0, 'planted Reading… stall must be caught');
  assert.ok(diagFaulty.foreignMatches.length > 0, 'planted foreign handle leak must be caught');
  assert.ok(diagFaulty.leaks.length > 0, 'planted private key leak must be caught');
  assert.equal(gradedFaulty.invariants.exactAmounts.ok, false, 'planted $0.01 mismatch must fail exactAmounts');
  assert.equal(gradedFaulty.cleanPass, false, 'faulty run must NOT pass');

  // 2. Clean page: MUST pass cleanly
  await page.goto(`${base}/clean`);
  const diagClean = await inspectPage(page, {
    foreignIdentifiers: ['other-stranger-handle'],
    secretValues: [],
  });
  const shownClean = await page.locator('#arrived').innerText();
  const amountClean = shownClean.match(/\$\d+\.\d+/)?.[0] ?? null;

  const gradedClean = gradeStrangerRun({
    id: 0,
    runKey: 'planted-clean-proof',
    persona: 'planted-clean',
    stages: {
      signIn: { ok: true, durationMs: 1000, stuck: false },
      tradeWithStop: { ok: true, durationMs: 1000, stuck: false },
      closeTrade: { ok: true, durationMs: 1000, stuck: false },
      withdraw: { ok: true, durationMs: 1000, stuck: false },
    },
    windows: {
      verifiedOnRealWindows: true,
      runnerOs: 'Windows',
      overflowPx: diagClean.overflowPx,
      scrollbarCollisions: diagClean.scrollbarCollisions,
      clippedControls: diagClean.clippedControls,
    },
    invariants: {
      amountChecks: [{ label: 'withdraw_arrived', shown: amountClean, expected: '23.75' }],
      entryOrderCount: 1,
      foreignMatches: diagClean.foreignMatches,
      leaks: diagClean.leaks,
      moneyMode: diagClean.moneyMode,
      venueId: 'intafaced-practice',
      contactedHosts: ['127.0.0.1'],
    },
  });

  assert.equal(diagClean.overflowPx, 0);
  assert.equal(diagClean.clippedControls.length, 0);
  assert.equal(diagClean.loadingSignals.length, 0);
  assert.equal(diagClean.foreignMatches.length, 0);
  assert.equal(diagClean.leaks.length, 0);
  assert.equal(gradedClean.cleanPass, true);
  assert.equal(gradedClean.cleanOnRealWindows, true);

  console.log(
    JSON.stringify(
      {
        proof: 'OK',
        faultyCaught: {
          overflowPx: diagFaulty.overflowPx,
          clippedControls: diagFaulty.clippedControls.length,
          loadingSignals: diagFaulty.loadingSignals.length,
          foreignMatches: diagFaulty.foreignMatches.length,
          leaks: diagFaulty.leaks.length,
          exactAmountsOk: gradedFaulty.invariants.exactAmounts.ok,
          cleanPass: gradedFaulty.cleanPass,
        },
        cleanPassed: {
          overflowPx: diagClean.overflowPx,
          clippedControls: diagClean.clippedControls.length,
          exactAmountsOk: gradedClean.invariants.exactAmounts.ok,
          cleanPass: gradedClean.cleanPass,
        },
      },
      null,
      2,
    ),
  );
  await ctx.close();
} finally {
  await browser.close();
  server.close();
}
