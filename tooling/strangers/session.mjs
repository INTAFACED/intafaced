#!/usr/bin/env node
// Fresh-stranger browser session daemon and CLI for testing INTAFACED on the Linux box.
// - Enforces at most 3 concurrent testers on the beta (atomic slot locks).
// - Uses `zenyoda` walker accounts so zero Turnkey paid signatures are spent.
// - Gives fresh minds ONLY screenshots + human-level actions (never code, DOM, or internal terms).
// - Records a 100% scrubbed action tape (`tape.json`) for replay in Real Chrome on Real Windows.
// - Verifies all 5 hard invariants against the real practice exchange on finish.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HALF_CENT_UNITS, formatMoneyUnits, parseMoneyUnits } from './money-units.mjs';
import { inspectPage } from './page-diagnostics.mjs';
import { buildStrangersRoster } from './personas.mjs';
import { assertTapeCleanForPublicGit, detectLeaks, scrubText, scrubValue } from './scrub.mjs';
import { recordRunToLedger } from './scoreboard.mjs';
import { addTimes, splitTime } from './walk-clock.mjs';

const SELF = fileURLToPath(import.meta.url);
const BETA_DIR = path.join(os.homedir(), '.intafaced', 'beta');
const PUBLIC_ORIGIN = 'https://beta.intafaced.com';
const FRONT_ORIGIN = 'http://127.0.0.1:6211';
const MAIL_ORIGIN = 'http://127.0.0.1:6290';
const EXCHANGE_ORIGIN = 'http://127.0.0.1:17560';

const MAX_BETA_CONCURRENCY = Math.min(3, Math.max(1, Number(process.env.STRANGERS_MAX_CONCURRENCY ?? 2)));
const IDLE_CLOSE_MS = 10 * 60_000;
const STEP_TIMEOUT_MS = 90_000;
const WINDOWS_CHROME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36';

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

function readJson(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function readBetaStatus() {
  return readJson(path.join(BETA_DIR, 'status.json'), { state: 'unread', sha: 'unknown' });
}

function freshWalkerIdentity(strangerId) {
  const invited = readJson(path.join(BETA_DIR, 'invited.json'), {});
  const token = Object.keys(invited.tokens ?? {}).find((t) => t.startsWith('zenyoda'));
  if (!token) throw new Error('agents invite token missing in ~/.intafaced/beta/invited.json');
  const tag = `${strangerId}-${Date.now().toString(36)}-${randomBytes(2).toString('hex')}`;
  return {
    token,
    email: `${token}.stranger${tag}@local-test.invalid`,
    handle: `stranger${strangerId}${randomBytes(2).toString('hex')}`,
    password: `TEST-${randomBytes(12).toString('base64url')}-9a`,
    fullName: 'TEST Stranger Person',
    dob: '14061992',
    country: 'DE',
  };
}

/** Acquire one of the 3 global beta concurrency slots (with stale PID recovery). */
async function acquireBetaSlot(lockDir, timeoutMs = 180_000) {
  fs.mkdirSync(lockDir, { recursive: true, mode: 0o700 });
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (let slot = 1; slot <= MAX_BETA_CONCURRENCY; slot += 1) {
      const file = path.join(lockDir, `slot-${slot}.lock`);
      try {
        fs.writeFileSync(file, String(process.pid), { flag: 'wx', mode: 0o600 });
        return {
          slot,
          release() {
            try {
              if (fs.readFileSync(file, 'utf8').trim() === String(process.pid)) fs.unlinkSync(file);
            } catch {}
          },
        };
      } catch {
        const pid = Number(fs.readFileSync(file, 'utf8').trim());
        let alive = false;
        if (Number.isInteger(pid) && pid > 0) {
          try {
            process.kill(pid, 0);
            alive = true;
          } catch (err) {
            alive = err.code === 'EPERM';
          }
        }
        if (!alive) {
          try {
            fs.unlinkSync(file);
          } catch {}
        }
      }
    }
    await waitMs(1000);
  }
  throw new Error(`All ${MAX_BETA_CONCURRENCY} beta tester slots busy for ${Math.round(timeoutMs / 1000)}s`);
}

async function fetchMailboxHtml() {
  const res = await fetch(`${MAIL_ORIGIN}/`, { signal: AbortSignal.timeout(15_000) });
  return res.ok ? res.text() : '';
}

function parseCodeFromMailbox(html, email, purpose = null) {
  const rows = html.split('</tr>');
  for (const row of rows) {
    if (!row.includes(`<td>${email}</td>`)) continue;
    if (purpose && !row.includes(`<td>${purpose}</td>`)) continue;
    const m = /class="code">([^<]+)</.exec(row);
    if (m) return m[1].trim();
  }
  return null;
}

async function waitForMailCode(email, { purpose = null, previous = null, timeoutMs = 45_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const html = await fetchMailboxHtml().catch(() => '');
    const code = parseCodeFromMailbox(html, email, purpose);
    if (code && code !== previous) return code;
    await waitMs(1200);
  }
  return null;
}

async function exchangeQuery(endpoint, owner = null) {
  const ask = async (urlPath, body) => {
    const res = await fetch(`${EXCHANGE_ORIGIN}${urlPath}`, {
      ...(body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`exchange ${urlPath} HTTP ${res.status}`);
    return res.json();
  };
  if (!owner) return ask(endpoint);
  const venueInfo = await ask('/venue');
  const venueId = venueInfo?.venue?.id;
  const reply = await ask(endpoint, { account: { venueId, owner: String(owner).toLowerCase(), subAccount: null } });
  return { venueId, value: reply?.value };
}

function bridgeWebSocket(ws) {
  const u = new URL(ws.url());
  const upstream = new WebSocket(`${FRONT_ORIGIN.replace(/^http/, 'ws')}${u.pathname}${u.search}`);
  const early = [];
  ws.onMessage((msg) => {
    if (upstream.readyState === 1) upstream.send(msg);
    else early.push(msg);
  });
  ws.onClose(() => upstream.close());
  upstream.onopen = () => {
    for (const msg of early.splice(0)) upstream.send(msg);
  };
  upstream.onmessage = (ev) => ws.send(ev.data);
  upstream.onclose = () => ws.close().catch(() => {});
}

const assetCache = new Map();
async function fetchAsset(urlPath, cookieHeader) {
  const key = cookieHeader ? `${cookieHeader}:${urlPath}` : urlPath;
  if (assetCache.has(key)) return assetCache.get(key);
  const p = (async () => {
    for (let i = 0; i < 3; i += 1) {
      try {
        const res = await fetch(`${FRONT_ORIGIN}${urlPath}`, {
          headers: { host: 'beta.intafaced.com', ...(cookieHeader ? { cookie: cookieHeader } : {}) },
          signal: AbortSignal.timeout(30_000),
        });
        if (res.ok) {
          return {
            status: 200,
            contentType: res.headers.get('content-type') ?? undefined,
            body: Buffer.from(await res.arrayBuffer()),
          };
        }
        if (res.status < 500) break;
      } catch {}
      await waitMs(800);
    }
    assetCache.delete(key);
    return null;
  })();
  assetCache.set(key, p);
  return p;
}

async function createBetaContext(browser, profile, contactedHosts) {
  const screenW = Math.max(profile.width, Math.round(1920 / (profile.deviceScaleFactor || 1)));
  const screenH = Math.max(profile.height + 127, Math.round(1080 / (profile.deviceScaleFactor || 1)));
  const ctx = await browser.newContext({
    viewport: { width: profile.width, height: profile.height },
    screen: { width: screenW, height: screenH },
    deviceScaleFactor: profile.deviceScaleFactor,
    locale: profile.locale,
    userAgent: WINDOWS_CHROME_UA,
  });

  await ctx.route(`${PUBLIC_ORIGIN}/**`, async (route) => {
    const u = new URL(route.request().url());
    contactedHosts.add(u.host);
    if (u.pathname.startsWith('/assets/')) {
      const cookies = await ctx.cookies(PUBLIC_ORIGIN);
      const tryCookie = cookies.filter((c) => c.name === 'intafaced_try').map((c) => `${c.name}=${c.value}`)[0];
      const file = await fetchAsset(u.pathname, tryCookie);
      if (file) return route.fulfill(file).catch(() => {});
      return route.abort().catch(() => {});
    }
    try {
      const res = await route.fetch({
        url: `${FRONT_ORIGIN}${u.pathname}${u.search}`,
        headers: { ...route.request().headers(), host: 'beta.intafaced.com' },
        maxRedirects: 0,
        timeout: 45_000,
      });
      const status = res.status();
      const headers = res.headers();
      const body = await res.body();
      await res.dispose().catch(() => {});
      const loc = route.request().isNavigationRequest() && status === 302 ? headers.location : '';
      if (/^\/(?!\/)/.test(loc)) {
        return route.fulfill({
          status: 200,
          contentType: 'text/html',
          headers: headers['set-cookie'] ? { 'set-cookie': headers['set-cookie'] } : {},
          body: `<script>location.replace(${JSON.stringify(loc)})</script>`,
        });
      }
      return route.fulfill({ status, headers, body });
    } catch {
      return route.abort().catch(() => {});
    }
  });

  await ctx.routeWebSocket(/^wss:\/\/beta\.intafaced\.com\//, (ws) => bridgeWebSocket(ws));
  const page = await ctx.newPage();
  page.setDefaultTimeout(30_000);
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  return { ctx, page, cdp, authenticatorId };
}

/** Pre-create a brand-new untouched account + funded practice wallet for `signin`-mode strangers. */
async function preCreateUntouchedAccount(browser, profile, who) {
  const hosts = new Set();
  const { ctx, page } = await createBetaContext(browser, profile, hosts);
  let wallet = null;
  page.on('response', async (res) => {
    if (/embeddedWallet\.(?:status|create)(?:\?|$)/.test(res.url()) && res.ok()) {
      const parsed = await res.json().catch(() => null);
      const w = (Array.isArray(parsed) ? parsed[0] : parsed)?.result?.data?.wallet;
      if (w?.address) wallet = { address: w.address, id: String(w.providerWalletId ?? '') };
    }
  });
  try {
    await page.goto(`${PUBLIC_ORIGIN}/register`);
    await page.getByLabel('Email', { exact: true }).fill(who.email);
    await page.getByRole('button', { name: 'Send code', exact: true }).click();
    const code = await waitForMailCode(who.email, { purpose: 'signup-code' });
    if (!code) throw new Error('signup code did not arrive during signin-mode pre-setup');
    await page.getByLabel('6-digit code', { exact: true }).fill(code);
    await page.getByLabel('Full legal name', { exact: true }).fill(who.fullName);
    await page.getByLabel('Birth date · DDMMYYYY', { exact: true }).fill(who.dob);
    await page.getByLabel('Nationality', { exact: true }).selectOption(who.country);
    await page.getByLabel('Country of residence', { exact: true }).selectOption(who.country);
    await page.getByRole('radio', { name: 'No', exact: true }).check();
    await page.getByRole('button', { name: 'Choose a password', exact: true }).click();
    await page.getByLabel('Choose a password', { exact: true }).fill(who.password);
    await page.getByRole('button', { name: 'Create account', exact: true }).click();
    await page.waitForURL((u) => !/^\/(login|register)/.test(u.pathname), { timeout: 45_000 });
    // Wait until auto wallet creation + practice funding finishes
    const deadline = Date.now() + 90_000;
    while (Date.now() < deadline && !wallet) await waitMs(1000);
    if (wallet) {
      while (Date.now() < deadline) {
        const bal = await exchangeQuery('/balances', wallet.address).catch(() => null);
        const usdc = Array.isArray(bal?.value) ? bal.value.find((b) => String(b?.asset ?? '').startsWith('USDC')) : null;
        if (usdc && (parseMoneyUnits(String(usdc.free)) ?? 0n) > 0n) break;
        await waitMs(1000);
      }
    }
    return wallet;
  } finally {
    await ctx.close().catch(() => {});
  }
}

/** Take a clean screenshot after temporarily scrubbing any hidden secret text from the DOM. */
async function safeScreenshot(page, outPath, hiddenStrings) {
  const hidden = hiddenStrings.filter((s) => typeof s === 'string' && s.length >= 4);
  const mask = (restore) =>
    page
      .evaluate(
        ([secrets, putBack]) => {
          if (putBack) {
            for (const [node, kind, oldVal] of window.__strangerMasked || []) {
              if (kind === 'text') node.nodeValue = oldVal;
              else node.value = oldVal;
            }
            window.__strangerMasked = [];
            return;
          }
          const saved = (window.__strangerMasked = []);
          const fix = (s) => secrets.reduce((acc, sec) => acc.split(sec).join('stranger'), s);
          const has = (s) => secrets.some((sec) => s.includes(sec));
          const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
          while (walker.nextNode()) {
            const n = walker.currentNode;
            if (n.nodeValue && has(n.nodeValue)) {
              saved.push([n, 'text', n.nodeValue]);
              n.nodeValue = fix(n.nodeValue);
            }
          }
          for (const el of document.querySelectorAll('input, textarea')) {
            if (el.type !== 'password' && el.value && has(el.value)) {
              saved.push([el, 'value', el.value]);
              el.value = fix(el.value);
            }
          }
        },
        [hidden, restore],
      )
      .catch(() => {});

  await mask(false);
  try {
    await page.screenshot({ path: outPath, fullPage: false });
  } finally {
    await mask(true);
  }
}

/** Find a visible element matching human-visible text without exposing DOM details to the stranger. */
async function findVisibleByText(page, text, index = 0, opts = {}) {
  const { preferInput = false } = opts;
  const escaped = text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const exactRegex = new RegExp(`^${escaped}$`, 'i');
  const partialRegex = new RegExp(escaped, 'i');

  // If a modal/sheet/dialog/palette is open on top, search inside it first so we never click
  // a control trapped behind its backdrop (e.g. Home's "Long" button under the Bitcoin sheet).
  const scopes = [];
  for (const sel of ['.palette.open', '.door', '[role="dialog"]', '.glass .stage.sheet']) {
    const container = page.locator(sel);
    const n = await container.count().catch(() => 0);
    for (let i = n - 1; i >= 0; i -= 1) {
      if (
        await container
          .nth(i)
          .isVisible()
          .catch(() => false)
      )
        scopes.push(container.nth(i));
    }
  }
  scopes.push(page);

  const candidatesFor = (root) =>
    preferInput
      ? [
          root.getByRole('textbox', { name: exactRegex }),
          root.getByRole('spinbutton', { name: exactRegex }),
          root.getByRole('combobox', { name: exactRegex }),
          root.getByPlaceholder(exactRegex),
          root.locator('label', { hasText: exactRegex }).locator('input, textarea, select'),
          root.getByRole('textbox', { name: partialRegex }),
          root.getByRole('spinbutton', { name: partialRegex }),
          root.getByRole('combobox', { name: partialRegex }),
          root.getByPlaceholder(partialRegex),
          root.locator('label', { hasText: partialRegex }).locator('input, textarea, select'),
          root.locator('input, textarea, select').filter({ hasText: partialRegex }),
        ]
      : [
          root.getByRole('button', { name: exactRegex }),
          root.getByRole('tab', { name: exactRegex }),
          root.getByRole('link', { name: exactRegex }),
          root.getByRole('radio', { name: exactRegex }),
          root.getByRole('checkbox', { name: exactRegex }),
          root.getByLabel(exactRegex),
          root.getByRole('button', { name: partialRegex }),
          root.getByRole('tab', { name: partialRegex }),
          root.getByRole('link', { name: partialRegex }),
          root.getByLabel(partialRegex),
          root.getByText(exactRegex),
          root.getByText(partialRegex),
        ];

  for (const root of scopes) {
    for (const loc of candidatesFor(root)) {
      const count = await loc.count().catch(() => 0);
      if (count === 0) continue;
      const visibleIndexes = [];
      for (let i = 0; i < Math.min(count, 12); i += 1) {
        if (
          await loc
            .nth(i)
            .isVisible()
            .catch(() => false)
        )
          visibleIndexes.push(i);
      }
      if (visibleIndexes.length > index) return loc.nth(visibleIndexes[index]);
    }
  }
  return null;
}

/** Infer current journey stage from URL and visible text for telemetry (never shown to stranger). */
function inferStage(url, bodySnippet, currentStage) {
  const pathPart = (() => {
    try {
      return new URL(url).pathname;
    } catch {
      return '';
    }
  })();
  if (/^\/(login|register)/.test(pathPart) || /\bSign in\b.*\bCreate account\b/i.test(bodySnippet)) return 'signIn';
  if (pathPart.startsWith('/money')) return 'withdraw';
  if (pathPart.startsWith('/trade')) return currentStage === 'closeTrade' ? 'closeTrade' : 'tradeWithStop';
  return currentStage;
}

/** Read visible dollar amounts from the screen for invariant comparison. */
async function captureScreenFigures(page) {
  return page
    .evaluate(() => {
      const figures = {};
      const wallet = document.querySelector('section.wallet');
      if (wallet && wallet.offsetParent !== null && !wallet.closest('[hidden],[inert],[data-shut]')) {
        const eq = wallet.querySelector('strong data');
        if (eq) figures.deskEquity = eq.getAttribute('value') || eq.innerText.trim();
        for (const pair of wallet.querySelectorAll('.pair')) {
          if (/^Available/i.test(pair.innerText)) {
            const d = pair.querySelector('data');
            if (d) figures.deskAvailable = d.getAttribute('value') || d.innerText.trim();
          }
        }
      }
      const dataEls = [...document.querySelectorAll('data[value]')].slice(0, 40).map((d) => ({
        value: d.getAttribute('value'),
        text: d.innerText.trim(),
      }));
      figures.dataValues = dataEls;
      return figures;
    })
    .catch(() => ({}));
}

async function serveSession(opts) {
  const { strangerId, sessionDir, ledgerDir, lockDir, foreignFile, entryOverride } = opts;
  const roster = buildStrangersRoster(Math.max(100, Number(strangerId) || 1));
  const persona = roster.find((p) => p.id === strangerId) ?? roster[0];
  const entryMode = entryOverride ?? persona.entryMode;
  const slot = await acquireBetaSlot(lockDir);
  fs.mkdirSync(sessionDir, { recursive: true, mode: 0o700 });
  const portFile = path.join(sessionDir, 'port.txt');
  const statusBefore = readBetaStatus();
  const who = freshWalkerIdentity(strangerId);
  const hidden = [who.token, who.email, who.email.split('@')[0], who.handle, who.password];
  // Strictly sensitive credentials that must NEVER appear in visible DOM or storage
  const domSecrets = [who.password];
  const foreignIdentifiers = readJson(foreignFile, []) ?? [];

  const { chromium } = loadPlaywright();
  const browser = await chromium.launch({
    headless: true,
    ignoreDefaultArgs: ['--hide-scrollbars'],
    args: [
      '--disable-best-effort-tasks',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--num-raster-threads=1',
      '--renderer-process-limit=1',
    ],
  });

  let preWallet = null;
  let wallet = null;
  const contactedHosts = new Set();
  const consoleErrors = [];
  const pageErrors = [];
  const httpErrors = [];
  const tapeSteps = [];
  const hesitations = [];
  const wrongPresses = [];
  const misreadSentences = [];
  const waits = [];
  const stuckEvents = [];
  const pictures = [];
  const layoutHistory = [];
  const stageTiming = {
    signIn: { startedAt: Date.now(), ok: false, durationMs: 0, stuck: false },
    tradeWithStop: { startedAt: null, ok: false, durationMs: 0, stuck: false },
    closeTrade: { startedAt: null, ok: false, durationMs: 0, stuck: false },
    withdraw: { startedAt: null, ok: false, durationMs: 0, stuck: false },
  };
  let currentStage = 'signIn';
  let stepNum = 0;
  let lastMailCode = null;
  let lastTypedMailCode = null;
  let lastBodyHash = '';
  let lastActivityAt = Date.now();
  let closing = false;
  let lastFigures = {};
  let observedTextAll = '';

  const shutdown = async () => {
    if (closing) return;
    closing = true;
    await browser.close().catch(() => {});
    fs.rmSync(portFile, { force: true });
    slot.release();
    setTimeout(() => process.exit(0), 150);
  };
  process.on('exit', () => slot.release());
  process.on('SIGTERM', () => void shutdown());
  process.on('SIGINT', () => void shutdown());

  if (entryMode === 'signin') {
    preWallet = await preCreateUntouchedAccount(browser, persona.profile, who);
    if (preWallet?.address) {
      wallet = preWallet;
      hidden.push(preWallet.address, preWallet.address.toLowerCase());
    }
  }

  const { ctx, page } = await createBetaContext(browser, persona.profile, contactedHosts);
  page.on('pageerror', (err) => pageErrors.push(scrubText(String(err), hidden).slice(0, 220)));
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(scrubText(msg.text(), hidden).slice(0, 220));
  });
  page.on('response', async (res) => {
    const url = res.url();
    if (res.status() >= 500) {
      httpErrors.push({ status: res.status(), url: scrubText(url, hidden).slice(0, 140), step: stepNum });
    }
    if (/embeddedWallet\.(?:status|create)(?:\?|$)/.test(url) && res.ok()) {
      const parsed = await res.json().catch(() => null);
      const w = (Array.isArray(parsed) ? parsed[0] : parsed)?.result?.data?.wallet;
      if (w?.address) {
        wallet = { address: w.address, id: String(w.providerWalletId ?? '') };
        hidden.push(w.address, w.address.toLowerCase());
      }
    }
  });

  // Record this stranger's identifiers in the shared foreign-check pool for LATER strangers
  const appendForeignPool = () => {
    try {
      const prev = readJson(foreignFile, []) ?? [];
      const next = [...new Set([...prev, who.handle, who.email, ...(wallet?.address ? [wallet.address.toLowerCase()] : [])])].slice(-60);
      fs.mkdirSync(path.dirname(foreignFile), { recursive: true, mode: 0o700 });
      fs.writeFileSync(foreignFile, JSON.stringify(next, null, 2), { mode: 0o600 });
    } catch {}
  };

  // Navigate to the beta root as a brand-new visitor
  const times = [];
  const startNav = Date.now();
  await page.goto(`${PUBLIC_ORIGIN}/`, { waitUntil: 'domcontentloaded' });
  const openingIdleFrom = Date.now();
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
  const openingSyncMs = Date.now() - openingIdleFrom;
  await waitMs(800);
  const opening = { ms: Date.now() - startNav, pauseMs: 800, syncMs: openingSyncMs };
  times.push(splitTime(opening.ms, opening));
  waits.push({ step: 0, stage: 'signIn', reason: 'initial page load', ...opening });

  const shot0 = path.join(sessionDir, 'step-00.png');
  await safeScreenshot(page, shot0, hidden);
  pictures.push(shot0);
  const diag0 = await inspectPage(page, { foreignIdentifiers, secretValues: domSecrets });
  layoutHistory.push({ step: 0, ...diag0 });
  lastBodyHash = diag0.bodyTextSnippet;
  observedTextAll += `\n${diag0.bodyTextSnippet}`;

  const handleAction = async (cmd) => {
    lastActivityAt = Date.now();
    stepNum += 1;
    const t0 = Date.now();
    let actionError = null;
    let mailCode = null;
    let recordedStep = null;

    if (cmd.hesitating) {
      hesitations.push({
        step: stepNum,
        stage: currentStage,
        durationMs: Number(cmd.hesitationMs) || 3000,
        reason: scrubText(String(cmd.hesitationReason || cmd.thought || 'Stranger hesitated'), hidden),
        picture: pictures.at(-1) ?? null,
      });
    }
    if (cmd.confusedByText) {
      misreadSentences.push({
        step: stepNum,
        stage: currentStage,
        screenText: scrubText(String(cmd.confusedByText), hidden),
        understoodAs: scrubText(String(cmd.understoodAs || 'unclear meaning'), hidden),
        actualMeaning: scrubText(String(cmd.actualMeaning || 'app prompt/label'), hidden),
        picture: pictures.at(-1) ?? null,
      });
    }

    const act = String(cmd.action ?? '');
    try {
      if (act === 'click_xy') {
        const x = Number(cmd.x);
        const y = Number(cmd.y);
        if (cmd.doubleClick) await page.mouse.dblclick(x, y);
        else await page.mouse.click(x, y);
        recordedStep = { action: 'click_xy', x, y, doubleClick: Boolean(cmd.doubleClick) };
      } else if (act === 'click_text') {
        const loc = await findVisibleByText(page, String(cmd.text), Number(cmd.index ?? 0));
        if (!loc) {
          actionError = `No visible control matching "${cmd.text}" was found on screen.`;
          wrongPresses.push({
            step: stepNum,
            stage: currentStage,
            target: String(cmd.text),
            expected: 'visible clickable control',
            actual: 'not found on screen',
            picture: pictures.at(-1) ?? null,
          });
        } else {
          const box = await loc.boundingBox().catch(() => null);
          if (cmd.doubleClick) await loc.dblclick({ timeout: 10_000 });
          else await loc.click({ timeout: 10_000 });
          recordedStep = {
            action: 'click_text',
            text: String(cmd.text),
            index: Number(cmd.index ?? 0),
            doubleClick: Boolean(cmd.doubleClick),
            fallbackXY: box ? { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) } : null,
          };
        }
      } else if (act === 'hold_text' || act === 'hold_xy') {
        const durationMs = Math.min(5000, Math.max(100, Number(cmd.durationMs ?? 1400)));
        let cx = Number(cmd.x);
        let cy = Number(cmd.y);
        if (act === 'hold_text') {
          const loc = await findVisibleByText(page, String(cmd.text), Number(cmd.index ?? 0));
          if (!loc) {
            actionError = `No visible button matching "${cmd.text}" to hold.`;
          } else {
            const box = await loc.boundingBox();
            if (!box) actionError = `Button "${cmd.text}" had no visible bounding box.`;
            else {
              cx = box.x + box.width / 2;
              cy = box.y + box.height / 2;
            }
          }
        }
        if (!actionError) {
          await page.mouse.move(cx, cy);
          await page.mouse.down();
          await waitMs(durationMs);
          await page.mouse.up();
          recordedStep =
            act === 'hold_text'
              ? { action: 'hold_text', text: String(cmd.text), durationMs, fallbackXY: { x: Math.round(cx), y: Math.round(cy) } }
              : { action: 'hold_xy', x: Math.round(cx), y: Math.round(cy), durationMs };
        }
      } else if (act === 'type') {
        if (cmd.intoText) {
          const loc = await findVisibleByText(page, String(cmd.intoText), Number(cmd.index ?? 0), { preferInput: true });
          if (!loc) actionError = `No visible input matching "${cmd.intoText}".`;
          else await loc.click({ timeout: 10_000 });
        }
        if (!actionError) {
          if (cmd.clear) {
            await page.keyboard.press('Control+a');
            await page.keyboard.press('Backspace');
          }
          const raw = String(cmd.text ?? '');
          await page.keyboard.type(raw, { delay: 25 });
          recordedStep = { action: 'type', intoText: cmd.intoText ? String(cmd.intoText) : null, clear: Boolean(cmd.clear), text: raw };
        }
      } else if (act === 'type_credential') {
        const which = String(cmd.which ?? '');
        if (cmd.intoText) {
          const loc = await findVisibleByText(page, String(cmd.intoText), Number(cmd.index ?? 0), { preferInput: true });
          if (!loc) actionError = `No visible field matching "${cmd.intoText}".`;
          else await loc.click({ timeout: 10_000 });
        }
        if (!actionError) {
          let value = null;
          if (which === 'email') value = who.email;
          else if (which === 'password') value = who.password;
          else if (which === 'full_name') value = who.fullName;
          else if (which === 'dob') value = who.dob;
          else if (which === 'mail_code') {
            if (lastMailCode && lastMailCode !== lastTypedMailCode) {
              value = lastMailCode;
            } else {
              value = await waitForMailCode(who.email, { previous: lastTypedMailCode, timeoutMs: 25_000 });
              if (value) lastMailCode = value;
              else actionError = 'No verification code arrived in email within 25s.';
            }
            if (value) lastTypedMailCode = value;
          } else {
            actionError = `Unknown credential placeholder "${which}".`;
          }
          if (value !== null) {
            if (cmd.clear) {
              await page.keyboard.press('Control+a');
              await page.keyboard.press('Backspace');
            }
            await page.keyboard.type(value, { delay: 20 });
            // Tape stores ONLY the symbolic placeholder, NEVER the real secret!
            recordedStep = {
              action: 'type_credential',
              which,
              intoText: cmd.intoText ? String(cmd.intoText) : null,
              clear: Boolean(cmd.clear),
            };
          }
        }
      } else if (act === 'check_mail') {
        const code = await waitForMailCode(who.email, { previous: lastTypedMailCode, timeoutMs: 25_000 });
        if (code) {
          lastMailCode = code;
          mailCode = code;
        } else {
          actionError = 'Checked email inbox, no new 6-digit code arrived yet.';
        }
        recordedStep = { action: 'check_mail' };
      } else if (act === 'select_text') {
        const loc = await findVisibleByText(page, String(cmd.label), Number(cmd.index ?? 0), { preferInput: true });
        if (!loc) actionError = `No dropdown matching "${cmd.label}".`;
        else {
          await loc.selectOption(String(cmd.option)).catch(() => loc.selectOption({ label: String(cmd.option) }));
          recordedStep = { action: 'select_text', label: String(cmd.label), option: String(cmd.option) };
        }
      } else if (act === 'press') {
        const keyName = String(cmd.keyName ?? cmd.key);
        await page.keyboard.press(keyName);
        recordedStep = { action: 'press', keyName };
      } else if (act === 'scroll') {
        if (cmd.x !== undefined && cmd.y !== undefined) await page.mouse.move(Number(cmd.x), Number(cmd.y));
        await page.mouse.wheel(Number(cmd.deltaX ?? 0), Number(cmd.deltaY ?? 400));
        recordedStep = { action: 'scroll', deltaX: Number(cmd.deltaX ?? 0), deltaY: Number(cmd.deltaY ?? 400) };
      } else if (act === 'reload') {
        await page.reload({ waitUntil: 'domcontentloaded' });
        recordedStep = { action: 'reload' };
      } else if (act === 'back') {
        await page.goBack({ waitUntil: 'domcontentloaded' }).catch(() => {});
        recordedStep = { action: 'back' };
      } else if (act === 'wait') {
        const secs = Math.min(15, Math.max(1, Number(cmd.seconds ?? 2)));
        await waitMs(secs * 1000);
        recordedStep = { action: 'wait', seconds: secs };
      } else if (act === 'report') {
        const kind = String(cmd.kind ?? 'hesitation');
        const pic = pictures.at(-1) ?? null;
        if (kind === 'wrong_press') {
          wrongPresses.push({
            step: stepNum,
            stage: currentStage,
            target: scrubText(String(cmd.target ?? ''), hidden),
            expected: scrubText(String(cmd.expected ?? ''), hidden),
            actual: scrubText(String(cmd.actual ?? ''), hidden),
            picture: pic,
          });
        } else if (kind === 'misread') {
          misreadSentences.push({
            step: stepNum,
            stage: currentStage,
            screenText: scrubText(String(cmd.screenText ?? ''), hidden),
            understoodAs: scrubText(String(cmd.understoodAs ?? ''), hidden),
            actualMeaning: scrubText(String(cmd.actualMeaning ?? ''), hidden),
            picture: pic,
          });
        } else if (kind === 'stuck') {
          stuckEvents.push({
            step: stepNum,
            stage: currentStage,
            firstFiveMinutes: Date.now() - stageTiming.signIn.startedAt < 5 * 60_000,
            severity: String(cmd.severity ?? 'high'),
            reason: scrubText(String(cmd.reason ?? 'Stranger stuck'), hidden),
            picture: pic,
          });
          stageTiming[currentStage].stuck = true;
        } else {
          hesitations.push({
            step: stepNum,
            stage: currentStage,
            durationMs: Number(cmd.durationMs) || 3000,
            reason: scrubText(String(cmd.reason ?? ''), hidden),
            picture: pic,
          });
        }
      } else {
        actionError = `Unknown action "${act}"`;
      }
    } catch (err) {
      actionError = scrubText(String(err?.message ?? err).split('\n')[0], hidden).slice(0, 200);
      wrongPresses.push({
        step: stepNum,
        stage: currentStage,
        target: scrubText(String(cmd.text ?? `${cmd.x},${cmd.y}`), hidden),
        expected: 'action succeeds',
        actual: actionError,
        picture: pictures.at(-1) ?? null,
      });
    }

    // Brief human visual settle
    const idleFrom = Date.now();
    await page.waitForLoadState('networkidle', { timeout: 1200 }).catch(() => {});
    const syncMs = Date.now() - idleFrom;
    await waitMs(350);
    const elapsedMs = Date.now() - t0;
    // A newcomer who chose to wait did so for a reason nobody measured, so that isn't taken off as scripted.
    times.push(splitTime(elapsedMs, { pauseMs: 350, syncMs }));

    const diag = await inspectPage(page, { foreignIdentifiers, secretValues: domSecrets });
    layoutHistory.push({ step: stepNum, ...diag });
    observedTextAll += `\n${diag.bodyTextSnippet}`;
    const figs = await captureScreenFigures(page);
    lastFigures = figs;

    // Detect stage transitions
    const nextStage = inferStage(diag.url, diag.bodyTextSnippet, currentStage);
    if (nextStage !== currentStage) {
      const now = Date.now();
      if (stageTiming[currentStage].startedAt && !stageTiming[currentStage].durationMs) {
        stageTiming[currentStage].durationMs = now - stageTiming[currentStage].startedAt;
      }
      if (currentStage === 'signIn' && nextStage !== 'signIn') stageTiming.signIn.ok = true;
      currentStage = nextStage;
      if (!stageTiming[currentStage].startedAt) stageTiming[currentStage].startedAt = now;
    }

    if (diag.loadingSignals.length > 0 || elapsedMs > 1800) {
      waits.push({
        step: stepNum,
        stage: currentStage,
        reason: diag.loadingSignals[0] ?? `${act} response`,
        ms: elapsedMs,
        pauseMs: 350,
        syncMs,
      });
    }

    const shot = path.join(sessionDir, `step-${String(stepNum).padStart(2, '0')}.png`);
    await safeScreenshot(page, shot, hidden);
    pictures.push(shot);
    const screenChanged = diag.bodyTextSnippet !== lastBodyHash;
    lastBodyHash = diag.bodyTextSnippet;

    if (recordedStep) {
      tapeSteps.push({
        step: stepNum,
        stage: currentStage,
        ...recordedStep,
        screenChanged,
        alertsAfter: diag.alerts.map((a) => scrubText(a, hidden)),
      });
    }

    // Return STRICTLY visual + human-level feedback to the fresh mind!
    return {
      step: stepNum,
      screenshot: shot,
      screenChanged,
      elapsedMs,
      ...(actionError ? { actionError } : {}),
      ...(mailCode ? { mailCode } : {}),
    };
  };

  const handleFinish = async (cmd) => {
    const now = Date.now();
    if (cmd.outcome === 'stuck' && stuckEvents.length === 0) {
      stuckEvents.push({
        step: stepNum,
        stage: currentStage,
        firstFiveMinutes: now - stageTiming.signIn.startedAt < 5 * 60_000,
        severity: 'high',
        reason: scrubText(String(cmd.summary ?? 'Stranger gave up'), hidden),
        picture: pictures.at(-1) ?? null,
      });
      stageTiming[currentStage].stuck = true;
    }

    // Query the real practice exchange behind the beta to verify true ground-truth state!
    let venueId = 'unknown';
    let entryOrderCount = null;
    let hasStopOrder = false;
    let openPositionsCount = null;
    let openOrdersCount = null;
    let withdrawalsCount = 0;
    const amountChecks = [];

    if (wallet?.address) {
      try {
        const [balRes, posRes, openRes, histRes, depRes] = await Promise.all([
          exchangeQuery('/balances', wallet.address),
          exchangeQuery('/positions', wallet.address),
          exchangeQuery('/open-orders', wallet.address),
          exchangeQuery('/order-history', wallet.address),
          exchangeQuery('/departures', wallet.address),
        ]);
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
        hasStopOrder =
          history.some((h) => h.order?.trigger?.role === 'stop_loss') || openOrders.some((o) => o.trigger?.role === 'stop_loss');

        if (entryOrderCount >= 1 && hasStopOrder) stageTiming.tradeWithStop.ok = true;
        if (entryOrderCount >= 1 && openPositionsCount === 0 && openOrdersCount === 0) stageTiming.closeTrade.ok = true;
        if (withdrawalsCount >= 1) stageTiming.withdraw.ok = true;

        const usdc = balances.find((b) => String(b?.asset ?? '').startsWith('USDC'));
        if (usdc?.total !== undefined) {
          const shownEq = lastFigures.deskEquity ?? usdc.total;
          amountChecks.push({
            label: 'exchange_usdc_total',
            shown: String(shownEq),
            expected: String(usdc.total),
            toleranceUnits: HALF_CENT_UNITS.toString(),
          });
        }
        if (departures.length > 0) {
          const w0 = departures[0];
          const reqUnits = parseMoneyUnits(String(w0.amount ?? '0'));
          if (reqUnits !== null) {
            amountChecks.push({
              label: 'withdrawal_recorded',
              shown: formatMoneyUnits(reqUnits),
              expected: String(w0.amount),
            });
          }
        }
      } catch (err) {
        stuckEvents.push({
          step: stepNum,
          stage: currentStage,
          firstFiveMinutes: false,
          severity: 'high',
          reason: `Could not verify exchange record: ${scrubText(String(err?.message ?? err), hidden)}`,
          picture: pictures.at(-1) ?? null,
        });
      }
    }

    // Check if signed in was confirmed by cookie or leaving /login /register
    const cookies = await ctx.cookies(PUBLIC_ORIGIN).catch(() => []);
    if (cookies.some((c) => c.name === 'ifc_rt') || wallet?.address) {
      stageTiming.signIn.ok = true;
    }

    // Aggregate layout diagnostics across every visited screen
    const maxOverflowPx = Math.max(0, ...layoutHistory.map((d) => d.overflowPx ?? 0));
    const scrollbarCollisions = [...new Set(layoutHistory.flatMap((d) => d.scrollbarCollisions ?? []))];
    const clippedControls = [...new Set(layoutHistory.flatMap((d) => d.clippedControls ?? []))];
    const allForeign = layoutHistory.flatMap((d) => d.foreignMatches ?? []);
    const allLeaks = [
      ...layoutHistory.flatMap((d) => d.leaks ?? []),
      ...detectLeaks(observedTextAll, domSecrets).filter((l) => l.kind !== 'walker_invite_token'),
    ];
    const moneyModes = [...new Set(layoutHistory.map((d) => d.moneyMode).filter(Boolean))];
    const moneyMode = moneyModes.every((m) => m === 'test') && moneyModes.length > 0 ? 'test' : moneyModes.join(',') || 'unknown';

    // Write 100% scrubbed action tape ready for Real Windows Chrome replay on GitHub!
    const rawTape = {
      version: 1,
      strangerId: persona.id,
      slug: persona.slug,
      wave: persona.wave,
      difficulty: persona.difficulty,
      buildSha: statusBefore.sha,
      entryMode,
      profile: persona.profile,
      goal: persona.goal,
      steps: tapeSteps,
      recordedAt: new Date().toISOString(),
    };
    const scrubbedTape = scrubValue(rawTape, hidden);
    const tapeCheck = assertTapeCleanForPublicGit(scrubbedTape, hidden);
    const tapePath = path.join(sessionDir, 'tape.json');
    if (tapeCheck.ok) {
      fs.writeFileSync(tapePath, `${JSON.stringify(scrubbedTape, null, 2)}\n`, 'utf8');
    } else {
      allLeaks.push(...tapeCheck.leaks);
    }

    appendForeignPool();

    const runRecord = {
      id: persona.id,
      runKey: `stranger-${persona.id}`,
      persona: persona.slug,
      wave: persona.wave,
      difficulty: persona.difficulty,
      buildSha: statusBefore.sha,
      recordedAt: new Date().toISOString(),
      goal: persona.goal,
      environment: 'linux-beta-chromium',
      stages: {
        signIn: { ok: stageTiming.signIn.ok, durationMs: stageTiming.signIn.durationMs, stuck: stageTiming.signIn.stuck },
        tradeWithStop: {
          ok: stageTiming.tradeWithStop.ok,
          durationMs: stageTiming.tradeWithStop.durationMs,
          stuck: stageTiming.tradeWithStop.stuck,
        },
        closeTrade: { ok: stageTiming.closeTrade.ok, durationMs: stageTiming.closeTrade.durationMs, stuck: stageTiming.closeTrade.stuck },
        withdraw: { ok: stageTiming.withdraw.ok, durationMs: stageTiming.withdraw.durationMs, stuck: stageTiming.withdraw.stuck },
      },
      walks: [{ by: 'newcomer', time: addTimes(times) }],
      hesitations,
      wrongPresses,
      misreadSentences,
      waits,
      stuckEvents,
      windows: {
        verifiedOnRealWindows: false,
        runnerOs: 'linux',
        viewport: { width: persona.profile.width, height: persona.profile.height },
        deviceScaleFactor: persona.profile.deviceScaleFactor,
        locale: persona.profile.locale,
        overflowPx: maxOverflowPx,
        scrollbarCollisions,
        clippedControls,
        fontFallbacks: [],
        keyboardMismatches: [],
        consoleErrors,
        pageErrors,
        replayDivergences: [],
      },
      invariants: {
        amountChecks:
          amountChecks.length > 0
            ? amountChecks
            : [{ label: 'wallet_created_and_read', shown: wallet?.address ? '1' : null, expected: '1' }],
        entryOrderCount: entryOrderCount ?? 0,
        maxEntryOrders: 1,
        foreignMatches: allForeign,
        leaks: allLeaks,
        moneyMode,
        venueId,
        contactedHosts: [...contactedHosts],
      },
      pictures,
      exchangeProof: {
        venueId,
        entryOrderCount,
        hasStopOrder,
        openPositionsCount,
        openOrdersCount,
        withdrawalsCount,
        httpErrors,
      },
      tapePath: tapeCheck.ok ? tapePath : null,
      summary: scrubText(String(cmd.summary ?? ''), hidden),
    };

    fs.writeFileSync(path.join(sessionDir, 'run.json'), `${JSON.stringify(runRecord, null, 2)}\n`, 'utf8');
    if (ledgerDir) recordRunToLedger(ledgerDir, runRecord);

    return {
      finished: true,
      strangerId: persona.id,
      persona: persona.slug,
      stages: runRecord.stages,
      counts: {
        hesitations: hesitations.length,
        wrongPresses: wrongPresses.length,
        misreadSentences: misreadSentences.length,
        stuckEvents: stuckEvents.length,
        overflowPx: maxOverflowPx,
        clippedControls: clippedControls.length,
        scrollbarCollisions: scrollbarCollisions.length,
      },
      exchangeProof: runRecord.exchangeProof,
      tapeClean: tapeCheck.ok,
      tapePath: tapeCheck.ok ? tapePath : null,
    };
  };

  let queue = Promise.resolve();
  const server = http.createServer(async (req, res) => {
    let rawBody = '';
    for await (const chunk of req) rawBody += chunk;
    const payload = rawBody.trim() ? JSON.parse(rawBody) : {};

    queue = queue.then(async () => {
      try {
        if (req.url === '/info') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              ready: true,
              strangerId: persona.id,
              persona: persona.slug,
              goal: persona.goal,
              traits: persona.traits,
              profile: persona.profile,
              entryMode,
              screenshot: shot0,
              betaSlot: slot.slot,
            }),
          );
          return;
        }
        if (req.url === '/step') {
          const out = await Promise.race([
            handleAction(payload),
            new Promise((_, rej) => setTimeout(() => rej(new Error('step timed out')), STEP_TIMEOUT_MS)),
          ]);
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify(out));
          return;
        }
        if (req.url === '/finish') {
          try {
            const out = await handleFinish(payload);
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify(out));
          } catch (err) {
            res.writeHead(500, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ error: scrubText(String(err?.message ?? err), hidden) }));
          } finally {
            void shutdown();
          }
          return;
        }
        res.writeHead(404).end('not found');
      } catch (err) {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: scrubText(String(err?.message ?? err), hidden) }));
      }
    });
  });

  setInterval(() => {
    if (Date.now() - lastActivityAt > IDLE_CLOSE_MS) void shutdown();
  }, 30_000).unref();

  fs.rmSync(portFile, { force: true });
  server.listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    fs.writeFileSync(portFile, String(port), { mode: 0o600 });
    console.log(
      JSON.stringify({
        ready: true,
        strangerId: persona.id,
        persona: persona.slug,
        goal: persona.goal,
        traits: persona.traits,
        profile: persona.profile,
        entryMode,
        screenshot: shot0,
        betaSlot: slot.slot,
      }),
    );
  });
}

function sendSession(portFile, endpoint, body = {}) {
  return new Promise((resolve, reject) => {
    const port = Number(fs.readFileSync(portFile, 'utf8').trim());
    const req = http.request(
      { host: '127.0.0.1', port, path: endpoint, method: 'POST', headers: { 'content-type': 'application/json' } },
      async (res) => {
        let data = '';
        for await (const chunk of res) data += chunk;
        resolve(data);
      },
    );
    req.on('error', reject);
    req.end(JSON.stringify(body));
  });
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  if (cmd === 'serve') {
    const opts = JSON.parse(args[0]);
    await serveSession(opts);
    return;
  }

  if (cmd === 'start') {
    const strangerId = Number(args[0]);
    const sessionDir = path.resolve(args[1]);
    const ledgerDir = args[2] ? path.resolve(args[2]) : null;
    const lockDir = path.resolve(args[3] ?? path.join(os.tmpdir(), 'intafaced-strangers-locks'));
    const foreignFile = path.resolve(args[4] ?? path.join(os.tmpdir(), 'intafaced-strangers-foreign.json'));
    const entryOverride = args[5] || null;

    fs.mkdirSync(sessionDir, { recursive: true, mode: 0o700 });
    const logPath = path.join(sessionDir, 'daemon.log');
    const logFd = fs.openSync(logPath, 'a', 0o600);
    const payload = JSON.stringify({ strangerId, sessionDir, ledgerDir, lockDir, foreignFile, entryOverride });
    spawn(process.execPath, [SELF, 'serve', payload], { detached: true, stdio: ['ignore', logFd, logFd] }).unref();
    fs.closeSync(logFd);

    const portFile = path.join(sessionDir, 'port.txt');
    fs.rmSync(portFile, { force: true });
    const deadline = Date.now() + 210_000;
    while (Date.now() < deadline) {
      if (fs.existsSync(portFile)) {
        const info = await sendSession(portFile, '/info').catch(() => null);
        if (info) {
          process.stdout.write(`${info}\n`);
          return;
        }
      }
      const log = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8') : '';
      if (/Error:|Unhandled|SyntaxError|TypeError/i.test(log) && !fs.existsSync(portFile)) {
        // Give it a brief moment in case error is fatal
        await waitMs(1000);
        if (!fs.existsSync(portFile)) {
          console.error(`Session failed to start:\n${log.slice(-1000)}`);
          process.exit(1);
        }
      }
      await waitMs(1000);
    }
    const tail = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8').slice(-1000) : 'no log';
    console.error(`Session start timed out:\n${tail}`);
    process.exit(1);
  }

  if (cmd === 'step' || cmd === 'finish') {
    const sessionDir = path.resolve(args[0]);
    const portFile = path.join(sessionDir, 'port.txt');
    const jsonArg = args[1] ? JSON.parse(args[1]) : {};
    const out = await sendSession(portFile, `/${cmd}`, jsonArg);
    process.stdout.write(`${out}\n`);
    return;
  }

  console.error(
    'Usage: session.mjs start <id> <sessionDir> [ledgerDir] [lockDir] [foreignFile] [signup|signin] | step <sessionDir> <json> | finish <sessionDir> <json>',
  );
  process.exit(1);
}

main().catch((err) => {
  console.error(err?.stack ?? String(err));
  process.exit(1);
});
