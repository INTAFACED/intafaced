import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

async function routeVenueState(page, status) {
  await page.route(
    (url) => url.pathname === '/api/v1/venue/markets',
    (route) => {
      const r = route.request();
      const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
      if (!answer || answer.status !== 200) return route.fallback();
      const body = structuredClone(answer.json);
      body.value = body.value.map((m) => (m.symbol === 'BTC-PERP' ? { ...m, status } : m));
      return route.fulfill({ status: 200, json: body });
    },
  );
}

async function routeCandlesDown(page) {
  await page.route(/\/api\/v1\/venue\/candles\?/, (route) =>
    route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ message: 'TEST the venue does not answer' }) }),
  );
}

async function expectChipInHead(chart) {
  const chip = chart.getByTestId('chart-status');
  await expect(chip).toBeVisible();
  const parts = await chart.locator('.chart-header').evaluate((head) => {
    const box = (el) => el.getBoundingClientRect().toJSON();
    const chip = head.querySelector('[data-testid="chart-status"]');
    let clip = box(chip);
    for (let up = chip.parentElement; up !== head.parentElement; up = up.parentElement) {
      const style = getComputedStyle(up);
      if (style.display === 'contents' || (style.overflowX === 'visible' && style.overflowY === 'visible')) continue;
      const c = box(up);
      clip = {
        left: Math.max(clip.left, c.left),
        right: Math.min(clip.right, c.right),
        top: Math.max(clip.top, c.top),
        bottom: Math.min(clip.bottom, c.bottom),
      };
    }
    const others = ['.pd-head-search', '.chart-price', '.chart-change', '[data-testid="venue-test"]', '.chart-tools']
      .flatMap((selector) => [...head.querySelectorAll(selector)])
      .map(box)
      .filter((r) => r.width > 0 && r.height > 0);
    return { chip: box(chip), clip, others };
  });
  const { chip: own, clip, others } = parts;
  expect(clip.right - clip.left, 'the chip is drawn whole').toBeGreaterThan(own.width - 1);
  expect(clip.bottom - clip.top, 'the chip is drawn whole').toBeGreaterThan(own.height - 1);
  for (const other of others) {
    const apart =
      other.right <= own.left + 0.5 || other.left >= own.right - 0.5 || other.bottom <= own.top + 0.5 || other.top >= own.bottom - 0.5;
    expect(apart, `the chip overlaps ${JSON.stringify(other)}`).toBe(true);
  }
}

for (const [width, height] of [
  [390, 844],
  [1440, 900],
]) {
  test(`desk at ${width}x${height}: the chart's chip reads the feed's state, with no banner while the market trades`, async ({ page }) => {
    await openDesk(page, width, height);
    const chart = page.getByTestId('perps-chart');
    await expect(chart.getByTestId('pc-host')).toBeVisible();
    const chip = chart.getByTestId('chart-status');
    await expect(chip).not.toHaveAttribute('data-status', 'loading');
    await expect(chip).toHaveAttribute('data-feed', 'connected');
    await expect(chip).toHaveAttribute('aria-label', /^Data status: /);
    await expectChipInHead(chart);
    await expect(chart.getByTestId('chart-banner')).toHaveCount(0);
    await expect(chart.getByTestId('venue-test')).toHaveCount(0);
    await expect(chart.getByTestId('perps-chart-long')).toBeEnabled();
    await expect(chart.getByTestId('perps-chart-short')).toBeEnabled();
  });

  test(`desk at ${width}x${height}: a market the venue halted reads Halted, and the chart's Long and Short are off`, async ({ page }) => {
    await openDesk(page, width, height, () => routeVenueState(page, 'halted'));
    const chart = page.getByTestId('perps-chart');
    const chip = chart.getByTestId('chart-status');
    await expect(chip).toHaveAttribute('data-status', 'halted');
    await expect(chip).toContainText('Halted');
    await expectChipInHead(chart);
    const banner = chart.getByTestId('chart-banner');
    await expect(banner).toHaveAttribute('data-kind', 'halted');
    await expect(banner).toHaveText('Halted as of time unknown. Trading on this market is stopped, so order entry is off.');
    for (const side of ['long', 'short']) {
      const key = chart.getByTestId(`perps-chart-${side}`);
      await expect(key).toBeDisabled();
      await expect(key).toHaveAttribute('title', 'Order entry is off: this market is halted.');
      const { y, height: tall } = await key.boundingBox();
      expect((await banner.boundingBox()).y, `the banner starts below the ${side} key`).toBeGreaterThanOrEqual(y + tall);
    }
  });

  test(`desk at ${width}x${height}: a candle feed that stopped reads Down, named once with the venue's reason, never live`, async ({
    page,
  }) => {
    await openDesk(page, width, height, () => routeCandlesDown(page));
    const chart = page.getByTestId('perps-chart');
    const chip = chart.getByTestId('chart-status');
    await expect(chip).toHaveAttribute('data-status', 'down');
    await expect(chip).toHaveAttribute('data-feed', 'down');
    await expect(chip).toContainText('Down');
    await expectChipInHead(chart);
    await expect(chart.getByTestId('venue-read-problem')).toContainText('TEST the venue does not answer');
    await expect(chart.getByTestId('chart-banner')).toHaveCount(0);
  });
}

// Catches: the Long and Short keys cover the first words of a chart with no trades on a narrow desktop panel.
test('an empty chart explains the gap below the order controls', async ({ page }) => {
  await openDesk(page, 1280, 900, () =>
    page.route(/\/api\/v1\/venue\/(chart-)?candles\?/, (route) => {
      const r = route.request();
      const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
      if (!answer || answer.status !== 200) return route.fallback();
      return route.fulfill({ json: { ...answer.json, value: [] } });
    }),
  );
  await page.getByTestId('perps-layout-add').first().click();
  await page.getByTestId('perps-preset-charts-2').click();
  await expect(page.locator('.sm-cell[data-kind="chart"]')).toHaveCount(2);
  const chart = page.getByTestId('perps-chart');
  const note = chart.getByText('No trades in this period', { exact: true });
  await expect(note).toBeVisible();
  await chart.first().evaluate((panel) => (panel.style.inlineSize = '33rem'));
  await expect(chart.getByTestId('perps-chart-long')).toBeVisible();
  const top = (await note.boundingBox()).y;
  for (const side of ['long', 'short']) {
    const key = await chart.getByTestId(`perps-chart-${side}`).boundingBox();
    expect(top).toBeGreaterThanOrEqual(key.y + key.height);
  }
});
