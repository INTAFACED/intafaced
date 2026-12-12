import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { clickNewAgent, UNBUILT } from './agents.mjs';
import { BROWSER_HOOK_TIMEOUT, BROWSER_TEST_TIMEOUT, launchTestBrowser } from './test-browser.mjs';

// "New agent" on /agents after a page load whose sign-in check got no answer, on planted pages in a real Chromium, as
// J-agents-11's start met it on main in run 47204360915: the room showed "We could not check your sign-in" with Retry,
// and the app asks again by itself 5 s later (session-restore.ts BACKOFF_FIRST_MS), so the room and its key come after
// the 5 s an unbuilt part is given. Playwright's own Chromium, or the machine's Chrome; with neither it says so and skips.
let browser = null;
let why = '';
beforeAll(async () => {
  ({ browser, why } = await launchTestBrowser());
}, BROWSER_HOOK_TIMEOUT);
afterAll(() => browser?.close());

const UNCHECKED = `<h3>We could not check your sign-in</h3><p>The account service did not answer. Your sign-in is not lost; try again.</p><button>Retry</button>`;
const ROOM = `<h1>Agents</h1><button onclick="location.hash = 'new-agent'">New agent</button>`;

/** A page whose main holds `first`, then the room after `afterMs` (the app's own ask again), or never. */
async function pageOf(first, afterMs) {
  const page = await browser.newPage();
  const swap =
    afterMs === undefined
      ? ''
      : `<script>setTimeout(() => { document.querySelector('main').innerHTML = ${JSON.stringify(ROOM)}; }, ${afterMs});</script>`;
  await page.setContent(`<!doctype html><html lang="en"><body><main>${first}</main>${swap}</body></html>`);
  return page;
}

describe('"New agent" after an unanswered sign-in check', { timeout: BROWSER_TEST_TIMEOUT }, () => {
  it('clicks the key once the app has checked the sign-in by itself, past the 5 s an unbuilt part is given', async (t) => {
    if (!browser) return t.skip(`no Chromium to drive: ${why}`);
    const [before, after] = await Promise.all([pageOf(UNCHECKED, 6_500), pageOf(UNCHECKED, 6_500)]);
    // The fault, as the helper stood before: the key alone within UNBUILT, while the app is still asking again.
    const old = before.getByRole('main').getByRole('button', { name: 'New agent', exact: true }).click(UNBUILT);
    await Promise.all([expect(old).rejects.toThrow(/Timeout 5000ms exceeded/), clickNewAgent(after)]);
    expect(new URL(after.url()).hash).toBe('#new-agent');
    await Promise.all([before.close(), after.close()]);
  });

  it('clicks at once when the room is drawn', async (t) => {
    if (!browser) return t.skip(`no Chromium to drive: ${why}`);
    const page = await pageOf(ROOM);
    await clickNewAgent(page);
    expect(new URL(page.url()).hash).toBe('#new-agent');
    await page.close();
  });

  it('still fails fast on a drawn room with no "New agent" key (an unbuilt part)', async (t) => {
    if (!browser) return t.skip(`no Chromium to drive: ${why}`);
    const page = await pageOf(`<h1>Agents</h1><a href="#other">Other</a>`);
    const started = Date.now();
    await expect(clickNewAgent(page)).rejects.toThrow();
    // The room is drawn but holds no key: the wait is the room's (expect's), never SIGN_IN_RECOVERY's minute.
    expect(Date.now() - started).toBeLessThan(25_000);
    await page.close();
  });
});
