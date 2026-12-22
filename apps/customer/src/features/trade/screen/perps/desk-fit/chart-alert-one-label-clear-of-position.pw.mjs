import { node, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { NOTIFY_ALERTS } from '@intafaced/contracts/notify-notify-procedures';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';
import { demoAnswer, DEMO_NOW } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

test('desk at 1440x900: an alert on the position’s price has one label, its whole price, covering no other label (#13362)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await routeDeskSettings(page);
  const session = demoAnswer('http://demo/api/identity/trpc/auth.refresh', 'POST', '{}', { signedIn: true, now: DEMO_NOW });
  const userId = session.json.result.data.userId;
  const held = demoAnswer('http://demo/api/v1/venue/positions', 'GET', null, { signedIn: true, now: DEMO_NOW });
  const level = held.json.value.find((p) => p.symbol === 'BTC-PERP').entryPrice;
  const at = new Date(DEMO_NOW).toISOString();
  const alerts = {
    items: [
      {
        id: '00000000-0000-4000-8000-000000013362',
        userId,
        marketId: 'BTC-PERP',
        market: { kind: 'venue', symbol: 'BTC-PERP' },
        kind: 'price',
        direction: 'above',
        targetPrice: level,
        status: 'active',
        firedAt: null,
        createdAt: at,
        condition: 'greater_than',
        name: null,
        message: null,
        expiresAt: null,
        updatedAt: at,
        extras: [],
        frequency: 'once',
        source: 'mark',
        fireCount: 0,
        stopReason: null,
        lastFiredAt: null,
        channels: null,
        webhookUrl: null,
      },
    ],
    evaluation: { markSource: 'live', canFire: true, code: null },
  };
  NOTIFY_ALERTS.output.parse(alerts);
  await page.route(/\/api\/notify\/trpc\/notify\.alerts(\?|$)/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ result: { data: alerts } }) }),
  );
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  await page.getByTestId('perps-layouts').getByRole('button', { name: 'Chart focus', exact: true }).click();
  const chart = page.getByTestId('perps-chart');
  await expect(chart.getByTestId('pc-host').locator('canvas').first()).toBeVisible();
  await expect(chart.getByTestId('perps-chart-position')).toBeVisible();

  const handle = page.getByTestId('chart-alert-line');
  await expect(handle).toHaveCount(1);
  const [whole, ...part] = level.split('.');
  const shown = [Number(whole).toLocaleString('en-US'), ...part].join('.');
  await expect(handle).toHaveText(`≥${shown}`);
  await expect(handle).toHaveAccessibleName(new RegExp(`^Alert: At or above ${shown.replaceAll('.', '\\.')} USDC\\.`));
  await expect(handle).toBeInViewport({ ratio: 1 });

  const fit = await handle.evaluate((el) => {
    const plot = el.closest('[data-testid="perps-chart"]').querySelector('[data-testid="pc-host"]').getBoundingClientRect();
    const own = el.getBoundingClientRect();
    const others = [...document.querySelectorAll('.lt-chart-mark, .chart-tag, .chart-last, .chart-last-clock, .ct-plus')]
      .filter((one) => one !== el)
      .map((one) => one.getBoundingClientRect())
      .filter((r) => r.width > 0 && r.left < own.right && own.left < r.right && r.top < own.bottom && own.top < r.bottom);
    return {
      cut: el.scrollWidth > el.clientWidth + 1,
      plotRight: plot.right,
      plotMiddle: plot.left + plot.width / 2,
      left: own.left,
      right: own.right,
      covered: others.length,
    };
  });
  expect(fit.cut, 'the price is never cut short').toBe(false);
  expect(fit.left, JSON.stringify(fit)).toBeGreaterThan(fit.plotMiddle);
  expect(fit.right, JSON.stringify(fit)).toBeLessThanOrEqual(fit.plotRight);
  expect(fit.covered, JSON.stringify(fit)).toBe(0);
  await chart.screenshot({ path: test.info().outputPath('chart-alert-beside-position.png') });
});
