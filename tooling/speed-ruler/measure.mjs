#!/usr/bin/env node
/**
 * INTAFACED Speed Ruler — single-target setup & per-turn measurement script.
 * Lives only on branch `neon/speed-ruler`. Never merged into main.
 *
 * Measures all three speed goals end-to-end on the real app + TEST stack:
 *   Goal 1: Desk at rest (12s, 1440x900, live 6Hz ticks): main-thread CPU, React redraws, style recalcs, layouts, WS/HTTP messages, PG stats.
 *   Goal 2: 10 core tester actions (click/key -> right content painted + rAF): open desk, switch market, type size,
 *           open review, send, cancel, close position, Cmd/Ctrl+K, open wallet, open history (desk & activity).
 *   Goal 3: Cold open bytes (Home & Desk, encoded + decoded, by category) and first true price latency.
 */
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from '@playwright/test';
import postgres from 'postgres';
import { localTestDeviceState, slotPorts } from '../scripts/local-test-facts.mjs';

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) out[key] = true;
    else {
      out[key] = next;
      i += 1;
    }
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const SLOT = Number(args.slot ?? process.env.LOCAL_STACK_SLOT ?? 0);
const PORTS = slotPorts(SLOT).stack;
const BASE_URL = args['base-url'] ?? `http://127.0.0.1:${PORTS.customer}`;
const VENUE_URL = args['venue-url'] ?? `http://127.0.0.1:${PORTS['test-venue']}`;
const PG_PORT = Number(args['pg-port'] ?? PORTS.postgres);
const STATE_DIR = args['state-dir'] ?? process.env.LOCAL_STACK_STATE;
const REPO_DIR = args['repo-dir'] ?? process.cwd();
const SETUP_JSON = args['setup-json'];
const OUT_JSON = args.out;
const REST_SECONDS = Number(args['rest-seconds'] ?? 12);
const TICK_HZ = Number(args['tick-hz'] ?? 6);
const TURN = Number(args.turn ?? 1);
const LABEL = args.label ?? 'target';

const SYMBOL = 'BTC-PERP';
const OTHER_SYMBOL = 'ETH-PERP';
const AMBIENT_SYMBOLS = ['BTC-PERP', 'ETH-PERP', 'XAU-PERP', 'XSTK-PERP', 'XSTD-PERP', 'XRSK-PERP', 'XLIQ-PERP', 'XFND-PERP'];

const LAUNCH_OPTIONS = {
  headless: true,
  channel: 'chromium',
  args: ['--disable-best-effort-tasks'],
  ...(process.env.JOURNEY_CHROMIUM ? { executablePath: process.env.JOURNEY_CHROMIUM } : {}),
};

async function venueCall(endpoint, body) {
  const res = await fetch(`${VENUE_URL}${endpoint}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      'x-test-venue-caller': 'journey',
      'x-venue-lane': 'person',
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  if (res.status !== 200) throw new Error(`venue ${endpoint} -> ${res.status}: ${text.slice(0, 300)}`);
  return json;
}

async function pgStatsSnapshot() {
  if (!STATE_DIR) return null;
  let password;
  try {
    const secrets = JSON.parse(fs.readFileSync(path.join(STATE_DIR, 'secrets.json'), 'utf8'));
    password = secrets.pgAdmin ?? secrets.pgAdminPassword ?? secrets.postgresAdminPassword ?? secrets.dbAdminPassword;
  } catch {
    return null;
  }
  if (!password) return null;
  const sql = postgres({
    host: '127.0.0.1',
    port: PG_PORT,
    database: 'intafaced_local_test',
    username: 'local_test_admin',
    password,
    max: 1,
    connect_timeout: 5,
  });
  try {
    const [row] = await sql`
      SELECT
        xact_commit::bigint AS xact_commit,
        xact_rollback::bigint AS xact_rollback,
        tup_returned::bigint AS tup_returned,
        tup_fetched::bigint AS tup_fetched,
        tup_inserted::bigint AS tup_inserted,
        tup_updated::bigint AS tup_updated,
        blks_read::bigint AS blks_read,
        blks_hit::bigint AS blks_hit
      FROM pg_stat_database
      WHERE datname = 'intafaced_local_test'
    `;
    return Object.fromEntries(Object.entries(row).map(([k, v]) => [k, Number(v)]));
  } catch {
    return null;
  } finally {
    await sql.end({ timeout: 2 }).catch(() => {});
  }
}

function pgDelta(a, b) {
  if (!a || !b) return null;
  const out = {};
  for (const k of Object.keys(a)) out[k] = (b[k] ?? 0) - (a[k] ?? 0);
  return out;
}

async function installReactCounter(context) {
  await context.addInitScript(() => {
    if (window.__neonRulerHooked) return;
    window.__neonRulerHooked = true;
    const stats = (window.__neonReact = { commits: 0, renders: 0, byName: Object.create(null) });
    const nameOf = (f) => {
      const t = f.elementType || f.type;
      if (!t) return '#text';
      if (typeof t === 'string') return `<${t}>`;
      return (
        t.displayName ||
        t.name ||
        (t.render && (t.render.displayName || t.render.name)) ||
        (t.type && (t.type.displayName || t.type.name)) ||
        'Anon'
      );
    };
    const walk = (fiber) => {
      if (!fiber) return;
      const alt = fiber.alternate;
      const worked =
        !alt || (fiber.flags & 1) !== 0 || fiber.memoizedProps !== alt.memoizedProps || fiber.memoizedState !== alt.memoizedState;
      if (worked && typeof fiber.type !== 'string' && fiber.type !== null) {
        stats.renders += 1;
        const n = nameOf(fiber);
        stats.byName[n] = (stats.byName[n] || 0) + 1;
      }
      if (fiber.child) walk(fiber.child);
      if (fiber.sibling) walk(fiber.sibling);
    };
    const prev = window.__REACT_DEVTOOLS_GLOBAL_HOOK__;
    const hook = prev || {
      supportsFiber: true,
      renderers: new Map(),
      inject(r) {
        const id = this.renderers.size + 1;
        this.renderers.set(id, r);
        return id;
      },
      onCommitFiberRoot() {},
      onCommitFiberUnmount() {},
    };
    const origCommit = hook.onCommitFiberRoot?.bind(hook);
    hook.onCommitFiberRoot = function (id, root, ...rest) {
      try {
        stats.commits += 1;
        if (root && root.current) walk(root.current);
      } catch {}
      if (origCommit) return origCommit(id, root, ...rest);
    };
    window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = hook;
  });
}

async function resetReactCounter(page) {
  await page.evaluate(() => {
    if (window.__neonReact) {
      window.__neonReact.commits = 0;
      window.__neonReact.renders = 0;
      window.__neonReact.byName = Object.create(null);
    }
  });
}

async function readReactCounter(page) {
  return page.evaluate(() => {
    const s = window.__neonReact || { commits: 0, renders: 0, byName: {} };
    const top = Object.entries(s.byName)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 15);
    return { commits: s.commits, renders: s.renders, top };
  });
}

function attachNetworkTracker(cdp) {
  const reqs = new Map();
  let wsFrames = 0;
  let wsBytes = 0;
  const wsByType = Object.create(null);

  const onReq = (e) => {
    reqs.set(e.requestId, {
      url: e.request.url,
      method: e.request.method,
      type: e.type || 'Other',
      encoded: 0,
      decoded: 0,
      status: 0,
      encoding: '',
      tStart: e.timestamp,
      tResp: 0,
      tEnd: 0,
    });
  };
  const onRes = (e) => {
    const r = reqs.get(e.requestId);
    if (!r) return;
    r.status = e.response.status;
    r.encoding = e.response.headers?.['content-encoding'] || e.response.headers?.['Content-Encoding'] || '';
    r.tResp = e.timestamp;
  };
  const onData = (e) => {
    const r = reqs.get(e.requestId);
    if (r) r.decoded += e.dataLength || 0;
  };
  const onDone = (e) => {
    const r = reqs.get(e.requestId);
    if (r) {
      r.encoded = e.encodedDataLength || 0;
      r.tEnd = e.timestamp;
    }
  };
  const onWs = (e) => {
    const payload = e.response?.payloadData || '';
    wsFrames += 1;
    wsBytes += payload.length;
    let kind = 'raw';
    try {
      const parsed = JSON.parse(payload);
      kind = parsed.channel || parsed.type || parsed.topic || parsed.event || Object.keys(parsed).slice(0, 2).join(',');
    } catch {}
    wsByType[kind] = (wsByType[kind] || 0) + 1;
  };

  cdp.on('Network.requestWillBeSent', onReq);
  cdp.on('Network.responseReceived', onRes);
  cdp.on('Network.dataReceived', onData);
  cdp.on('Network.loadingFinished', onDone);
  cdp.on('Network.webSocketFrameReceived', onWs);

  return {
    reset() {
      reqs.clear();
      wsFrames = 0;
      wsBytes = 0;
      for (const k of Object.keys(wsByType)) delete wsByType[k];
    },
    snapshot() {
      const list = [...reqs.values()];
      const byCat = Object.create(null);
      const byPath = Object.create(null);
      let totalEnc = 0;
      let totalDec = 0;
      for (const r of list) {
        totalEnc += r.encoded;
        totalDec += r.decoded;
        let cat = 'other';
        let pathname = r.url;
        try {
          const u = new URL(r.url);
          pathname = u.pathname;
          if (pathname.startsWith('/api/')) cat = 'api';
          else if (r.type === 'Script' || pathname.endsWith('.js')) cat = 'js';
          else if (r.type === 'Stylesheet' || pathname.endsWith('.css')) cat = 'css';
          else if (r.type === 'Font' || /\.(woff2?|ttf|otf)$/.test(pathname)) cat = 'font';
          else if (r.type === 'Image' || /\.(png|webp|svg|ico)$/.test(pathname)) cat = 'img';
          else if (r.type === 'Document') cat = 'html';
        } catch {}
        if (!byCat[cat]) byCat[cat] = { count: 0, encoded: 0, decoded: 0 };
        byCat[cat].count += 1;
        byCat[cat].encoded += r.encoded;
        byCat[cat].decoded += r.decoded;
        if (!byPath[pathname]) byPath[pathname] = { count: 0, encoded: 0, decoded: 0, maxMs: 0 };
        byPath[pathname].count += 1;
        byPath[pathname].encoded += r.encoded;
        byPath[pathname].decoded += r.decoded;
        if (r.tEnd && r.tStart) byPath[pathname].maxMs = Math.max(byPath[pathname].maxMs, Math.round((r.tEnd - r.tStart) * 1000));
      }
      const top = list
        .map((r) => {
          let p = r.url;
          try {
            const u = new URL(r.url);
            p = u.pathname + (u.search ? u.search.slice(0, 60) : '');
          } catch {}
          return {
            path: p,
            status: r.status,
            enc: r.encoded,
            dec: r.decoded,
            ce: r.encoding,
            ms: r.tEnd && r.tStart ? Math.round((r.tEnd - r.tStart) * 1000) : 0,
          };
        })
        .sort((a, b) => b.enc - a.enc)
        .slice(0, 15);
      const topByPath = Object.entries(byPath)
        .sort((a, b) => b[1].count - a[1].count || b[1].encoded - a[1].encoded)
        .slice(0, 15);
      return { count: list.length, totalEnc, totalDec, byCat, top, topByPath, wsFrames, wsBytes, wsByType: { ...wsByType } };
    },
    stop() {
      cdp.off('Network.requestWillBeSent', onReq);
      cdp.off('Network.responseReceived', onRes);
      cdp.off('Network.dataReceived', onData);
      cdp.off('Network.loadingFinished', onDone);
      cdp.off('Network.webSocketFrameReceived', onWs);
    },
  };
}

async function getCdpMetrics(cdp) {
  const { metrics } = await cdp.send('Performance.getMetrics');
  return Object.fromEntries(metrics.map((m) => [m.name, m.value]));
}

async function afterPaint(page) {
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}

async function waitForRealPrice(page, timeout = 30_000) {
  await page.waitForFunction(
    () => {
      const el = document.querySelector('[data-testid="venue-mark"]');
      if (!el) return false;
      const t = (el.textContent || '').replace(/[,\s$]/g, '');
      return /^\d+(?:\.\d+)?$/.test(t) && Number(t) > 0;
    },
    null,
    { timeout },
  );
}

async function waitForDeskReady(page, symbol = SYMBOL, timeout = 30_000) {
  await waitForRealPrice(page, timeout);
  try {
    await page.waitForFunction(
      (sym) => {
        const chart = document.querySelector('[data-testid="pc-host"]');
        const bars = chart ? Number(chart.getAttribute('data-bars') || '0') : 0;
        const ticket = document.querySelector(
          '[data-testid="venue-ticket"], [data-testid="perps-ticket"], [data-testid="venue-ticket-preview"]',
        );
        const symInput = document.querySelector('[data-testid="perps-chart"] input.chart-symbol');
        const strip = document.querySelector('[data-testid="venue-contract-strip"]');
        const symOk = !sym || (symInput && symInput.value === sym) || Boolean(strip?.textContent?.includes(sym));
        return bars > 0 && Boolean(ticket) && symOk;
      },
      symbol,
      { timeout },
    );
  } catch (err) {
    const diag = await page
      .evaluate(() => ({
        url: location.href,
        bars: document.querySelector('[data-testid="pc-host"]')?.getAttribute('data-bars') ?? null,
        hasVenueTicket: Boolean(document.querySelector('[data-testid="venue-ticket"]')),
        hasPerpsTicket: Boolean(document.querySelector('[data-testid="perps-ticket"]')),
        hasPreview: Boolean(document.querySelector('[data-testid="venue-ticket-preview"]')),
        mark: document.querySelector('[data-testid="venue-mark"]')?.textContent?.trim() ?? null,
        symInput: document.querySelector('[data-testid="perps-chart"] input.chart-symbol')?.value ?? null,
        strip: document.querySelector('[data-testid="venue-contract-strip"]')?.textContent?.slice(0, 80) ?? null,
      }))
      .catch(() => null);
    console.error('[speed-ruler] waitForDeskReady timeout diag:', JSON.stringify(diag));
    throw err;
  }
}

/** Auto-approve the wallet signing sheet the instant it appears during an action (zero human pause). */
async function approveSignSheetOnce(page, timeout = 15_000) {
  const sheet = page.locator('[data-sheet="sign"]');
  await sheet.waitFor({ state: 'visible', timeout });
  const btn = sheet.getByRole('button', { name: 'Continue in wallet', exact: true });
  await btn.waitFor({ state: 'visible', timeout });
  await btn.click();
}

/** Setup once per stack: verified TEST trader, TEST wallet, 10k TEST USDC, seeded candles, builder fee approved. */
async function runSetup() {
  process.env.LOCAL_STACK_SLOT = String(SLOT);
  if (STATE_DIR) process.env.LOCAL_STACK_STATE = STATE_DIR;

  const { signUpInBrowser, api } = await import('../../apps/customer/tests/real-app/stack.mjs');
  const { installTestWallet, testWalletKey } = await import('../../apps/customer/tests/real-app/test-wallet.mjs');

  // Seed candles for BTC-PERP and ETH-PERP so charts open immediately with full bars
  const nowMin = Math.floor(Date.now() / 60_000) * 60_000;
  for (const [sym, basePrice] of [
    [SYMBOL, 60000],
    [OTHER_SYMBOL, 3000],
  ]) {
    const entries = [];
    for (let i = 1; i <= 120; i += 1) {
      const t = nowMin - (121 - i) * 5 * 60_000;
      const p = basePrice + ((i * 17) % 120) - 60;
      entries.push({ tradedAt: new Date(t + 10_000).toISOString(), price: String(p), amount: '0.02', takerSide: i % 2 ? 'buy' : 'sell' });
    }
    await venueCall('/test/seed-prints', { symbol: sym, entries });
  }

  const info = await venueCall('/venue');
  const chainId = info.chainId;
  const venueId = info.venue.id;

  const browser = await chromium.launch(LAUNCH_OPTIONS);
  try {
    const context = await browser.newContext({
      baseURL: BASE_URL,
      viewport: { width: 1440, height: 900 },
      storageState: localTestDeviceState(),
    });
    const page = await context.newPage();
    const handle = `sr${SLOT}${Date.now().toString(36)}`;
    const account = {
      handle,
      email: `${handle}@local-test.invalid`,
      password: `TEST-${randomBytes(9).toString('base64url')}-9a`,
    };
    await signUpInBrowser(page, account);

    // Submit full KYC & approve via local-test-gates (from the built worktree) so perpetual trading is unlocked
    const client = await api(account);
    const kycRes = await client.post('/api/identity/trpc/kyc.submit', { tier: 'full', jurisdiction: 'DE' });
    if (kycRes.status !== 200) throw new Error(`kyc.submit failed: ${kycRes.status} ${JSON.stringify(kycRes.body)}`);
    execFileSync('node', ['tooling/scripts/local-test-gates.mjs', 'verify'], {
      cwd: REPO_DIR,
      env: { ...process.env, LOCAL_STACK_SLOT: String(SLOT), LOCAL_STACK_STATE: STATE_DIR },
      stdio: 'inherit',
    });

    // Re-sign-in so session carries the approved basic tier
    await context.clearCookies();
    await context.addCookies(localTestDeviceState().cookies);
    const walletKey = testWalletKey();
    const wallet = await installTestWallet(page, { chainId, privateKey: walletKey });
    const owner = wallet.address.toLowerCase();

    await venueCall('/test/deposit', {
      account: { venueId, owner, subAccount: null },
      asset: 'USDC',
      amount: '10000',
      depositRef: `84532:0x${randomBytes(32).toString('hex')}:0`,
    });

    await page.goto(`/login?redirect=${encodeURIComponent('/trade/futures?symbol=BTC-PERP')}`);
    await page.fill('input[name=identifier]', account.email);
    await page.fill('input[name=password]', account.password);
    await page.getByRole('button', { name: /^sign in$/i }).click();
    await page.getByTestId('venue-header').waitFor({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Connect TEST Wallet', exact: true }).click();
    await page.getByTestId('venue-wallet-address').waitFor({ timeout: 20_000 });

    // Set 10x isolated leverage on BTC-PERP once (required by the venue before first order)
    const margin = page.getByTestId('venue-margin');
    await margin.locator('[data-mode="isolated"] input').check();
    await margin.getByRole('textbox', { name: 'Leverage (times)' }).fill('10');
    const levSign = approveSignSheetOnce(page, 20_000);
    await margin.getByRole('button', { name: 'Sign this leverage setting' }).click();
    await levSign;
    await margin
      .getByTestId('venue-leverage-current')
      .filter({ hasText: 'Set on the venue: 10x' })
      .waitFor({ state: 'attached', timeout: 20_000 });

    // Pre-approve builder fee once so send turns don't vary on first-time approval
    const ticket = page.getByTestId('venue-ticket');
    await ticket.getByRole('button', { name: 'Long', exact: true }).click();
    await ticket.getByRole('combobox', { name: 'Order type', exact: true }).click();
    await page.getByRole('option', { name: 'Limit', exact: true }).click();
    await ticket.getByRole('textbox', { name: 'Size (BTC)' }).fill('0.01');
    await ticket.getByRole('textbox', { name: /^Price/ }).fill('55000');
    await ticket.getByRole('button', { name: 'Review long' }).click();
    const review = page.getByTestId('venue-review');
    await review.waitFor({ timeout: 20_000 }).catch(async (err) => {
      const text = await ticket.innerText().catch(() => '');
      throw new Error(`${err.message}\n--- ticket text ---\n${text}`);
    });
    const approveBtn = review.getByRole('button', { name: 'Approve our builder fee in your wallet', exact: true });
    if (await approveBtn.isVisible().catch(() => false)) {
      await approveBtn.click();
      await approveSignSheetOnce(page, 20_000);
      await review
        .locator('[data-line="builder-approval"]')
        .getByText(/Signed, up to/)
        .waitFor({ timeout: 20_000 });
    }
    await page.keyboard.press('Escape');

    // Keep signed-in browser cookies (including device key & refresh cookie)
    const storageState = await context.storageState();
    const setupData = { account, walletKey, owner, chainId, storageState };
    fs.mkdirSync(path.dirname(SETUP_JSON), { recursive: true });
    fs.writeFileSync(SETUP_JSON, JSON.stringify(setupData), { mode: 0o600 });
    console.log(`[speed-ruler setup] slot=${SLOT} ready owner=${owner.slice(0, 10)}...`);
  } finally {
    await browser.close();
  }
}

/** Deterministic ambient venue tick generator for Goal 1 (desk at rest). */
function startAmbientTicks(durationMs, hz) {
  let active = true;
  let tick = 0;
  const intervalMs = Math.max(50, Math.round(1000 / hz));
  const baseMarks = {
    'BTC-PERP': 60000,
    'ETH-PERP': 3000,
    'XAU-PERP': 2600,
    'XSTK-PERP': 100,
    'XSTD-PERP': 100,
    'XRSK-PERP': 100,
    'XLIQ-PERP': 100,
    'XFND-PERP': 100,
  };
  let inflight = false;
  const timer = setInterval(async () => {
    if (!active || inflight) return;
    inflight = true;
    tick += 1;
    try {
      // Alternate ticking BTC-PERP (the active desk market) and rotating watchlist markets
      const sym = tick % 2 === 1 ? SYMBOL : AMBIENT_SYMBOLS[(tick >> 1) % AMBIENT_SYMBOLS.length];
      const base = baseMarks[sym] ?? 100;
      const delta = ((tick % 11) - 5) * (sym === SYMBOL ? 1 : 0.1);
      const px = String(Number((base + delta).toFixed(2)));
      await venueCall('/test/set-mark', { symbol: sym, price: px }).catch(() => {});
      if (sym === SYMBOL) {
        await venueCall('/test/ladder-mid', { symbol: sym, price: px }).catch(() => {});
        await venueCall('/test/seed-prints', {
          symbol: sym,
          entries: [{ tradedAt: new Date().toISOString(), price: px, amount: '0.002', takerSide: tick % 2 ? 'buy' : 'sell' }],
        }).catch(() => {});
      }
    } finally {
      inflight = false;
    }
  }, intervalMs);

  const stop = async () => {
    active = false;
    clearInterval(timer);
    // Restore BTC-PERP and ETH-PERP marks cleanly
    await venueCall('/test/set-mark', { symbol: SYMBOL, price: '60000' }).catch(() => {});
    await venueCall('/test/ladder-mid', { symbol: SYMBOL, price: '60000' }).catch(() => {});
    await venueCall('/test/set-mark', { symbol: OTHER_SYMBOL, price: '3000' }).catch(() => {});
    await venueCall('/test/ladder-mid', { symbol: OTHER_SYMBOL, price: '3000' }).catch(() => {});
    return tick;
  };
  return { stop };
}

async function runTurn() {
  process.env.LOCAL_STACK_SLOT = String(SLOT);
  if (STATE_DIR) process.env.LOCAL_STACK_STATE = STATE_DIR;
  const setup = JSON.parse(fs.readFileSync(SETUP_JSON, 'utf8'));
  const { installTestWallet } = await import('../../apps/customer/tests/real-app/test-wallet.mjs');

  const result = {
    label: LABEL,
    turn: TURN,
    slot: SLOT,
    at: new Date().toISOString(),
    coldHome: {},
    coldDesk: {},
    rest: {},
    actions: {},
  };

  const browser = await chromium.launch(LAUNCH_OPTIONS);
  try {
    // ── 1. COLD OPEN HOME (Goal 3) ──
    {
      const context = await browser.newContext({
        baseURL: BASE_URL,
        viewport: { width: 1440, height: 900 },
        storageState: setup.storageState,
      });
      await installReactCounter(context);
      const page = await context.newPage();
      const cdp = await context.newCDPSession(page);
      await cdp.send('Network.enable');
      await cdp.send('Performance.enable');
      await cdp.send('Network.clearBrowserCache');
      const net = attachNetworkTracker(cdp);

      const t0 = performance.now();
      await page.goto('/home', { waitUntil: 'domcontentloaded' });
      await page.locator('[data-testid="if-home"]').waitFor({ state: 'visible', timeout: 30_000 });
      await page
        .waitForFunction(() => !document.querySelector('#root .loading, #root .room-loading'), null, { timeout: 20_000 })
        .catch(() => {});
      await afterPaint(page);
      const readyMs = Math.round(performance.now() - t0);
      await delay(500);
      const snap = net.snapshot();
      result.coldHome = {
        readyMs,
        encodedBytes: snap.totalEnc,
        decodedBytes: snap.totalDec,
        requests: snap.count,
        byCat: snap.byCat,
        top: snap.top.slice(0, 10),
      };
      net.stop();
      await cdp.detach();
      setup.storageState = await context.storageState();
      fs.writeFileSync(SETUP_JSON, JSON.stringify(setup), { mode: 0o600 });
      await context.close();
    }

    // ── 2. COLD OPEN DESK + 12s REST + 10 ACTIONS (Goals 1, 2, 3) ──
    const context = await browser.newContext({
      baseURL: BASE_URL,
      viewport: { width: 1440, height: 900 },
      storageState: setup.storageState,
    });
    await installReactCounter(context);
    const page = await context.newPage();
    await installTestWallet(page, { chainId: setup.chainId, privateKey: setup.walletKey });

    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Performance.enable');
    await cdp.send('Network.clearBrowserCache');
    const net = attachNetworkTracker(cdp);

    // Cold open /trade/futures?symbol=BTC-PERP
    const tCold0 = performance.now();
    await page.goto(`/trade/futures?symbol=${SYMBOL}`, { waitUntil: 'domcontentloaded' });
    await waitForRealPrice(page, 30_000);
    await afterPaint(page);
    const firstTruePriceMs = Math.round(performance.now() - tCold0);

    await waitForDeskReady(page, SYMBOL, 30_000);
    await afterPaint(page);
    const coldDeskReadyMs = Math.round(performance.now() - tCold0);
    await delay(500);
    const coldSnap = net.snapshot();
    result.coldDesk = {
      firstTruePriceMs,
      readyMs: coldDeskReadyMs,
      encodedBytes: coldSnap.totalEnc,
      decodedBytes: coldSnap.totalDec,
      requests: coldSnap.count,
      byCat: coldSnap.byCat,
      top: coldSnap.top.slice(0, 12),
    };

    // Connect TEST wallet so full authenticated desk is live
    const connectBtn = page.getByRole('button', { name: 'Connect TEST Wallet', exact: true });
    if (await connectBtn.isVisible().catch(() => false)) {
      await connectBtn.click();
      await page.getByTestId('venue-wallet-address').waitFor({ timeout: 20_000 });
      await page.getByTestId('venue-ticket').waitFor({ state: 'visible', timeout: 20_000 });
    }
    await delay(1500);

    // ── GOAL 1: DESK AT REST (12 seconds, live 6Hz ticks) ──
    {
      net.reset();
      await resetReactCounter(page);
      const pg0 = await pgStatsSnapshot();
      const m0 = await getCdpMetrics(cdp);
      const ticker = startAmbientTicks(REST_SECONDS * 1000, TICK_HZ);
      await delay(REST_SECONDS * 1000);
      const ticksSent = await ticker.stop();
      const m1 = await getCdpMetrics(cdp);
      const pg1 = await pgStatsSnapshot();
      const react = await readReactCounter(page);
      const restNet = net.snapshot();
      const d = (k) => Number(((m1[k] ?? 0) - (m0[k] ?? 0)).toFixed(4));
      result.rest = {
        seconds: REST_SECONDS,
        ticksSent,
        taskCpuMs: Math.round(d('TaskDuration') * 1000),
        scriptCpuMs: Math.round(d('ScriptDuration') * 1000),
        styleCpuMs: Math.round(d('RecalcStyleDuration') * 1000),
        layoutCpuMs: Math.round(d('LayoutDuration') * 1000),
        recalcStyleCount: Math.round(d('RecalcStyleCount')),
        layoutCount: Math.round(d('LayoutCount')),
        nodes: Math.round(m1.Nodes ?? 0),
        listeners: Math.round(m1.JSEventListeners ?? 0),
        reactCommits: react.commits,
        reactRenders: react.renders,
        topComponents: react.top,
        wsFrames: restNet.wsFrames,
        wsBytes: restNet.wsBytes,
        wsByType: restNet.wsByType,
        httpRequests: restNet.count,
        httpBytes: restNet.totalEnc,
        httpDecodedBytes: restNet.totalDec,
        httpByPath: restNet.topByPath,
        pg: pgDelta(pg0, pg1),
      };
    }

    /** Helper to time a single action cleanly with network/render/style counts. */
    async function measureAction(name, fn) {
      net.reset();
      await resetReactCounter(page);
      const m0 = await getCdpMetrics(cdp);
      const t0 = performance.now();
      const extra = (await fn()) ?? {};
      await afterPaint(page);
      const ms = Math.round(performance.now() - t0);
      const m1 = await getCdpMetrics(cdp);
      const react = await readReactCounter(page);
      const n = net.snapshot();
      result.actions[name] = {
        ms,
        requests: n.count,
        bytes: n.totalEnc,
        reactCommits: react.commits,
        reactRenders: react.renders,
        recalcStyleCount: Math.round((m1.RecalcStyleCount ?? 0) - (m0.RecalcStyleCount ?? 0)),
        layoutCount: Math.round((m1.LayoutCount ?? 0) - (m0.LayoutCount ?? 0)),
        ...extra,
      };
    }

    // ── ACTION 2: SWITCH MARKET (BTC-PERP -> ETH-PERP) ──
    await measureAction('switchMarket', async () => {
      const list = page.getByTestId('venue-contract-list');
      await list.locator(`tr[data-symbol="${OTHER_SYMBOL}"] .lt-market-pick, button[aria-label^="${OTHER_SYMBOL} "]`).first().click();
      await page.waitForFunction(
        (sym) => {
          const symInput = document.querySelector('[data-testid="perps-chart"] input.chart-symbol');
          const strip = document.querySelector('[data-testid="venue-contract-strip"]');
          const symOk = (symInput && symInput.value === sym) || Boolean(strip?.textContent?.includes(sym));
          const chart = document.querySelector('[data-testid="pc-host"]');
          const bars = chart ? Number(chart.getAttribute('data-bars') || '0') : 0;
          return symOk && bars > 0;
        },
        OTHER_SYMBOL,
        { timeout: 20_000 },
      );
    });

    // Switch back to BTC-PERP (untimed)
    await page
      .getByTestId('venue-contract-list')
      .locator(`tr[data-symbol="${SYMBOL}"] .lt-market-pick, button[aria-label^="${SYMBOL} "]`)
      .first()
      .click();
    await waitForDeskReady(page, SYMBOL, 20_000);

    // Prepare Limit order form (untimed)
    const ticket = page.getByTestId('venue-ticket');
    await ticket.getByRole('button', { name: 'Long', exact: true }).click();
    await ticket.getByRole('combobox', { name: 'Order type', exact: true }).click();
    await page.getByRole('option', { name: 'Limit', exact: true }).click();
    await ticket.getByRole('textbox', { name: /^Price/ }).fill('55000');
    const sizeInput = ticket.getByRole('textbox', { name: 'Size (BTC)' });
    await sizeInput.fill('');
    await sizeInput.focus();

    // ── ACTION 3: TYPE A SIZE ──
    await measureAction('typeSize', async () => {
      await sizeInput.fill('0.01');
      await page.waitForFunction(
        () => {
          const t = document.querySelector('[data-testid="venue-ticket"]');
          const btn = t?.querySelector('button:not([disabled])');
          return Boolean(btn && t?.textContent?.includes('Review long'));
        },
        null,
        { timeout: 10_000 },
      );
    });

    // ── ACTION 4: OPEN THE REVIEW ──
    await measureAction('openReview', async () => {
      await ticket.getByRole('button', { name: 'Review long' }).click();
      const sheet = page.getByTestId('venue-review');
      await sheet.waitFor({ state: 'visible', timeout: 15_000 });
      await sheet.getByRole('button', { name: 'Open long' }).waitFor({ state: 'visible', timeout: 15_000 });
    });
    // Wait for intentional REVIEW_SETTLE_MS (700 ms anti-misclick guard) before sendOrder
    await page.waitForFunction(
      () => {
        const b = [...document.querySelectorAll('[data-testid="venue-review"] button')].find((el) =>
          /Open long/.test(el.textContent || ''),
        );
        return Boolean(b && !b.disabled);
      },
      null,
      { timeout: 15_000 },
    );

    // ── ACTION 5: SEND ORDER (resting limit @ 30000) ──
    await measureAction('sendOrder', async () => {
      const sheet = page.getByTestId('venue-review');
      const openBtn = sheet.getByRole('button', { name: 'Open long' });
      const signPromise = approveSignSheetOnce(page, 15_000);
      await openBtn.click();
      await signPromise;
      await sheet.getByTestId('venue-outcome').last().waitFor({ state: 'visible', timeout: 15_000 });
      await page.waitForFunction(
        () => {
          const els = document.querySelectorAll('[data-testid="venue-review"] [data-testid="venue-outcome"]');
          const last = els[els.length - 1]?.textContent || '';
          return /Resting|Filled|Accepted|Open/i.test(last);
        },
        null,
        { timeout: 15_000 },
      );
    });

    // Close review sheet (untimed)
    await page.keyboard.press('Escape');
    await page
      .getByTestId('venue-review')
      .waitFor({ state: 'hidden', timeout: 10_000 })
      .catch(() => {});

    // Open Orders tab and wait for our resting order row (untimed)
    const blotter = page.getByTestId('venue-blotter');
    await blotter.getByRole('button', { name: /Open orders/i }).click();
    const cancelBtn = page.getByTestId('venue-open-orders').getByRole('button', { name: 'Cancel', exact: true }).first();
    await cancelBtn.waitFor({ state: 'visible', timeout: 15_000 });

    // ── ACTION 6: CANCEL ORDER ──
    await measureAction('cancelOrder', async () => {
      const countBefore = await page.getByTestId('venue-open-orders').getByRole('button', { name: 'Cancel', exact: true }).count();
      const signPromise = approveSignSheetOnce(page, 15_000);
      await cancelBtn.click();
      await signPromise;
      await page.waitForFunction(
        (prev) => {
          const btns = document.querySelectorAll('[data-testid="venue-open-orders"] button');
          const cancels = [...btns].filter((b) => b.textContent?.trim() === 'Cancel');
          return cancels.length < prev;
        },
        countBefore,
        { timeout: 15_000 },
      );
    });

    // Setup a small market long position to time Close Position (untimed)
    await ticket.getByRole('combobox', { name: 'Order type', exact: true }).click();
    await page.getByRole('option', { name: 'Market', exact: true }).click();
    await ticket.getByRole('textbox', { name: 'Size (BTC)' }).fill('0.01');
    await ticket.getByRole('textbox', { name: 'Worst price (slippage limit)' }).fill('60100');
    await ticket.getByRole('button', { name: 'Review long' }).click();
    const mktReview = page.getByTestId('venue-review');
    await mktReview.getByRole('button', { name: 'Open long' }).waitFor({ state: 'visible', timeout: 15_000 });
    await page.waitForFunction(
      () => {
        const b = [...document.querySelectorAll('[data-testid="venue-review"] button')].find((el) =>
          /Open long/.test(el.textContent || ''),
        );
        return Boolean(b && !b.disabled);
      },
      null,
      { timeout: 15_000 },
    );
    const mktSign = approveSignSheetOnce(page, 15_000);
    await mktReview.getByRole('button', { name: 'Open long' }).click();
    await mktSign;
    await page.waitForFunction(
      () =>
        /Filled/i.test(document.querySelector('[data-testid="venue-review"]')?.textContent || '') ||
        /Filled/i.test(document.querySelector('[data-slot="toast"]')?.textContent || '') ||
        !document.querySelector('[data-testid="venue-review"]'),
      null,
      { timeout: 15_000 },
    );
    if (await mktReview.isVisible().catch(() => false)) {
      await page.keyboard.press('Escape');
      await mktReview.waitFor({ state: 'hidden', timeout: 5_000 }).catch(() => {});
    }
    await blotter.getByRole('button', { name: /Positions/i }).click();
    const posRow = page.getByTestId('venue-positions').locator(`tr[data-symbol="${SYMBOL}"]`);
    await posRow.waitFor({ state: 'visible', timeout: 15_000 });
    const closeBox = posRow.getByTestId('venue-close');
    await closeBox.getByRole('textbox').fill('100');

    // ── ACTION 7: CLOSE A POSITION ──
    await measureAction('closePosition', async () => {
      await closeBox.getByRole('button', { name: 'Close 100%' }).click();
      const closeReview = page.getByTestId('venue-close-review');
      await closeReview.waitFor({ state: 'visible', timeout: 15_000 });
      const confirmBtn = closeReview.getByRole('button', { name: 'Confirm close', exact: true });
      await confirmBtn.waitFor({ state: 'visible', timeout: 15_000 });
      await page.waitForFunction(
        () => {
          const b = [...document.querySelectorAll('[data-testid="venue-close-review"] button')].find(
            (el) => el.textContent?.trim() === 'Confirm close',
          );
          return Boolean(b && !b.disabled);
        },
        null,
        { timeout: 15_000 },
      );
      const signPromise = approveSignSheetOnce(page, 15_000);
      await confirmBtn.click();
      await signPromise;
      await posRow.waitFor({ state: 'detached', timeout: 15_000 });
    });

    // ── ACTION 10a: OPEN DESK HISTORY TAB ──
    await measureAction('openDeskHistory', async () => {
      await blotter.getByRole('button', { name: 'History', exact: true }).click();
      await page.getByTestId('venue-history').waitFor({ state: 'visible', timeout: 15_000 });
      await page.waitForFunction(
        () => {
          const hist = document.querySelector('[data-testid="venue-history"]');
          const fills = document.querySelector('[data-testid="venue-fills"]');
          return Boolean((hist && hist.querySelectorAll('tr').length > 0) || (fills && fills.querySelectorAll('tr').length > 0));
        },
        null,
        { timeout: 15_000 },
      );
    });

    // ── ACTION 8a & 8b: Cmd/Ctrl+K OPEN & SEARCH ──
    await measureAction('cmdKOpen', async () => {
      await page.keyboard.press('Control+k');
      await page.locator('.finder-dialog input[name="global-search"]').waitFor({ state: 'visible', timeout: 10_000 });
    });
    await measureAction('cmdKSearch', async () => {
      await page.locator('.finder-dialog input[name="global-search"]').fill('ETH');
      const panel = page.getByTestId('tb-search-panel');
      await panel.waitFor({ state: 'visible', timeout: 10_000 });
      await page.waitForFunction(
        () => {
          const opt = document.querySelector('.finder-dialog [data-market="ETH-PERP"]');
          const p = document.querySelector('[data-testid="tb-search-panel"]');
          return Boolean(opt || (p && /ETH/i.test(p.textContent || '') && !/Finding markets/i.test(p.textContent || '')));
        },
        null,
        { timeout: 10_000 },
      );
    });
    await page.keyboard.press('Escape');

    // ── ACTION 9: OPEN THE WALLET (SPA navigation via link click) ──
    await measureAction('openWallet', async () => {
      // Trigger genuine in-app SPA navigation click to /wallet (same click handler App.tsx followLink uses)
      await page.evaluate(() => {
        const a = document.createElement('a');
        a.href = '/wallet';
        a.style.display = 'none';
        document.getElementById('root')?.firstElementChild?.appendChild(a);
        a.click();
        a.remove();
      });
      await page.locator('[data-route="wallet"]:not([data-wallet="restoring"])').waitFor({ state: 'visible', timeout: 15_000 });
      await page.waitForFunction(
        () => !document.querySelector('[data-route="wallet"] .loading, [data-route="wallet"] [aria-busy="true"]'),
        null,
        { timeout: 15_000 },
      );
    });

    // ── ACTION 10b: OPEN ACTIVITY / HISTORY (/money/activity via SPA click) ──
    await measureAction('openHistory', async () => {
      await page.evaluate(() => {
        const a = document.createElement('a');
        a.href = '/money/activity';
        a.style.display = 'none';
        document.getElementById('root')?.firstElementChild?.appendChild(a);
        a.click();
        a.remove();
      });
      await page.getByTestId('money-tabs').waitFor({ state: 'visible', timeout: 15_000 });
      await page.waitForFunction(() => !document.querySelector('#root .loading, #root .room-loading, #root [aria-busy="true"]'), null, {
        timeout: 15_000,
      });
    });

    // ── ACTION 1: OPEN THE DESK (SPA navigation from /home -> /trade/futures) ──
    await page.evaluate(() => {
      const a = document.createElement('a');
      a.href = '/home';
      a.style.display = 'none';
      document.getElementById('root')?.firstElementChild?.appendChild(a);
      a.click();
      a.remove();
    });
    await page.locator('[data-testid="if-home"]').waitFor({ state: 'visible', timeout: 15_000 });
    await delay(300);

    await measureAction('openDeskSpa', async () => {
      await page.evaluate((sym) => {
        const a = document.createElement('a');
        a.href = `/trade/futures?symbol=${encodeURIComponent(sym)}`;
        a.style.display = 'none';
        document.getElementById('root')?.firstElementChild?.appendChild(a);
        a.click();
        a.remove();
      }, SYMBOL);
      await waitForDeskReady(page, SYMBOL, 20_000);
    });

    net.stop();
    await cdp.detach();
    setup.storageState = await context.storageState();
    fs.writeFileSync(SETUP_JSON, JSON.stringify(setup), { mode: 0o600 });
    await context.close();
  } finally {
    await browser.close();
  }

  fs.mkdirSync(path.dirname(OUT_JSON), { recursive: true });
  fs.writeFileSync(OUT_JSON, JSON.stringify(result, null, 2));
  console.log(
    `[speed-ruler] ${LABEL} turn ${TURN}: coldHome=${result.coldHome.encodedBytes}B coldDesk=${result.coldDesk.encodedBytes}B ` +
      `firstPrice=${result.coldDesk.firstTruePriceMs}ms restCPU=${result.rest.taskCpuMs}ms renders=${result.rest.reactRenders} ` +
      `styles=${result.rest.recalcStyleCount} ws=${result.rest.wsFrames} http=${result.rest.httpRequests}`,
  );
}

if (args['setup-only']) {
  await runSetup();
} else {
  await runTurn();
}
