import { expect, test } from '@playwright/test';
import { boxOf, openDesk, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();
test.use({ actionTimeout: 15_000 });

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

    await expect(news).toHaveCount(0);
    await menuItem('News');
    await expect(news).toBeVisible();
    await expect(news.getByRole('heading', { name: 'News for BTC-PERP' })).toBeVisible();
    const notice = news.getByRole('status');
    await expect(notice).toContainText(NOTICE);
    await expect(notice.locator('code')).toHaveText('feed.news');
    await expect(news).toContainText('The store holds no items for BTC-PERP, so there is nothing to list.');
    const [inner, outer] = await Promise.all([boxOf(news), boxOf(chart)]);
    expect(inner.x).toBeGreaterThanOrEqual(outer.x - 0.5);
    expect(inner.x + inner.width).toBeLessThanOrEqual(Math.min(outer.x + outer.width, width) + 0.5);
    const hide = news.getByRole('button', { name: 'Hide news', exact: true });
    await expect(hide).toHaveAttribute('aria-expanded', 'true');

    await hide.click();
    await expect(news).toHaveCount(0);
    await menuItem('News');
    await expect(news).toBeVisible();
    await menuItem('Hide news');
    await expect(news).toHaveCount(0);

    await menuItem('News');
    await news.getByRole('link', { name: 'Open news for every market' }).click();
    await expect(page).toHaveURL(/\/trade\/news$/);
    await expect(page.getByRole('status').filter({ hasText: NOTICE })).toHaveCount(1);
  });
}
