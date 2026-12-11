import { expect, test } from '@playwright/test';
import { LOADING } from '../../../../../../tests/demo-world/page.mjs';
import { DEMO_NOW } from '../../../../../../tests/demo-world/index.mjs';
import { connectDeskWallet, openDesk, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();
test.use({ actionTimeout: 15_000 });

// Issue 13043 (`/charts/:symbol` "opens the Chart focus layout on that market with its saved drawings"): the desk's
// address for that is `?open=chart` , where the old address is to forward. From the Trade layout, the
// address opens the person's Chart focus layout, its chart on the market named, with the TEST drawings the person kept in
// the Charts room for that market; a reload keeps it there. The account's desk settings are answered from a store in
// memory, as the account would. At a phone and at a laptop.

const HOUR = 3_600;
const at = Math.floor(DEMO_NOW / 1000 / HOUR) * HOUR;
const ROOM_DOC = {
  version: 1,
  drawings: [
    {
      id: 'room-trend',
      kind: 'trend',
      points: [
        { time: at - 30 * HOUR, price: '59000' },
        { time: at - 6 * HOUR, price: '60500' },
      ],
      tone: 'accent',
      locked: false,
      hidden: false,
    },
    {
      id: 'room-note',
      kind: 'text',
      points: [{ time: at - 12 * HOUR, price: '60000' }],
      text: 'TEST room note',
      size: 14,
      tone: 'text',
      locked: false,
      hidden: false,
    },
  ],
  groups: [],
  hiddenAll: false,
};

/** The account's desk settings in memory, read and written as the account would. */
async function routeDeskRecord(page) {
  let held = { version: 0, value: null };
  await page.route(/\/api\/identity\/trpc\/preferences\.(get|set)(\?|$)/, (route) => {
    const url = new URL(route.request().url());
    const read = url.pathname.endsWith('/preferences.get');
    const body = read ? JSON.parse(url.searchParams.get('input') ?? '{}') : JSON.parse(route.request().postData() ?? '{}');
    if (body.namespace !== 'trade.desk.settings') return route.fallback();
    if (!read) held = { version: held.version + 1, value: body.value ?? null };
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ result: { data: { namespace: body.namespace, ...held, ...(read ? {} : { outcome: 'stored' }) } } }),
    });
  });
}

for (const [width, height] of [
  [390, 844],
  [1440, 900],
]) {
  const phone = width < 600;
  test(`desk at ${width}x${height}: ?open=chart opens Chart focus on the market with the drawings kept for it`, async ({ page }) => {
    test.setTimeout(120_000);
    await openDesk(page, width, height, () => routeDeskRecord(page));
    const tabs = page.getByTestId('perps-layouts');
    const focusTab = tabs.locator('.tab-main', { hasText: 'Chart focus' });
    await expect(tabs.locator('.tab-main', { hasText: 'Trade' }).first()).toHaveAttribute('aria-current', 'true');
    await expect(focusTab).not.toHaveAttribute('aria-current', 'true');
    // The person signed in, as the desk names them in the keys it keeps on this device.
    const person = await page.evaluate(() =>
      Object.keys(localStorage)
        .map((key) => /^charts-studies:([^:]+):perp-desk$/.exec(key)?.[1])
        .find(Boolean),
    );
    expect(person).toMatch(/^[0-9a-f-]{36}$/);
    await page.evaluate(
      ([key, doc]) => localStorage.setItem(key, JSON.stringify(doc)),
      [`charts-drawings:${person}:main:BTC-PERP`, ROOM_DOC],
    );

    const chart = page.getByTestId('perps-chart');
    const opened = async () => {
      await connectDeskWallet(page);
      await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
      await expect(focusTab).toHaveAttribute('aria-current', 'true');
      const url = new URL(page.url());
      expect(url.pathname).toBe('/trade/futures');
      expect(url.searchParams.get('open')).toBe('chart');
      expect(url.searchParams.get('layout')).not.toBeNull();
      await expect(chart.getByRole('button', { name: 'Link group 1, on BTC-PERP' })).toHaveCount(1);
      if (phone) await showPart(page, 'Chart');
      await expect(chart.getByTestId('pc-host').locator('canvas').first()).toBeAttached();
      const key = chart.getByRole('button', { name: 'Drawing tools', exact: true });
      if ((await key.getAttribute('aria-expanded')) !== 'true') await key.click();
      await expect(chart.getByTestId('perps-drawing-tools').locator('[data-drawing-id]')).toHaveCount(2);
      await expect
        .poll(() => chart.getByTestId('pc-host').evaluate((el) => (el.readDrawnLines?.() ?? []).map((one) => one.id).sort()))
        .toEqual(['room-note', 'room-trend']);
      const box = await chart.getByTestId('pc-host').boundingBox();
      expect(box, 'the chart is drawn').not.toBeNull();
      expect(box.x + box.width, 'the chart ends inside the window').toBeLessThanOrEqual(width + 0.5);
    };

    // The address `chartFocusHref('BTC-PERP', 'perpetual')` makes (places.ts).
    await page.goto('/trade/futures?symbol=BTC-PERP&open=chart');
    await opened();
    await page.reload();
    await opened();
  });
}
