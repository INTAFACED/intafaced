/**
 * THE PERP DESK'S SPEED, base against head (#12065). A trading desk that stutters under a busy feed is broken, and the
 * look gate counts blurs and canvases, not time. This measures /trade/perps at a computer's size (1440x900) on the demo
 * world (apps/customer/tests/demo-world: the recorded TEST venue, the seeded trader, the clock frozen, no service):
 *
 *   1. first data: from navigation until every panel has painted its first data: the desk's frame is drawn, nothing is
 *      loading (the demo world's LOADING), the book has a row, the chart its canvas, and no panel still shows "…";
 *   2. under a busy feed, for 10 seconds, with the seeded trader's wallet connected: the desk's own reads (book, trades,
 *      best prices, positions and the rest, 2 s apart in the app) come 20 times as often, every 100 ms, each answering
 *      a changed market (busy-feed.mjs), so book, tape and marks repaint ten times a second through the app's own code:
 *        - long tasks: the total time of main-thread tasks over 50 ms;
 *        - the 95th-percentile frame: the gap between animation frames.
 *
 * Base and head are measured in one job on one machine, TRIALS pairs of trials, interleaved (base, head, head, base, …)
 * so a machine that slows down mid-run slows both, after one untimed load of each. The run fails when head is more than
 * 1.5 times base on any of the three (verdict: the median of the pairs' ratios, base taken no lower than its floor;
 * FLOORS: a few ms of long tasks or a frame gap of two refreshes is noise, not a budget), and prints both. Then it proves itself on this machine: one more head
 * trial with a 100 ms busy loop planted in each book update (--prove) must fail against the same base, or the run fails.
 *
 *   node tooling/ci/desk-perf/desk-perf.mjs --before <customer dist> --after <customer dist> [--trials 3] [--prove]
 *        [--plant] [--out <dir>]
 *   --plant: plant the busy loop in every head trial (the check's own planted fault).
 *   --always: measure even when head's desk loads the same built files as base (main against itself); without it such a
 *   pull request has nothing to measure and passes.
 *   node tooling/ci/desk-perf/desk-perf.mjs --self-test   the verdict's own checks, no browser.
 */
import http from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BUSY_PATHS, busyAnswer } from './busy-feed.mjs';

/** How many times each side is measured. */
export const TRIALS = 5;
/** Head fails above this many times base. */
export const RATIO = 1.5;
/** The least base each number is judged against, in ms: below these the difference is the machine's noise. */
export const FLOORS = { firstDataMs: 1000, longTaskMs: 250, frameP95Ms: 2 * (1000 / 60) };
/** How long the busy feed is measured, after a warm-up that lets every read reach the faster pace. */
export const BUSY_MS = 10_000;
export const WARM_MS = 2_000;
/** How much faster the desk's reads come under the busy feed: its 2 s venue reads every 100 ms. */
export const SPEED = 20;
/** The planted fault: this long a busy loop in each book update. */
export const PLANT_MS = 100;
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

/** Each number's median over its trials. */
export const summary = (trials) => Object.fromEntries(METRICS.map(([k]) => [k, median(trials.map((t) => t[k]))]));

/**
 * Head against base, from `pairs` of trials measured one after the other ({ base, head }, each a trial's numbers): per
 * number, each pair's head over its base (base no lower than its floor), and the median of those ratios. A number
 * fails when that median is above RATIO, or could not be measured. Pairs, not two medians: a machine that slows down
 * for a while slows the two trials of a pair alike.
 */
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

export function table({ rows }) {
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

/** A built Customer app on loopback, any free port, every unknown path answered by index.html (the app routes). */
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

/**
 * Runs in the page before the app: the timer pace, the long-task log, the first-data clock and, with `plant`, the busy
 * loop in each book update. Everything it keeps is on `window.__deskPerf`.
 */
function pageProbe({ loading, plantMs }) {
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
    if (!screen.querySelector('[data-testid="venue-book-row"]') || !screen.querySelector('[data-testid="pc-host"] canvas')) return false;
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
      return !!el?.closest?.('[data-testid="venue-book-row"]');
    };
    new MutationObserver((records) => {
      if (!records.some((r) => inBook(r.target) || [...r.addedNodes].some(inBook))) return;
      const end = performance.now() + plantMs;
      while (performance.now() < end);
    }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
  }
}

/**
 * The built files the desk at `origin` loads (scripts, styles, fonts: Vite names each by its content), from one untimed
 * load that also warms the machine. Head's desk is base's when the two lists are the same.
 */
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
    await page.goto(`${origin}/trade/perps`);
    await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
    return [...files].sort();
  } finally {
    await context.close();
  }
}

/** One measure of the desk served at `origin`: `{ firstDataMs, longTaskMs, frameP95Ms, frames, longTasks }`. */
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
    // After the demo world's frozen clock, which installs its own timers: the pace wraps those.
    await page.addInitScript(pageProbe, { loading: LOADING, plantMs: plant ? PLANT_MS : 0 });
    // The busy market, ahead of the demo world's own answers (a later route wins).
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
    await page.goto(`${origin}/trade/perps`);
    const firstDataMs = await page
      .waitForFunction(() => window.__deskPerf.ready, null, { timeout: 30_000, polling: 100 })
      .then((h) => h.jsonValue());
    await connectDemoWallet(page, { signedIn: true });
    await page.getByTestId('venue-positions').waitFor({ state: 'visible', timeout: 15_000 });

    await page.evaluate((speed) => (window.__deskPerf.speed = speed), SPEED);
    // oxlint-disable-next-line garden/no-wait-for-timeout -- the warm-up is a span of time: the faster reads reach their pace
    await page.waitForTimeout(WARM_MS);
    const from = await page.evaluate(() => {
      const perf = window.__deskPerf;
      perf.frames = [];
      const tick = (t) => {
        if (!perf.frames) return;
        perf.frames.push(t);
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      return performance.now();
    });
    // oxlint-disable-next-line garden/no-wait-for-timeout -- the measure is the frames and long tasks of this fixed span
    await page.waitForTimeout(BUSY_MS);
    const seen = await page.evaluate((from) => {
      const perf = window.__deskPerf;
      const frames = perf.frames;
      perf.frames = null;
      const to = performance.now();
      return { frames, longTasks: perf.longTasks.filter((t) => t.start >= from && t.start < to) };
    }, from);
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
  const opts = { trials: TRIALS, prove: false, plant: false, always: false, out: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--before') opts.before = argv[++i];
    else if (a === '--after') opts.after = argv[++i];
    else if (a === '--trials') opts.trials = Number(argv[++i]);
    else if (a === '--out') opts.out = argv[++i];
    else if (a === '--prove') opts.prove = true;
    else if (a === '--plant') opts.plant = true;
    else if (a === '--always') opts.always = true;
    else if (a === '--self-test') opts.selfTest = true;
    else throw new Error(`desk-perf: unknown argument ${a}`);
  }
  return opts;
}

async function main(opts) {
  if (!opts.before || !opts.after) throw new Error('desk-perf: --before and --after name the two built Customer apps');
  const { chromium } = await import('@playwright/test');
  const browser = await chromium.launch();
  const sides = { before: await serve(opts.before), after: await serve(opts.after) };
  const runs = { before: [], after: [] };
  try {
    const files = { before: await deskFiles(browser, sides.before.origin), after: await deskFiles(browser, sides.after.origin) };
    if (!opts.always && !opts.plant && JSON.stringify(files.before) === JSON.stringify(files.after)) {
      console.log(`Head's desk loads the same ${files.after.length} built files as base: nothing changed to measure.`);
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
    console.log(`\nThe perp desk, median of ${opts.trials} trials each, base against head:\n${table(result)}`);
    let proof = null;
    if (opts.prove) {
      const planted = await trial(browser, sides.after.origin, { plant: true });
      proof = verdict(runs.before.map((b) => ({ base: b, head: planted })));
      console.log(`\nThe planted fault (a ${PLANT_MS} ms busy loop in each book update) against the same base:\n${table(proof)}`);
    }
    if (opts.out) {
      mkdirSync(opts.out, { recursive: true });
      writeFileSync(join(opts.out, 'desk-perf.json'), JSON.stringify({ base, head, runs, verdict: result, proof }, null, 2));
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
  } finally {
    for (const s of Object.values(sides)) s.server.close();
    await browser.close();
  }
}

function selfTest() {
  const eq = (a, b, what) => {
    if (JSON.stringify(a) !== JSON.stringify(b))
      throw new Error(`desk-perf self-test: ${what}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);
  };
  const base = { firstDataMs: 2000, longTaskMs: 100, frameP95Ms: 16.7 };
  const at = (head) => verdict([base, base, base].map((b) => ({ base: b, head: { ...base, ...head } }))).failed;
  eq(at({}), false, 'base against itself passes');
  eq(at({ firstDataMs: 3001 }), true, 'first data over 1.5 times fails');
  eq(at({ firstDataMs: 3000 }), false, 'first data at 1.5 times passes');
  eq(at({ longTaskMs: 375 }), false, 'long tasks judged against their floor');
  eq(at({ longTaskMs: 376 }), true, 'long tasks over 1.5 times the floor fail');
  eq(at({ frameP95Ms: 50 }), false, 'a frame gap within 1.5 times two refreshes passes');
  eq(at({ frameP95Ms: 51 }), true, 'a frame gap over it fails');
  eq(at({ frameP95Ms: Number.NaN }), true, 'a number that could not be measured fails');
  const slow = { ...base, firstDataMs: 4000 };
  const pairs = [
    { base, head: base },
    { base: slow, head: { ...slow, firstDataMs: 4400 } },
    { base, head: { ...base, firstDataMs: 2100 } },
  ];
  eq(verdict(pairs).failed, false, 'one slow pair, slow on both sides, passes');
  eq(
    verdict([...pairs, { base, head: { ...base, firstDataMs: 6000 } }, { base, head: { ...base, firstDataMs: 6000 } }]).failed,
    false,
    'two slow heads of five pass',
  );
  eq(
    verdict([...pairs.slice(0, 2), ...Array(3).fill({ base, head: { ...base, firstDataMs: 6000 } })]).failed,
    true,
    'three slow heads of five fail',
  );
  eq(median([3, 1, 2]), 2, 'median');
  eq(
    percentile(
      [...Array(100).keys()].map((x) => x + 1),
      95,
    ),
    95,
    'p95',
  );
  console.log('desk-perf self-test: ok');
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const opts = args(process.argv.slice(2));
  process.exitCode = opts.selfTest ? selfTest() : await main(opts);
}
