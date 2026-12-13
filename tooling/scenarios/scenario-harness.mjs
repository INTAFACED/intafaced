import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { securityHeaders } from '../../apps/customer/deployment/render-security-headers.mjs';
import { assertHeadlessBrowserAllowed } from '../uiproof/playwright-browsers.mjs';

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

export class ScenarioAssertionError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ScenarioAssertionError';
    this.code = 'ASSERTION_FAILED';
  }
}

export function defineScenario(spec) {
  if (!spec || typeof spec.title !== 'string' || typeof spec.run !== 'function') {
    throw new Error('defineScenario requires { title: string, run: async (ctx) => void }');
  }
  return {
    __isScenario: true,
    title: spec.title,
    viewport: spec.viewport ?? { width: 1440, height: 900 },
    run: spec.run,
  };
}

function slugify(label) {
  return (
    String(label)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'capture'
  );
}

function startRealAppServer(distDir) {
  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
    throw new Error(`Real customer bundle missing at ${path.join(distDir, 'index.html')}`);
  }
  const headers = securityHeaders({});
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (reqUrl.pathname.startsWith('/api/') || reqUrl.pathname.startsWith('/ws')) {
      res.writeHead(503, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'scenarios.no_backend_stack' }));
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
      const addr = server.address();
      resolve({
        url: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });
}

export async function executeScenario({ scenario, appDir, resultsDir, repoRoot }) {
  fs.mkdirSync(resultsDir, { recursive: true });
  const distDir = path.join(appDir, 'apps', 'customer', 'dist');
  let server = null;
  let browser = null;
  const steps = [];
  const captures = [];
  let captureSeq = 0;

  try {
    server = await startRealAppServer(distDir);
  } catch (err) {
    return {
      status: 'error',
      stopped: 'app',
      title: scenario.title,
      message: `APP_BOOT_FAILED: ${err.message}`,
      steps,
      captures,
    };
  }

  try {
    assertHeadlessBrowserAllowed();
    const req = createRequire(path.join(repoRoot, 'package.json'));
    const { chromium } = req('@playwright/test');
    browser = await chromium.launch({ headless: true });
    const viewport = scenario.viewport ?? { width: 1440, height: 900 };
    const context = await browser.newContext({
      viewport,
      deviceScaleFactor: 1,
      colorScheme: 'dark',
      isMobile: viewport.width < 600,
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);

    const ctx = {
      baseUrl: server.url,
      page,
      async goto(routePath) {
        const dest = new URL(routePath, server.url).toString();
        steps.push({ step: `goto ${routePath}`, status: 'running' });
        await page.goto(dest, { waitUntil: 'domcontentloaded' });
        await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
        steps[steps.length - 1].status = 'passed';
      },
      async screenshot(label) {
        captureSeq += 1;
        const fileName = `${String(captureSeq).padStart(2, '0')}-${slugify(label)}.png`;
        const fullPath = path.join(resultsDir, fileName);
        await page.screenshot({ path: fullPath });
        captures.push(fullPath);
        steps.push({ step: `screenshot ${label}`, status: 'passed' });
        return fullPath;
      },
      assert(condition, message) {
        steps.push({ step: `assert ${message}`, status: condition ? 'passed' : 'failed' });
        if (!condition) {
          throw new ScenarioAssertionError(message);
        }
      },
      async step(label, fn) {
        const entry = { step: label, status: 'running' };
        steps.push(entry);
        try {
          const val = await fn();
          entry.status = 'passed';
          return val;
        } catch (err) {
          entry.status = 'failed';
          throw err;
        }
      },
    };

    try {
      await scenario.run(ctx);
      return {
        status: 'passed',
        title: scenario.title,
        steps,
        captures,
      };
    } catch (err) {
      if (err instanceof ScenarioAssertionError || err?.code === 'ASSERTION_FAILED') {
        return {
          status: 'failed',
          title: scenario.title,
          message: `ASSERTION_FAILED: ${err.message}`,
          steps,
          captures,
        };
      }
      return {
        status: 'error',
        stopped: 'scenario',
        title: scenario.title,
        message: `SCENARIO_ERROR: ${err?.message ?? String(err)}`,
        steps,
        captures,
      };
    } finally {
      await context.close().catch(() => {});
    }
  } catch (err) {
    return {
      status: 'error',
      stopped: 'app',
      title: scenario.title,
      message: `BROWSER_BOOT_FAILED: ${err?.message ?? String(err)}`,
      steps,
      captures,
    };
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (server) await server.close().catch(() => {});
  }
}
