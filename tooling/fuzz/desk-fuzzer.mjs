#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import fc from 'fast-check';
import { securityHeaders } from '../../apps/customer/deployment/render-security-headers.mjs';
import { evaluatePageInvariants, renderBombadilSpec, violationDedupKey } from './desk-invariants.mjs';
import { assertHeadlessBrowserAllowed } from '../uiproof/playwright-browsers.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..', '..');

const DEFAULT_ROUTES = [
  '/trade/futures',
  '/trade',
  '/trade/spot/BTC-USDT',
  '/trade/buy',
  '/trade/convert',
  '/trade/screener',
  '/trade/orders',
  '/trade/positions',
  '/money',
  '/money/move',
  '/money/activity',
  '/money/pnl',
  '/coin/BTC',
  '/wallet',
  '/p2p',
  '/uc/safe',
  '/uc/safe/api-keys',
  '/home',
  '/agents',
  '/fees',
  '/developers',
  '/help',
  '/status',
];

const CHAOTIC_INPUTS = ['0', '-1', '0.00000001', '999999999999999', '1e30', 'NaN', 'Infinity', ',,,...', 'BTC', 'ETH-PERP', '', '0.05'];

const CHORDS = ['Tab', 'Shift+Tab', 'Escape', 'ArrowDown', 'ArrowUp', 'Enter'];
const VIEWPORTS = [
  { width: 1440, height: 900 },
  { width: 1024, height: 768 },
  { width: 390, height: 844 },
];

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

const HELP = `Usage: pnpm fuzz:desk [options]

Property-based real-browser UI fuzzer for the INTAFACED trading desk (Bombadil-compatible).

Options:
  --url <url>          Target running Customer app URL (defaults to serving real apps/customer/dist)
  --steps <n>          Number of randomized UI actions per seed (default 50)
  --duration-sec <n>   Run continuous seeds until at least <n> seconds have elapsed (default 0: single seed)
  --seed <int>         Deterministic PRNG seed (default 20261213)
  --routes <csv>       Comma-separated desk routes to explore
  --engine <mode>      builtin | bombadil | auto (default auto)
  --out <dir>          Output directory for fuzz-report.json and violation captures (default .verify/fuzz)
  --json               Print JSON report to stdout
  --help               Show this help
`;

export function parseFuzzArgs(argv) {
  const opts = {
    url: null,
    steps: 50,
    durationSec: 0,
    seed: 20261213,
    routes: [...DEFAULT_ROUTES],
    engine: 'auto',
    out: path.join(REPO_ROOT, '.verify', 'fuzz'),
    json: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--json') opts.json = true;
    else if (a === '--url') opts.url = argv[++i] ?? null;
    else if (a === '--steps') opts.steps = Math.max(1, Number(argv[++i] ?? 50));
    else if (a === '--duration-sec') opts.durationSec = Math.max(0, Number(argv[++i] ?? 0));
    else if (a === '--seed') opts.seed = Number(argv[++i] ?? 20261213);
    else if (a === '--routes')
      opts.routes = String(argv[++i] ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    else if (a === '--engine') opts.engine = argv[++i] ?? 'auto';
    else if (a === '--out') opts.out = path.resolve(argv[++i] ?? opts.out);
    else throw new Error(`Unknown option: ${a}`);
  }
  return opts;
}

export function generateActionPlan({ steps, seed, routes = DEFAULT_ROUTES }) {
  const actionArb = fc.oneof(
    { weight: 4, arbitrary: fc.record({ kind: fc.constant('click'), index: fc.integer({ min: 0, max: 30 }) }) },
    {
      weight: 3,
      arbitrary: fc.record({
        kind: fc.constant('type'),
        index: fc.integer({ min: 0, max: 10 }),
        value: fc.constantFrom(...CHAOTIC_INPUTS),
      }),
    },
    { weight: 2, arbitrary: fc.record({ kind: fc.constant('press'), chord: fc.constantFrom(...CHORDS) }) },
    { weight: 2, arbitrary: fc.record({ kind: fc.constant('navigate'), route: fc.constantFrom(...routes) }) },
    { weight: 1, arbitrary: fc.record({ kind: fc.constant('viewport'), viewport: fc.constantFrom(...VIEWPORTS) }) },
  );
  return fc.sample(actionArb, { numRuns: steps, seed });
}

function startStaticCustomer(distDir) {
  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
    throw new Error('apps/customer/dist/index.html missing; run pnpm exec turbo run build --filter @intafaced/customer');
  }
  const headers = securityHeaders({});
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (reqUrl.pathname.startsWith('/api/') || reqUrl.pathname.startsWith('/ws')) {
      res.writeHead(503, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'fuzz.no_backend_stack' }));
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
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      resolve({
        url: `http://127.0.0.1:${server.address().port}`,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });
}

async function readPageSnapshot(page, uncaughtErrors) {
  const snap = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const t0 = performance.now();
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            const rafDeltaMs = performance.now() - t0;
            resolve({
              url: location.href,
              title: document.title,
              innerWidth: window.innerWidth,
              innerHeight: window.innerHeight,
              scrollWidth: document.documentElement.scrollWidth,
              bodyText: document.body?.innerText ?? '',
              brokenImages: [...document.querySelectorAll('img')]
                .filter((img) => {
                  const r = img.getBoundingClientRect();
                  return r.width > 0 && r.height > 0 && img.complete && img.naturalWidth === 0;
                })
                .map((img) => img.getAttribute('src') || img.alt || 'img'),
              rafDeltaMs,
            });
          });
        });
      }),
  );
  return { ...snap, uncaughtErrors: [...uncaughtErrors] };
}

async function applyAction(page, baseUrl, action) {
  switch (action.kind) {
    case 'navigate': {
      const dest = new URL(action.route, baseUrl).toString();
      await page.goto(dest, { waitUntil: 'domcontentloaded', timeout: 15000 });
      await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {});
      return `navigate ${action.route}`;
    }
    case 'viewport': {
      await page.setViewportSize(action.viewport);
      return `viewport ${action.viewport.width}x${action.viewport.height}`;
    }
    case 'press': {
      await page.keyboard.press(action.chord);
      return `press ${action.chord}`;
    }
    case 'type': {
      const target = await page.evaluate((idx) => {
        const els = [...document.querySelectorAll('input:not([type="hidden"]):not([disabled]), textarea:not([disabled])')].filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
        });
        if (!els.length) return null;
        const picked = els[idx % els.length];
        picked.focus();
        return picked.getAttribute('aria-label') || picked.getAttribute('placeholder') || picked.name || picked.tagName.toLowerCase();
      }, action.index);
      if (!target) return 'type (no visible input)';
      await page.keyboard.press('Control+a').catch(() => {});
      await page.keyboard.type(action.value, { delay: 0 });
      return `type ${JSON.stringify(action.value)} into ${target}`;
    }
    case 'click': {
      const clicked = await page.evaluate((idx) => {
        const els = [...document.querySelectorAll('button:not([disabled]), [role="tab"]:not([aria-disabled="true"]), a[href^="/"]')].filter(
          (el) => {
            const r = el.getBoundingClientRect();
            return (
              r.width > 4 && r.height > 4 && r.top >= 0 && r.bottom <= window.innerHeight && getComputedStyle(el).visibility !== 'hidden'
            );
          },
        );
        if (!els.length) return null;
        const picked = els[idx % els.length];
        const r = picked.getBoundingClientRect();
        return {
          x: r.left + r.width / 2,
          y: r.top + r.height / 2,
          label: (picked.getAttribute('aria-label') || picked.textContent || picked.tagName).replace(/\s+/g, ' ').trim().slice(0, 60),
        };
      }, action.index);
      if (!clicked) return 'click (no visible control)';
      await page.mouse.click(clicked.x, clicked.y);
      return `click "${clicked.label}"`;
    }
    default:
      return 'noop';
  }
}

async function runBombadilCli(targetUrl, outDir) {
  const specPath = path.join(outDir, 'desk.bombadil.ts');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(specPath, renderBombadilSpec(), 'utf8');
  const which = spawnSync('which', ['bombadil'], { encoding: 'utf8' });
  if (which.status !== 0) {
    return { available: false, specPath };
  }
  const run = spawnSync('bombadil', ['browser', 'test', targetUrl, '--spec', specPath], {
    encoding: 'utf8',
    stdio: 'inherit',
  });
  return { available: true, specPath, exitCode: run.status ?? 1 };
}

async function runBuiltinFuzzer(opts, baseUrl) {
  assertHeadlessBrowserAllowed();
  const req = createRequire(path.join(REPO_ROOT, 'package.json'));
  const { chromium } = req('@playwright/test');
  const browser = await chromium.launch({ headless: true });
  const startedAt = Date.now();
  const deadline = opts.durationSec > 0 ? startedAt + opts.durationSec * 1000 : 0;
  const violations = [];
  const uniqueViolations = new Map();
  const visitedUrls = new Set();
  const seedsRun = [];
  let totalSteps = 0;

  try {
    let runIndex = 0;
    do {
      const currentSeed = opts.seed + runIndex;
      seedsRun.push(currentSeed);
      runIndex += 1;
      const plan = generateActionPlan({ steps: opts.steps, seed: currentSeed, routes: opts.routes });
      const transcript = [];
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        deviceScaleFactor: 1,
        colorScheme: 'dark',
      });
      const page = await context.newPage();
      const uncaughtErrors = [];
      page.on('pageerror', (err) => {
        uncaughtErrors.push(`pageerror: ${err.message}`);
      });

      const startRoute = opts.routes[(runIndex - 1) % opts.routes.length] ?? '/trade/futures';
      await page.goto(new URL(startRoute, baseUrl).toString(), { waitUntil: 'domcontentloaded' });
      await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {});

      for (let i = 0; i < plan.length; i += 1) {
        if (deadline > 0 && Date.now() >= deadline && i > 0) break;
        const action = plan[i];
        let summary = '';
        try {
          summary = await applyAction(page, baseUrl, action);
        } catch (err) {
          summary = `${action.kind} skipped (${err.message.split('\n')[0]})`;
        }
        totalSteps += 1;
        const snap = await readPageSnapshot(page, uncaughtErrors);
        visitedUrls.add(new URL(snap.url).pathname);
        const found = evaluatePageInvariants(snap);
        transcript.push({
          step: i + 1,
          action: summary,
          url: new URL(snap.url).pathname,
          viewport: `${snap.innerWidth}x${snap.innerHeight}`,
        });

        if (found.length > 0) {
          const shotPath = path.join(opts.out, `violation-seed-${currentSeed}-step-${i + 1}.png`);
          await page.screenshot({ path: shotPath }).catch(() => {});
          const record = {
            seed: currentSeed,
            step: i + 1,
            url: snap.url,
            viewport: `${snap.innerWidth}x${snap.innerHeight}`,
            action: summary,
            screenshot: shotPath,
            invariants: found,
            minimalTrace: transcript.slice(Math.max(0, transcript.length - 5)),
          };
          record.dedupKey = violationDedupKey(record);
          violations.push(record);
          if (!uniqueViolations.has(record.dedupKey)) uniqueViolations.set(record.dedupKey, record);
          uncaughtErrors.length = 0;
        }
      }
      await context.close();
    } while (deadline > 0 && Date.now() < deadline);
  } finally {
    await browser.close();
  }

  return {
    engine: 'builtin-playwright-fastcheck',
    seed: opts.seed,
    seedsRun,
    stepsExecuted: totalSteps,
    durationMs: Date.now() - startedAt,
    visitedRoutes: [...visitedUrls].sort(),
    violationCount: violations.length,
    uniqueViolationCount: uniqueViolations.size,
    uniqueViolations: [...uniqueViolations.values()],
    violations,
    bombadilSpec: path.join(opts.out, 'desk.bombadil.ts'),
  };
}

async function main() {
  const opts = parseFuzzArgs(process.argv.slice(2));
  if (opts.help) {
    process.stdout.write(HELP);
    return;
  }
  fs.mkdirSync(opts.out, { recursive: true });
  fs.writeFileSync(path.join(opts.out, 'desk.bombadil.ts'), renderBombadilSpec(), 'utf8');

  let server = null;
  let baseUrl = opts.url;
  if (!baseUrl) {
    server = await startStaticCustomer(path.join(REPO_ROOT, 'apps', 'customer', 'dist'));
    baseUrl = server.url;
  }

  try {
    if (opts.engine === 'bombadil') {
      const res = await runBombadilCli(baseUrl, opts.out);
      if (!res.available) {
        process.stderr.write(
          `bombadil binary not found on PATH. Install @antithesishq/bombadil or rerun with --engine builtin. Generated spec: ${res.specPath}\n`,
        );
        process.exit(2);
      }
      process.exit(res.exitCode);
    }

    const report = await runBuiltinFuzzer(opts, baseUrl);
    const reportPath = path.join(opts.out, 'fuzz-report.json');
    fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

    if (opts.json) {
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    } else {
      process.stdout.write(
        `fuzz:desk (${report.engine}): seed=${report.seed} steps=${report.stepsExecuted} routes=${report.visitedRoutes.length} duration=${report.durationMs}ms violations=${report.violationCount}\n`,
      );
      process.stdout.write(`  visited: ${report.visitedRoutes.join(', ')}\n`);
      process.stdout.write(`  report: ${reportPath}\n`);
      for (const v of report.violations.slice(0, 10)) {
        process.stdout.write(
          `  VIOLATION step ${v.step} (${v.viewport} ${v.url}): ${v.invariants.map((x) => `${x.invariant}: ${x.detail}`).join('; ')}\n`,
        );
      }
    }
    process.exit(report.violationCount > 0 ? 1 : 0);
  } finally {
    if (server) await server.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  main().catch((err) => {
    process.stderr.write(`fuzz:desk error: ${err.message}\n`);
    process.exit(1);
  });
}
