import { connectDeskWallet, openDesk, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();
test.use({ actionTimeout: 15_000 });

// Issue 12966: a trader changes a desk key in the keyboard shortcuts, and it is kept with the account: after a reload and
// in a second browser signed in as the same person. A key another action holds is refused with that action's name, and
// nothing is swapped. With the desk's keys switched off, only Ctrl or ⌘ with / (the way back to the list) works. The
// account's records (the desk settings and the view) are answered from one store in memory both browsers share.

const SHARED = new Set(['trade.desk.settings', 'ui.view']);

/** The account's records in one store both browsers read and write. */
function accountStore() {
  const records = new Map();
  return async (page) => {
    await page.route(/\/api\/identity\/trpc\/preferences\.(get|set)(\?|$)/, (route) => {
      const url = new URL(route.request().url());
      const read = url.pathname.endsWith('/preferences.get');
      const body = read ? JSON.parse(url.searchParams.get('input') ?? '{}') : JSON.parse(route.request().postData() ?? '{}');
      const namespace = body.namespace;
      if (!SHARED.has(namespace)) return route.fallback();
      const held = records.get(namespace) ?? { version: 0, value: null };
      if (read)
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ result: { data: { namespace, ...held } } }),
        });
      const next = { version: held.version + 1, value: body.value ?? null };
      records.set(namespace, next);
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ result: { data: { namespace, ...next, outcome: 'stored' } } }),
      });
    });
  };
}

for (const [width, height] of [
  [1440, 900],
  [390, 844],
]) {
  test(`desk at ${width}x${height}: a changed key works, is kept after a reload and in a second browser; a held key is refused by name; switched off, only Ctrl / works`, async ({
    page,
    browser,
  }) => {
    test.setTimeout(180_000);
    const store = accountStore();
    await openDesk(page, width, height, () => store(page));

    const shortcuts = (p) => p.getByRole('dialog', { name: 'Keyboard shortcuts' });
    const settings = (p) => p.getByRole('dialog', { name: 'Settings' });
    const openList = async (p) => {
      await p.keyboard.press('Control+/');
      await expect(shortcuts(p)).toBeVisible();
    };
    const closeList = async (p) => {
      await shortcuts(p).getByRole('button', { name: 'Close keyboard shortcuts', exact: true }).click();
      await expect(shortcuts(p)).toHaveCount(0);
    };
    const settingsKey = (p) => shortcuts(p).getByTestId('perps-shortcuts-key-settings').locator('kbd');
    /** A press that must do nothing: Ctrl / is pressed after it, so once the list is open the first press was handled too. */
    const pressesNothing = async (p, press) => {
      await p.keyboard.press(press);
      await openList(p);
      await expect(settings(p), `${press} opens no Settings`).toHaveCount(0);
      await closeList(p);
    };
    const opensSettings = async (p, press) => {
      await p.keyboard.press(press);
      await expect(settings(p), `${press} opens Settings`).toBeVisible();
      await p.keyboard.press('Escape');
      await expect(settings(p)).toHaveCount(0);
    };

    // Open Settings, the comma today, is changed to O. B, which Buy at market holds, is refused with that action's name.
    await openList(page);
    await expect(settingsKey(page)).toHaveText([',']);
    await shortcuts(page).getByRole('button', { name: 'Change the key for Open Settings', exact: true }).click();
    await page.keyboard.press('b');
    await expect(shortcuts(page).getByRole('alert')).toHaveText('That key is Buy at market’s. Clear it there first.');
    await page.keyboard.press('o');
    await expect(shortcuts(page).getByRole('status').filter({ hasText: 'Open Settings is now O.' })).toBeVisible();
    await expect(settingsKey(page)).toHaveText(['O']);
    // Nothing was swapped: Buy at market keeps B.
    await shortcuts(page).getByRole('tab', { name: 'Trading', exact: true }).click();
    await expect(shortcuts(page).getByTestId('perps-shortcuts-key-buyMarket').locator('kbd')).toHaveText(['B']);
    await closeList(page);
    await pressesNothing(page, ',');
    await opensSettings(page, 'o');
    if (process.env.PERPS_FIT_SHOTS) {
      await openList(page);
      await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/desk-keys-${width}.png` });
      await closeList(page);
    }

    // A reload: O is still the Settings key.
    await page.reload();
    await connectDeskWallet(page);
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
    await openList(page);
    await expect(settingsKey(page)).toHaveText(['O']);
    await closeList(page);
    await opensSettings(page, 'o');

    // A second browser, signed in as the same person: O there too.
    const other = await browser.newContext({ timezoneId: 'UTC', locale: 'en-US', colorScheme: 'dark', reducedMotion: 'reduce' });
    const elsewhere = await other.newPage();
    await openDesk(elsewhere, width, height, () => store(elsewhere));
    await openList(elsewhere);
    await expect(settingsKey(elsewhere)).toHaveText(['O']);
    await closeList(elsewhere);
    await opensSettings(elsewhere, 'o');
    await other.close();

    // Switched off: the Settings key, the layout keys and the search key do nothing; Ctrl / still opens the list.
    await openList(page);
    const on = shortcuts(page).getByRole('switch', { name: 'Desk keys' });
    await on.click();
    await expect(on).toHaveAttribute('aria-checked', 'false');
    await closeList(page);
    const layouts = page.getByTestId('perps-layouts');
    const showing = await layouts.locator('[aria-current="true"]').textContent();
    await pressesNothing(page, 'o');
    await pressesNothing(page, 'Alt+ArrowRight');
    await pressesNothing(page, 'Alt+2');
    await expect(layouts.locator('[aria-current="true"]')).toHaveText(showing ?? '');
    if (width < 600) await showPart(page, 'Chart');
    await page.keyboard.press('/');
    await expect(page.locator('input.chart-symbol:focus, .pd-panel-search input:focus')).toHaveCount(0);
    await openList(page);
    await on.click();
    await expect(on).toHaveAttribute('aria-checked', 'true');
    await closeList(page);
    await opensSettings(page, 'o');

    // Delete while a key waits takes the action's key away; Restore puts every key back, the comma for Settings too.
    await openList(page);
    await shortcuts(page).getByRole('button', { name: 'Change the key for New layout', exact: true }).click();
    await page.keyboard.press('Delete');
    await expect(shortcuts(page).getByTestId('perps-shortcuts-key-newLayout')).toHaveText('No key');
    await shortcuts(page).getByRole('button', { name: 'Restore the default keys', exact: true }).click();
    await expect(settingsKey(page)).toHaveText([',']);
    // The layout key's modifier is named as this browser's own keyboard names it: Option on a Mac, Alt elsewhere.
    const alt = (await page.evaluate(() => /mac|iphone|ipad/i.test(navigator.platform))) ? 'Option' : 'Alt';
    await expect(shortcuts(page).getByTestId('perps-shortcuts-key-newLayout').locator('kbd')).toHaveText([alt, 'N']);
    await closeList(page);
    await opensSettings(page, ',');
  });
}
