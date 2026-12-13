import { connectDeskWallet, openDesk, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();
test.use({ actionTimeout: 15_000 });

const SHARED = new Set(['trade.desk.settings', 'trade.desk.layouts', 'ui.view']);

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
  const phone = width < 720;
  test(`desk at ${width}x${height}: two favourite intervals stay through a reload and in a second browser; Reset puts them back and keeps the drawing`, async ({
    page,
    browser,
  }) => {
    test.setTimeout(180_000);
    const store = accountStore();
    await openDesk(page, width, height, () => store(page));

    const chart = async (p) => {
      if (phone) await showPart(p, 'Chart');
      const one = p.getByTestId('perps-chart');
      await expect(one.getByTestId('pc-host').locator('canvas').first()).toBeAttached();
      return one;
    };
    const favourites = (one) => one.getByTestId('perps-chart-favourites').getByRole('button');
    const lines = (one) => one.getByTestId('perps-drawing-tools').locator('[data-drawing-id][data-kind="trend"]');
    const key = (one, name) => one.getByRole('button', { name, exact: true });
    const toggleDrawing = async (one, open) => {
      const tools = key(one, 'Drawing tools');
      if (((await tools.getAttribute('aria-expanded')) === 'true') !== open) await tools.click();
    };
    const drawn = async (one) => {
      await toggleDrawing(one, true);
      const count = await lines(one).count();
      await toggleDrawing(one, false);
      return count;
    };
    const reload = async (p) => {
      await p.reload();
      await connectDeskWallet(p);
      await p.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
    };

    let one = await chart(page);
    await expect(one.getByTestId('perps-chart-favourites')).toHaveCount(0);
    await one.getByTestId('perps-chart-favourites-edit').click();
    const edit = (id) => page.getByTestId(`perps-chart-favourite-edit-${id}`);
    await edit('5m').click();
    await expect(edit('5m')).toHaveAttribute('aria-checked', 'true');
    await edit('4h').click();
    await expect(edit('4h')).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('Escape');
    await expect(favourites(one)).toHaveText([/5m/i, /4h/i]);
    await one.getByTestId('perps-chart-favourite-4h').click();
    await expect(one.getByTestId('perps-chart-favourite-4h')).toHaveAttribute('aria-pressed', 'true');
    await expect(one.getByTestId('perps-chart-interval')).toHaveAccessibleName(/Interval: 4h\./);
    const foot = await one.getByTestId('perps-chart-foot').boundingBox();
    for (const favourite of await favourites(one).all()) {
      const box = await favourite.boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(foot.x);
      expect(box.x + box.width).toBeLessThanOrEqual(foot.x + foot.width + 0.5);
    }

    await toggleDrawing(one, true);
    const tools = one.getByTestId('perps-drawing-tools');
    await tools.getByRole('button', { name: 'Lines', exact: true }).click();
    await tools.getByRole('button', { name: 'Trend line', exact: true }).click();
    const box = await one.getByTestId('pc-host').boundingBox();
    await page.mouse.move(box.x + box.width * 0.35, box.y + box.height * 0.12);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.22, { steps: 6 });
    await page.mouse.up();
    await expect(lines(one)).toHaveCount(1);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await toggleDrawing(one, false);
    if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/favourite-intervals-${width}.png` });

    await reload(page);
    one = await chart(page);
    await expect(favourites(one)).toHaveText([/5m/i, /4h/i]);
    const other = await browser.newContext({ timezoneId: 'UTC', locale: 'en-US', colorScheme: 'dark', reducedMotion: 'reduce' });
    const elsewhere = await other.newPage();
    await openDesk(elsewhere, width, height, () => store(elsewhere));
    await expect(favourites(await chart(elsewhere))).toHaveText([/5m/i, /4h/i]);
    await other.close();

    const settingsKey = page.getByTestId('perps-settings-key');
    if (phone && !(await settingsKey.isVisible())) await page.getByTestId('perps-bar-more').click();
    await settingsKey.click();
    await page.getByTestId('perps-menu-settings').click();
    await page.getByTestId('perps-settings-tab-reset').click();
    const reset = page.getByTestId('perps-settings-reset');
    await expect(reset).toContainText('favourite intervals');
    await expect(reset).toContainText('Kept: your layouts');
    await expect(reset).toContainText('your drawings on every chart');
    await page.getByTestId('perps-settings-reset-confirm').click();
    await expect(reset).toHaveCount(0);
    await expect(page.getByTestId('perps-settings-reset-problem')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('perps-settings')).toHaveCount(0);
    const more = page.getByTestId('perps-bar-more');
    if (phone && (await more.getAttribute('aria-expanded')) === 'true') await more.click();
    one = await chart(page);
    await expect(one.getByTestId('perps-chart-favourites')).toHaveCount(0);
    expect(await drawn(one)).toBe(1);

    await reload(page);
    one = await chart(page);
    await expect(one.getByTestId('perps-chart-favourites')).toHaveCount(0);
    await expect.poll(() => drawn(one)).toBe(1);
  });
}
