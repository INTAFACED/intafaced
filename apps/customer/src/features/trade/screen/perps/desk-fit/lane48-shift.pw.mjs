import { useDemoNode, openDesk } from '../testing/desk-fit.test-util.mjs';
import { test } from '@playwright/test';
useDemoNode();
test('lane48 shift', async ({ page }) => {
  let silent = false;
  await openDesk(page, 1440, 900, async () => {
    await page.route(/\/api\/v1\/venue\/(?!status(\?|$))/, (route) =>
      silent && route.request().method() === 'GET'
        ? route.fulfill({ status: 503, json: { code: 'ExchangeNotAvailable', message: 'TEST', intafacedCode: 'trade.venue.venue_down' } })
        : route.fallback(),
    );
  });
  const look = async (when) => {
    const at = await page.evaluate(() => [...document.querySelectorAll('.pd-room > *, .sm-market > *')].map((el) => {
      const b = el.getBoundingClientRect();
      return [el.tagName + '.' + String(el.className).slice(0, 60), b.top, b.height, getComputedStyle(el).display, el.childElementCount];
    }));
    for (const one of at) console.log('LOOK', when, JSON.stringify(one));
  };
  const row = page.getByTestId('perps-blotter').getByTestId('venue-positions').getByRole('row').filter({ hasText: 'BTC-PERP' }).first();
  await row.waitFor();
  await look('first');
  const ticket = page.getByTestId('perps-ticket');
  await ticket.getByRole('combobox', { name: 'Order type', exact: true }).click();
  await ticket.getByRole('option', { name: 'Limit', exact: true }).click();
  await ticket.getByRole('textbox', { name: 'Price', exact: true }).fill('57125');
  await ticket.getByRole('textbox', { name: /^Size/ }).fill('0.37');
  await row.getByTestId('venue-close').locator('input').fill('25');
  await look('typed');
  silent = true;
  await page.getByTestId('venue-last-said').first().waitFor();
  await page.waitForTimeout(1500);
  await look('silent');
  await page.screenshot({ path: (process.env.PERPS_FIT_SHOTS ?? '/tmp') + '/lane48-shift.png' });
});
