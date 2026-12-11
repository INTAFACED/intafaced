import { expect, test } from '@playwright/test';
import { LOADING } from '../../../../../../tests/demo-world/page.mjs';
import { DEMO_NOW } from '../../../../../../tests/demo-world/index.mjs';
import { openDesk, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();
test.use({ actionTimeout: 15_000 });

// Issue 13043 ("every saved chart, drawing … a person has shows up on the desk"; `/charts/:symbol` opens Chart focus "with
// its saved drawings"): the Charts room keeps a person's drawings on this device, per market, under its own key for its
// first chart (`charts-drawings:<person>:main:<symbol>`). The desk read only the account's, so they never showed there.
// Here a TEST trend line and a TEST note are kept the way the room keeps them for BTC-PERP: the desk's chart of BTC-PERP
// lists and draws both, keeps them through a reload, and keeps them beside a line drawn on the desk. The account's desk
// settings are answered from a store in memory, as the account would. At a phone and at a laptop.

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
  test(`desk at ${width}x${height}: the drawings a person kept in the Charts room show on the desk's chart of that market`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await openDesk(page, width, height, () => routeDeskRecord(page));
    const chart = page.getByTestId('perps-chart');
    const symbol = await chart.getByRole('button', { name: /^Link group 1, on / }).getAttribute('aria-label');
    const market = /on (\S+)$/.exec(symbol ?? '')?.[1];
    expect(market).toBe('BTC-PERP');
    // The person signed in, as the desk names them in the keys it keeps on this device.
    const person = await page.evaluate(() =>
      Object.keys(localStorage)
        .map((key) => /^charts-studies:([^:]+):perp-desk$/.exec(key)?.[1])
        .find(Boolean),
    );
    expect(person).toMatch(/^[0-9a-f-]{36}$/);
    await page.evaluate(
      ([key, doc]) => localStorage.setItem(key, JSON.stringify(doc)),
      [`charts-drawings:${person}:main:${market}`, ROOM_DOC],
    );

    const rows = () => chart.getByTestId('perps-drawing-tools').locator('[data-drawing-id]');
    const drawnIds = () => chart.getByTestId('pc-host').evaluate((el) => (el.readDrawnLines?.() ?? []).map((one) => one.id).sort());
    const openTools = async () => {
      if (phone) await showPart(page, 'Chart');
      await expect(chart.getByTestId('pc-host').locator('canvas').first()).toBeAttached();
      const key = chart.getByRole('button', { name: 'Drawing tools', exact: true });
      if ((await key.getAttribute('aria-expanded')) !== 'true') await key.click();
    };
    const reload = async () => {
      await page.reload();
      await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
    };

    await reload();
    await openTools();
    await expect(rows()).toHaveCount(2);
    await expect(chart.locator('[data-drawing-id="room-trend"]')).toHaveAttribute('data-kind', 'trend');
    await expect(chart.locator('[data-drawing-id="room-note"]')).toHaveAttribute('data-kind', 'text');
    await expect.poll(drawnIds).toEqual(['room-note', 'room-trend']);

    // Kept through a reload, before the account keeps any set for the market.
    await reload();
    await openTools();
    await expect.poll(drawnIds).toEqual(['room-note', 'room-trend']);

    // A line drawn on the desk joins them; after a reload the account's set holds all three.
    const tools = chart.getByTestId('perps-drawing-tools');
    await tools.getByRole('button', { name: 'Lines', exact: true }).click();
    await tools.getByRole('button', { name: 'Trend line', exact: true }).click();
    const box = await chart.getByTestId('pc-host').boundingBox();
    await page.mouse.move(box.x + box.width * 0.35, box.y + box.height * 0.12);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.22, { steps: 6 });
    await page.mouse.up();
    await expect(rows()).toHaveCount(3);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await reload();
    await openTools();
    await expect(rows()).toHaveCount(3);
    await expect.poll(async () => (await drawnIds()).filter((id) => id.startsWith('room-'))).toEqual(['room-note', 'room-trend']);
  });
}
