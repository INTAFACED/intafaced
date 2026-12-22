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

test.describe.configure({ mode: 'parallel' });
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
  test(`look ${width}`, async ({ page }) => {
    test.setTimeout(120_000);
    const say = async (name, target = page) => shot(target, `look-${name}-${width}`);
    await openDesk(page, width, height, async () => {
      await publishManyMarkets(page);
      await shareSavedScans(page, demoPreferences());
    });
    const scan = await openScanner(page);
    const panel = page.getByTestId('perps-scanner');
    await page.mouse.move(3, 3);
    await say('rest');
    const scroller = scan.locator('.lt-table-scroll');
    console.log(
      width,
      await scan.evaluate((el) => {
        const box = (at) => {
          const one = el.querySelector(at);
          if (!one) return null;
          const r = one.getBoundingClientRect();
          return [
            at,
            Math.round(r.top * 10) / 10,
            Math.round(r.height * 10) / 10,
            getComputedStyle(one).fontSize,
            getComputedStyle(one).verticalAlign,
          ];
        };
        return JSON.stringify([
          box('.pds-summary'),
          box('.lt-table-scroll'),
          box('.lt-table'),
          box('caption'),
          box('thead tr'),
          box('thead th'),
          box('thead th button'),
          box('tbody tr'),
          box('.scan-title'),
        ]);
      }),
    );
    await scan.locator('tbody tr[data-symbol]').nth(6).hover();
    await say('pointed', panel);
    await page.mouse.move(3, 3);
    await scroller.evaluate((el) => el.scrollTo({ top: 217 }));
    await say('scrolled', panel);
    await scroller.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
    await say('end', panel);
    await scroller.evaluate((el) => el.scrollTo({ top: 0 }));
    await scan.getByTestId('perps-scan-columns').click();
    await say('columns', panel);
    await page.keyboard.press('Escape');
    await scan.getByTestId('perps-scan-saved').click();
    await say('saved-empty', panel);
    await page.getByRole('textbox', { name: 'Screen name' }).fill('Big movers');
    await page.getByRole('button', { name: 'Save screen' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Saved Big movers' })).toBeVisible();
    await say('saved-done', panel);
    await page.keyboard.press('Escape');
    await scan.getByRole('button', { name: 'Add filter', exact: true }).click();
    const form = page.getByRole('form', { name: 'Screen filters' });
    await form.getByRole('textbox', { name: 'Volume 24h above' }).fill('20m');
    await form.getByRole('textbox', { name: 'Funding 1h above (%)' }).fill('0');
    await form.getByRole('textbox', { name: 'Change 24h above (%)' }).fill('-10');
    await say('form', panel);
    await page.keyboard.press('Enter');
    await expect(form).toBeHidden();
    await say('filtered');
    await say('filtered-panel', panel);
    await scan.getByTestId('perps-scan-saved').click();
    await say('saved-edited', panel);
    await page
      .getByRole('button', { name: /^Delete/ })
      .first()
      .click();
    await say('saved-delete', panel);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await scan.getByRole('button', { name: 'Add filter', exact: true }).click();
    await form.getByRole('textbox', { name: 'Change 24h above (%)' }).fill('900');
    await page.keyboard.press('Enter');
    await expect(scan.getByText(/removed every market/)).toBeVisible();
    await say('none', panel);
    await scan.getByRole('button', { name: 'Clear filters', exact: true }).click();
    if (width === 1440) {
      const edge = await scan.locator('thead th').nth(1).locator('.lt-col-edge').boundingBox();
      await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2);
      await page.mouse.down();
      await page.mouse.move(edge.x + 160, edge.y + edge.height / 2, { steps: 6 });
      await page.mouse.up();
      await scroller.evaluate((el) => el.scrollTo({ left: 80, top: 100 }));
      await scan.locator('tbody tr[data-symbol]').nth(9).hover();
      await say('sideways', panel);
    }
    await scan.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Chart' }).click();
    await page.mouse.move(3, 3);
    await say('charts', panel);
  });
