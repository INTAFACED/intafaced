#!/usr/bin/env node
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { securityHeaders } from '../../apps/customer/deployment/render-security-headers.mjs';
import { CdpClient, getVersion, parseChord, pickPageTarget, resolveChromiumBinary } from './cdp-client.mjs';
import { assertHeadlessBrowserAllowed } from '../uiproof/playwright-browsers.mjs';
import {
  assertCheckoutGuard,
  bundleFreshness,
  deriveCheckoutEndpoints,
  detectCheckout,
  discoverCheckoutStack,
} from './checkout-context.mjs';
import { BETA_36_SCREENS } from './generate-feature-map.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SELF = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(HERE, '..', '..');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.ico': 'image/x-icon',
};

const HELP = `Usage: node tooling/verify/control-intafaced.mjs [global flags] <command> [args]

Global flags:
  --checkout          Derive isolated CDP port, serve port & user-data-dir for this worktree
  --cdp <url>         Explicit CDP HTTP endpoint (e.g. http://127.0.0.1:9342)
  --url <url>         Target Customer app base URL (defaults to checkout's own stack or --serve)
  --serve             Serve this checkout's apps/customer/dist on its isolated port (/api and /ws answer 503
                      without a stack; verify-screens refuses it)
  --headed            Launch Chromium visibly instead of headless
  --viewport <WxH>    Viewport size on launch (default 1440x900)
  --json              Emit machine-readable JSON output
  --help              Show this help

Commands:
  launch              Start isolated Chromium + event collector (and optional --serve)
  doctor              Read-only health check (checkout isolation, CDP, bundle freshness, stack slot)
  info                Current URL, title, viewport, readyState, error/network counts
  navigate <path|url> Navigate to a route or URL and wait for settle
  snapshot            Live ARIA accessibility tree (--depth <n>)
  screenshot [file]   Capture PNG proof (--full-page; defaults into .verify/proofs/)
  aria-click <name>   Click element by accessible name (--role <role> --exact)
  click <selector>    Click element by CSS / data-testid selector
  type <text>         Type text via CDP Input (--selector <sel> --clear)
  press <chord>       Dispatch keyboard chord (e.g. Enter, Escape, Shift+Tab, Meta+KeyK)
  wait-settle         Wait for loading indicators, DOM mutations & network to settle
  console             Read captured console logs & uncaught exceptions (--errors-only --clear)
  network-summary     Summarize captured HTTP/API responses & failures (--failed-only --clear)
  perf-metrics        Read CDP Performance metrics + navigation/paint timings
  trace [file]        Capture Chrome DevTools trace JSON (--duration <ms>)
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

async function waitForHttp(url, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const ok = await new Promise((resolve) => {
        const req = http.get(url, (res) => {
          res.resume();
          resolve(res.statusCode !== undefined && res.statusCode < 500);
        });
        req.on('error', () => resolve(false));
        req.setTimeout(1500, () => {
          req.destroy();
          resolve(false);
        });
      });
      if (ok) return true;
    } catch {}
    await delay(150);
  }
  throw new Error(`HTTP server at ${url} did not respond within ${timeoutMs}ms`);
}

function runServeInternal(port, distDir, edgeOrigin) {
  const headers = securityHeaders({});
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (reqUrl.pathname.startsWith('/api/') || reqUrl.pathname.startsWith('/ws')) {
      if (edgeOrigin) {
        const target = new URL(reqUrl.pathname + reqUrl.search, edgeOrigin);
        const proxy = http.request(target, { method: req.method, headers: { ...req.headers, host: target.host } }, (upstream) => {
          res.writeHead(upstream.statusCode ?? 502, upstream.headers);
          upstream.pipe(res);
        });
        proxy.on('error', () => {
          res.writeHead(503, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: 'verify.edge_unreachable', edgeOrigin }));
        });
        req.pipe(proxy);
        return;
      }
      res.writeHead(503, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'verify.no_backend_stack', message: 'No checkout-owned backend stack running' }));
      return;
    }
    let targetFile = path.resolve(distDir, `.${decodeURIComponent(reqUrl.pathname)}`);
    if (targetFile !== distDir && !targetFile.startsWith(distDir + path.sep)) {
      res.writeHead(403).end();
      return;
    }
    if (!fs.existsSync(targetFile) || fs.statSync(targetFile).isDirectory()) {
      targetFile = path.join(distDir, 'index.html');
    }
    const ext = path.extname(targetFile);
    res.writeHead(200, {
      ...headers,
      'content-type': MIME[ext] ?? 'application/octet-stream',
      'cache-control': 'no-store',
    });
    res.end(fs.readFileSync(targetFile));
  });
  server.listen(port, '127.0.0.1');
  const stop = () => {
    server.close(() => process.exit(0));
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

async function runCollectorInternal(cdpUrl, eventsFile) {
  fs.mkdirSync(path.dirname(eventsFile), { recursive: true });
  const append = (record) => {
    fs.appendFileSync(eventsFile, `${JSON.stringify({ ts: new Date().toISOString(), ...record })}\n`, 'utf8');
  };
  const requests = new Map();
  const target = await pickPageTarget(cdpUrl);
  const client = await new CdpClient(target.webSocketDebuggerUrl).connect();
  await client.send('Runtime.enable');
  await client.send('Network.enable');
  await client.send('Page.enable');
  client.on('Runtime.consoleAPICalled', (p) => {
    const text = (p.args ?? []).map((a) => (a.value !== undefined ? String(a.value) : (a.description ?? a.type ?? ''))).join(' ');
    append({ kind: 'console', level: p.type ?? 'log', text });
  });
  client.on('Runtime.exceptionThrown', (p) => {
    const detail = p.exceptionDetails ?? {};
    const text = detail.exception?.description ?? detail.text ?? 'Uncaught exception';
    append({
      kind: 'exception',
      level: 'error',
      text,
      url: detail.url ?? null,
      line: detail.lineNumber ?? null,
    });
  });
  client.on('Network.requestWillBeSent', (p) => {
    requests.set(p.requestId, {
      url: p.request?.url ?? '',
      method: p.request?.method ?? 'GET',
      type: p.type ?? 'Other',
      startTs: p.timestamp ?? Date.now() / 1000,
    });
  });
  client.on('Network.responseReceived', (p) => {
    const req = requests.get(p.requestId);
    const durationMs = req && typeof p.timestamp === 'number' ? Math.max(0, Math.round((p.timestamp - req.startTs) * 1000)) : null;
    append({
      kind: 'network',
      event: 'response',
      requestId: p.requestId,
      method: req?.method ?? 'GET',
      url: p.response?.url ?? req?.url ?? '',
      status: p.response?.status ?? 0,
      mimeType: p.response?.mimeType ?? '',
      type: p.type ?? req?.type ?? 'Other',
      durationMs,
    });
    requests.delete(p.requestId);
  });
  client.on('Network.loadingFailed', (p) => {
    const req = requests.get(p.requestId);
    append({
      kind: 'network',
      event: 'failed',
      requestId: p.requestId,
      method: req?.method ?? 'GET',
      url: req?.url ?? '',
      errorText: p.errorText ?? 'loadingFailed',
      canceled: Boolean(p.canceled),
      type: p.type ?? req?.type ?? 'Other',
    });
    requests.delete(p.requestId);
  });
  client.on('Page.loadEventFired', () => {
    append({ kind: 'lifecycle', event: 'load' });
  });
  const keepAlive = setInterval(() => {}, 30000);
  const shutdown = () => {
    clearInterval(keepAlive);
    client.close();
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

function readEventLog(eventsFile) {
  if (!fs.existsSync(eventsFile)) return [];
  const lines = fs.readFileSync(eventsFile, 'utf8').split('\n').filter(Boolean);
  const events = [];
  for (const line of lines) {
    try {
      events.push(JSON.parse(line));
    } catch {}
  }
  return events;
}

function renderAxTree(nodes, maxDepth = 8) {
  const byId = new Map();
  for (const n of nodes) byId.set(n.nodeId, n);
  const root = nodes.find((n) => !n.parentId) ?? nodes[0];
  if (!root) return [];
  const lines = [];
  const skipRoles = new Set(['none', 'generic', 'InlineTextBox', 'StaticText']);
  const walk = (node, depth) => {
    if (!node || depth > maxDepth) return;
    const role = node.role?.value ?? '';
    const name = typeof node.name?.value === 'string' ? node.name.value.trim() : '';
    const ignored = Boolean(node.ignored);
    const props = (node.properties ?? []).reduce((acc, p) => {
      if (p.value?.value === true && ['focused', 'disabled', 'selected', 'checked', 'expanded', 'pressed', 'busy'].includes(p.name)) {
        acc.push(p.name);
      }
      return acc;
    }, []);
    let nextDepth = depth;
    if (!ignored && role && (!skipRoles.has(role) || name)) {
      const indent = '  '.repeat(depth);
      const label = name ? ` "${name.slice(0, 120)}"` : '';
      const attr = props.length ? ` [${props.join(', ')}]` : '';
      lines.push(`${indent}${role}${label}${attr}`);
      nextDepth = depth + 1;
    }
    for (const childId of node.childIds ?? []) {
      walk(byId.get(childId), nextDepth);
    }
  };
  walk(root, 0);
  return lines;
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

async function clickCenter(client, x, y) {
  await client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await client.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await client.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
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
  fs.writeFileSync(endpoints.eventsFile, '', 'utf8');

  let baseUrl = flags.url ?? stack.customerUrl ?? null;
  let serverPid = null;
  if (flags.serve || !baseUrl) {
    const distDir = path.join(endpoints.root, 'apps', 'customer', 'dist');
    if (!fs.existsSync(path.join(distDir, 'index.html'))) {
      throw new Error('apps/customer/dist/index.html missing. Build first: pnpm exec turbo run build --filter @intafaced/customer');
    }
    const srv = spawn(process.execPath, [SELF, '--serve-internal', String(endpoints.servePort), distDir, stack.edgeUrl ?? ''], {
      cwd: endpoints.root,
      detached: true,
      stdio: 'ignore',
    });
    srv.unref();
    serverPid = srv.pid;
    baseUrl = endpoints.serveUrl;
    await waitForHttp(baseUrl);
  }

  const chromeBin = resolveChromiumBinary(endpoints.root);
  const browser = spawn(chromeBin, chromeArgs({ endpoints, viewport, headed: flags.headed, baseUrl }), {
    cwd: endpoints.root,
    detached: true,
    stdio: 'ignore',
  });
  browser.unref();
  let collector = null;
  try {
    const version = await waitForEndpoint(endpoints.cdpUrl);
    collector = spawn(process.execPath, [SELF, '--collector-internal', endpoints.cdpUrl, endpoints.eventsFile], {
      cwd: endpoints.root,
      detached: true,
      stdio: 'ignore',
    });
    collector.unref();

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
      collectorPid: collector.pid,
      serverPid,
      browserVersion: version.Browser ?? 'unknown',
      viewport,
      startedAt: new Date().toISOString(),
    };
    writeJsonFile(endpoints.sessionFile, session);
    emit(session, flags, (s) =>
      [
        `ready: checkout=${s.slug} cdp=${s.cdpUrl} url=${s.baseUrl}`,
        `pids: browser=${s.browserPid} collector=${s.collectorPid}${s.serverPid ? ` server=${s.serverPid}` : ''}`,
        `profile: ${s.userDataDir}`,
        `proofs: ${endpoints.proofDir}`,
      ].join('\n'),
    );
  } catch (err) {
    if (collector?.pid) stopPid(collector.pid);
    if (browser?.pid) stopPid(browser.pid);
    if (serverPid) stopPid(serverPid);
    throw err;
  }
}

async function cmdDoctor(checkout, endpoints, stack, flags) {
  const session = readJsonFile(endpoints.sessionFile, null);
  const cdpUrl = flags.cdp ?? endpoints.cdpUrl;
  const freshness = bundleFreshness(endpoints.root);
  let cdpReachable = false;
  let browserVersion = null;
  let activeUrl = null;
  try {
    const v = await getVersion(cdpUrl);
    cdpReachable = true;
    browserVersion = v.Browser ?? 'unknown';
    const target = await pickPageTarget(cdpUrl);
    activeUrl = target.url;
  } catch {}
  const browserAlive = session ? pidAlive(session.browserPid) : false;
  const collectorAlive = session ? pidAlive(session.collectorPid) : false;
  const serverAlive = session?.serverPid ? pidAlive(session.serverPid) : null;
  const warnings = [];
  if (checkout.isWorktree && !flags.checkout && !flags.cdp) {
    warnings.push('worktree detected: pass --checkout on connect/launch commands');
  }
  if (!freshness.fresh) warnings.push(freshness.reason);
  if (!cdpReachable) warnings.push(`CDP not reachable at ${cdpUrl} (run launch --checkout)`);
  if (session && !browserAlive) warnings.push(`stale session file: browser pid ${session.browserPid} is not running`);
  if (session && !collectorAlive) warnings.push(`event collector pid ${session.collectorPid} is not running`);
  const verdict = cdpReachable && freshness.fresh && warnings.length === 0 ? 'worth driving' : 'needs attention';
  const report = {
    verdict,
    checkout: checkout.root,
    isWorktree: checkout.isWorktree,
    slug: endpoints.slug,
    cdpUrl,
    cdpReachable,
    browserVersion,
    activeUrl,
    userDataDir: endpoints.userDataDir,
    proofDir: endpoints.proofDir,
    bundle: freshness,
    stack,
    session: session
      ? {
          browserPid: session.browserPid,
          browserAlive,
          collectorPid: session.collectorPid,
          collectorAlive,
          serverPid: session.serverPid,
          serverAlive,
          baseUrl: session.baseUrl,
        }
      : null,
    warnings,
  };
  emit(report, flags, (r) => {
    const lines = [
      `doctor: ${r.verdict}`,
      `  checkout: ${r.checkout} (${r.isWorktree ? 'worktree' : 'main'}, slug ${r.slug})`,
      `  cdp: ${r.cdpUrl} (${r.cdpReachable ? `up, ${r.browserVersion}` : 'down'})`,
      `  page: ${r.activeUrl ?? 'none'}`,
      `  profile: ${r.userDataDir}`,
      `  bundle: ${r.bundle.fresh ? 'fresh' : r.bundle.reason}`,
      `  stack slot: ${r.stack.owned ? `slot ${r.stack.slot} (${r.stack.customerUrl})` : `none claimed (other live slots: ${r.stack.otherLiveSlots.join(', ') || 'none'})`}`,
      `  proofs: ${r.proofDir}`,
    ];
    for (const w of r.warnings) lines.push(`  WARN: ${w}`);
    return lines.join('\n');
  });
}

async function cmdInfo(cdpUrl, endpoints, flags) {
  const session = readJsonFile(endpoints.sessionFile, null);
  const events = readEventLog(endpoints.eventsFile);
  const consoleErrors = events.filter((e) => (e.kind === 'console' && e.level === 'error') || e.kind === 'exception').length;
  const failedNet = events.filter((e) => e.kind === 'network' && (e.event === 'failed' || (e.status && e.status >= 400))).length;
  const data = await withPageClient(cdpUrl, async (client, target) => {
    const page = await evalInPage(
      client,
      `({ url: location.href, title: document.title, readyState: document.readyState, width: innerWidth, height: innerHeight, scrollWidth: document.documentElement.scrollWidth, scrollHeight: document.documentElement.scrollHeight })`,
    );
    return { targetId: target.id, cdpUrl, ...page, consoleErrors, failedNet, sessionBaseUrl: session?.baseUrl ?? null };
  });
  emit(data, flags, (d) =>
    [
      `url: ${d.url}`,
      `title: ${d.title}`,
      `readyState: ${d.readyState}`,
      `viewport: ${d.width}x${d.height} (scroll ${d.scrollWidth}x${d.scrollHeight})`,
      `events: consoleErrors=${d.consoleErrors} failedRequests=${d.failedNet}`,
    ].join('\n'),
  );
}

async function cmdNavigate(cdpUrl, endpoints, targetArg, flags) {
  if (!targetArg) throw new Error('navigate requires a path or URL (e.g. /trade or http://127.0.0.1:14701/home)');
  const session = readJsonFile(endpoints.sessionFile, null);
  const dest = /^https?:\/\//.test(targetArg)
    ? targetArg
    : new URL(targetArg, flags.url ?? session?.baseUrl ?? endpoints.serveUrl).toString();
  const res = await withPageClient(cdpUrl, async (client) => {
    await client.send('Page.enable');
    await client.send('Page.navigate', { url: dest });
    const settled = await waitForSettle(client, { timeoutMs: flags.timeout, quietMs: flags.quiet });
    const info = await evalInPage(client, `({ url: location.href, title: document.title })`);
    return { ...info, ...settled };
  });
  emit(res, flags, (r) => `navigated: ${r.url} ("${r.title}") settled=${r.settled} in ${r.elapsedMs}ms`);
}

async function cmdSnapshot(cdpUrl, flags) {
  const res = await withPageClient(cdpUrl, async (client) => {
    await client.send('Accessibility.enable');
    const { nodes } = await client.send('Accessibility.getFullAXTree');
    const lines = renderAxTree(nodes ?? [], flags.depth);
    return { nodeCount: (nodes ?? []).length, renderedLines: lines.length, tree: lines };
  });
  emit(res, flags, (r) => r.tree.join('\n'));
}

async function cmdScreenshot(cdpUrl, endpoints, outArg, flags) {
  fs.mkdirSync(endpoints.proofDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outPath = outArg ? path.resolve(outArg) : path.join(endpoints.proofDir, `shot-${stamp}.png`);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const res = await withPageClient(cdpUrl, async (client) => {
    const { data } = await client.send('Page.captureScreenshot', {
      format: 'png',
      captureBeyondViewport: flags.fullPage,
    });
    const buf = Buffer.from(data, 'base64');
    fs.writeFileSync(outPath, buf);
    const url = await evalInPage(client, 'location.href');
    return { path: outPath, bytes: buf.length, url, fullPage: flags.fullPage };
  });
  emit(res, flags, (r) => `screenshot: ${r.path} (${r.bytes} bytes) url=${r.url}`);
}

async function cmdAriaClick(cdpUrl, name, flags) {
  if (!name) throw new Error('aria-click requires an accessible name');
  const res = await withPageClient(cdpUrl, async (client) => {
    await client.send('Accessibility.enable');
    await client.send('DOM.enable');
    const { nodes } = await client.send('Accessibility.getFullAXTree');
    const wantName = name.trim().toLowerCase();
    const wantRole = flags.role ? flags.role.trim().toLowerCase() : null;
    const match = (nodes ?? []).find((n) => {
      if (n.ignored || !n.backendDOMNodeId) return false;
      const r = String(n.role?.value ?? '').toLowerCase();
      if (wantRole && r !== wantRole) return false;
      const label = String(n.name?.value ?? '')
        .trim()
        .toLowerCase();
      if (!label) return false;
      return flags.exact ? label === wantName : label.includes(wantName);
    });
    if (!match) {
      throw new Error(`No accessible node matched name="${name}"${wantRole ? ` role="${wantRole}"` : ''}`);
    }
    const { object } = await client.send('DOM.resolveNode', { backendNodeId: match.backendDOMNodeId });
    const box = await client.send('Runtime.callFunctionOn', {
      objectId: object.objectId,
      returnByValue: true,
      functionDeclaration: `function() {
        this.scrollIntoView({ block: 'center', inline: 'center' });
        const r = this.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2, width: r.width, height: r.height };
      }`,
    });
    const rect = box.result?.value;
    if (!rect || rect.width <= 0 || rect.height <= 0) {
      throw new Error(`Matched accessible node "${match.name?.value}" is not visible (0x0 box)`);
    }
    await clickCenter(client, rect.x, rect.y);
    return { role: match.role?.value, name: match.name?.value, x: Math.round(rect.x), y: Math.round(rect.y) };
  });
  emit(res, flags, (r) => `aria-clicked: ${r.role} "${r.name}" at (${r.x}, ${r.y})`);
}

async function cmdClick(cdpUrl, selector, flags) {
  if (!selector) throw new Error('click requires a CSS selector');
  const res = await withPageClient(cdpUrl, async (client) => {
    const rect = await evalInPage(
      client,
      `(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return null;
        el.scrollIntoView({ block: 'center', inline: 'center' });
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2, width: r.width, height: r.height, tag: el.tagName.toLowerCase() };
      })()`,
    );
    if (!rect) throw new Error(`No element matched selector: ${selector}`);
    if (rect.width <= 0 || rect.height <= 0) throw new Error(`Element "${selector}" is not visible`);
    await clickCenter(client, rect.x, rect.y);
    return { selector, tag: rect.tag, x: Math.round(rect.x), y: Math.round(rect.y) };
  });
  emit(res, flags, (r) => `clicked: <${r.tag}> (${r.selector}) at (${r.x}, ${r.y})`);
}

async function cmdType(cdpUrl, text, flags) {
  if (text === undefined) throw new Error('type requires text');
  const res = await withPageClient(cdpUrl, async (client) => {
    if (flags.selector) {
      const ok = await evalInPage(
        client,
        `(() => {
          const el = document.querySelector(${JSON.stringify(flags.selector)});
          if (!el) return false;
          el.focus();
          if (${Boolean(flags.clear)} && 'value' in el) { el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); }
          return true;
        })()`,
      );
      if (!ok) throw new Error(`No element matched --selector ${flags.selector}`);
    } else if (flags.clear) {
      await evalInPage(
        client,
        `(() => { const el = document.activeElement; if (el && 'value' in el) { el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); } })()`,
      );
    }
    await client.send('Input.insertText', { text });
    return { length: text.length, selector: flags.selector };
  });
  emit(res, flags, (r) => `typed: ${r.length} chars${r.selector ? ` into ${r.selector}` : ''}`);
}

async function cmdPress(cdpUrl, chord, flags) {
  if (!chord) throw new Error('press requires a key or chord (e.g. Enter, Meta+KeyK)');
  const spec = parseChord(chord);
  const res = await withPageClient(cdpUrl, async (client) => {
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
    return { chord, ...spec };
  });
  emit(res, flags, (r) => `pressed: ${r.chord}`);
}

async function cmdWaitSettle(cdpUrl, flags) {
  const res = await withPageClient(cdpUrl, (client) => waitForSettle(client, { timeoutMs: flags.timeout, quietMs: flags.quiet }));
  emit(res, flags, (r) => `wait-settle: settled=${r.settled} elapsed=${r.elapsedMs}ms inflight=${r.inflight}`);
  if (!res.settled) process.exitCode = 1;
}

function cmdConsole(endpoints, flags) {
  const events = readEventLog(endpoints.eventsFile).filter((e) => e.kind === 'console' || e.kind === 'exception');
  const filtered = flags.errorsOnly ? events.filter((e) => e.level === 'error' || e.kind === 'exception') : events;
  const shown = filtered.slice(-flags.limit);
  if (flags.clear && fs.existsSync(endpoints.eventsFile)) fs.writeFileSync(endpoints.eventsFile, '', 'utf8');
  emit({ total: filtered.length, shown }, flags, (d) =>
    d.shown.length ? d.shown.map((e) => `[${e.ts}] ${e.kind}:${e.level} ${e.text}`).join('\n') : 'console: 0 entries',
  );
}

function cmdNetworkSummary(endpoints, flags) {
  const events = readEventLog(endpoints.eventsFile).filter((e) => e.kind === 'network');
  const byClass = { '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0, failed: 0, other: 0 };
  const failures = [];
  const timed = [];
  for (const e of events) {
    if (e.event === 'failed') {
      byClass.failed += 1;
      failures.push({ method: e.method, url: e.url, error: e.errorText });
    } else if (typeof e.status === 'number') {
      if (e.status >= 200 && e.status < 300) byClass['2xx'] += 1;
      else if (e.status >= 300 && e.status < 400) byClass['3xx'] += 1;
      else if (e.status >= 400 && e.status < 500) {
        byClass['4xx'] += 1;
        failures.push({ method: e.method, url: e.url, status: e.status });
      } else if (e.status >= 500) {
        byClass['5xx'] += 1;
        failures.push({ method: e.method, url: e.url, status: e.status });
      } else {
        byClass.other += 1;
      }
      if (typeof e.durationMs === 'number') timed.push({ method: e.method, url: e.url, status: e.status, durationMs: e.durationMs });
    }
  }
  const slowest = timed.sort((a, b) => b.durationMs - a.durationMs).slice(0, 10);
  const summary = { total: events.length, byClass, failures: failures.slice(0, 30), slowest };
  if (flags.clear && fs.existsSync(endpoints.eventsFile)) fs.writeFileSync(endpoints.eventsFile, '', 'utf8');
  emit(summary, flags, (s) => {
    const lines = [
      `network-summary: total=${s.total} 2xx=${s.byClass['2xx']} 3xx=${s.byClass['3xx']} 4xx=${s.byClass['4xx']} 5xx=${s.byClass['5xx']} failed=${s.byClass.failed}`,
    ];
    if (s.failures.length) {
      lines.push('  failures/errors:');
      for (const f of s.failures) lines.push(`    ${f.method} ${f.status ?? f.error} ${f.url}`);
    }
    if (!flags.failedOnly && s.slowest.length) {
      lines.push('  slowest:');
      for (const r of s.slowest.slice(0, 5)) lines.push(`    ${r.durationMs}ms ${r.status} ${r.method} ${r.url}`);
    }
    return lines.join('\n');
  });
}

async function cmdPerfMetrics(cdpUrl, flags) {
  const res = await withPageClient(cdpUrl, async (client) => {
    await client.send('Performance.enable');
    const { metrics } = await client.send('Performance.getMetrics');
    const nav = await evalInPage(
      client,
      `(() => {
        const n = performance.getEntriesByType('navigation')[0];
        const paints = Object.fromEntries(performance.getEntriesByType('paint').map((p) => [p.name, Math.round(p.startTime)]));
        return {
          domContentLoadedMs: n ? Math.round(n.domContentLoadedEventEnd) : null,
          loadMs: n ? Math.round(n.loadEventEnd) : null,
          paints,
        };
      })()`,
    );
    const map = Object.fromEntries((metrics ?? []).map((m) => [m.name, m.value]));
    return {
      url: await evalInPage(client, 'location.href'),
      domContentLoadedMs: nav.domContentLoadedMs,
      loadMs: nav.loadMs,
      paints: nav.paints,
      jsHeapUsedMB: typeof map.JSHeapUsedSize === 'number' ? Number((map.JSHeapUsedSize / 1048576).toFixed(2)) : null,
      nodes: map.Nodes ?? null,
      layoutCount: map.LayoutCount ?? null,
      scriptDurationSec: typeof map.ScriptDuration === 'number' ? Number(map.ScriptDuration.toFixed(4)) : null,
    };
  });
  emit(res, flags, (r) =>
    [
      `perf-metrics: ${r.url}`,
      `  DCL=${r.domContentLoadedMs}ms load=${r.loadMs}ms FCP=${r.paints['first-contentful-paint'] ?? 'n/a'}ms`,
      `  JSHeap=${r.jsHeapUsedMB}MB nodes=${r.nodes} layouts=${r.layoutCount} script=${r.scriptDurationSec}s`,
    ].join('\n'),
  );
}

async function cmdTrace(cdpUrl, endpoints, outArg, flags) {
  fs.mkdirSync(endpoints.proofDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outPath = outArg ? path.resolve(outArg) : path.join(endpoints.proofDir, `trace-${stamp}.json`);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const res = await withPageClient(cdpUrl, async (client) => {
    const chunks = [];
    const off = client.on('Tracing.dataCollected', (p) => {
      if (Array.isArray(p.value)) chunks.push(...p.value);
    });
    const donePromise = client.waitForEvent('Tracing.tracingComplete', () => true, flags.duration + 10000);
    await client.send('Tracing.start', {
      traceConfig: {
        includedCategories: flags.categories
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      },
    });
    await delay(flags.duration);
    await client.send('Tracing.end');
    await donePromise;
    off();
    const json = JSON.stringify({ traceEvents: chunks });
    fs.writeFileSync(outPath, json, 'utf8');
    return { path: outPath, events: chunks.length, bytes: Buffer.byteLength(json), durationMs: flags.duration };
  });
  emit(res, flags, (r) => `trace: ${r.path} (${r.events} events, ${r.bytes} bytes, ${r.durationMs}ms)`);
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
    if (screen.action?.kind === 'press') {
      await pressChord(client, screen.action.chord);
      await waitForSettle(client, { timeoutMs: 4000, quietMs: 200 });
    }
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
  if (parsed.flags.internal === 'serve') {
    runServeInternal(Number(parsed.command), parsed.args[0], parsed.args[1] || null);
    return;
  }
  if (parsed.flags.internal === 'collector') {
    await runCollectorInternal(parsed.command, parsed.args[0]);
    return;
  }
  if (parsed.flags.help || !parsed.command) {
    process.stdout.write(HELP);
    return;
  }

  const checkout = detectCheckout(REPO_ROOT);
  const endpoints = deriveCheckoutEndpoints(checkout.root, { useCheckout: parsed.flags.checkout || !checkout.isWorktree });
  const stack = discoverCheckoutStack(checkout.root);
  const cdpUrl = parsed.flags.cdp ?? endpoints.cdpUrl;

  const guardFree = new Set(['doctor', 'cleanup', 'console', 'network-summary']);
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
    case 'doctor':
      await cmdDoctor(checkout, endpoints, stack, parsed.flags);
      break;
    case 'info':
      await cmdInfo(cdpUrl, endpoints, parsed.flags);
      break;
    case 'navigate':
    case 'goto':
      await cmdNavigate(cdpUrl, endpoints, parsed.args[0], parsed.flags);
      break;
    case 'snapshot':
      await cmdSnapshot(cdpUrl, parsed.flags);
      break;
    case 'screenshot':
      await cmdScreenshot(cdpUrl, endpoints, parsed.args[0], parsed.flags);
      break;
    case 'aria-click':
      await cmdAriaClick(cdpUrl, parsed.args.join(' '), parsed.flags);
      break;
    case 'click':
      await cmdClick(cdpUrl, parsed.args[0], parsed.flags);
      break;
    case 'type':
      await cmdType(cdpUrl, parsed.args.join(' '), parsed.flags);
      break;
    case 'press':
      await cmdPress(cdpUrl, parsed.args[0], parsed.flags);
      break;
    case 'wait-settle':
      await cmdWaitSettle(cdpUrl, parsed.flags);
      break;
    case 'console':
      cmdConsole(endpoints, parsed.flags);
      break;
    case 'network-summary':
      cmdNetworkSummary(endpoints, parsed.flags);
      break;
    case 'perf-metrics':
      await cmdPerfMetrics(cdpUrl, parsed.flags);
      break;
    case 'trace':
      await cmdTrace(cdpUrl, endpoints, parsed.args[0], parsed.flags);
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
