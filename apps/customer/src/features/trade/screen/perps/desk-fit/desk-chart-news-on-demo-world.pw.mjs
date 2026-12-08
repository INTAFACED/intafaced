import { expect, test } from '@playwright/test';
import { boxOf, openDesk, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();
test.use({ actionTimeout: 15_000 });

// Issue 13043 (J-charts-desk-13 #4 moving onto the desk): "Opens a symbol's news widget on the chart → The widget with the
// same notice". The Charts room has a News key for its market; the desk chart had none. From the chart's menu a person
// opens the market's news: no news vendor is connected (feed.news), so it shows the News room's notice with its code and
// an honest empty list for that market, never a sample, and links to the News room. Hide news closes it. At a phone and
// at a laptop, on the Chart focus address (`?open=chart`) the Charts room's address is to forward to.

const NOTICE = 'News needs a news data feed. It is switched off in this build.';

for (const [width, height] of [
  [390, 844],
  [1440, 900],
]) {
  const phone = width < 600;
  test(`desk at ${width}x${height}: the chart's menu opens the market's news with the feed.news notice, and Hide news closes it`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await openDesk(page, width, height);
    await page.goto('/trade/futures?symbol=BTC-PERP&open=chart');
    if (phone) await showPart(page, 'Chart');
    const chart = page.getByTestId('perps-chart');
    const news = chart.getByRole('region', { name: 'News for BTC-PERP', exact: true });
    const menuItem = async (name) => {
      await chart.getByRole('button', { name: 'Panel menu' }).click();
      const item = page.getByTestId('perps-chart-news');
      await expect(item).toHaveText(name);
      await item.click();
    };

    // Closed until the person opens it.
    await expect(news).toHaveCount(0);
    await menuItem('News');
    await expect(news).toBeVisible();
    await expect(news.getByRole('heading', { name: 'News for BTC-PERP' })).toBeVisible();
    // The same notice as the News room, with its code.
    const notice = news.getByRole('status');
    await expect(notice).toContainText(NOTICE);
    await expect(notice.locator('code')).toHaveText('feed.news');
    await expect(news).toContainText('The store holds no items for BTC-PERP, so there is nothing to list.');
    // Drawn whole inside the chart panel and the window.
    const [inner, outer] = await Promise.all([boxOf(news), boxOf(chart)]);
    expect(inner.x).toBeGreaterThanOrEqual(outer.x - 0.5);
    expect(inner.x + inner.width).toBeLessThanOrEqual(Math.min(outer.x + outer.width, width) + 0.5);
    const hide = news.getByRole('button', { name: 'Hide news', exact: true });
    await expect(hide).toHaveAttribute('aria-expanded', 'true');

    // Hide news closes it; the menu's item reads Hide news while it is open and closes it too.
    await hide.click();
    await expect(news).toHaveCount(0);
    await menuItem('News');
    await expect(news).toBeVisible();
    await menuItem('Hide news');
    await expect(news).toHaveCount(0);

    // Its link opens the News room, which says the same.
    await menuItem('News');
    await news.getByRole('link', { name: 'Open news for every market' }).click();
    await expect(page).toHaveURL(/\/trade\/news$/);
    await expect(page.getByRole('status').filter({ hasText: NOTICE })).toHaveCount(1);
  });
}
