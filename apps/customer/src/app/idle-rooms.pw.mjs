import { expect, test } from '@playwright/test';
import { DEMO_NOW } from '../../tests/demo-world/index.mjs';
import { prepareDemoPage } from '../../tests/demo-world/page.mjs';

const REFUSAL = { code: 'idle_rooms.unanswered', message: 'The demo world has no answer for this call.' };
const ROOMS = ['/trade/futures', '/trade/positions', '/trade/spot/PURR-USDC', '/trade/markets', '/home', '/money'];
const SETTLE_MS = 30000;
const STILL_EVERY_MS = 300;
const STILL_CHECKS = 3;
const STILL_WITHIN_MS = 45000;
const AFTER_STILL_MS = 10000;
const IDLE_MS = 10000;
const STEP_MS = 500;
const IDLE_COMMITS_MAX = 20;

for (const path of ROOMS) {
  // Catches: a room that re-renders while nothing changes, such as an unchanged poll answer published as new, so the whole
  // desk re-renders on every poll. Today's rooms make 2 to 14 commits in the window, one per poll whose answer changed;
  // that bug makes 57, or never settles. Types, lint and unit tests see no render count in the built app.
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
    await page.clock.install({ time: new Date(DEMO_NOW) });
    await page.setViewportSize({ width: 1440, height: 900 });
    await prepareDemoPage(page, { signedIn: true, refusal: REFUSAL });
    await page.goto(path);
    const commits = () => page.evaluate(() => window.__idleCommits);
    const run = async (ms) => {
      for (let at = 0; at < ms; at += STEP_MS) {
        await page.clock.runFor(STEP_MS);
        await page.waitForLoadState('networkidle').catch(() => {});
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
    for (const ms of [SETTLE_MS, AFTER_STILL_MS]) {
      await run(ms);
      await still();
    }
    const before = await commits();
    expect(before, 'React reports its commits to the page').toBeGreaterThan(0);
    await run(IDLE_MS);
    await still();
    const idle = (await commits()) - before;
    expect(idle, `${path}: React commits in ${IDLE_MS / 1000} s with nothing changing`).toBeLessThanOrEqual(IDLE_COMMITS_MAX);
  });
}
