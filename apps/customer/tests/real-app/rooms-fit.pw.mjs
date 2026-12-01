// World: none
import { test, expect } from './journey.mjs';
import { signIn, signUp, verify } from './desk.mjs';

// Rooms whose live data can draw them wider than a phone, or with text a person can't read, where the look gate's
// fixtures show neither. One test per room, signed in as a verified TEST person, so each room is measured as that person
// sees it on the running stack.
const PHONE = { width: 390, height: 844 };
const COMPUTER = { width: 1440, height: 900 };

/** A room drawn and done loading: its main landmark is visible, nothing in it says it is still busy, and its reads are in. */
async function open(page, path) {
  await page.goto(path);
  const main = page.getByRole('main');
  await expect(main).toBeVisible();
  await expect(main.locator('[aria-busy="true"]')).toHaveCount(0);
  await page.waitForLoadState('networkidle');
}

/** How many pixels the page runs past the screen's width; 0 when it fits. */
const overflowX = (page) => page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - innerWidth));

/** axe's colour-contrast findings, each as `selector: summary`. */
async function contrast(page) {
  const { default: AxeBuilder } = await import('@axe-core/playwright');
  const { violations } = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze();
  return violations.flatMap((v) => v.nodes.map((n) => `${n.target.join(' ')}: ${n.failureSummary?.split('\n').pop()?.trim()}`));
}

test.describe.configure({ mode: 'serial' });
let who;

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  who = await signUp(page, 'fit');
  await verify(page, who);
  await page.close();
});

for (const path of ['/uc/assets', '/bank/cards']) {
  test(`rooms fit: ${path} stays inside a phone's width`, async ({ page }) => {
    await page.setViewportSize(PHONE);
    await signIn(page, who);
    await open(page, path);
    expect(await overflowX(page), `${path} runs past a 390px screen`).toBe(0);
  });
}

for (const path of ['/bots', '/trade/bots', '/copy/lead/apply']) {
  for (const [name, size] of [
    ['phone', PHONE],
    ['computer', COMPUTER],
  ]) {
    test(`rooms fit: ${path} text keeps its contrast on a ${name}`, async ({ page }) => {
      await page.setViewportSize(size);
      await signIn(page, who);
      await open(page, path);
      expect(await contrast(page), `${path} text below WCAG AA contrast`).toEqual([]);
    });
  }
}
