import { openDesk, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../tests/demo-world/index.mjs';

useDemoNode();

const paint = async (page) => {
  for (let i = 0; i < 8; i++) await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
};
const recordText = () => {
  window.__texts = [];
  const orig = CanvasRenderingContext2D.prototype.fillText;
  CanvasRenderingContext2D.prototype.fillText = function (text, ...rest) {
    window.__texts.push(String(text));
    return orig.call(this, text, ...rest);
  };
};
const grab = async (
  page,
  moves = [
    [700, 400],
    [720, 420],
  ],
) => {
  await page.evaluate(() => (window.__texts = []));
  for (const [x, y] of moves) {
    await page.mouse.move(x, y);
    await paint(page);
  }
  return page.evaluate(() => [...new Set(window.__texts)]);
};
const lines = (all) => all.filter((t) => /Buy|Sell|Long|Short|Limit|Stop|Target|Liq|Alert|alert/.test(t));
let userId = null;

test.setTimeout(180000);
test.only('probe 13171', async ({ page }) => {
  page.setDefaultTimeout(15000);
  page.on('console', (m) =>
    m.type() === 'error' && !m.text().includes('Failed to load resource') ? console.log('PAGEERR', m.text().slice(0, 200)) : null,
  );
  page.on('request', (q) => (q.url().includes('notify') ? console.log('NOTIFYREQ', q.method(), q.url().slice(0, 200)) : null));
  page.on('response', async (r) => {
    if (r.url().includes('notify'))
      console.log('NOTIFYRES', r.status(), r.url().slice(0, 120), (await r.text().catch(() => '')).slice(0, 300));
    if (r.url().includes('auth.refresh') || r.url().includes('auth.session')) {
      try {
        const j = await r.json();
        userId = j?.result?.data?.userId ?? userId;
      } catch {}
    }
  });
  const alertRow = () => ({
    id: '33333333-3333-4333-8333-333333333333',
    userId,
    marketId: 'BTC-PERP',
    market: { kind: 'venue', symbol: 'BTC-PERP' },
    kind: 'price',
    direction: 'above',
    condition: 'greater_than',
    targetPrice: 'PRICE',
    status: 'active',
    firedAt: null,
    createdAt: '2026-10-09T01:00:00Z',
    name: null,
    message: null,
    expiresAt: null,
    updatedAt: '2026-10-09T01:00:00Z',
    extras: [],
    frequency: 'once',
    source: 'mark',
    fireCount: 0,
    stopReason: null,
    lastFiredAt: null,
    channels: null,
    webhookUrl: null,
  });
  let alertPrice = null;
  await openDesk(page, 1440, 900, async () => {
    await routeDeskSettings(page);
    await page.addInitScript(recordText);
    await page.route('**/api/notify/trpc/notify.alerts?*', (r) =>
      r.fulfill({
        json: {
          result: {
            data: {
              items: userId && alertPrice ? [{ ...alertRow(), targetPrice: alertPrice }] : [],
              evaluation: { markSource: 'live', canFire: true, code: null },
            },
          },
        },
      }),
    );
  });
  console.log('USERID', userId);
  const chart = page.getByTestId('perps-chart');
  const plot = chart.getByTestId('pc-host');
  await expect(plot.locator('canvas').first()).toBeAttached();
  await paint(page);
  const box = await plot.boundingBox();
  console.log('PLOT', JSON.stringify(box));
  const mid = [[box.x + box.width * 0.5, box.y + box.height * 0.4]];
  const all0 = await grab(page, mid);
  console.log('ORDERS BEFORE', JSON.stringify(lines(all0)));
  console.log('ALL TEXT BEFORE', JSON.stringify(all0).slice(0, 3000));

  const openSettings = async (tab) => {
    await page.getByTestId('perps-settings-key').click();
    await page.getByTestId('perps-menu-settings').click();
    await page.getByTestId('perps-settings-tab-' + tab).click();
  };
  const flip = async (id) => {
    const sw = page.getByTestId('perps-settings-chart-' + id);
    const before = await sw.evaluate((el) => el.outerHTML.slice(0, 300));
    await sw.click();
    await paint(page);
    console.log('FLIP', id, before, '=>', await sw.evaluate((el) => el.outerHTML.slice(0, 300)));
  };
  await openSettings('chart-trading');
  await flip('openOrders');
  await page.keyboard.press('Escape');
  await paint(page);
  console.log('ORDERS AFTER OFF', JSON.stringify(lines(await grab(page, mid))));
  await page.screenshot({ path: '/tmp/probe-orders-off.png' });

  // Snap
  const ax = box.x + box.width * 0.6;
  const at = async () => {
    const out = [];
    for (const fy of [0.3, 0.32, 0.34, 0.5]) {
      await page.evaluate(() => (window.__texts = []));
      await page.mouse.move(ax, box.y + box.height * fy);
      await paint(page);
      out.push(await page.evaluate(() => [...new Set(window.__texts)].filter((t) => /^[\d,.]+$/.test(t.trim())).slice(-6)));
    }
    return out;
  };
  console.log('SNAP OFF', JSON.stringify(await at()));
  await openSettings('chart-display');
  await flip('snap');
  await page.keyboard.press('Escape');
  await paint(page);
  console.log('SNAP ON', JSON.stringify(await at()));

  // Alerts
  alertPrice = '58000';
  await page.reload();
  await expect(plot.locator('canvas').first()).toBeAttached();
  await page.waitForLoadState('networkidle');
  await paint(page);
  console.log('USERID2', userId);
  await expect
    .poll(() => page.getByTestId('chart-alert-line').count(), { timeout: 8000 })
    .toBeGreaterThan(0)
    .catch(() => console.log('NO ALERT LINE'));
  console.log(
    'OVERLAYS',
    await page.locator('[data-testid=chart-alerts-overlay]').count(),
    'NOTES',
    JSON.stringify(await page.locator('[data-testid=chart-alerts-note]').allInnerTexts()),
  );
  await page
    .getByTestId('perps-alerts-bell')
    .click()
    .catch((e) => console.log('BELLFAIL', String(e).slice(0, 200)));
  await paint(page);
  console.log('ALERTS PANEL', JSON.stringify((await page.locator('.lo-alerts').allInnerTexts()).map((s) => s.slice(0, 600))));
  await page.keyboard.press('Escape');
  console.log('ALERT LINES ON', await page.getByTestId('chart-alert-line').count(), JSON.stringify(lines(await grab(page, mid))));
  await openSettings('chart-display');
  await flip('alertLevels');
  await page.keyboard.press('Escape');
  await paint(page);
  console.log('ALERT LINES OFF', await page.getByTestId('chart-alert-line').count(), JSON.stringify(lines(await grab(page, mid))));
  console.log('ORDERS AFTER RELOAD', JSON.stringify(lines(await grab(page, mid))));

  await page.route('**/api/v1/venue/positions*', (r) => {
    const answer = demoAnswer(r.request().url(), 'GET', null, { signedIn: true, now: DEMO_NOW });
    return r.fulfill({ status: answer.status, json: { ...answer.json, value: [] } });
  });
  await page.reload();
  await expect(plot.locator('canvas').first()).toBeAttached();
  await page.waitForLoadState('networkidle');
  await paint(page);
  console.log('NO POSITION, ORDERS OFF', JSON.stringify(lines(await grab(page, mid))));
  await openSettings('chart-trading');
  await flip('openOrders');
  await page.keyboard.press('Escape');
  await paint(page);
  console.log('NO POSITION, ORDERS ON', JSON.stringify(lines(await grab(page, mid))));
  await openSettings('chart-trading');
  await flip('openOrders');
  await page.keyboard.press('Escape');
  await paint(page);
  console.log('NO POSITION, ORDERS OFF AGAIN', JSON.stringify(lines(await grab(page, mid))));
  console.log(
    'OVERLAY',
    JSON.stringify(
      await page
        .locator('.ct-line, [class*="line"]')
        .evaluateAll((els) => els.map((e) => e.className + ':' + (e.textContent || '').slice(0, 40)).slice(0, 30)),
    ),
  );

  // Position tools
  await chart.getByTestId('perps-chart-drawings').click();
  const tools = chart.getByTestId('perps-drawing-tools');
  const rows = tools.locator('[data-drawing-id]');
  console.log('TOOLS', JSON.stringify(await tools.getByRole('button').allInnerTexts()));
  const pick = async (group, tool) => {
    const head = tools.getByRole('button', { name: group, exact: true });
    if ((await head.getAttribute('aria-expanded')) !== 'true') await head.click();
    await tools.getByRole('button', { name: tool, exact: true }).click();
  };
  for (const [tool, pts] of [
    ['Long position', [[0.5, 0.5]]],
    [
      'Long position',
      [
        [0.5, 0.5],
        [0.55, 0.3],
        [0.6, 0.7],
      ],
    ],
    [
      'Long position',
      [
        [0.5, 0.5],
        [0.55, 0.7],
        [0.6, 0.3],
      ],
    ],
    [
      'Short position',
      [
        [0.5, 0.5],
        [0.55, 0.3],
        [0.6, 0.7],
      ],
    ],
  ]) {
    await page.keyboard.press('Escape');
    await chart
      .getByTestId('perps-chart-drawings')
      .click()
      .catch(() => {});
    const n0 = await rows.count();
    await pick('Advanced', tool).catch((e) => console.log('PICKFAIL', String(e).slice(0, 200)));
    for (const [fx, fy] of pts) await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
    await paint(page);
    console.log(
      'TOOL',
      tool,
      JSON.stringify(pts),
      'rows',
      n0,
      '->',
      await rows.count(),
      'notes',
      JSON.stringify(await chart.locator('[role=status],[role=alert]').allInnerTexts()),
    );
  }
});
