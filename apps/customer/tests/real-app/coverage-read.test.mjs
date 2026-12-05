import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ranWhileStuck, takeCoverage } from './coverage-read.mjs';
import { BROWSER_HOOK_TIMEOUT, BROWSER_TEST_TIMEOUT, launchTestBrowser } from './test-browser.mjs';

// The coverage read (journey.mjs readCoverage) on planted pages in a real Chromium: a page whose script never yields gets
// no answer, and the read gives up within its bound instead of holding the shard to its time limit; a live page still
// answers with its scripts. It needs a Chromium: Playwright's own, or the machine's Chrome; with neither it says
// so and skips.
let browser = null;
let why = '';
beforeAll(async () => {
  ({ browser, why } = await launchTestBrowser());
}, BROWSER_HOOK_TIMEOUT);
afterAll(() => browser?.close());

async function coveredPage() {
  const context = await browser.newContext();
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.startPreciseCoverage', { callCount: true, detailed: false });
  await page.setContent('<!doctype html><html lang="en"><body><script>function planted() { return 1; } planted();</script></body></html>');
  return { page, cdp, close: () => context.close() };
}

describe('the coverage read', { timeout: BROWSER_TEST_TIMEOUT }, () => {
  it('a frozen page: the read gives up within its bound, and the page still closes', async (ctx) => {
    if (!browser) return ctx.skip(why);
    const { page, cdp, close } = await coveredPage();
    // The page says it is about to spin, then never yields: the read starts only once it has.
    const spinning = page.waitForEvent('console', (msg) => msg.text() === 'spinning');
    void page
      .evaluate(() => {
        console.log('spinning');
        for (;;);
      })
      .catch(() => {});
    await spinning;
    const started = Date.now();
    const error = await takeCoverage(cdp, { within: 2_000 }).then(
      () => null,
      (e) => e,
    );
    expect(error?.stuck).toBe(true);
    expect(Date.now() - started).toBeLessThan(5_000);
    await close();
  });

  it('a frozen page: the function its script loops in is named, with its calls', async (ctx) => {
    if (!browser) return ctx.skip(why);
    const { page, cdp, close } = await coveredPage();
    const spinning = page.waitForEvent('console', (msg) => msg.text() === 'spinning');
    await page.addScriptTag({
      content:
        'function looped() { return Math.random(); } function spin() { console.log("spinning"); for (;;) looped(); }\n//# sourceURL=http://app.test/looping.js',
    });
    void page.evaluate(() => window.spin()).catch(() => {});
    await spinning;
    const error = await takeCoverage(cdp, { within: 1_000 }).then(
      () => null,
      (e) => e,
    );
    expect(error?.stuck).toBe(true);
    const ran = await ranWhileStuck(cdp, error.asked, { where: (url) => new URL(url).pathname });
    expect(ran).toMatch(/called most: looped \d{4,}x \(\/looping\.js\)/);
    await close();
  });

  it('a live page: the read answers with its scripts', async (ctx) => {
    if (!browser) return ctx.skip(why);
    const { cdp, close } = await coveredPage();
    const result = await takeCoverage(cdp, { within: 10_000 });
    expect(result.some((script) => script.functions.some((f) => f.functionName === 'planted'))).toBe(true);
    await close();
  });
});
