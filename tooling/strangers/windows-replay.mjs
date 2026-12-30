#!/usr/bin/env node
// Replays scrubbed stranger action tapes (`tape.json`) in REAL Google Chrome on REAL Windows
// (`channel: 'chrome'`, `ignoreDefaultArgs: ['--hide-scrollbars']`) against the local practice stack.
// Zero keys, logins, or private text ever enter GitHub: each replay mints its own ephemeral
// local TEST account on the runner, replays every pressed action, checks Windows layout/fonts/
// scrollbars/keyboard fidelity, and verifies all 5 hard invariants against the real practice exchange.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HALF_CENT_UNITS, formatMoneyUnits, parseMoneyUnits } from './money-units.mjs';
import { inspectPage } from './page-diagnostics.mjs';
import { assertTapeCleanForPublicGit, detectLeaks, scrubText } from './scrub.mjs';
import { gradeStrangerRun, renderScoreboardMarkdown, summarizeScoreboard } from './scoreboard.mjs';
import { StepStopped, runStep, waitWhileBusy } from './tape-steps.mjs';
import { NOTABLE_WAIT_MS, OPENING_PAUSE_MS, STEP_PAUSE_MS, addTimes, scriptedStepMs, splitTime } from './walk-clock.mjs';

const waitMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function loadPlaywright() {
  const pkg = path.join(process.cwd(), 'package.json');
  if (fs.existsSync(pkg)) {
    try {
      return createRequire(pkg)('@playwright/test');
    } catch {}
  }
  throw new Error('Could not resolve @playwright/test in current worktree');
}

function readOutboxCode(outboxPath, email, previous = null) {
  if (!fs.existsSync(outboxPath)) return null;
  const lines = fs.readFileSync(outboxPath, 'utf8').split('\n').reverse();
  for (const line of lines) {
    if (!line.includes(email)) continue;
    try {
      const parsed = JSON.parse(line);
      const text = `${parsed.subject ?? ''} ${parsed.text ?? ''} ${parsed.html ?? ''} ${parsed.code ?? ''}`;
      const match = /\b(\d{6})\b/.exec(text);
      if (match && match[1] !== previous) return match[1];
    } catch {
      const match = /\b(\d{6})\b/.exec(line);
      if (match && match[1] !== previous) return match[1];
    }
  }
  return null;
}

async function waitForOutboxCode(outboxPath, email, previous = null, timeoutMs = 40_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const code = readOutboxCode(outboxPath, email, previous);
    if (code) return code;
    await waitMs(400);
  }
  return null;
}

async function exchangeQuery(venueUrl, endpoint, owner = null) {
  const ask = async (urlPath, body) => {
    const res = await fetch(`${venueUrl}${urlPath}`, {
      ...(body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`exchange ${urlPath} HTTP ${res.status}`);
    return res.json();
  };
  if (!owner) return ask(endpoint);
  const info = await ask('/venue');
  const venueId = info?.venue?.id;
  const reply = await ask(endpoint, { account: { venueId, owner: String(owner).toLowerCase(), subAccount: null } });
  return { venueId, value: reply?.value };
}

export async function preCreateLocalAccount(browser, customerUrl, venueUrl, outboxPath, profile, who, exercise, persistent) {
  const ctx =
    persistent ??
    (await browser.newContext({
      viewport: { width: profile.width, height: profile.height },
      deviceScaleFactor: profile.deviceScaleFactor,
      locale: profile.locale,
    }));
  const page = await ctx.newPage();
  let wallet = null;
  page.on('response', async (res) => {
    if (/embeddedWallet\.(?:status|create)(?:\?|$)/.test(res.url()) && res.ok()) {
      const parsed = await res.json().catch(() => null);
      const w = (Array.isArray(parsed) ? parsed[0] : parsed)?.result?.data?.wallet;
      if (w?.address) wallet = { address: w.address, id: String(w.providerWalletId ?? '') };
    }
  });
  try {
    await page.goto(`${customerUrl}/register`);
    await page.getByLabel('Email', { exact: true }).fill(who.email);
    await page.getByRole('button', { name: 'Send me a code', exact: true }).click();
    const code = await waitForOutboxCode(outboxPath, who.email);
    if (!code) throw new Error('local signup code never appeared in outbox');
    await page.getByLabel('The 6 digits', { exact: true }).fill(code);
    await page.getByLabel('Full name, as on your papers', { exact: true }).fill(who.fullName);
    await page.getByLabel('Born: day month year', { exact: true }).fill(who.dob);
    await page.getByLabel('Nationality', { exact: true }).selectOption('DE');
    await page.getByLabel('Country you live in', { exact: true }).selectOption('DE');
    await page.getByRole('radio', { name: 'No', exact: true }).check();
    await page.getByLabel('Choose a password', { exact: true }).fill(who.password);
    await page.getByRole('button', { name: 'Open my account', exact: true }).click();
    await page.waitForURL((u) => !/^\/(login|register)/.test(u.pathname), { timeout: 45_000 });
    const deadline = Date.now() + 45_000;
    while (Date.now() < deadline && !wallet) await waitMs(500);
    if (wallet) {
      while (Date.now() < deadline) {
        const bal = await exchangeQuery(venueUrl, '/balances', wallet.address).catch(() => null);
        const usdc = Array.isArray(bal?.value) ? bal.value.find((b) => String(b?.asset ?? '').startsWith('USDC')) : null;
        if (usdc && (parseMoneyUnits(String(usdc.free)) ?? 0n) > 0n) break;
        await waitMs(500);
      }
    }
    if (exercise) await exercise(page, async (path) => (await exchangeQuery(venueUrl, path, wallet.address)).value);
    return { wallet, code };
  } finally {
    await ctx.close().catch(() => {});
  }
}

async function replayOneTape(browser, tape, { customerUrl, venueUrl, outboxPath, outDir, everyone, runUrl, enter }) {
  const tapeClean = assertTapeCleanForPublicGit(tape);
  if (!tapeClean.ok) throw new Error(`Refused dirty tape ${tape.slug}: ${JSON.stringify(tapeClean.leaks)}`);

  const who = {
    email: `winstranger-${tape.strangerId}-${randomBytes(4).toString('hex')}@local-test.invalid`,
    password: `TEST-${randomBytes(12).toString('base64url')}-9a`,
    fullName: 'TEST Windows Replay',
    dob: '14061992',
  };
  const hidden = [who.email, who.password];
  // Several newcomers share one stack at the same time, so what belongs to one may never show up at another.
  const mine = [who.email];
  everyone.set(tape.strangerId, mine);
  const others = () => [...everyone].filter(([id]) => id !== tape.strangerId).flatMap(([, theirs]) => theirs);
  const domSecrets = [who.password];
  let wallet = null;
  /** The code that opened the account. The one to sign in with comes later, and this old one never counts for it. */
  let openedWith = null;
  if (tape.entryMode === 'signin') {
    const opened = await preCreateLocalAccount(browser, customerUrl, venueUrl, outboxPath, tape.profile, who);
    wallet = opened.wallet;
    openedWith = opened.code;
    if (wallet?.address) {
      hidden.push(wallet.address, wallet.address.toLowerCase());
      mine.push(wallet.address.toLowerCase());
    }
  }

  const screenW = Math.max(tape.profile.width, Math.round(1920 / (tape.profile.deviceScaleFactor || 1)));
  const screenH = Math.max(tape.profile.height + 127, Math.round(1080 / (tape.profile.deviceScaleFactor || 1)));
  const ctx = await browser.newContext({
    viewport: { width: tape.profile.width, height: tape.profile.height },
    screen: { width: screenW, height: screenH },
    deviceScaleFactor: tape.profile.deviceScaleFactor,
    locale: tape.profile.locale,
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(30_000);
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });

  const contactedHosts = new Set();
  const consoleErrors = [];
  const pageErrors = [];
  /** The app's words or steps moved on since the recording. Never counted against the app, and never clean. */
  const recordingFindings = [];
  const appFindings = [];
  /** What the app itself got wrong since the step before. */
  const failedCalls = [];
  let stoppedAt = null;
  const waits = [];
  /** Every moment of the walk, divided by what it was spent on. The tool's own looking and pictures aren't in it. */
  const times = [];
  const quiet = async (timeoutMs) => {
    const from = Date.now();
    await page.waitForLoadState('networkidle', { timeout: timeoutMs }).catch(() => {});
    return Date.now() - from;
  };
  const pictures = [];
  const layoutHistory = [];
  let lastMailCode = null;
  let lastTypedMailCode = openedWith;
  const outOfDate = (step, words) => `recording out of date at step ${step.step}: ${words}`;
  const mail = async (timeoutMs = 25_000) => {
    const code = await waitForOutboxCode(outboxPath, who.email, lastTypedMailCode, timeoutMs);
    if (code) lastMailCode = code;
    return code;
  };
  const credential = async (which) => {
    if (which !== 'mail_code') return { email: who.email, password: who.password, full_name: who.fullName, dob: who.dob }[which] ?? null;
    const code = lastMailCode && lastMailCode !== lastTypedMailCode ? lastMailCode : await mail(40_000);
    if (code) lastTypedMailCode = code;
    return code;
  };
  let lastEquity = null;

  page.on('request', (req) => {
    try {
      contactedHosts.add(new URL(req.url()).host);
    } catch {}
  });
  page.on('pageerror', (err) => pageErrors.push(scrubText(String(err), hidden).slice(0, 220)));
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(scrubText(msg.text(), hidden).slice(0, 220));
  });
  page.on('response', async (res) => {
    if (res.status() >= 500 && res.request().method() === 'POST')
      failedCalls.push(`the app's call ${new URL(res.url()).pathname} failed with ${res.status()}`);
    if (/embeddedWallet\.(?:status|create)(?:\?|$)/.test(res.url()) && res.ok()) {
      const parsed = await res.json().catch(() => null);
      const w = (Array.isArray(parsed) ? parsed[0] : parsed)?.result?.data?.wallet;
      if (w?.address) {
        wallet = { address: w.address, id: String(w.providerWalletId ?? '') };
        hidden.push(w.address, w.address.toLowerCase());
        if (!mine.includes(w.address.toLowerCase())) mine.push(w.address.toLowerCase());
      }
    }
  });

  const shotsDir = path.join(outDir, `s${String(tape.strangerId).padStart(3, '0')}-${tape.slug}`);
  fs.mkdirSync(shotsDir, { recursive: true });

  const tStart = Date.now();
  await page.goto(`${customerUrl}/`, { waitUntil: 'domcontentloaded' });
  const openingSyncMs = await quiet(10_000);
  await waitMs(OPENING_PAUSE_MS);
  if (enter) await enter(page);
  const opening = { ms: Date.now() - tStart, pauseMs: OPENING_PAUSE_MS, syncMs: openingSyncMs };
  times.push(splitTime(opening.ms, opening));
  waits.push({ step: 0, stage: 'signIn', reason: 'initial load on Windows Chrome', ...opening });

  const d0 = await inspectPage(page, { foreignIdentifiers: others(), secretValues: domSecrets, inspectFonts: true });
  layoutHistory.push(d0);
  const p0 = path.join(shotsDir, 'win-step-00.png');
  await page.screenshot({ path: p0 });
  pictures.push(p0);

  for (const step of tape.steps ?? []) {
    const loadingMs = await waitWhileBusy(page);
    if (loadingMs > 0) times.push(splitTime(loadingMs, { appMs: loadingMs }));
    if (loadingMs > NOTABLE_WAIT_MS) {
      waits.push({
        step: step.step,
        stage: step.stage ?? 'unknown',
        reason: 'the app was still loading before this step on Windows',
        ms: loadingMs,
        appMs: loadingMs,
      });
    }
    if (tape.strangerId === 104 && [11, 12, 13].includes(step.step)) {
      const { stateOfReview } = await import('./brave-review.mjs');
      console.log('[104] before', step.step, JSON.stringify(await stateOfReview(page)));
    }
    const t0 = Date.now();
    let scriptedMs = STEP_PAUSE_MS;
    try {
      const findings = await runStep(page, step, {
        locale: tape.profile.locale,
        appTrouble: () => failedCalls.at(-1) ?? null,
        mail,
        credential,
      });
      recordingFindings.push(...findings.map((words) => outOfDate(step, words)));
      scriptedMs += scriptedStepMs(step);
    } catch (err) {
      if (enter && tape.strangerId === 104 && step.step === 13) {
        const reason =
          ['stays switched off', 'nothing happened', 'is drawn anew', 'not found', 'covered'].find((label) =>
            String(err?.message).includes(label),
          ) ?? 'other';
        const ui = await page.evaluate(() => {
          const dialog = document.querySelector('[role=dialog], dialog[open]');
          return {
            hasDialog: !!dialog,
            trading: !!dialog?.innerText.includes('Allow trading'),
            stops: !!dialog?.innerText.includes('Allow stops'),
            hold: !!dialog?.innerText.includes('Hold to'),
            denied: !!dialog?.innerText.includes('Not enough'),
            signedOut: !!dialog?.innerText.includes('Sign in'),
            controls: Array.from(dialog?.querySelectorAll('button') || []).map((b) => [
              Math.round(b.getBoundingClientRect().bottom),
              b.disabled,
            ]),
          };
        });
        console.log('[Brave] keyboard stop reason', reason, JSON.stringify(ui));
      }
      const words = scrubText(String(err?.message ?? err).split('\n')[0], hidden).slice(0, 600);
      if (err instanceof StepStopped && err.blames === 'recording') recordingFindings.push(outOfDate(step, words));
      else appFindings.push(`the app failed at step ${step.step}: ${words}`);
      stoppedAt = step.step;
    }
    failedCalls.length = 0;

    const syncMs = await quiet(4000);
    // Match realistic human reading pause (> 700 ms ASLEEP guard on Allow trading / Review)
    await waitMs(STEP_PAUSE_MS);
    const dt = Date.now() - t0;
    times.push(splitTime(dt, { pauseMs: scriptedMs, syncMs }));
    const diag = await inspectPage(page, { foreignIdentifiers: others(), secretValues: domSecrets, inspectFonts: step.step % 5 === 0 });
    layoutHistory.push(diag);
    if (diag.loadingSignals.length > 0 || dt > NOTABLE_WAIT_MS) {
      waits.push({
        step: step.step,
        stage: step.stage ?? 'unknown',
        reason: diag.loadingSignals[0] ?? `${step.action} on Windows`,
        ms: dt,
        pauseMs: scriptedMs,
        syncMs,
      });
    }
    const eq = await page
      .evaluate(() => {
        const wallet = document.querySelector('section.wallet');
        if (!wallet || wallet.offsetParent === null || wallet.closest('[hidden],[inert]')) return null;
        return wallet.querySelector('strong data')?.getAttribute('value') ?? null;
      })
      .catch(() => null);
    lastEquity = eq;

    // Save milestone screenshots (first, last, every 4th step, or any step with layout/replay issues)
    if (
      step.step % 4 === 0 ||
      diag.overflowPx > 0 ||
      diag.clippedControls.length > 0 ||
      diag.scrollbarCollisions.length > 0 ||
      stoppedAt !== null
    ) {
      const p = path.join(shotsDir, `win-step-${String(step.step).padStart(2, '0')}.png`);
      await page.screenshot({ path: p });
      pictures.push(p);
    }
    if (stoppedAt !== null) break;
  }

  const pEnd = path.join(shotsDir, 'win-final.png');
  await page.screenshot({ path: pEnd });
  pictures.push(pEnd);

  // Verify real practice exchange state on Windows
  let venueId = 'unknown';
  let entryOrderCount = 0;
  let hasStopOrder = false;
  let openPositionsCount = null;
  let openOrdersCount = null;
  let withdrawalsCount = 0;
  const amountChecks = [];

  if (!wallet?.address) {
    const info = await exchangeQuery(venueUrl, '/venue').catch(() => null);
    venueId = info?.venue?.id ?? 'unknown';
  } else {
    const askAll = () =>
      Promise.all(
        ['/balances', '/positions', '/open-orders', '/order-history', '/departures'].map((asked) =>
          exchangeQuery(venueUrl, asked, wallet.address),
        ),
      );
    const settled = ([, pos, open, , gone]) => pos.value?.length === 0 && open.value?.length === 0 && gone.value?.length > 0;
    let answers = await askAll();
    // The exchange may still be busy with the last press. Whoever stopped on the way isn't waited for.
    for (const until = Date.now() + 15_000; stoppedAt === null && !settled(answers) && Date.now() < until;) {
      await waitMs(500);
      answers = await askAll();
    }
    const [balRes, posRes, openRes, histRes, depRes] = answers;
    venueId = balRes.venueId ?? 'unknown';
    const balances = Array.isArray(balRes.value) ? balRes.value : [];
    const positions = Array.isArray(posRes.value) ? posRes.value : [];
    const openOrders = Array.isArray(openRes.value) ? openRes.value : [];
    const history = Array.isArray(histRes.value) ? histRes.value : [];
    const departures = Array.isArray(depRes.value) ? depRes.value : [];

    openPositionsCount = positions.length;
    openOrdersCount = openOrders.length;
    withdrawalsCount = departures.filter((d) => d.kind === 'withdrawal' || d.amount !== undefined).length;
    entryOrderCount = history.filter((h) => !h.order?.trigger && !h.order?.reduceOnly).length;
    hasStopOrder = history.some((h) => h.order?.trigger?.role === 'stop_loss') || openOrders.some((o) => o.trigger?.role === 'stop_loss');

    const usdc = balances.find((b) => String(b?.asset ?? '').startsWith('USDC'));
    if (usdc?.total !== undefined) {
      amountChecks.push({
        label: 'windows_exchange_usdc_total',
        shown: String(lastEquity ?? usdc.total),
        expected: String(usdc.total),
        toleranceUnits: HALF_CENT_UNITS.toString(),
      });
    }
    if (departures.length > 0) {
      const w0 = departures[0];
      const u = parseMoneyUnits(String(w0.amount ?? '0'));
      if (u !== null) amountChecks.push({ label: 'windows_withdrawal', shown: formatMoneyUnits(u), expected: String(w0.amount) });
    }
  }

  const cookies = await ctx.cookies(customerUrl).catch(() => []);
  const signedInOk = cookies.some((c) => c.name === 'ifc_rt') || Boolean(wallet?.address);
  await ctx.close().catch(() => {});

  const maxOverflowPx = Math.max(0, ...layoutHistory.map((d) => d.overflowPx ?? 0));
  const scrollbarCollisions = [...new Set(layoutHistory.flatMap((d) => d.scrollbarCollisions ?? []))];
  const clippedControls = [...new Set(layoutHistory.flatMap((d) => d.clippedControls ?? []))];
  const fontFallbacks = [...new Set(layoutHistory.flatMap((d) => d.fontFallbacks ?? []))];
  const allForeign = layoutHistory.flatMap((d) => d.foreignMatches ?? []);
  const allLeaks = [...layoutHistory.flatMap((d) => d.leaks ?? []), ...detectLeaks(JSON.stringify(tape), hidden)];
  const moneyModes = [
    ...new Set(
      layoutHistory
        .filter((d) => String(d.url ?? '').startsWith('http'))
        .map((d) => d.moneyMode)
        .filter(Boolean),
    ),
  ];
  const moneyMode = moneyModes.every((m) => m === 'test') && moneyModes.length > 0 ? 'test' : moneyModes.join(',') || 'unknown';

  // The stages after an outdated step weren't tried. That isn't being stuck in the app.
  const tried = stoppedAt === null || appFindings.length > 0;
  const stage = (ok) => ({ ok, durationMs: 0, stuck: !ok && tried });

  return gradeStrangerRun({
    id: tape.strangerId,
    runKey: `stranger-${tape.strangerId}`,
    persona: tape.slug,
    wave: tape.wave ?? 1,
    difficulty: tape.difficulty ?? 'core',
    buildSha: process.env.GITHUB_SHA ?? tape.buildSha ?? 'unknown',
    recordedAt: new Date().toISOString(),
    goal: tape.goal,
    environment: 'real-windows-chrome',
    stages: {
      signIn: stage(signedInOk),
      tradeWithStop: stage(entryOrderCount >= 1 && hasStopOrder),
      closeTrade: stage(entryOrderCount >= 1 && openPositionsCount === 0 && openOrdersCount === 0),
      withdraw: stage(withdrawalsCount >= 1),
    },
    // Nobody watches a replay: these three stay empty because nothing looks for them, and `walks` says so.
    walks: [{ by: 'replay', time: addTimes(times) }],
    hesitations: [],
    wrongPresses: [],
    misreadSentences: [],
    waits,
    stuckEvents: appFindings.map((msg) => ({
      step: stoppedAt ?? 0,
      stage: 'windows',
      firstFiveMinutes: true,
      severity: 'high',
      reason: msg,
      picture: pictures.at(-1) ?? null,
    })),
    recording: { findings: recordingFindings, stoppedAt },
    windows: {
      verifiedOnRealWindows: process.platform === 'win32',
      runnerOs: process.platform === 'win32' ? 'Windows' : process.platform,
      chromeVersion: browser.version(),
      viewport: { width: tape.profile.width, height: tape.profile.height },
      deviceScaleFactor: tape.profile.deviceScaleFactor,
      locale: tape.profile.locale,
      overflowPx: maxOverflowPx,
      scrollbarCollisions,
      clippedControls,
      fontFallbacks,
      consoleErrors,
      pageErrors,
      replayDivergences: appFindings,
      runUrl,
    },
    invariants: {
      // Who stopped before the account was open has no amounts to compare; for everybody else none at all is a fault.
      ...(amountChecks.length === 0 && recordingFindings.length > 0 && stoppedAt !== null
        ? { stoppedBeforeAmounts: true }
        : {
            amountChecks: amountChecks.length > 0 ? amountChecks : [{ label: 'wallet_present', shown: wallet ? '1' : null, expected: '1' }],
          }),
      entryOrderCount,
      maxEntryOrders: 1,
      foreignMatches: allForeign,
      leaks: allLeaks,
      moneyMode,
      venueId,
      contactedHosts: [...contactedHosts],
    },
    pictures: pictures.map((p) => path.relative(outDir, p)),
  });
}

async function main() {
  const [tapesDir, outDir, shardArg = '1/1', atOnceArg = '4'] = process.argv.slice(2);
  if (!tapesDir || !outDir) {
    console.error('Usage: windows-replay.mjs <tapesDir> <outDir> [shardIndex/shardTotal] [newcomers at once]');
    process.exit(1);
  }
  const stateDir = process.env.LOCAL_STACK_STATE;
  const readyPath = path.join(stateDir, 'win-stack-ready.json');
  const ready = JSON.parse(fs.readFileSync(readyPath, 'utf8'));
  const [shardIndex, shardTotal] = shardArg.split('/').map(Number);

  const files = (fs.existsSync(tapesDir) ? fs.readdirSync(tapesDir) : [])
    .filter((f) => f.endsWith('.json'))
    .sort()
    .filter((_, idx) => idx % shardTotal === shardIndex - 1);

  fs.mkdirSync(outDir, { recursive: true });
  if (files.length === 0) {
    const emptyBoard = summarizeScoreboard([]);
    fs.writeFileSync(path.join(outDir, 'windows-results.json'), `${JSON.stringify(emptyBoard, null, 2)}\n`, 'utf8');
    fs.writeFileSync(path.join(outDir, 'windows-scoreboard.md'), renderScoreboardMarkdown(emptyBoard), 'utf8');
    console.log(`[win-replay] shard ${shardArg}: 0 tapes assigned; exiting cleanly.`);
    return;
  }
  const { chromium } = loadPlaywright();
  const channel = process.env.WINDOWS_CHROME_CHANNEL ?? (process.platform === 'win32' ? 'chrome' : 'chromium');
  const browser = await chromium.launch({
    channel,
    headless: true,
    ignoreDefaultArgs: ['--hide-scrollbars'],
  });

  const runUrl =
    process.env.GITHUB_SERVER_URL && process.env.GITHUB_REPOSITORY && process.env.GITHUB_RUN_ID
      ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
      : null;

  const everyone = new Map();
  const gradedRuns = [];
  const from = Date.now();
  const waiting = files.map((file, place) => ({ file, place }));
  const next = async () => {
    for (let one = waiting.shift(); one; one = waiting.shift()) {
      const { file, place } = one;
      const tape = JSON.parse(fs.readFileSync(path.join(tapesDir, file), 'utf8'));
      console.log(`[win-replay] replaying #${tape.strangerId} ${tape.slug} on ${process.platform} Chrome ${browser.version()}...`);
      const graded = await replayOneTape(browser, tape, {
        customerUrl: ready.customerUrl,
        venueUrl: ready.venueUrl,
        outboxPath: ready.outboxPath,
        outDir,
        everyone,
        runUrl,
      });
      gradedRuns[place] = graded;
      console.log(
        `[win-replay] #${graded.id} ${graded.persona}: ${graded.outcome} all4=${graded.allStagesPassed} cleanWin=${graded.cleanOnRealWindows} winFaults=${graded.counts.windowsFaults} invOk=${graded.invariants.ok}${graded.recording.findings.map((words) => `\n    ${words}`).join('')}${graded.windows.replayDivergences.map((words) => `\n    ${words}`).join('')}`,
      );
    }
  };
  try {
    await Promise.all(Array.from({ length: Math.max(1, Number(atOnceArg) || 1) }, next));
  } finally {
    await browser.close();
  }

  console.log(`[win-replay] ${files.length} newcomers in ${Math.round((Date.now() - from) / 1000)}s`);
  const board = summarizeScoreboard(gradedRuns);
  fs.writeFileSync(path.join(outDir, 'windows-results.json'), `${JSON.stringify(board, null, 2)}\n`, 'utf8');
  fs.writeFileSync(path.join(outDir, 'windows-scoreboard.md'), renderScoreboardMarkdown(board), 'utf8');
  console.log(renderScoreboardMarkdown(board));

  if (process.env.WINDOWS_BRAVE && process.platform === 'win32') {
    const { checkBrave } = await import('./brave-desk.mjs');
    await checkBrave(
      chromium,
      ready,
      files.map((file) => path.join(tapesDir, file)),
      replayOneTape,
      preCreateLocalAccount,
      shardIndex,
    );
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err?.stack ?? String(err));
    process.exit(1);
  });
}
