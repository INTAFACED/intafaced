import { expect, test } from '@playwright/test';
import { DEMO_NOW } from '../../tests/demo-world/index.mjs';
import { connectDemoWallet, prepareDemoPage, startDemoNode } from '../../tests/demo-world/page.mjs';

const REFUSAL = { code: 'idle_rooms.unanswered', message: 'The demo world has no answer for this call.' };
const ROOMS = {
  '/trade/futures': '[data-testid="perps-account-equity"]',
  '/trade/positions': '[data-metric="equity"]',
  '/trade/spot/PURR-USDC': '[data-testid="perps-ticket"]',
  '/trade/screener': 'tbody tr',
  '/home': '[data-testid="home-standing"] [data-slot="hero-number"]',
  '/money': '[data-testid="source-venue"]',
};
const SETTLE_MS = 30000;
const STILL_EVERY_MS = 300;
const STILL_CHECKS = 3;
const STILL_WITHIN_MS = 20000;
const OPEN_MS = 10000;
const IDLE_MS = 10000;
const STEP_MS = 500;
const IDLE_COMMITS_MAX = 14;

let node;
test.beforeAll(async () => {
  node = await startDemoNode();
});
test.afterAll(async () => node?.close());

for (const [path, shows] of Object.entries(ROOMS)) {
  // Catches: a room that re-renders while nothing changes, such as an unchanged poll answer published as new, so the whole
  // desk re-renders on every poll. Today's rooms make 4 to 10 commits in the window, one per poll whose answer changed;
  // that bug makes 17 to 153. Types, lint and unit tests see no render count in the built app.
  test(`${path} stays still while nothing changes`, async ({ page }) => {
    test.setTimeout(120000);
    await page.addInitScript(() => {
      const seen = { commits: 0 };
      Object.defineProperty(window, '__idleCommits', { get: () => seen.commits });
      window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
        supportsFiber: true,
        renderers: new Map(),
        inject: () => 1,
        checkDCE: () => {},
        onCommitFiberRoot: () => {
          seen.commits += 1;
        },
        onCommitFiberUnmount: () => {},
        onPostCommitFiberRoot: () => {},
      };
    });
    const asking = new Set();
    page.on('request', (r) => asking.add(r));
    page.on('requestfinished', (r) => asking.delete(r));
    page.on('requestfailed', (r) => asking.delete(r));
    await page.clock.install({ time: DEMO_NOW });
    await page.clock.pauseAt(DEMO_NOW + 1000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await prepareDemoPage(page, { signedIn: true, node: node.url, refusal: REFUSAL });
    await page.goto(path);
    const ticks = () => page.evaluate(() => performance.now());
    const commits = () => page.evaluate(() => window.__idleCommits);
    const run = async (ms) => {
      for (let at = 0; at < ms; at += STEP_MS) {
        await page.clock.runFor(STEP_MS);
        await expect.poll(() => asking.size, { message: `${path}: every request answered`, intervals: [20] }).toBe(0);
      }
    };
    const still = async () => {
      let was = -1;
      let quiet = 0;
      await expect
        .poll(
          async () => {
            const now = await commits();
            quiet = now === was ? quiet + 1 : 0;
            was = now;
            return quiet;
          },
          { message: `${path}: React still committing with the clock stopped`, intervals: [STILL_EVERY_MS], timeout: STILL_WITHIN_MS },
        )
        .toBeGreaterThanOrEqual(STILL_CHECKS);
    };
    await run(OPEN_MS);
    await still();
    await connectDemoWallet(page, { signedIn: true });
    await run(SETTLE_MS);
    await still();
    if (path === '/money') {
      const breakdown = page.getByTestId('standing-worked-out');
      if ((await breakdown.getAttribute('open')) === null) await breakdown.locator(':scope > summary').click();
      await expect(breakdown).toHaveAttribute('open', '');
      await still();
    }
    await expect(page.locator(shows).filter({ visible: true }).first(), `${path} shows its own figures`).toBeVisible();
    const from = await ticks();
    const before = await commits();
    expect(before, 'React reports its commits to the page').toBeGreaterThan(0);
    await run(IDLE_MS);
    await still();
    const idle = (await commits()) - before;
    expect((await ticks()) - from, 'the page clock moved only when told to').toBe(IDLE_MS);
    expect(idle, `${path}: React commits in ${IDLE_MS / 1000} s with nothing changing`).toBeLessThanOrEqual(IDLE_COMMITS_MAX);
  });
}
