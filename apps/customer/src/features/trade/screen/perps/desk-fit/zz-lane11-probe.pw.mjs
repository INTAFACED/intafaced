import { writeFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { openDesk, routeChartMarkets, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();
const drawn = (page) =>
  page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done)))));
const shots = process.env.PERPS_FIT_SHOTS;
const IDS = [
  'if-desk',
  'venue-header',
  'dk-ticker',
  'venue-chart',
  'venue-market',
  'dk-order',
  'dk-form',
  'venue-account',
  'venue-wallet-address',
  'venue-bottom',
  'venue-open-orders',
  'venue-rules',
  'venue-history-link',
  'venue-order-types',
  'venue-tif',
  'venue-self-trade',
  'venue-own-client-id',
  'venue-fee-currency',
  'venue-sub-accounts',
  'spot-conditional',
  'spot-conditional-form',
  'spot-conditional-where',
  'spot-conditional-pending',
  'spot-agent',
  'venue-session',
  'venue-dead-man',
  'dk-type-off-market',
  'dk-opening-window',
  'dk-zone',
  'dk-pair',
  'dk-analytics-link',
  'dk-open-dom',
  'dk-open-workbench',
  'venue-ticker',
  'venue-last',
  'venue-best-bid',
  'venue-market-as-of',
  'venue-chart-trade',
  'venue-ladder',
  'venue-one-click',
  'venue-depth',
  'venue-tape',
  'venue-ticket-fees',
  'venue-fee-line',
  'venue-statement',
];

const read = (page) =>
  page.evaluate((ids) => {
    const about = (el) => {
      const r = el.getBoundingClientRect();
      const shown = el.checkVisibility ? el.checkVisibility() : r.width > 0;
      return {
        shown,
        y: Math.round(r.top),
        h: Math.round(r.height),
        w: Math.round(r.width),
        in: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth,
      };
    };
    const out = Object.fromEntries(ids.map((id) => [id, [...document.querySelectorAll(`[data-testid="${id}"]`)].map(about)]));
    out.symbolOptions = [...document.querySelectorAll('select option[value="PURR-USDC"]')].map((o) => about(o.closest('select')));
    out.details = [...document.querySelectorAll('details')].map((d) => [d.querySelector('summary').textContent, d.open]);
    out.testids = [...new Set([...document.querySelectorAll('[data-testid]')].map((el) => el.dataset.testid))];
    return out;
  }, IDS);

test('probe: ids and pictures of the desk', async ({ page }) => {
  test.setTimeout(240_000);
  await openDesk(page, 1440, 900, () => routeChartMarkets(page), '/trade/spot/PURR-USDC');
  await expect(page.getByTestId('dk-form')).toBeVisible();
  await drawn(page);
  const seen = { plain: await read(page) };
  await page.screenshot({ path: `${shots}/probe-desk-1440.png` });
  const ticket = page.locator('section.pd-panel[data-type="order-entry"]').first();
  const account = page.locator('section.pd-panel[data-type="account"]').first();
  const scroll = (panel, y) =>
    panel
      .locator('.pd-panel-body')
      .first()
      .evaluate((el, to) => (el.scrollTop = to), y);
  await ticket.getByTestId('perps-ticket-size').fill('30');
  await ticket.getByTestId('venue-ticket-take_profit').fill('5.2');
  await ticket.getByTestId('venue-ticket-stop_loss').fill('4.2');
  await drawn(page);
  await ticket.screenshot({ path: `${shots}/probe-ticket-exits.png` });
  await ticket.getByRole('button', { name: 'More order options' }).click();
  await drawn(page);
  seen.more = await read(page);
  await ticket.locator('.pdt-fields').evaluate((el) => (el.scrollTop = 9999));
  await scroll(ticket, 9999);
  await ticket.screenshot({ path: `${shots}/probe-ticket-more.png` });
  await ticket.getByRole('group', { name: 'Buy or sell' }).getByRole('button', { name: 'Sell', exact: true }).click();
  await ticket.locator('.pdt-fields').evaluate((el) => (el.scrollTop = 0));
  await scroll(ticket, 0);
  await drawn(page);
  await ticket.screenshot({ path: `${shots}/probe-ticket-sell.png` });
  await ticket.getByTestId('venue-order-types').getByRole('combobox').click();
  await drawn(page);
  await page.screenshot({ path: `${shots}/probe-ticket-types.png` });
  await ticket.getByRole('option', { name: 'OCO' }).click();
  await drawn(page);
  await ticket.screenshot({ path: `${shots}/probe-ticket-oco.png` });
  seen.oco = await read(page);
  await account.screenshot({ path: `${shots}/probe-account.png` });
  for (const fold of await account.locator('details > summary').all()) await fold.click();
  await drawn(page);
  seen.folds = await read(page);
  await page.setViewportSize({ width: 1440, height: 2600 });
  await drawn(page);
  await account.screenshot({ path: `${shots}/probe-account-open.png` });
  await page.screenshot({ path: `${shots}/probe-desk-tall.png` });
  writeFileSync(`${shots}/probe-ids.json`, JSON.stringify(seen, null, 1));
});
