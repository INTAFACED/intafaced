import http from 'node:http';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BUSY_PATHS, busyAnswer } from './busy-feed.mjs';
import { assertHeadlessBrowserAllowed } from '../../uiproof/playwright-browsers.mjs';

export const BOOK_ROW = 'perps-book-row';

const TRIALS = 5;
const RATIO = 1.5;
const FLOORS = { firstDataMs: 1000, longTaskMs: 250, frameP95Ms: 2 * (1000 / 60) };
const BUSY_MS = 10_000;
const WARM_MS = 2_000;
const SPEED = 20;
const PLANT_MS = 100;
const VIEWPORT = { width: 1440, height: 900 };
const METRICS = [
  ['firstDataMs', 'first data (ms)'],
  ['longTaskMs', 'long tasks under the busy feed (ms over 10 s)'],
  ['frameP95Ms', '95th-percentile frame under the busy feed (ms)'],
];

export const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export const percentile = (xs, p) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
};

const summary = (trials) => Object.fromEntries(METRICS.map(([k]) => [k, median(trials.map((t) => t[k]))]));

export function verdict(pairs) {
  const rows = METRICS.map(([key, label]) => {
    const ratio = median(pairs.map((p) => p.head[key] / Math.max(p.base[key], FLOORS[key])));
    const base = median(pairs.map((p) => p.base[key]));
    const head = median(pairs.map((p) => p.head[key]));
    return { key, label, base, head, ratio, failed: !(ratio <= RATIO) };
  });
  return { rows, failed: rows.some((r) => r.failed) };
}

const round = (x) => (Number.isFinite(x) ? Math.round(x * 10) / 10 : x);

function table({ rows }) {
  return rows
    .map(
      (r) =>
        `${r.failed ? '✖' : '✓'} ${r.label}: base ${round(r.base)}, head ${round(r.head)}; head over base ${Math.round(r.ratio * 100) / 100} (fails above ${RATIO})`,
    )
    .join('\n');
}

const TYPES = {
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.html': 'text/html',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
};

function serve(dir) {
  const root = resolve(dir);
  const server = http.createServer(async (req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    let file = resolve(root, `.${path}`);
    if (!file.startsWith(root + sep)) file = join(root, 'index.html');
    let body;
    try {
      body = await readFile(file);
    } catch {
      file = join(root, 'index.html');
      body = await readFile(file);
    }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' }).end(body);
  });
  return new Promise((ok, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', () => ok({ server, origin: `http://127.0.0.1:${server.address().port}` }));
  });
}

function pageProbe({ loading, plantMs, bookRow }) {
  const perf = (window.__deskPerf = { speed: 1, longTasks: [], ready: null, frames: null, plant: plantMs > 0 });
  const pace = (real) =>
    function (fn, ms, ...rest) {
      return real.call(window, fn, perf.speed > 1 && ms >= 1000 ? ms / perf.speed : ms, ...rest);
    };
  window.setTimeout = pace(window.setTimeout);
  window.setInterval = pace(window.setInterval);
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) perf.longTasks.push({ start: e.startTime, duration: e.duration });
  }).observe({ type: 'longtask', buffered: true });
  const painted = () => {
    const screen = document.querySelector('[data-screen="perps"]');
    if (!screen || !screen.querySelector('[data-testid="perps-frame"]')) return false;
    if (document.querySelector(loading)) return false;
    if (!screen.querySelector(`[data-testid="${bookRow}"]`) || !screen.querySelector('[data-testid="pc-host"] canvas')) return false;
    for (const el of screen.querySelectorAll('*')) if (!el.firstElementChild && el.textContent.trim() === '…') return false;
    return true;
  };
  const watch = () => {
    if (painted()) perf.ready = performance.now();
    else requestAnimationFrame(watch);
  };
  requestAnimationFrame(watch);
  if (plantMs > 0) {
    const inBook = (node) => {
      const el = node?.nodeType === 1 ? node : node?.parentElement;
      return !!el?.closest?.(`[data-testid="${bookRow}"]`);
    };
    new MutationObserver((records) => {
      if (!records.some((r) => inBook(r.target) || [...r.addedNodes].some(inBook))) return;
      const end = performance.now() + plantMs;
      while (performance.now() < end);
    }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
  }
}

async function deskFiles(browser, origin) {
  const context = await browser.newContext({ viewport: VIEWPORT });
  try {
    const page = await context.newPage();
    const files = new Set();
    page.on('request', (r) => {
      const u = new URL(r.url());
      if (u.origin === origin && u.pathname.startsWith('/assets/')) files.add(u.pathname);
    });
    await page.route('**/api/**', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: '{}' }));
    await page.goto(`${origin}/trade/futures`);
    await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
    return [...files].sort();
  } finally {
    await context.close();
  }
}

async function trial(browser, origin, { plant = false } = {}) {
  const { prepareDemoPage, connectDemoWallet, startDemoNode, LOADING } = await import('../../../apps/customer/tests/demo-world/page.mjs');
  const { demoAnswer, DEMO_NOW } = await import('../../../apps/customer/tests/demo-world/index.mjs');
  const node = await startDemoNode();
  const context = await browser.newContext({
    viewport: VIEWPORT,
    colorScheme: 'dark',
    reducedMotion: 'reduce',
    timezoneId: 'UTC',
    locale: 'en-US',
  });
  try {
    const page = await context.newPage();
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'desk_perf.no_answer', message: 'The demo world has no answer for this call.' },
    });
    await page.addInitScript(pageProbe, { loading: LOADING, plantMs: plant ? PLANT_MS : 0, bookRow: BOOK_ROW });
    const reads = new Map();
    await page.route('**/api/v1/venue/**', (route) => {
      const r = route.request();
      const url = new URL(r.url());
      if (r.method() !== 'GET' || !BUSY_PATHS.includes(url.pathname)) return route.fallback();
      const answer = demoAnswer(r.url(), 'GET', null, { signedIn: true, now: DEMO_NOW });
      if (!answer) return route.fallback();
      const key = url.pathname + url.search;
      const n = (reads.get(key) ?? 0) + 1;
      reads.set(key, n);
      const busy = busyAnswer(url.pathname, answer, n);
      return route.fulfill({ status: busy.status, contentType: 'application/json', body: JSON.stringify(busy.json) });
    });
    await page.goto(`${origin}/trade/futures`);
    const firstDataMs = await page
      .waitForFunction(() => window.__deskPerf.ready, null, { timeout: 30_000, polling: 100 })
      .then((h) => h.jsonValue());
    await connectDemoWallet(page, { signedIn: true });
    await page.getByTestId('venue-positions').waitFor({ state: 'visible', timeout: 15_000 });

    const seen = await page.evaluate(
      ({ speed, warmMs, busyMs }) =>
        new Promise((done) => {
          const perf = window.__deskPerf;
          perf.speed = speed;
          const warmEnd = performance.now() + warmMs;
          const frames = [];
          let from = null;
          const tick = (t) => {
            if (from === null) {
              if (t >= warmEnd) from = t;
              else return requestAnimationFrame(tick);
            }
            frames.push(t);
            if (t - from < busyMs) return requestAnimationFrame(tick);
            done({ frames, longTasks: perf.longTasks.filter((l) => l.start >= from && l.start < t) });
          };
          requestAnimationFrame(tick);
        }),
      { speed: SPEED, warmMs: WARM_MS, busyMs: BUSY_MS },
    );
    const gaps = seen.frames.slice(1).map((t, i) => t - seen.frames[i]);
    const busyReads = [...reads.values()].reduce((a, b) => a + b, 0);
    return {
      firstDataMs,
      longTaskMs: seen.longTasks.reduce((a, t) => a + t.duration, 0),
      frameP95Ms: percentile(gaps, 95),
      frames: seen.frames.length,
      longTasks: seen.longTasks.length,
      busyReads,
    };
  } finally {
    await context.close();
    await node.close();
  }
}

function args(argv) {
  const opts = { trials: TRIALS, prove: false, plant: false, always: false, out: null, part: null, combine: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--before') opts.before = argv[++i];
    else if (a === '--after') opts.after = argv[++i];
    else if (a === '--trials') opts.trials = Number(argv[++i]);
    else if (a === '--out') opts.out = argv[++i];
    else if (a === '--part') opts.part = argv[++i];
    else if (a === '--combine') opts.combine = argv[++i];
    else if (a === '--prove') opts.prove = true;
    else if (a === '--plant') opts.plant = true;
    else if (a === '--always') opts.always = true;
    else throw new Error(`desk-perf: unknown argument ${a}`);
  }
  return opts;
}

export function combineParts(parts, { trials = TRIALS, prove = false } = {}) {
  const expected = [...Array.from({ length: trials }, (_, i) => String(i + 1)), ...(prove ? ['prove'] : [])];
  const byPart = new Map();
  for (const p of parts) {
    const key = String(p?.part ?? '');
    if (!key) throw new Error('desk-perf: part record is missing a part key');
    if (byPart.has(key)) throw new Error(`desk-perf: duplicate part ${key}`);
    byPart.set(key, p);
  }
  const missing = expected.filter((k) => !byPart.has(k));
  if (missing.length) throw new Error(`desk-perf: missing trial part(s): ${missing.join(', ')}`);
  const selected = expected.map((k) => byPart.get(k));
  if (selected.every((p) => p.skipped === true)) return { skipped: true, files: selected[0].files ?? 0 };
  if (selected.some((p) => p.skipped === true)) throw new Error('desk-perf: inconsistent skip state across trial parts');
  const pairs = [];
  for (let i = 1; i <= trials; i++) {
    const p = byPart.get(String(i));
    if (!p.base || !p.head) throw new Error(`desk-perf: part ${i} is missing base or head trial`);
    pairs.push({ base: p.base, head: p.head });
  }
  const runs = { before: pairs.map((p) => p.base), after: pairs.map((p) => p.head) };
  const base = summary(runs.before);
  const head = summary(runs.after);
  const result = verdict(pairs);
  let proof = null;
  if (prove) {
    const provePart = byPart.get('prove');
    if (!provePart?.planted) throw new Error('desk-perf: prove part is missing planted trial');
    proof = verdict(runs.before.map((b) => ({ base: b, head: provePart.planted })));
  }
  return { skipped: false, base, head, runs, verdict: result, proof };
}

function reportVerdict({ trials, base, head, runs, verdict: result, proof, out }) {
  console.log(`\nThe perp desk, median of ${trials} trials each, base against head:\n${table(result)}`);
  if (proof) {
    console.log(`\nThe planted fault (a ${PLANT_MS} ms busy loop in each book update) against the same base:\n${table(proof)}`);
  }
  if (out) {
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, 'desk-perf.json'), JSON.stringify({ base, head, runs, verdict: result, proof }, null, 2));
  }
  if (proof && !proof.failed) {
    console.error('::error title=Perp desk speed::the measure did not catch its planted fault, so its verdict proves nothing');
    return 2;
  }
  if (result.failed) {
    for (const r of result.rows.filter((r) => r.failed))
      console.error(`::error title=Perp desk speed::${r.label}: head ${round(r.head)} is more than ${RATIO} times base ${round(r.base)}`);
    return 1;
  }
  console.log('\n✓ the perp desk is no slower than base');
  return 0;
}

function runCombine(opts) {
  const files = readdirSync(opts.combine)
    .filter((f) => /^desk-perf-part-.+\.json$/.test(f))
    .sort();
  const parts = files.map((f) => JSON.parse(readFileSync(join(opts.combine, f), 'utf8')));
  const combined = combineParts(parts, { trials: opts.trials, prove: opts.prove });
  if (combined.skipped) {
    console.log(`Head's desk loads the same ${combined.files} built files as base: nothing changed to measure.`);
    return 0;
  }
  return reportVerdict({ trials: opts.trials, ...combined, out: opts.out });
}

async function main(opts) {
  if (opts.combine) return runCombine(opts);
  assertHeadlessBrowserAllowed();
  if (!opts.before || !opts.after) throw new Error('desk-perf: --before and --after name the two built Customer apps');
  if (opts.part !== null) {
    const validPair = /^[1-9]\d*$/.test(opts.part) && Number(opts.part) <= opts.trials;
    if (opts.part !== 'prove' && !validPair) throw new Error(`desk-perf: --part must be 1..${opts.trials} or prove, got ${opts.part}`);
    if (!opts.out) throw new Error('desk-perf: --part requires --out');
  }
  const { chromium } = await import('@playwright/test');
  const browser = await chromium.launch();
  const sides = { before: await serve(opts.before), after: await serve(opts.after) };
  const runs = { before: [], after: [] };
  try {
    const files = { before: await deskFiles(browser, sides.before.origin), after: await deskFiles(browser, sides.after.origin) };
    if (!opts.always && !opts.plant && JSON.stringify(files.before) === JSON.stringify(files.after)) {
      console.log(`Head's desk loads the same ${files.after.length} built files as base: nothing changed to measure.`);
      if (opts.part !== null) {
        mkdirSync(opts.out, { recursive: true });
        writeFileSync(
          join(opts.out, `desk-perf-part-${opts.part}.json`),
          JSON.stringify({ part: opts.part, skipped: true, files: files.after.length }, null, 2),
        );
      }
      return 0;
    }
    if (opts.part === 'prove') {
      const planted = await trial(browser, sides.after.origin, { plant: true });
      console.log(
        `planted trial: first data ${round(planted.firstDataMs)} ms, long tasks ${round(planted.longTaskMs)} ms (${planted.longTasks}), ` +
          `p95 frame ${round(planted.frameP95Ms)} ms over ${planted.frames} frames, ${planted.busyReads} busy reads`,
      );
      mkdirSync(opts.out, { recursive: true });
      writeFileSync(join(opts.out, 'desk-perf-part-prove.json'), JSON.stringify({ part: 'prove', kind: 'prove', planted }, null, 2));
      return 0;
    }
    if (opts.part !== null) {
      const i = Number(opts.part) - 1;
      const pair = {};
      for (const side of i % 2 ? ['after', 'before'] : ['before', 'after']) {
        const t = await trial(browser, sides[side].origin, { plant: opts.plant && side === 'after' });
        pair[side === 'before' ? 'base' : 'head'] = t;
        console.log(
          `${side === 'before' ? 'base' : 'head'} trial ${i + 1}: first data ${round(t.firstDataMs)} ms, long tasks ${round(t.longTaskMs)} ms (${t.longTasks}), ` +
            `p95 frame ${round(t.frameP95Ms)} ms over ${t.frames} frames, ${t.busyReads} busy reads`,
        );
      }
      mkdirSync(opts.out, { recursive: true });
      writeFileSync(
        join(opts.out, `desk-perf-part-${opts.part}.json`),
        JSON.stringify({ part: opts.part, kind: 'pair', index: i, ...pair }, null, 2),
      );
      return 0;
    }
    for (let i = 0; i < opts.trials; i++) {
      for (const side of i % 2 ? ['after', 'before'] : ['before', 'after']) {
        const t = await trial(browser, sides[side].origin, { plant: opts.plant && side === 'after' });
        runs[side].push(t);
        console.log(
          `${side === 'before' ? 'base' : 'head'} trial ${i + 1}: first data ${round(t.firstDataMs)} ms, long tasks ${round(t.longTaskMs)} ms (${t.longTasks}), ` +
            `p95 frame ${round(t.frameP95Ms)} ms over ${t.frames} frames, ${t.busyReads} busy reads`,
        );
      }
    }
    const base = summary(runs.before);
    const head = summary(runs.after);
    const result = verdict(runs.before.map((b, i) => ({ base: b, head: runs.after[i] })));
    let proof = null;
    if (opts.prove) {
      const planted = await trial(browser, sides.after.origin, { plant: true });
      proof = verdict(runs.before.map((b) => ({ base: b, head: planted })));
    }
    return reportVerdict({ trials: opts.trials, base, head, runs, verdict: result, proof, out: opts.out });
  } finally {
    for (const s of Object.values(sides)) s.server.close();
    await browser.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const opts = args(process.argv.slice(2));
  process.exitCode = await main(opts);
}
