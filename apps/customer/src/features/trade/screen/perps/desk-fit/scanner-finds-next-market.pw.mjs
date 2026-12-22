import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer, demoPreferences } from '../../../../../../tests/demo-world/index.mjs';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

const NAMES =
  'ADA APT ARB ATOM AVAX BCH BNB BONK CRV DOGE DOT DYDX ENA ETC FIL FTM GMX HYPE INJ JTO JUP KAS LDO LINK LTC MKR NEAR OP ORDI PENDLE PEPE POL PYTH RENDER RUNE SEI SNX SOL STX SUI TAO TIA TON TRX UNI WIF WLD XRP ZRO'.split(
    ' ',
  );
const wave = (i, step) => Math.sin((i + 1) * 12.9898 + step * 0.7) * 0.5 + Math.sin(i * 4.1 + step) * 0.5;
const figures = (i, step) => {
  const open = 1000 / (i + 2);
  const change = (wave(i, step) * 0.22).toFixed(4);
  const known = i % 11 !== 5;
  return {
    mark: (open * (1 + Number(change))).toFixed(i < 10 ? 2 : 4),
    open: known ? open.toFixed(4) : null,
    changePct: known ? change : null,
    volume: known ? String(Math.round(4_000_000_000 / (i + 1) ** 1.6)) : null,
    rate: (wave(i, 3) * 0.0002).toFixed(8),
    interest: String(Math.round(90_000_000 / (i + 3) / open)),
  };
};

async function publishManyMarkets(page) {
  const world = { step: 0, down: false };
  await page.route(/\/api\/v1\/venue\/tickers(\?|$)/, (route) => {
    if (world.down) return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ message: 'down' }) });
    const value = Object.fromEntries(
      NAMES.map((base, i) => {
        const f = figures(i, world.step);
        const none = Object.fromEntries(['last', 'high', 'low', 'baseVolume', 'bid', 'ask', 'spread', 'change'].map((k) => [k, null]));
        return [
          `${base}-PERP`,
          { ...none, symbol: `${base}-PERP`, quoteVolume: f.volume, mark: f.mark, open: f.open, changePct: f.changePct },
        ];
      }),
    );
    return route.fulfill({ json: { venueId: 'test', asOf: new Date(DEMO_NOW).toISOString(), test: true, value } });
  });
  await page.route(/\/api\/v1\/venue\/markets(\?|$)/, (route) => {
    const r = route.request();
    const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
    if (!answer) return route.fallback();
    const template = answer.json.value.find((m) => m.symbol === 'ETH-PERP');
    const extra = NAMES.map((base, i) => {
      const f = figures(i, world.step);
      return {
        ...template,
        symbol: `${base}-PERP`,
        baseAsset: base,
        tickSize: i < 10 ? '0.01' : '0.0001',
        mark: { known: true, value: f.mark },
        funding: {
          known: true,
          value: { rate: f.rate, intervalSeconds: 3600, nextFundingAt: new Date(DEMO_NOW + 3_600_000).toISOString() },
        },
        openInterest: { known: true, value: { size: f.interest, capSize: null } },
      };
    });
    return route.fulfill({ status: answer.status, json: { ...answer.json, value: [...answer.json.value, ...extra] } });
  });
  return world;
}

const shot = async (target, name) => {
  if (process.env.PERPS_FIT_SHOTS) await target.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/${name}.png` });
};

const openScanner = async (page) => {
  await page.getByTestId('perps-layouts').getByRole('button', { name: 'Scanner', exact: true }).click();
  const scan = page.getByTestId('perps-scanner').getByTestId('perps-scan');
  await scan.getByRole('button', { name: 'Biggest gainers', exact: true }).click();
  await expect(scan.locator('tbody tr[data-symbol]').first()).toBeVisible();
  return scan;
};
const order = (scan) => scan.locator('tbody tr[data-symbol]').evaluateAll((rows) => rows.map((row) => row.dataset.symbol));

const shareSavedScans = (page, account) =>
  page.route(/\/api\/identity\/trpc\/preferences\.(get|set)(\?|$)/, (route) => {
    const r = route.request();
    const said = r.method() === 'GET' ? new URL(r.url()).searchParams.get('input') : r.postData();
    if (JSON.parse(said ?? '{}').namespace !== 'trade.screens') return route.fallback();
    const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW, preferences: account });
    return route.fulfill({ status: answer.status, json: answer.json });
  });

for (const [width, height] of [
  [1440, 900],
  [2560, 1440],
  [5120, 1440],
])
  test(`desk at ${width}x${height}: filters combine in one form, the scan’s keys and header stay in view and nothing leaves the panel`, async ({
    page,
  }) => {
    await openDesk(page, width, height, () => publishManyMarkets(page));
    await shot(page, `scan-home-${width}`);
    const scan = await openScanner(page);
    await shot(page, `scan-layout-${width}`);
    await scan.getByRole('button', { name: 'Add filter', exact: true }).click();
    const form = page.getByRole('form', { name: 'Screen filters' });
    await form.getByRole('textbox', { name: 'Volume 24h above' }).fill('20m');
    await form.getByRole('textbox', { name: 'Funding 1h above (%)' }).fill('0');
    const preview = page.getByTestId('perps-scan-preview');
    await expect(preview).toHaveText(/^\d+ markets match these filters$/);
    const promised = parseInt(await preview.innerText(), 10);
    await shot(page, `scan-form-${width}`);
    for (const [from, to] of [
      ['Change 24h above (%)', 'Change 24h below (%)'],
      ['Last price from', 'Last price to'],
      ['Funding 1h above (%)', 'Funding 1h below (%)'],
    ]) {
      const low = await form.getByRole('textbox', { name: from }).boundingBox();
      const high = await form.getByRole('textbox', { name: to }).boundingBox();
      expect(Math.abs(low.y - high.y), `${from} and ${to} share a line`).toBeLessThan(1);
    }
    await page.keyboard.press('Enter');
    await expect(form).toBeHidden();
    await expect(scan.getByTestId('perps-scan-applied').getByRole('listitem')).toHaveText(['Volume 24h above 20M', 'Funding 1h above 0%']);
    expect((await order(scan)).length).toBe(promised);
    await shot(page.getByTestId('perps-scanner'), `scan-panel-${width}`);

    await scan.getByRole('button', { name: 'Clear filters', exact: true }).click();
    const scroller = scan.locator('.lt-table-scroll');
    const ground = (at) =>
      scan
        .locator(at)
        .first()
        .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(await ground('tbody tr[data-symbol] td:first-child'), 'a name lies on the panel’s own light').toBe('rgba(0, 0, 0, 0)');
    expect(await ground('thead th'), 'and so does the header until rows pass under it').toBe('rgba(0, 0, 0, 0)');
    await scroller.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
    await expect.poll(() => ground('thead th'), 'rows never show through the header').not.toBe('rgba(0, 0, 0, 0)');
    await shot(page.getByTestId('perps-scanner'), `scan-scrolled-${width}`);
    await expect(scan.locator('tbody .lit-asset:visible'), 'the desk draws no coin logos').toHaveCount(0);
    const head = await scan.getByRole('button', { name: '24h', exact: true }).boundingBox();
    const box = await scroller.boundingBox();
    expect(Math.abs(head.y - box.y), 'the header stays at the top of the scrolled rows').toBeLessThan(24);
    const panel = await page.getByTestId('perps-scanner').boundingBox();
    const bar = page.getByTestId('perps-scanner').locator('.chrome-actions');
    const tops = await bar.getByRole('button').evaluateAll((keys) =>
      keys.map((key) => {
        const at = key.getBoundingClientRect();
        return Math.round(at.top + at.height / 2);
      }),
    );
    expect(tops.length, 'the bar holds the table key, the filter key and the menu').toBeGreaterThanOrEqual(3);
    expect(Math.max(...tops) - Math.min(...tops), 'the bar’s keys share one line').toBeLessThanOrEqual(1);
    const named = await scan.locator('tbody tr[data-symbol] td:first-child').last().boundingBox();
    expect(named.width, 'figures start beside their market').toBeLessThan(400);
    for (const key of ['perps-scan-columns', 'screener-count', 'perps-scan-as-of', 'perps-scan-saved']) {
      const at = await scan.getByTestId(key).boundingBox();
      expect(at.x, `${key} starts inside`).toBeGreaterThanOrEqual(panel.x - 0.5);
      expect(at.x + at.width, `${key} ends inside`).toBeLessThanOrEqual(panel.x + panel.width + 0.5);
    }
  });

test('desk at 2560x1440: figures move under the pointer while rows stay, then a click sends the market to the linked chart', async ({
  page,
}) => {
  let world;
  await openDesk(page, 2560, 1440, async () => {
    world = await publishManyMarkets(page);
  });
  const scan = await openScanner(page);
  const before = await order(scan);
  const row = scan.locator(`tr[data-symbol="${before[3]}"]`);
  await row.hover();
  const said = await row.innerText();
  world.step = 2;
  await expect.poll(() => row.innerText(), { timeout: 15_000 }).not.toBe(said);
  expect(await order(scan)).toEqual(before);
  await expect(scan.getByTestId('perps-scan-held')).toHaveText(/^Order held while you point/);
  await shot(page.getByTestId('perps-scanner'), 'scan-held-2560');
  await row.click();
  await expect(page).toHaveURL(new RegExp(`symbol=${before[3]}`));
  expect(await order(scan)).toEqual(before);
  await page.mouse.move(5, 5);
  await expect.poll(() => order(scan)).not.toEqual(before);
  await expect(scan.getByTestId('perps-scan-held')).toHaveCount(0);
});

test('a scan saved at 1440x900 opens by name on another computer at 2560x1440 with its filters and order', async ({ page, browser }) => {
  const account = demoPreferences();
  await openDesk(page, 1440, 900, async () => {
    await publishManyMarkets(page);
    await shareSavedScans(page, account);
  });
  const scan = await openScanner(page);
  await scan.getByRole('button', { name: 'Add filter', exact: true }).click();
  await page.getByRole('form', { name: 'Screen filters' }).getByRole('textbox', { name: 'Volume 24h above' }).fill('20m');
  await page.keyboard.press('Enter');
  await expect(scan.getByTestId('perps-scan-applied').getByRole('listitem')).toHaveText(['Volume 24h above 20M']);
  const found = await order(scan);
  await scan.getByTestId('perps-scan-saved').click();
  await page.getByRole('textbox', { name: 'Screen name' }).fill('Big movers');
  await page.getByRole('button', { name: 'Save screen' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved Big movers' })).toBeVisible();
  await shot(page, 'scan-saved-1440');

  const elsewhere = await browser.newContext();
  try {
    const other = await elsewhere.newPage();
    await openDesk(other, 2560, 1440, async () => {
      await publishManyMarkets(other);
      await shareSavedScans(other, account);
    });
    await other.getByTestId('perps-layouts').getByRole('button', { name: 'Scanner', exact: true }).click();
    const there = other.getByTestId('perps-scanner').getByTestId('perps-scan');
    await expect(there.locator('tbody tr[data-symbol]'), 'the other computer starts with no scan').toHaveCount(0);
    await there.getByTestId('perps-scan-saved').click();
    await other.getByRole('combobox', { name: 'Saved screens' }).selectOption({ label: 'Big movers' });
    await other.keyboard.press('Escape');
    await expect(there.getByTestId('perps-scan-saved')).toContainText('Big movers');
    await expect(there.getByTestId('perps-scan-applied').getByRole('listitem')).toHaveText(['Volume 24h above 20M']);
    expect(await order(there)).toEqual(found);
    await shot(other.getByTestId('perps-scanner'), 'scan-elsewhere-2560');
  } finally {
    await elsewhere.close();
  }
});

test('desk at 1440x900: an empty scan and a refused read each say why and offer the next step', async ({ page }) => {
  let world;
  await openDesk(page, 1440, 900, async () => {
    world = await publishManyMarkets(page);
    world.down = true;
  });
  const scan = await openScanner(page);
  await expect(scan.getByRole('alert')).toContainText('Changes and volumes couldn’t load');
  await shot(page.getByTestId('perps-scanner'), 'scan-refused-1440');
  world.down = false;
  await scan.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(scan.getByRole('alert')).toHaveCount(0);
  const all = (await order(scan)).length;

  await scan.getByRole('button', { name: 'Add filter', exact: true }).click();
  await page.getByRole('form', { name: 'Screen filters' }).getByRole('textbox', { name: 'Change 24h above (%)' }).fill('900');
  await page.keyboard.press('Enter');
  await expect(scan.getByText('Change 24h above 900% removed every market.')).toBeVisible();
  await shot(page.getByTestId('perps-scanner'), 'scan-empty-1440');
  await scan.getByRole('button', { name: 'Remove “Change 24h above 900%”', exact: true }).click();
  await expect.poll(async () => (await order(scan)).length).toBe(all);
});

test('desk at 1440x900: a column widens by its edge, and wider figures scroll sideways under their market’s name', async ({ page }) => {
  await openDesk(page, 1440, 900, () => publishManyMarkets(page));
  const scan = await openScanner(page);
  await scan.getByTestId('perps-scan-columns').click();
  await page.getByRole('checkbox', { name: 'Open interest', exact: true }).check();
  await page.keyboard.press('Escape');
  const mark = scan.locator('thead th').filter({ hasText: 'Mark' });
  const narrow = (await mark.boundingBox()).width;
  const edge = await mark.locator('.lt-col-edge').boundingBox();
  await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2);
  await page.mouse.down();
  await page.mouse.move(edge.x + 160, edge.y + edge.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await mark.boundingBox()).width, 'its edge widens the column').toBeGreaterThan(narrow + 100);
  const scroller = scan.locator('.lt-table-scroll');
  await scroller.evaluate((el) => el.scrollTo({ left: el.scrollWidth }));
  expect(await scroller.evaluate((el) => el.scrollLeft), 'the columns are wider than the panel').toBeGreaterThan(20);
  const name = scan.locator('tbody tr[data-symbol] td:first-child').first();
  const box = await scroller.boundingBox();
  expect(Math.abs((await name.boundingBox()).x - box.x), 'the name stays at the panel’s edge').toBeLessThan(1.5);
  await expect
    .poll(() => name.evaluate((el) => getComputedStyle(el).backgroundColor), 'figures never show through the name')
    .not.toBe('rgba(0, 0, 0, 0)');
  await shot(page.getByTestId('perps-scanner'), 'scan-sideways-1440');
});
