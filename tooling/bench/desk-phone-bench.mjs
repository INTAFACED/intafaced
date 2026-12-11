#!/usr/bin/env node
/**
 * THE DESK OPEN BENCH (#14464): how long the trading desk takes to open, and how many bytes it loads, the way a person
 * feels it: the desk (`/trade/futures`, where `/` lands) opened in the Customer app at phone size, cold (a browser that
 * has never loaded the app) and on return after the app slept (the same browser, its page gone, opened again with what
 * the browser kept), and the same at computer size as the counter-metric. It changes no product code and reads only a
 * running LOCAL TEST stack on this machine, the one `.github/workflows/desk-bench.yml` starts with the beta's settings and
 * the TEST venue simulator.
 *
 *   node tooling/bench/desk-phone-bench.mjs [--runs 5] [--sizes phone,computer] [--path /trade/futures]
 *     [--label <text>] [--json <file>] [--md <file>] [--timeout-ms 60000] [--settle-ms 10000] [--no-throttle]
 *     [--protocol h2|h1] [--shots <dir>]
 *
 * `--protocol h2` (the default) opens the app through the bench's HTTP/2 front (h2-front.mjs), as the beta's testers
 * reach it through Cloudflare; `--protocol h1` opens the stack's Customer server directly over HTTP/1.1, as every
 * reading before project-state#4570's 10 Dec row did.
 *
 * Each run is one TEST person, verified by the stack's TEST operators and signed in through the app's own door (a
 * signed-in trader is the case the beta's testers feel; the device cookie is the journeys' LOCAL TEST browser key).
 * The TEST venue charts only what traded on it, so before each open it is given one past trade on the desk's market, as
 * J-cex-spot-01 #1 does; without it the chart has no candle and no open ever shows a live price.
 *   - cold: a new browser context (empty cache, no service worker), signed in by its own request, the desk opened by
 *     its address.
 *   - warm: the same context after `about:blank` and a pause (the app's page gone, the browser's cache kept), the desk
 *     opened again by its address.
 * Phone is 390×844 at 3x, touch, a phone's user agent, under Lighthouse's mobile throttling (4x CPU, 150 ms round trip,
 * 1.6 Mb/s down, 750 kb/s up) unless `--no-throttle`; computer is 1440×900, unthrottled.
 *
 * What each open records, from navigation start:
 *   - frame: the desk's frame is on screen with its key prices: the first of the app's own frame (`perps-frame` in #root)
 *     and the desk's first view on a phone (`#desk-first` once it holds the market and its newest candle's prices,
 *     apps/customer/src/app/desk-first.ts; Nino's lighter first view, project-state#4614);
 *   - first view and app frame: each of those two on its own, so the real desk's own time stays readable;
 *   - usable: the chart's legend shows the venue's live candle (a number in `pc-ohlc`), the marker J-cex-spot-01 #1
 *     reads the venue's own prices by; it is on screen at both sizes (a phone opens on the chart);
 *   - bytes to usable and bytes over the settle window (`--settle-ms` after navigation), each split into document, JS,
 *     CSS, fonts, images, API (fetch and XHR), WebSocket frames received, and other, as Chromium counted them on the
 *     wire (encoded, headers included);
 *   - requests to usable, by the same kinds.
 * A marker that never shows within `--timeout-ms` is recorded as null with its reason, never as a figure.
 *
 * `--shots <dir>` adds one phone open after the measured ones, cold and throttled like them and counted in no figure,
 * that saves what the person sees: the first view once its prices are drawn and the desk once the first view has left.
 *
 * Linux or macOS, Chromium from the repository's Playwright. Exit 0 with its report; 1 when the stack is not there or
 * not the TEST stack; 2 usage.
 */
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as pause } from 'node:timers/promises';
import { startH2Front } from './h2-front.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');

// ── Pure parts (desk-phone-bench.test.mjs) ───────────────────────────────────

/** The kinds bytes and requests are counted in, in report order. */
export const KINDS = ['document', 'js', 'css', 'font', 'image', 'api', 'ws', 'other'];

/** Lighthouse's mobile throttling ("Slow 4G" and a 4x slower CPU), the phone's default. */
export const PHONE_THROTTLE = { cpuRate: 4, latencyMs: 150, downloadBps: (1.6 * 1024 * 1024) / 8, uploadBps: (750 * 1024) / 8 };

/** The two sizes. */
export const SIZES = {
  phone: {
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  },
  computer: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false },
};

/** Which kind one finished response is, from Chromium's resource type and its address. */
export function kindOf(resourceType, url = '') {
  const t = String(resourceType ?? '').toLowerCase();
  if (t === 'document') return 'document';
  if (t === 'script') return 'js';
  if (t === 'stylesheet') return 'css';
  if (t === 'font') return 'font';
  if (t === 'image') return 'image';
  if (t === 'fetch' || t === 'xhr' || t === 'eventsource') return 'api';
  if (t === 'websocket') return 'ws';
  if (t === 'other' || t === '') {
    const p = (() => {
      try {
        return new URL(url).pathname;
      } catch {
        return '';
      }
    })();
    if (/\.m?js$/.test(p)) return 'js';
    if (p.endsWith('.css')) return 'css';
    if (/\.(woff2?|ttf|otf)$/.test(p)) return 'font';
  }
  return 'other';
}

/** A tally of bytes and requests by kind, with a total. */
export function tally() {
  const bytes = Object.fromEntries(KINDS.map((k) => [k, 0]));
  const requests = Object.fromEntries(KINDS.map((k) => [k, 0]));
  return {
    bytes,
    requests,
    add(kind, n, counted = true) {
      bytes[kind] += Math.max(0, n || 0);
      if (counted) requests[kind] += 1;
    },
    snapshot() {
      const b = { ...bytes, total: KINDS.reduce((s, k) => s + bytes[k], 0) };
      const r = { ...requests, total: KINDS.reduce((s, k) => s + requests[k], 0) };
      return { bytes: b, requests: r };
    },
  };
}

/** The q-th quantile (0..1) of numbers, nearest rank; null for none. */
export function quantile(values, q) {
  const xs = values.filter((v) => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b);
  if (!xs.length) return null;
  return xs[Math.min(xs.length - 1, Math.max(0, Math.ceil(q * xs.length) - 1))];
}

/** Median, worst and the count of opens that gave a figure, for one field across runs. */
export function spread(values) {
  const xs = values.filter((v) => typeof v === 'number' && Number.isFinite(v));
  return { n: xs.length, of: values.length, median: quantile(xs, 0.5), max: xs.length ? Math.max(...xs) : null };
}

/** The summary of one size and mode over its runs: time to frame and to usable (ms), bytes and requests by kind. */
export function summarize(opens) {
  const field = (pick) => spread(opens.map(pick));
  const byKind = (pick) => Object.fromEntries([...KINDS, 'total'].map((k) => [k, field((o) => pick(o)?.[k])]));
  return {
    runs: opens.length,
    frameMs: field((o) => o.frameMs),
    firstViewMs: field((o) => o.firstViewMs),
    appFrameMs: field((o) => o.appFrameMs),
    usableMs: field((o) => o.usableMs),
    bytesToUsable: byKind((o) => o.toUsable?.bytes),
    bytesSettled: byKind((o) => o.settled?.bytes),
    requestsToUsable: byKind((o) => o.toUsable?.requests),
    misses: opens.filter((o) => o.miss).map((o) => o.miss),
  };
}

/** The issue's gate and target read off a phone summary: under 1 s cold aims at bytes; the target is 10x and -80%. */
export function verdict(phone, baseline = null) {
  const cold = phone?.cold?.usableMs?.median ?? null;
  const out = { coldUsableMs: cold, gate: cold === null ? 'no figure' : cold < 1000 ? 'bytes (cold already under 1 s)' : 'time' };
  if (baseline) {
    const ratio = (now, then) => (now && then ? Math.round((then / now) * 10) / 10 : null);
    const cut = (now, then) => (now !== null && then ? Math.round((1 - now / then) * 1000) / 10 : null);
    out.vsBaseline = Object.fromEntries(
      ['cold', 'warm'].map((m) => [
        m,
        {
          faster: ratio(phone?.[m]?.usableMs?.median, baseline?.[m]?.usableMs?.median),
          bytesCutPct: cut(phone?.[m]?.bytesToUsable?.total?.median ?? null, baseline?.[m]?.bytesToUsable?.total?.median),
        },
      ]),
    );
  }
  return out;
}

/** The desk's first market, and the one past trade the TEST venue is given before each open (J-cex-spot-01 #1's). */
const SEED_SYMBOL = 'BTC-PERP';
function seedPrints(now = Date.now()) {
  return {
    symbol: SEED_SYMBOL,
    entries: [{ tradedAt: new Date(now - 60_000).toISOString(), price: '60000', amount: '0.1', takerSide: 'buy' }],
  };
}

const kb = (n) => (n === null || n === undefined ? '-' : `${Math.round(n / 1024)}`);
const ms = (n) => (n === null || n === undefined ? '-' : `${Math.round(n)}`);

/** The report as Markdown, for the run summary. */
export function markdown(report) {
  const lines = [`### Desk open bench: ${report.label} (${report.at}, ${report.commit ?? 'unknown commit'})`, ''];
  lines.push(`Stack: ${report.stack}`, `Desk: \`${report.path}\`; ${report.runs} runs per size and mode; ${report.throttle}`, '');
  if (report.protocol) lines.push(`Protocol: ${report.protocol}`, '');
  lines.push('**Time** (ms from navigation start; median and worst of the runs that showed it)', '');
  lines.push(
    '| size | open | frame median | frame worst | first view median | app frame median | usable median | usable worst | runs with a figure |',
  );
  lines.push('|---|---|---|---|---|---|---|---|---|');
  for (const [size, modes] of Object.entries(report.sizes))
    for (const [mode, s] of Object.entries(modes))
      lines.push(
        `| ${size} | ${mode} | ${ms(s.frameMs.median)} | ${ms(s.frameMs.max)} | ${ms(s.firstViewMs?.median)} | ${ms(s.appFrameMs?.median)} | ${ms(s.usableMs.median)} | ${ms(s.usableMs.max)} | ${s.usableMs.n} of ${s.usableMs.of} |`,
      );
  lines.push('', '**Bytes to usable** (KiB on the wire, median of the runs; requests in brackets)', '');
  lines.push(`| size | open | ${[...KINDS, 'total'].join(' | ')} |`, `|---|---|${[...KINDS, 'total'].map(() => '---|').join('')}`);
  for (const [size, modes] of Object.entries(report.sizes))
    for (const [mode, s] of Object.entries(modes))
      lines.push(
        `| ${size} | ${mode} | ${[...KINDS, 'total']
          .map((k) => `${kb(s.bytesToUsable[k].median)} (${s.requestsToUsable[k].median ?? '-'})`)
          .join(' | ')} |`,
      );
  lines.push('', `**Bytes over the first ${report.settleMs / 1000} s** (KiB on the wire, median)`, '');
  lines.push(`| size | open | ${[...KINDS, 'total'].join(' | ')} |`, `|---|---|${[...KINDS, 'total'].map(() => '---|').join('')}`);
  for (const [size, modes] of Object.entries(report.sizes))
    for (const [mode, s] of Object.entries(modes))
      lines.push(`| ${size} | ${mode} | ${[...KINDS, 'total'].map((k) => kb(s.bytesSettled[k].median)).join(' | ')} |`);
  if (report.largest?.length) {
    lines.push('', '**The largest responses to usable, phone cold, first run** (KiB on the wire)', '');
    lines.push('| kind | KiB | address |', '|---|---|---|');
    for (const r of report.largest) lines.push(`| ${r.kind} | ${kb(r.bytes)} | \`${r.path}\` |`);
  }
  lines.push('', `**Gate:** ${report.verdict.gate} (phone cold usable median ${ms(report.verdict.coldUsableMs)} ms).`);
  const misses = Object.entries(report.sizes).flatMap(([size, modes]) =>
    Object.entries(modes).flatMap(([mode, s]) => s.misses.map((m) => `${size} ${mode}: ${m}`)),
  );
  if (misses.length) lines.push('', '**Opens with no figure:**', '', ...misses.map((m) => `- ${m}`));
  for (const note of report.notes ?? []) lines.push('', note);
  return lines.join('\n');
}

export function parseArgs(argv) {
  const out = {
    runs: 5,
    sizes: ['phone', 'computer'],
    path: '/trade/futures',
    label: 'run',
    json: null,
    md: null,
    timeoutMs: 60_000,
    settleMs: 10_000,
    pauseMs: 2_000,
    throttle: true,
    protocol: 'h2',
    shots: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const [flag, value] = [argv[i], argv[i + 1]];
    const num = () => {
      const n = Number(value);
      if (!Number.isSafeInteger(n) || n < 1) throw new Error(`${flag} takes a whole number above zero, not ${JSON.stringify(value)}`);
      i++;
      return n;
    };
    try {
      if (flag === '--runs') out.runs = num();
      else if (flag === '--timeout-ms') out.timeoutMs = num();
      else if (flag === '--settle-ms') out.settleMs = num();
      else if (flag === '--pause-ms') out.pauseMs = num();
      else if (flag === '--no-throttle') out.throttle = false;
      else if (flag === '--protocol') {
        if (value !== 'h1' && value !== 'h2') throw new Error(`--protocol takes h2 or h1, not ${JSON.stringify(value)}`);
        out.protocol = value;
        i++;
      } else if (flag === '--sizes') {
        out.sizes = String(value ?? '').split(',');
        if (!out.sizes.length || out.sizes.some((s) => !SIZES[s]))
          throw new Error(`--sizes takes ${Object.keys(SIZES).join(',')}, not ${JSON.stringify(value)}`);
        i++;
      } else if (flag === '--path') {
        if (!String(value ?? '').startsWith('/'))
          throw new Error(`--path takes an app address starting with /, not ${JSON.stringify(value)}`);
        out.path = value;
        i++;
      } else if (flag === '--json' || flag === '--md' || flag === '--label' || flag === '--shots') {
        if (!value) throw new Error(`${flag} needs a value`);
        out[flag.slice(2)] = value;
        i++;
      } else throw new Error(`unknown argument ${flag}`);
    } catch (error) {
      return { error: error.message };
    }
  }
  return out;
}

// ── The stack (main only) ────────────────────────────────────────────────────

const trpcData = (body) => body?.result?.data?.json ?? body?.result?.data;
const short = (status, body) => `${status} ${JSON.stringify(body).slice(0, 300)}`;

/** One JSON POST through Edge, as a browser on the Customer origin sends it. */
async function post(edge, origin, p, body, token) {
  const res = await fetch(`${edge}${p}`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let parsed = text;
  try {
    parsed = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  return { status: res.status, body: parsed };
}

/** A verified LOCAL TEST person (registered, email confirmed, verification submitted and approved by the TEST operators). */
async function makePerson(t, tag, n) {
  const handle = `deskopen_${tag}_${n}`;
  const who = {
    handle,
    email: `${handle.replace(/_/g, '-')}@local-test.invalid`,
    password: `TEST-${crypto.randomBytes(12).toString('base64url')}-9a`,
  };
  const reg = await post(t.edge, t.origin, '/api/identity/trpc/auth.register', {
    handle: who.handle,
    email: who.email,
    password: who.password,
    deviceKey: t.deviceKey,
  });
  const token = trpcData(reg.body)?.accessToken;
  if (!token) throw new Error(`register ${handle}: ${short(reg.status, reg.body)}`);
  who.userId = trpcData(reg.body).userId;
  const asked = await post(t.edge, t.origin, '/api/identity/trpc/auth.requestEmailConfirmation', {}, token);
  if (asked.status !== 200) throw new Error(`email proof ${handle}: ${short(asked.status, asked.body)}`);
  let confirm = null;
  for (let i = 0; i < 40 && !confirm; i++) {
    confirm = t.readLatestEmailConfirmToken(fs.readFileSync(path.join(t.state, 'email-outbox.log'), 'utf8'), who.email);
    if (!confirm) await new Promise((r) => setTimeout(r, 250));
  }
  if (!confirm) throw new Error(`no LOCAL-TEST confirm link reached ${who.email}`);
  const confirmed = await post(t.edge, t.origin, '/api/identity/trpc/auth.confirmEmail', { token: confirm });
  if (confirmed.status !== 200) throw new Error(`email confirm ${handle}: ${short(confirmed.status, confirmed.body)}`);
  let kyc;
  for (let attempt = 1; attempt <= 5; attempt++) {
    kyc = await post(
      t.edge,
      t.origin,
      '/api/identity/trpc/kyc.submit',
      { tier: 'full', jurisdiction: t.gates.MARKERS.kycJurisdiction },
      token,
    );
    if (kyc.body?.error?.data?.cause?.code !== '40001') break;
    await new Promise((r) => setTimeout(r, 200 * attempt));
  }
  if (!trpcData(kyc.body)?.id) throw new Error(`kyc.submit ${handle}: ${short(kyc.status, kyc.body)}`);
  return who;
}

/** Gives the TEST venue one past trade (TEST setup), so its chart has a candle to draw; refuses on any other answer. */
async function seedVenue(venue) {
  const res = await fetch(`${venue}/test/seed-prints`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(seedPrints()),
    signal: AbortSignal.timeout(10_000),
  });
  if (res.status !== 200) throw new Error(`TEST venue /test/seed-prints: ${res.status} ${(await res.text()).slice(0, 300)}`);
}

/** Counts every response and WebSocket frame on one page by kind, through Chromium's own network events. */
async function meter(context, page) {
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  const types = new Map();
  const urls = new Map();
  let current = tally();
  const largest = [];
  cdp.on('Network.requestWillBeSent', (e) => {
    types.set(e.requestId, e.type);
    urls.set(e.requestId, e.request.url);
  });
  cdp.on('Network.responseReceived', (e) => {
    types.set(e.requestId, e.type);
    urls.set(e.requestId, e.response.url);
  });
  cdp.on('Network.loadingFinished', (e) => {
    const kind = kindOf(types.get(e.requestId), urls.get(e.requestId));
    current.add(kind, e.encodedDataLength);
    largest.push({ kind, bytes: e.encodedDataLength, url: urls.get(e.requestId) ?? '' });
  });
  cdp.on('Network.webSocketCreated', () => current.add('ws', 0));
  cdp.on('Network.webSocketFrameReceived', (e) => current.add('ws', e.response?.payloadData?.length ?? 0, false));
  return {
    cdp,
    reset() {
      current = tally();
      largest.length = 0;
    },
    read: () => current.snapshot(),
    largest: (n = 12) =>
      [...largest]
        .sort((a, b) => b.bytes - a.bytes)
        .slice(0, n)
        .map((r) => {
          let p = r.url;
          try {
            const u = new URL(r.url);
            p = u.pathname;
          } catch {
            /* keep it */
          }
          return { kind: r.kind, bytes: r.bytes, path: p };
        }),
  };
}

/** Opens the desk once on `page` and records frame, usable, and bytes to usable and over the settle window. */
/** The desk's first view once it holds its prices (apps/customer/src/app/desk-first.ts). */
const FIRST_VIEW = '#desk-first[data-ready]';

/**
 * The pictures of one phone open (`--shots`): the first view once its prices are drawn, then the desk once the first
 * view has left. A step that never comes is named in the file it would have been, never left silently missing.
 */
async function shootDesk(page, opts, origin, dir) {
  fs.mkdirSync(dir, { recursive: true });
  await page.goto(`${origin}${opts.path}`, { waitUntil: 'commit', timeout: opts.timeoutMs });
  const shots = [
    ['phone-first-view.png', () => page.locator(FIRST_VIEW).waitFor({ state: 'visible', timeout: opts.timeoutMs })],
    [
      'phone-desk.png',
      async () => {
        await page.waitForFunction(
          () => /\d/.test(document.querySelector('#root [data-testid=venue-chart] [data-testid=pc-ohlc] b')?.textContent ?? ''),
          null,
          {
            timeout: opts.timeoutMs,
          },
        );
        await page.locator('#desk-first').waitFor({ state: 'detached', timeout: opts.timeoutMs });
      },
    ],
  ];
  for (const [name, ready] of shots) {
    try {
      await ready();
      await page.screenshot({ path: path.join(dir, name) });
    } catch (e) {
      fs.writeFileSync(path.join(dir, `${name}.missing.txt`), `${String(e.message).split('\n')[0]}\n`);
    }
  }
}

async function openDesk(page, m, opts, origin) {
  m.reset();
  const t0 = Date.now();
  const open = { frameMs: null, firstViewMs: null, appFrameMs: null, usableMs: null, toUsable: null, settled: null, miss: null };
  // The first view (#desk-first) sits before #root and matches only once its prices are drawn.
  const frame = page.locator(`${FIRST_VIEW}, #root [data-testid=perps-frame]`).first();
  const appFrame = page.locator('#root [data-testid=perps-frame]').first();
  const legend = page.locator('[data-testid=venue-chart] [data-testid=pc-ohlc] b').first();
  await page.goto(`${origin}${opts.path}`, { waitUntil: 'commit', timeout: opts.timeoutMs });
  const navStart = await page.evaluate(() => performance.timeOrigin);
  const since = async () => page.evaluate((o) => performance.timeOrigin + performance.now() - o, navStart);
  const left = () => Math.max(1, opts.timeoutMs - (Date.now() - t0));
  try {
    await frame.waitFor({ state: 'visible', timeout: left() });
    open.frameMs = await since();
    if (await page.locator(FIRST_VIEW).count()) open.firstViewMs = open.frameMs;
    await appFrame.waitFor({ state: 'visible', timeout: left() });
    open.appFrameMs = await since();
  } catch (e) {
    open.miss = `the desk frame never showed in ${opts.timeoutMs} ms (${String(e.message).split('\n')[0]})`;
  }
  if (!open.miss) {
    try {
      await legend.waitFor({ state: 'visible', timeout: left() });
      await page.waitForFunction(
        () => /\d/.test(document.querySelector('[data-testid=venue-chart] [data-testid=pc-ohlc] b')?.textContent ?? ''),
        null,
        { timeout: left(), polling: 'raf' },
      );
      open.usableMs = await since();
      open.toUsable = m.read();
    } catch (e) {
      open.miss = `the chart's legend showed no live price in ${opts.timeoutMs} ms (${String(e.message).split('\n')[0]})`;
    }
  }
  const settleLeft = opts.settleMs - (Date.now() - t0);
  // The settle window is the measurement: bytes over a fixed time, so a plain pause, not a wait on the page.
  if (settleLeft > 0) await pause(settleLeft);
  open.settled = m.read();
  return open;
}

async function main(opts) {
  const facts = await import(pathToFileURL(path.join(ROOT, 'tooling/scripts/local-test-facts.mjs')).href);
  const { readLatestEmailConfirmToken } = await import(pathToFileURL(path.join(ROOT, 'tooling/scripts/local-test-state.mjs')).href);
  const gates = await import(pathToFileURL(path.join(ROOT, 'tooling/scripts/local-test-gates.mjs')).href);
  const require = createRequire(path.join(ROOT, 'package.json'));
  // Through require: imported as ESM, Playwright's CommonJS entry has no named `chromium` (only `default.chromium`).
  const { chromium } = require('@playwright/test');
  const t = {
    state: facts.localStackState(),
    edge: facts.stackUrl('edge'),
    origin: facts.stackUrl('customer'),
    venue: facts.stackUrl('test-venue'),
    deviceKey: facts.LOCAL_TEST_DEVICE_KEY,
    readLatestEmailConfirmToken,
    gates,
  };
  const v = await fetch(`${t.venue}/venue`)
    .then((r) => r.json())
    .catch((e) => ({ error: e.message }));
  if (v?.value?.label !== 'TEST' && v?.label !== 'TEST') {
    console.error(
      `desk-phone-bench: no TEST venue at ${t.venue} (${v.error ?? JSON.stringify(v).slice(0, 200)}): start the stack with LOCAL_STACK_USER_VENUE=on`,
    );
    return 1;
  }
  const home = await fetch(`${t.origin}/`).catch(() => null);
  if (!home || home.status !== 200) {
    console.error(`desk-phone-bench: the Customer app does not answer at ${t.origin}`);
    return 1;
  }
  const say = (line) => console.error(`desk-phone-bench ${opts.label}: ${line}`);
  const tag = crypto.randomBytes(3).toString('hex');
  // --shots: one more phone person, for the pictures' own open
  const total = opts.runs * opts.sizes.length + (opts.shots && opts.sizes.includes('phone') ? 1 : 0);
  const people = [];
  for (let i = 0; i < total; i++) people.push(await makePerson(t, tag, i));
  const ctx = await gates.makeContext({ log: () => {}, shareSessions: true });
  const approved = await gates.approvePending(ctx, null, { userIds: people.map((p) => p.userId) });
  const refused = approved.filter((r) => !r.ok);
  if (refused.length) throw new Error(`TEST verification refused: ${JSON.stringify(refused.slice(0, 3))}`);
  say(`${people.length} TEST people made and verified`);

  // The address the browser opens: the HTTP/2 front before the stack (h2), or the stack's Customer server itself (h1).
  const front = opts.protocol === 'h2' ? await startH2Front(t.origin) : null;
  const app = front?.origin ?? t.origin;
  const browser = await chromium.launch(front ? { args: [`--ignore-certificate-errors-spki-list=${front.spki}`] } : {});
  const sizes = {};
  let largest = [];
  try {
    for (const size of opts.sizes) {
      const opens = { cold: [], warm: [] };
      for (let run = 0; run < opts.runs; run++) {
        const who = people.shift();
        const context = await browser.newContext({ ...SIZES[size], storageState: facts.localTestDeviceState(['127.0.0.1']) });
        try {
          // Signed in by the context's own request, so the refresh cookie is this browser's and nothing is cached; through
          // the front when there is one, so the cookie comes from the address the desk opens on.
          const login = await context.request.post(`${front ? app : t.edge}/api/identity/trpc/auth.login`, {
            headers: { origin: app, 'content-type': 'application/json' },
            data: { identifier: who.email, password: who.password, deviceKey: t.deviceKey },
            // Playwright's own client, not the browser: it trusts the front's throwaway certificate by this flag alone.
            ignoreHTTPSErrors: Boolean(front),
          });
          if (login.status() !== 200) throw new Error(`login ${who.handle}: ${login.status()} ${(await login.text()).slice(0, 300)}`);
          const page = await context.newPage();
          const m = await meter(context, page);
          if (size === 'phone' && opts.throttle) {
            await m.cdp.send('Emulation.setCPUThrottlingRate', { rate: PHONE_THROTTLE.cpuRate });
            await m.cdp.send('Network.emulateNetworkConditions', {
              offline: false,
              latency: PHONE_THROTTLE.latencyMs,
              downloadThroughput: PHONE_THROTTLE.downloadBps,
              uploadThroughput: PHONE_THROTTLE.uploadBps,
            });
          }
          await seedVenue(t.venue);
          const cold = await openDesk(page, m, opts, app);
          if (size === opts.sizes[0] && run === 0) largest = m.largest();
          opens.cold.push(cold);
          // The app sleeps: its page is gone, the browser keeps what it cached; then the desk is opened again.
          await page.goto('about:blank');
          await pause(opts.pauseMs);
          await seedVenue(t.venue);
          opens.warm.push(await openDesk(page, m, opts, app));
          say(
            `${size} run ${run + 1}: cold usable ${Math.round(cold.usableMs ?? -1)} ms, warm usable ${Math.round(opens.warm.at(-1).usableMs ?? -1)} ms`,
          );
        } finally {
          await context.close();
        }
      }
      sizes[size] = { cold: summarize(opens.cold), warm: summarize(opens.warm), raw: opens };
      if (size === 'phone' && opts.shots) {
        const who = people.shift();
        const context = await browser.newContext({ ...SIZES[size], storageState: facts.localTestDeviceState(['127.0.0.1']) });
        try {
          const login = await context.request.post(`${front ? app : t.edge}/api/identity/trpc/auth.login`, {
            headers: { origin: app, 'content-type': 'application/json' },
            data: { identifier: who.email, password: who.password, deviceKey: t.deviceKey },
            ignoreHTTPSErrors: Boolean(front),
          });
          if (login.status() !== 200) throw new Error(`login ${who.handle}: ${login.status()} ${(await login.text()).slice(0, 300)}`);
          const page = await context.newPage();
          const m = await meter(context, page);
          if (opts.throttle) {
            await m.cdp.send('Emulation.setCPUThrottlingRate', { rate: PHONE_THROTTLE.cpuRate });
            await m.cdp.send('Network.emulateNetworkConditions', {
              offline: false,
              latency: PHONE_THROTTLE.latencyMs,
              downloadThroughput: PHONE_THROTTLE.downloadBps,
              uploadThroughput: PHONE_THROTTLE.uploadBps,
            });
          }
          await seedVenue(t.venue);
          await shootDesk(page, opts, app, opts.shots);
          say(`phone pictures in ${opts.shots}`);
        } finally {
          await context.close();
        }
      }
    }
  } finally {
    await browser.close();
    await front?.close();
  }
  const commit = (() => {
    try {
      return fs.readFileSync(path.join(ROOT, '.git', 'HEAD'), 'utf8').trim();
    } catch {
      return process.env.GITHUB_SHA ?? null;
    }
  })();
  const report = {
    label: opts.label,
    at: new Date().toISOString(),
    commit: process.env.GITHUB_SHA ?? commit,
    stack: `LOCAL TEST stack in ${t.state}, the Customer app at ${t.origin}, the TEST venue simulator`,
    protocol: front
      ? `HTTP/2 over TLS through the bench's front at ${front.origin}, as the beta is served through Cloudflare`
      : 'HTTP/1.1 to the Customer server directly (at most six connections)',
    path: opts.path,
    runs: opts.runs,
    settleMs: opts.settleMs,
    throttle: opts.throttle
      ? `phone under Lighthouse's mobile throttling (CPU ${PHONE_THROTTLE.cpuRate}x, ${PHONE_THROTTLE.latencyMs} ms round trip, 1.6 Mb/s down); computer unthrottled`
      : 'no throttling',
    sizes: Object.fromEntries(Object.entries(sizes).map(([k, s]) => [k, { cold: s.cold, warm: s.warm }])),
    raw: Object.fromEntries(Object.entries(sizes).map(([k, s]) => [k, s.raw])),
    largest,
    verdict: verdict(sizes.phone ? { cold: sizes.phone.cold, warm: sizes.phone.warm } : null),
    notes: [
      'Each open is a signed-in, verified TEST person with no TEST wallet connected; the desk asks the venue for what that person sees.',
    ],
  };
  const md = markdown(report);
  console.log(md);
  if (opts.json) {
    fs.mkdirSync(path.dirname(opts.json), { recursive: true });
    fs.writeFileSync(opts.json, `${JSON.stringify(report, null, 2)}\n`);
  }
  if (opts.md) fs.appendFileSync(opts.md, `${md}\n`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.error) {
    console.error(`desk-phone-bench: ${opts.error}`);
    process.exit(2);
  }
  process.on('beforeExit', () => {
    console.error('desk-phone-bench: stopped before its report (an awaited call never answered)');
    process.exit(1);
  });
  main(opts).then(
    (code) => process.exit(code),
    (error) => {
      console.error(`desk-phone-bench: ${error.stack ?? error}`);
      process.exit(1);
    },
  );
}
