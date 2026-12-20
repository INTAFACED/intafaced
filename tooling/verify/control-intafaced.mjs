#!/usr/bin/env node
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CdpClient, getVersion, parseChord, pickPageTarget, resolveChromiumBinary } from './cdp-client.mjs';
import { assertHeadlessBrowserAllowed } from '../uiproof/playwright-browsers.mjs';
import { assertCheckoutGuard, deriveCheckoutEndpoints, detectCheckout, discoverCheckoutStack } from './checkout-context.mjs';
import { BETA_36_SCREENS } from './beta-screens.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..', '..');

const HELP = `Usage: node tooling/verify/control-intafaced.mjs [global flags] <command> [args]

Global flags:
  --checkout          Derive isolated CDP port, serve port & user-data-dir for this worktree
  --cdp <url>         Explicit CDP HTTP endpoint (e.g. http://127.0.0.1:9342)
  --url <url>         Target Customer app base URL (defaults to checkout's own stack)
  --headed            Launch Chromium visibly instead of headless
  --viewport <WxH>    Viewport size on launch (default 1440x900)
  --json              Emit machine-readable JSON output
  --help              Show this help

Commands:
  launch              Start isolated Chromium against this checkout's own stack
  verify-screens      Drive & health-check the 36 beta screens on this checkout's own stack (pnpm local:stack),
                      signed in as a new verified, funded TEST person; way-in screens signed out (--filter <csv>)
  cleanup             Stop tracked PIDs & scratch profile while keeping .verify/proofs/
`;

export function parseCliArgs(argv) {
  const flags = {
    checkout: false,
    cdp: null,
    url: null,
    serve: false,
    headed: false,
    viewport: '1440x900',
    json: false,
    help: false,
    fullPage: false,
    errorsOnly: false,
    failedOnly: false,
    clear: false,
    exact: false,
    role: null,
    selector: null,
    depth: 8,
    limit: 100,
    timeout: 15000,
    quiet: 400,
    duration: 2000,
    categories: 'devtools.timeline,blink.user_timing,v8.execute',
    filter: null,
    keepProfile: false,
    internal: null,
  };
  const positionals = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--checkout') flags.checkout = true;
    else if (arg === '--serve') flags.serve = true;
    else if (arg === '--headed') flags.headed = true;
    else if (arg === '--json') flags.json = true;
    else if (arg === '--help' || arg === '-h') flags.help = true;
    else if (arg === '--full-page') flags.fullPage = true;
    else if (arg === '--errors-only') flags.errorsOnly = true;
    else if (arg === '--failed-only') flags.failedOnly = true;
    else if (arg === '--clear') flags.clear = true;
    else if (arg === '--exact') flags.exact = true;
    else if (arg === '--keep-profile') flags.keepProfile = true;
    else if (arg === '--cdp') flags.cdp = argv[++i] ?? null;
    else if (arg === '--url') flags.url = argv[++i] ?? null;
    else if (arg === '--viewport') flags.viewport = argv[++i] ?? '1440x900';
    else if (arg === '--role') flags.role = argv[++i] ?? null;
    else if (arg === '--selector') flags.selector = argv[++i] ?? null;
    else if (arg === '--depth') flags.depth = Number(argv[++i] ?? 8);
    else if (arg === '--limit') flags.limit = Number(argv[++i] ?? 100);
    else if (arg === '--timeout') flags.timeout = Number(argv[++i] ?? 15000);
    else if (arg === '--quiet') flags.quiet = Number(argv[++i] ?? 400);
    else if (arg === '--duration') flags.duration = Number(argv[++i] ?? 2000);
    else if (arg === '--categories') flags.categories = argv[++i] ?? flags.categories;
    else if (arg === '--filter') flags.filter = argv[++i] ?? null;
    else if (arg === '--collector-internal') flags.internal = 'collector';
    else if (arg === '--serve-internal') flags.internal = 'serve';
    else if (arg.startsWith('--')) throw new Error(`Unknown option: ${arg}`);
    else positionals.push(arg);
  }
  return { command: positionals[0] ?? null, args: positionals.slice(1), flags };
}

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

function readJsonFile(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonFile(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, file);
}

function parseViewport(spec) {
  const m = /^(\d+)x(\d+)$/i.exec(String(spec ?? ''));
  if (!m) throw new Error(`Invalid --viewport "${spec}"; expected WxH such as 1440x900`);
  return { width: Number(m[1]), height: Number(m[2]) };
}

async function waitForEndpoint(cdpUrl, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      return await getVersion(cdpUrl);
    } catch (err) {
      lastError = err;
      await delay(150);
    }
  }
  throw new Error(`CDP endpoint ${cdpUrl} did not become ready within ${timeoutMs}ms: ${lastError?.message ?? 'no response'}`);
}

async function withPageClient(cdpUrl, fn) {
  const target = await pickPageTarget(cdpUrl);
  const client = await new CdpClient(target.webSocketDebuggerUrl).connect();
  try {
    return await fn(client, target);
  } finally {
    client.close();
  }
}

async function evalInPage(client, expression, awaitPromise = true) {
  const res = await client.send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise,
  });
  if (res.exceptionDetails) {
    throw new Error(res.exceptionDetails.exception?.description ?? res.exceptionDetails.text ?? 'Page evaluation failed');
  }
  return res.result?.value;
}

async function waitForSettle(client, { timeoutMs = 15000, quietMs = 400 } = {}) {
  await client.send('Network.enable');
  await client.send('Runtime.enable');
  let inflight = 0;
  let lastNetActivity = Date.now();
  const onReq = () => {
    inflight += 1;
    lastNetActivity = Date.now();
  };
  const onDone = () => {
    inflight = Math.max(0, inflight - 1);
    lastNetActivity = Date.now();
  };
  const off1 = client.on('Network.requestWillBeSent', onReq);
  const off2 = client.on('Network.loadingFinished', onDone);
  const off3 = client.on('Network.loadingFailed', onDone);
  const installObserver = () =>
    evalInPage(
      client,
      `(() => {
        if (!document.documentElement) return null;
        if (!window.__verifyQuietObserver) {
          window.__verifyLastMutation = performance.now();
          const obs = new MutationObserver(() => { window.__verifyLastMutation = performance.now(); });
          obs.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
          window.__verifyQuietObserver = obs;
        }
        return {
          ready: document.readyState,
          busy: Boolean(document.querySelector('[aria-busy="true"], .loading, .room-loading')),
          quietFor: performance.now() - (window.__verifyLastMutation || 0),
        };
      })()`,
    );
  try {
    const start = Date.now();
    const deadline = start + timeoutMs;
    while (Date.now() < deadline) {
      let state = null;
      try {
        state = await installObserver();
      } catch (err) {
        if (!/Cannot find default execution context|Execution context was destroyed/i.test(err.message)) throw err;
      }
      const netQuietFor = Date.now() - lastNetActivity;
      if (state && state.ready === 'complete' && !state.busy && state.quietFor >= quietMs && inflight === 0 && netQuietFor >= quietMs) {
        return { settled: true, elapsedMs: Date.now() - start, readyState: state.ready, inflight };
      }
      await delay(100);
    }
    return { settled: false, elapsedMs: Date.now() - start, inflight, timedOut: true };
  } finally {
    off1();
    off2();
    off3();
  }
}

function stopPid(pid) {
  if (!pidAlive(pid)) return false;
  try {
    process.kill(pid, 'SIGTERM');
  } catch {
    return false;
  }
  const until = Date.now() + 3000;
  while (Date.now() < until && pidAlive(pid)) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  }
  if (pidAlive(pid)) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {}
  }
  return true;
}

function emit(payload, flags, humanFormatter) {
  if (flags.json) {
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  } else {
    process.stdout.write(`${humanFormatter(payload)}\n`);
  }
}

// External: Chrome's own sandbox dies at start (FATAL credentials.cc:131 Permission denied) where Ubuntu restricts unprivileged user namespaces (kernel.apparmor_restrict_unprivileged_userns=1); Playwright's chromium.launch passes --no-sandbox as well.
export function chromeArgs({ endpoints, viewport, headed, baseUrl, platform = process.platform }) {
  return [
    `--remote-debugging-port=${endpoints.cdpPort}`,
    '--remote-debugging-address=127.0.0.1',
    `--user-data-dir=${endpoints.userDataDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--disable-default-apps',
    '--disable-sync',
    `--window-size=${viewport.width},${viewport.height}`,
    ...(platform === 'linux' ? ['--no-sandbox'] : []),
    ...(headed ? [] : ['--headless=new']),
    baseUrl,
  ];
}

async function cmdLaunch(endpoints, stack, flags) {
  assertHeadlessBrowserAllowed({ headed: Boolean(flags.headed) });
  const existing = readJsonFile(endpoints.sessionFile, null);
  if (existing && pidAlive(existing.browserPid)) {
    throw new Error(`Session already running for this checkout (pid ${existing.browserPid} on ${existing.cdpUrl}). Run cleanup first.`);
  }
  const viewport = parseViewport(flags.viewport);
  fs.mkdirSync(endpoints.userDataDir, { recursive: true });
  fs.mkdirSync(endpoints.verifyDir, { recursive: true });
  fs.mkdirSync(endpoints.proofDir, { recursive: true });

  const baseUrl = flags.url ?? stack.customerUrl ?? null;
  if (!baseUrl) {
    throw new Error('No checkout-owned stack running. Start one with pnpm local:stack or pass --url.');
  }

  const chromeBin = resolveChromiumBinary(endpoints.root);
  const browser = spawn(chromeBin, chromeArgs({ endpoints, viewport, headed: flags.headed, baseUrl }), {
    cwd: endpoints.root,
    detached: true,
    stdio: 'ignore',
  });
  browser.unref();
  try {
    const version = await waitForEndpoint(endpoints.cdpUrl);

    await withPageClient(endpoints.cdpUrl, async (client) => {
      await client.send('Emulation.setDeviceMetricsOverride', {
        width: viewport.width,
        height: viewport.height,
        deviceScaleFactor: 1,
        mobile: viewport.width < 600,
      });
      await client.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
      await waitForSettle(client, { timeoutMs: flags.timeout, quietMs: flags.quiet });
    });

    const session = {
      checkout: endpoints.root,
      slug: endpoints.slug,
      cdpPort: endpoints.cdpPort,
      cdpUrl: endpoints.cdpUrl,
      userDataDir: endpoints.userDataDir,
      baseUrl,
      browserPid: browser.pid,
      browserVersion: version.Browser ?? 'unknown',
      viewport,
      startedAt: new Date().toISOString(),
    };
    writeJsonFile(endpoints.sessionFile, session);
    emit(session, flags, (s) =>
      [
        `ready: checkout=${s.slug} cdp=${s.cdpUrl} url=${s.baseUrl}`,
        `pids: browser=${s.browserPid}`,
        `profile: ${s.userDataDir}`,
        `proofs: ${endpoints.proofDir}`,
      ].join('\n'),
    );
  } catch (err) {
    if (browser?.pid) stopPid(browser.pid);
    throw err;
  }
}

const BAD_VALUE_RE = /(?:^|[\s:($€£¥])(?:NaN|undefined|-?Infinity)(?:$|[\s),.%])|\[object Object\]/;
const CRASH_BANNER_RE = /\b(Something went wrong|Unexpected Application Error|Uncaught Error)\b/i;
const APP_READ_FAILED_RE =
  /\b(?:Couldn[’']t (?:load|check|read)\b[^\n]{0,60}|Could not (?:load|read|be read|check)\b[^\n]{0,60}|We could not check\b[^\n]{0,60})/i;
const SIGN_IN_PANEL_RE = /\b(?:Sign in to continue|We could not check your sign-in)\b/i;

export function isBackendCall(url) {
  try {
    const { pathname } = new URL(url);
    return pathname.startsWith('/api/') || pathname === '/ws' || pathname.startsWith('/ws/');
  } catch {
    return false;
  }
}

const OWNER_UNPUBLISHED_CODE = /^trade\.developer_[a-z_]+_unset$/;
const ownerUnpublished = (c) => !c.ws && c.status === 503 && OWNER_UNPUBLISHED_CODE.test(c.code ?? '');

async function readRefusalCodes(client, calls) {
  for (const c of calls.filter((x) => !x.ws && x.status >= 400 && x.requestId)) {
    try {
      const { body, base64Encoded } = await client.send('Network.getResponseBody', { requestId: c.requestId });
      const code = JSON.parse(base64Encoded ? Buffer.from(body, 'base64').toString('utf8') : body)?.code;
      if (typeof code === 'string') c.code = code;
    } catch {
      c.code ??= null;
    }
  }
}

const callPath = (url) => {
  try {
    const u = new URL(url);
    return u.pathname + u.search;
  } catch {
    return url;
  }
};

export function evaluateScreenHealth({
  bodyText,
  scrollWidth,
  innerWidth,
  uncaughtExceptions = [],
  calls = [],
  signedIn = false,
  landedPath = null,
  signInControls = 0,
}) {
  const violations = [];
  const sample = String(bodyText ?? '');
  if (sample.trim().length < 20) {
    violations.push(`empty render (${sample.trim().length} chars)`);
  }
  if (Array.isArray(uncaughtExceptions) && uncaughtExceptions.length > 0) {
    violations.push(`uncaught exception(s): ${uncaughtExceptions.slice(0, 3).join(' | ')}`);
  }
  const crash = CRASH_BANNER_RE.exec(sample);
  if (crash) {
    violations.push(`error boundary banner: "${crash[0]}"`);
  }
  const bad = BAD_VALUE_RE.exec(sample);
  if (bad) {
    violations.push(`invalid token "${bad[0].trim()}"`);
  }
  if (typeof scrollWidth === 'number' && typeof innerWidth === 'number' && scrollWidth > innerWidth + 2) {
    violations.push(`horizontal overflow: scrollWidth=${scrollWidth}px > innerWidth=${innerWidth}px (+${scrollWidth - innerWidth}px)`);
  }
  const broken = calls.filter(
    (c) => !ownerUnpublished(c) && (c.error || (c.ws ? c.status !== 101 : c.status >= 500) || (signedIn && !c.ws && c.status === 401)),
  );
  for (const c of broken.slice(0, 5)) {
    violations.push(`${c.ws ? 'ws' : 'api'} call failed: ${c.method ?? 'GET'} ${callPath(c.url)} -> ${c.error ?? c.status}`);
  }
  if (broken.length > 5) violations.push(`... and ${broken.length - 5} more failed /api or /ws calls`);
  const errorState = APP_READ_FAILED_RE.exec(sample);
  if (errorState) {
    violations.push(`error state shown: "${errorState[0].trim()}"`);
  }
  if (signedIn) {
    const signedOut = SIGN_IN_PANEL_RE.exec(sample);
    if (signedOut) violations.push(`signed-out state shown to a signed-in person: "${signedOut[0]}"`);
    if (landedPath && /^\/(?:login|register)\b/.test(landedPath)) violations.push(`sent to the way-in sheet: ${landedPath}`);
    if (signInControls > 0) violations.push(`signed-out bar: ${signInControls} visible Sign in / Sign up control(s)`);
  }
  return violations;
}

function sessionClient(session) {
  return {
    send: (method, params = {}) => session.send(method, params),
    on(eventName, fn) {
      session.on(eventName, fn);
      return () => session.off(eventName, fn);
    },
  };
}

function watchBackendCalls(client) {
  const started = new Map();
  const calls = [];
  const offs = [
    client.on('Network.requestWillBeSent', (p) => {
      const url = p.request?.url ?? '';
      if (isBackendCall(url)) started.set(p.requestId, { url, method: p.request?.method ?? 'GET' });
    }),
    client.on('Network.responseReceived', (p) => {
      const req = started.get(p.requestId);
      if (req) calls.push({ ...req, requestId: p.requestId, status: p.response?.status ?? 0 });
    }),
    client.on('Network.loadingFailed', (p) => {
      const req = started.get(p.requestId);
      if (req && !p.canceled) calls.push({ ...req, error: p.errorText ?? 'loadingFailed' });
    }),
    client.on('Network.webSocketCreated', (p) => {
      if (isBackendCall(p.url ?? '')) started.set(p.requestId, { url: p.url, method: 'WS', ws: true });
    }),
    client.on('Network.webSocketHandshakeResponseReceived', (p) => {
      const req = started.get(p.requestId);
      if (req?.ws) calls.push({ ...req, status: p.response?.status ?? 0 });
    }),
    client.on('Network.webSocketFrameError', (p) => {
      const req = started.get(p.requestId);
      if (req?.ws) calls.push({ ...req, error: p.errorMessage ?? 'frame error' });
    }),
  ];
  return { calls, stop: () => offs.forEach((off) => off()) };
}

async function pressChord(client, chord) {
  const spec = parseChord(chord);
  await client.send('Input.dispatchKeyEvent', {
    type: spec.text ? 'keyDown' : 'rawKeyDown',
    key: spec.key,
    code: spec.code,
    windowsVirtualKeyCode: spec.windowsVirtualKeyCode,
    modifiers: spec.modifiers,
    text: spec.text,
  });
  await client.send('Input.dispatchKeyEvent', {
    type: 'keyUp',
    key: spec.key,
    code: spec.code,
    windowsVirtualKeyCode: spec.windowsVirtualKeyCode,
    modifiers: spec.modifiers,
  });
}

async function waitForVisible(client, selector, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const shown = await evalInPage(
      client,
      `[...document.querySelectorAll(${JSON.stringify(selector)})].some((el) => el.getClientRects().length > 0)`,
    ).catch((err) => {
      if (!/Cannot find default execution context|Execution context was destroyed/i.test(err.message)) throw err;
      return false;
    });
    if (shown) return true;
    if (Date.now() >= deadline) return false;
    await delay(100);
  }
}

export async function runScreenAction(client, action, { readyMs = 15000, opensMs = 4000 } = {}) {
  if (!(await waitForVisible(client, action.ready, readyMs))) return `never ready for ${action.chord}: no ${action.ready}`;
  await pressChord(client, action.chord);
  if (!(await waitForVisible(client, action.opens, opensMs))) return `${action.chord} opened nothing: no ${action.opens}`;
  await waitForSettle(client, { timeoutMs: 4000, quietMs: 200 });
  return null;
}

async function driveScreen(client, screen, { baseUrl, signedIn, flags, shotDir }) {
  const t0 = Date.now();
  const screenExceptions = [];
  const offEx = client.on('Runtime.exceptionThrown', (p) => {
    const detail = p.exceptionDetails ?? {};
    screenExceptions.push(detail.exception?.description ?? detail.text ?? 'Uncaught exception');
  });
  const net = watchBackendCalls(client);
  const base = { id: screen.id, blueprintRow: screen.blueprintRow, sampleUrl: screen.sampleUrl, signedIn };
  try {
    await client.send('Page.navigate', { url: new URL(screen.sampleUrl, baseUrl).toString() });
    const settled = await waitForSettle(client, { timeoutMs: flags.timeout, quietMs: Math.min(flags.quiet, 250) });
    const missed = screen.action ? await runScreenAction(client, screen.action, { readyMs: flags.timeout }) : null;
    const snap = await evalInPage(
      client,
      `({
        pathname: location.pathname + location.search,
        title: document.title,
        innerWidth: window.innerWidth,
        scrollWidth: document.documentElement.scrollWidth,
        bodyText: document.body?.innerText ?? '',
        signInControls: [...document.querySelectorAll('a, button')].filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && /^(sign in|sign up|log in)$/i.test((el.innerText || '').trim());
        }).length,
      })`,
    );
    let shot = null;
    if (shotDir) {
      const { data } = await client.send('Page.captureScreenshot', { format: 'png' });
      shot = path.join(shotDir, `${screen.id}.png`);
      fs.writeFileSync(shot, Buffer.from(data, 'base64'));
    }
    await readRefusalCodes(client, net.calls);
    const violations = evaluateScreenHealth({
      bodyText: snap.bodyText,
      scrollWidth: snap.scrollWidth,
      innerWidth: snap.innerWidth,
      uncaughtExceptions: screenExceptions,
      calls: net.calls,
      signedIn,
      landedPath: snap.pathname,
      signInControls: snap.signInControls,
    });
    if (missed) violations.unshift(missed);
    return {
      ...base,
      landedUrl: snap.pathname,
      title: snap.title,
      settled: settled.settled,
      durationMs: Date.now() - t0,
      overflowPx: Math.max(0, (snap.scrollWidth ?? 0) - (snap.innerWidth ?? 0)),
      backendCalls: net.calls.length,
      unansweredCalls: net.calls
        .filter((c) => c.error || (c.ws ? c.status !== 101 : c.status >= 400))
        .map((c) => ({ method: c.method, path: callPath(c.url), status: c.status ?? null, code: c.code ?? null, error: c.error ?? null })),
      uncaughtExceptions: screenExceptions,
      screenshot: shot,
      violations,
      passed: violations.length === 0,
    };
  } catch (err) {
    return {
      ...base,
      landedUrl: null,
      title: null,
      settled: false,
      durationMs: Date.now() - t0,
      overflowPx: null,
      backendCalls: net.calls.length,
      uncaughtExceptions: [...screenExceptions, err.message],
      violations: [`drive failed: ${err.message}`],
      passed: false,
    };
  } finally {
    net.stop();
    offEx();
  }
}

export function verifyScreensRefusal({ flags, stack, session }) {
  const start = 'start this checkout’s own stack first: pnpm local:stack (it takes a free slot)';
  if (flags.serve)
    return `refusing: verify-screens drives this checkout’s own real stack; --serve answers every /api and /ws call with 503 and verifies nothing. Drop --serve and ${start}.`;
  if (flags.url)
    return `refusing: verify-screens drives this checkout’s own real stack only, not --url ${flags.url}. Drop --url and ${start}.`;
  if (!stack.owned)
    return `refusing: this checkout owns no live stack slot (other live slots: ${stack.otherLiveSlots.join(', ') || 'none'}); ${start}.`;
  if (session && session.baseUrl !== stack.customerUrl)
    return `refusing: this checkout's browser session drives ${session.baseUrl}, not its stack at ${stack.customerUrl}. Run cleanup, then verify-screens again.`;
  return null;
}

async function cmdVerifyScreens(checkout, endpoints, stack, flags) {
  const existing = readJsonFile(endpoints.sessionFile, null);
  const live = existing && pidAlive(existing.browserPid) ? existing : null;
  const refusal = verifyScreensRefusal({ flags, stack, session: live });
  if (refusal) {
    process.stderr.write(`${refusal}\n`);
    process.exitCode = 2;
    return;
  }
  const ownedSession = !live;
  const quietLaunchFlags = { ...flags, json: true };
  if (ownedSession) {
    const origWrite = process.stdout.write.bind(process.stdout);
    process.stdout.write = () => true;
    try {
      await cmdLaunch(endpoints, stack, { ...quietLaunchFlags, serve: false, url: stack.customerUrl });
    } finally {
      process.stdout.write = origWrite;
    }
  }

  const cdpUrl = flags.cdp ?? endpoints.cdpUrl;
  const baseUrl = stack.customerUrl;
  const viewport = parseViewport(flags.viewport);
  const filterSet = flags.filter
    ? new Set(
        flags.filter
          .split(',')
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean),
      )
    : null;
  const screens = filterSet
    ? BETA_36_SCREENS.filter((s) => filterSet.has(s.id.toLowerCase()) || filterSet.has(s.blueprintRow.toLowerCase()))
    : BETA_36_SCREENS;

  const startedAt = Date.now();
  const results = [];
  let person = null;
  const shotDir = path.join(endpoints.proofDir, 'screens', flags.viewport);
  fs.mkdirSync(shotDir, { recursive: true });

  const { chromium } = createRequire(path.join(endpoints.root, 'package.json'))('@playwright/test');
  const real = await import('../../apps/customer/tests/real-app/stack.mjs');
  const desk = await import('../../apps/customer/tests/real-app/desk.mjs');
  const { localTestDeviceState } = await import('../scripts/local-test-facts.mjs');
  if (real.ORIGIN !== baseUrl)
    throw new Error(`the journeys' stack is ${real.ORIGIN}, this checkout's is ${baseUrl}: set no LOCAL_STACK_SLOT of another slot`);
  const phone = viewport.width < 600;
  const contextOptions = {
    baseURL: baseUrl,
    viewport,
    deviceScaleFactor: 1,
    isMobile: phone,
    hasTouch: phone,
    colorScheme: 'dark',
    storageState: localTestDeviceState(),
  };
  const browser = await chromium.connectOverCDP(cdpUrl);
  try {
    const signedInContext = await browser.newContext(contextOptions);
    const page = await signedInContext.newPage();
    const who = real.testPerson('verify');
    const trading = await real.signUpInBrowser(page, who);
    await desk.verify(page, who);
    await desk.signIn(page, who);
    const ref = `verify-screens-${who.handle}`.slice(0, 64);
    const funded = real.fund(who.email, 'USDT', '1000', ref);
    person = {
      handle: who.handle,
      email: who.email,
      trading: trading?.state ?? null,
      verified: 'Full (TEST operators)',
      funded: 'USDT 1000 (TEST)',
      ledgerTx: funded.tx ?? null,
      ref,
    };
    const signedInClient = sessionClient(await signedInContext.newCDPSession(page));
    await signedInClient.send('Page.enable');
    await signedInClient.send('Runtime.enable');
    await signedInClient.send('Network.enable');

    let signedOutClient = null;
    for (const screen of screens) {
      const signedIn = !screen.signedOut;
      let client = signedInClient;
      if (!signedIn) {
        if (!signedOutClient) {
          const ctx = await browser.newContext(contextOptions);
          const p = await ctx.newPage();
          signedOutClient = sessionClient(await ctx.newCDPSession(p));
          await signedOutClient.send('Page.enable');
          await signedOutClient.send('Runtime.enable');
          await signedOutClient.send('Network.enable');
        }
        client = signedOutClient;
      }
      results.push(await driveScreen(client, screen, { baseUrl, signedIn, flags, shotDir }));
    }
  } finally {
    for (const ctx of browser.contexts()) await ctx.close().catch(() => {});
    await browser.close().catch(() => {});
    if (ownedSession) {
      const origWrite = process.stdout.write.bind(process.stdout);
      process.stdout.write = () => true;
      try {
        cmdCleanup(endpoints, quietLaunchFlags);
      } finally {
        process.stdout.write = origWrite;
      }
    }
  }

  const passed = results.filter((r) => r.passed).length;
  const failed = results.length - passed;
  const signedInResults = results.filter((r) => r.signedIn);
  const report = {
    checkout: checkout.root,
    isWorktree: checkout.isWorktree,
    slug: endpoints.slug,
    cdpPort: endpoints.cdpPort,
    stackSlot: stack.slot,
    viewport: flags.viewport,
    baseUrl,
    person,
    totalScreens: results.length,
    verifiedScreens: passed,
    failedScreens: failed,
    signedInScreens: signedInResults.length,
    verifiedSignedIn: signedInResults.filter((r) => r.passed).length,
    durationMs: Date.now() - startedAt,
    screens: results,
  };
  fs.mkdirSync(endpoints.proofDir, { recursive: true });
  const reportPath = path.join(endpoints.proofDir, `screens-report-${flags.viewport}.json`);
  writeJsonFile(reportPath, report);
  report.reportPath = reportPath;

  emit(report, flags, (r) => {
    const lines = [
      `verify-screens: ${r.verifiedScreens}/${r.totalScreens} passed (failed=${r.failedScreens}) on stack slot ${r.stackSlot} ${r.baseUrl} viewport=${r.viewport} cdpPort=${r.cdpPort} in ${r.durationMs}ms`,
      `  signed in as TEST ${r.person?.handle} (${r.person?.verified}, ${r.person?.funded}, ledger tx ${r.person?.ledgerTx ?? 'n/a'}): ${r.verifiedSignedIn}/${r.signedInScreens} signed-in screens passed; way-in screens driven signed out`,
      `  report: ${r.reportPath}`,
    ];
    for (const s of r.screens) {
      lines.push(
        `  ${s.passed ? 'PASS' : 'FAIL'} ${s.id} (${s.signedIn ? 'signed in' : 'signed out'}, ${s.sampleUrl} -> ${s.landedUrl ?? '?'}, ${s.backendCalls} api/ws calls)${s.passed ? '' : `: ${s.violations.join('; ')}`}`,
      );
    }
    return lines.join('\n');
  });
  if (failed > 0) process.exitCode = 1;
}

function cmdCleanup(endpoints, flags) {
  const session = readJsonFile(endpoints.sessionFile, null);
  const stopped = [];
  if (session) {
    for (const key of ['collectorPid', 'browserPid', 'serverPid']) {
      if (session[key] && stopPid(session[key])) stopped.push(`${key}:${session[key]}`);
    }
  }
  fs.rmSync(endpoints.sessionFile, { force: true });
  fs.rmSync(endpoints.eventsFile, { force: true });
  if (!flags.keepProfile) {
    fs.rmSync(endpoints.profileBase, { recursive: true, force: true });
  }
  const keptProofs = fs.existsSync(endpoints.proofDir) ? fs.readdirSync(endpoints.proofDir).length : 0;
  emit(
    { stopped, removedProfile: !flags.keepProfile, proofDir: endpoints.proofDir, keptProofs },
    flags,
    (r) =>
      `cleanup: stopped=[${r.stopped.join(', ') || 'none'}] profileRemoved=${r.removedProfile} proofsPreserved=${r.keptProofs} (${r.proofDir})`,
  );
}

async function main() {
  const parsed = parseCliArgs(process.argv.slice(2));
  if (parsed.flags.help || !parsed.command) {
    process.stdout.write(HELP);
    return;
  }

  const checkout = detectCheckout(REPO_ROOT);
  const endpoints = deriveCheckoutEndpoints(checkout.root, { useCheckout: parsed.flags.checkout || !checkout.isWorktree });
  const stack = discoverCheckoutStack(checkout.root);

  const guardFree = new Set(['cleanup']);
  if (!guardFree.has(parsed.command)) {
    const refusal = assertCheckoutGuard({
      isWorktree: checkout.isWorktree,
      checkoutFlag: parsed.flags.checkout,
      explicitCdp: parsed.flags.cdp,
    });
    if (refusal) {
      process.stderr.write(`${refusal}\n`);
      process.exit(2);
    }
  }

  switch (parsed.command) {
    case 'launch':
      await cmdLaunch(endpoints, stack, parsed.flags);
      break;
    case 'verify-screens':
      await cmdVerifyScreens(checkout, endpoints, stack, parsed.flags);
      break;
    case 'cleanup':
      cmdCleanup(endpoints, parsed.flags);
      break;
    default:
      throw new Error(`Unknown command: ${parsed.command}. Run with --help.`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  main().catch((err) => {
    process.stderr.write(`control-intafaced error: ${err.message}\n`);
    process.exit(1);
  });
}
