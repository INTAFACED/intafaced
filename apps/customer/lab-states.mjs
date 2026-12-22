// node lab-states.mjs <port> <outDir>   pictures of a room on its way and a room that could not open (lab only, never committed)
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { layWorld } from './lab-world.mjs';
import { prepareDemoPage, startDemoNode } from './tests/demo-world/page.mjs';
const [port, out] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const b = await chromium.launch({ executablePath: process.env.LAB_CHROMIUM });
const node = await startDemoNode();
const CASES = [
  ['loading-login', '/login', false, /PublicRoutes-[^/]*\.js/, 'hold', 1440],
  ['loading-notfound', '/nowhere-here', true, /NotFound-[^/]*\.js/, 'hold', 1440],
  ['loading-activity', '/money/activity', true, /assets\/(index|Activity)[^/]*\.js/, 'hold', 1440],
  ['failed-notfound', '/nowhere-here', true, /NotFound-[^/]*\.js/, 'abort', 1440],
  ['failed-login', '/login', false, /PublicRoutes-[^/]*\.js/, 'abort', 1440],
  ['failed-notfound-1024', '/nowhere-here', true, /NotFound-[^/]*\.js/, 'abort', 1024],
  ['markets-down-login', '/login', false, /venue\/market-states/, 'abort-quiet', 1440],
  ['markets-reading-login', '/login', false, /venue\/(market-states|tickers)/, 'hold', 1440],
];
for (const [name, path, signedIn, pattern, mode, width] of CASES) {
  const ctx = await b.newContext({
    baseURL: `http://127.0.0.1:${port}`,
    viewport: { width, height: width === 1024 ? 768 : 900 },
    colorScheme: 'dark',
    reducedMotion: 'reduce',
    timezoneId: 'UTC',
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 160)));
  try {
    await prepareDemoPage(page, { signedIn, node: node.url, refusal: { code: 'lab.unanswered', message: 'none' } });
    await layWorld(page, { signedIn, world: 'busy' });
    const seen = [];
    await page.route(pattern, async (route) => {
      seen.push(route.request().url().split('/').pop());
      if (mode.startsWith('abort')) return route.abort();
      await new Promise((r) => setTimeout(r, 30_000));
      return route.continue().catch(() => undefined);
    });
    await page.goto(path);
    if (mode === 'abort')
      await page
        .getByText('This room could not open')
        .first()
        .waitFor({ timeout: 15_000 })
        .catch(() => errors.push('no failure shown'));
    else await page.waitForTimeout(3500);
    await page.screenshot({ path: `${out}/${name}.png` });
    console.log(name, 'chunks:', seen.slice(0, 3).join(' '), errors.join(' | '));
  } catch (e) {
    console.log(name, 'FAILED', String(e).slice(0, 200));
  }
  await ctx.close();
}
await node.close();
await b.close();
