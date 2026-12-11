import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

const settle = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

const FLOATING_ROLES = ['dialog', 'menu', 'listbox', 'tree', 'grid'];
const floating = (el, roles) =>
  roles.includes(el.getAttribute('role') ?? '') ||
  el.hasAttribute('popover') ||
  ['fixed', 'absolute'].includes(getComputedStyle(el).position);

const seen = { lists: [], popovers: [] };

async function tabListsMove(page, scope, where, skip = []) {
  const broken = [];
  for (const list of await scope.locator('[role="tablist"]:visible').elementHandles()) {
    if (await list.evaluate((el, s) => s.includes(el), skip)) continue;
    const tabs = await list.$$('[role="tab"]');
    if (tabs.length < 2) continue;
    const name = (await list.getAttribute('aria-label')) ?? 'a tab list';
    seen.lists.push(name);
    const from = (await list.$('[role="tab"][aria-selected="true"]')) ?? tabs[0];
    await from.focus();
    const before = await from.evaluate((el) => el.textContent);
    await page.keyboard.press('ArrowRight');
    await settle(page);
    const moved = await list.evaluate(
      (el, was) =>
        el.contains(document.activeElement) &&
        document.activeElement?.getAttribute('role') === 'tab' &&
        document.activeElement.textContent !== was,
      before,
    );
    if (!moved) broken.push(`${where}: "${name}" takes no arrow key`);
    else await page.keyboard.press('ArrowLeft');
  }
  return broken;
}

// Catches: a desk popover that stays open on Escape or drops focus when it closes, and a tab list with no arrow keys.
// Each menu is built by hand, so a new one repeats the mistake, and types and lint can't see where focus goes.
test('desk at 1440x900: every tab list moves with the arrow keys, and every menu key opens with Enter, closes with Escape and gets focus back (project-state#4687)', async ({
  page,
}) => {
  test.setTimeout(240_000);
  // The Alerts hub's code arrives late and then takes a second to run, as on a loaded runner: the settle poll below
  // sees it held for three samples first, then sees the code arrived with nothing drawn from it yet.
  let release = null;
  let heldFor = 0;
  await page.route(/\/DeskAlertsHub-[^/]*\.js$/, async (route) => {
    const code = await (await route.fetch()).text();
    await new Promise((go) => (release = go));
    await route.fulfill({ contentType: 'text/javascript', body: `await new Promise((go) => setTimeout(go, 1000));\n${code}` });
  });
  // A popover drawn from a lazy part is settled only once its code has arrived, something new is drawn from it, and nothing
  // in it still says Loading: code that has arrived may not be drawn yet.
  const loading = new Set();
  let asked = 0;
  page.on('request', (r) => r.resourceType() === 'script' && loading.add(r) && ++asked);
  const drawnParts = () => page.locator('[role="tablist"]:visible, [role="dialog"]:visible, [role="menu"]:visible').count();
  for (const done of ['requestfinished', 'requestfailed']) page.on(done, (r) => loading.delete(r));
  await openDesk(page, 1440, 900);
  const desk = page.locator('main');
  const broken = await tabListsMove(page, desk, 'the desk');
  const shown = await page.locator('[role="tablist"]:visible').elementHandles();
  const keys = await desk.locator('button[aria-expanded="false"]:visible:not([disabled]):not([aria-disabled="true"])').elementHandles();
  for (const key of keys) {
    if (!(await key.isVisible())) continue;
    const name = (await key.getAttribute('aria-label')) ?? (await key.innerText()).trim();
    await key.focus();
    const drawnBefore = await drawnParts();
    const askedBefore = asked;
    await page.keyboard.press('Enter');
    await settle(page);
    if ((await key.getAttribute('aria-expanded')) !== 'true') {
      broken.push(`"${name}" does not open with Enter`);
      continue;
    }
    const controls = await key.getAttribute('aria-controls');
    const target = controls ? page.locator(`[id="${controls}"]`) : null;
    const floats = !target || ((await target.count()) > 0 && (await target.first().evaluate(floating, FLOATING_ROLES)));
    if (!floats) {
      await key.press('Enter');
      await settle(page);
      continue;
    }
    let last = -1;
    await expect
      .poll(
        async () => {
          if (release && ++heldFor === 3) release();
          const now = await drawnParts();
          const drawn = asked === askedBefore || now !== drawnBefore;
          const still = drawn && now === last && loading.size === 0 && (await page.locator('[aria-busy="true"]:visible').count()) === 0;
          last = now;
          return still;
        },
        { intervals: [150, 150, 150, 150] },
      )
      .toBe(true);
    seen.popovers.push(name);
    broken.push(...(await tabListsMove(page, page.locator('body'), `"${name}"`, shown)));
    await page.keyboard.press('Escape');
    await settle(page);
    if (!(await key.evaluate((el) => el.isConnected))) continue;
    if ((await key.getAttribute('aria-expanded')) === 'true') {
      broken.push(`"${name}" stays open on Escape`);
      await key.click();
      await settle(page);
      continue;
    }
    if (!(await key.evaluate((el) => el === document.activeElement)))
      broken.push(
        `"${name}" closes on Escape but leaves focus on ${await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName)}`,
      );
  }
  console.log(JSON.stringify(seen));
  expect(seen.popovers.length, 'menu keys that open a popover').toBeGreaterThan(5);
  expect(seen.lists.length, 'tab lists').toBeGreaterThan(0);
  expect(broken, JSON.stringify(seen)).toEqual([]);
});
