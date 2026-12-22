import { connectDeskWallet, openDesk, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();
test.use({ actionTimeout: 15_000 });

const SHARED = new Set(['trade.desk.settings', 'ui.view']);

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

    await openList(page);
    await expect(settingsKey(page)).toHaveText([',']);
    await shortcuts(page).getByRole('button', { name: 'Change the key for Open Settings', exact: true }).click();
    await page.keyboard.press('b');
    await expect(shortcuts(page).getByRole('alert')).toHaveText('B is already “Buy at market”. Press it again to use it here instead.');
    await page.keyboard.press('o');
    await expect(shortcuts(page).getByRole('status').filter({ hasText: '“Open Settings” is now O.' })).toBeVisible();
    await expect(settingsKey(page)).toHaveText(['O']);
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

    await page.reload();
    await connectDeskWallet(page);
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
    await openList(page);
    await expect(settingsKey(page)).toHaveText(['O']);
    await closeList(page);
    await opensSettings(page, 'o');

    const other = await browser.newContext({ timezoneId: 'UTC', locale: 'en-US', colorScheme: 'dark', reducedMotion: 'reduce' });
    const elsewhere = await other.newPage();
    await openDesk(elsewhere, width, height, () => store(elsewhere));
    await openList(elsewhere);
    await expect(settingsKey(elsewhere)).toHaveText(['O']);
    await closeList(elsewhere);
    await opensSettings(elsewhere, 'o');
    await other.close();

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
    await expect(page.locator('.finder-dialog'), 'with the desk keys off, / alone opens no search').toHaveCount(0);
    await on.click();
    await expect(on).toHaveAttribute('aria-checked', 'true');
    await closeList(page);
    await opensSettings(page, 'o');

    await openList(page);
    await shortcuts(page).getByRole('button', { name: 'Change the key for New layout', exact: true }).click();
    await page.keyboard.press('Delete');
    await expect(shortcuts(page).getByTestId('perps-shortcuts-key-newLayout')).toHaveText('No key');
    await shortcuts(page).getByRole('button', { name: 'Restore the default keys', exact: true }).click();
    await expect(settingsKey(page)).toHaveText([',']);
    const alt = (await page.evaluate(() => /mac|iphone|ipad/i.test(navigator.platform))) ? 'Option' : 'Alt';
    await expect(shortcuts(page).getByTestId('perps-shortcuts-key-newLayout').locator('kbd')).toHaveText([alt, 'N']);
    await closeList(page);
    await opensSettings(page, ',');
  });
}
