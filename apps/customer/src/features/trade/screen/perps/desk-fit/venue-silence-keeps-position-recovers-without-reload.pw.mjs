import { useDemoNode, openDesk } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

const NEW_PRICE = '61234.5';

test('desk at 1440x900: the venue stops answering, the desk says so and keeps the position; it answers again and the desk recovers without a reload', async ({
  page,
}) => {
  let silent = false;
  let answeredAgain = false;
  await openDesk(page, 1440, 900, async () => {
    await page.route(/\/api\/v1\/venue\/(?!status(\?|$))/, (route) => {
      const r = route.request();
      if (r.method() !== 'GET') return route.fallback();
      if (silent)
        return route.fulfill({
          status: 503,
          json: { code: 'ExchangeNotAvailable', message: 'TEST: the venue is not answering', intafacedCode: 'trade.venue.venue_down' },
        });
      if (!/\/venue\/trades(\?|$)/.test(r.url()) || !answeredAgain) return route.fallback();
      const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
      const [first, ...rest] = answer.json.value;
      return route.fulfill({
        status: answer.status,
        json: { ...answer.json, value: [{ ...first, price: NEW_PRICE, tradeId: `${first.tradeId}-after` }, ...rest] },
      });
    });
  });
  await page.evaluate(() => {
    window.__sameDesk = true;
  });

  const chart = page.getByTestId('perps-chart');
  const last = chart.getByTestId('perps-chart-last');
  const positions = page.getByTestId('perps-blotter').getByTestId('venue-positions');
  const row = positions.getByRole('row').filter({ hasText: 'BTC-PERP' }).first();
  await expect(row).toBeVisible();
  const priceBefore = (await last.textContent()).trim();
  expect(priceBefore).toMatch(/^\d[\d,]*(\.\d+)?$/);
  const sizeBefore = (await row.locator('[data-cell="size"]').textContent()).trim();
  expect(Number(sizeBefore.replace(/[^\d.]/g, ''))).toBeGreaterThan(0);

  const ticket = page.getByTestId('perps-ticket');
  await ticket.getByRole('combobox', { name: 'Order type', exact: true }).click();
  await ticket.getByRole('option', { name: 'Limit', exact: true }).click();
  await ticket.getByRole('textbox', { name: 'Price', exact: true }).fill('57125');
  await ticket.getByRole('textbox', { name: /^Size/ }).fill('0.37');

  const share = row.getByTestId('venue-close').locator('input');
  await share.fill('25');
  const deskAt = async () => (await page.getByTestId('perps-blotter').boundingBox()).y;
  const deskBefore = await deskAt();

  const down = page.getByTestId('venue-read-problem');
  const warnedBefore = await down.allTextContents();
  expect(warnedBefore.join(' ')).not.toMatch(/is down|isn’t answering|hasn’t answered/);

  silent = true;
  const outage = down.filter({ hasText: 'isn’t answering' });
  await expect(outage).toHaveCount(1);
  await expect(outage.getByRole('button', { name: 'Try again', exact: true })).toBeVisible();
  const notRead = page.getByTestId('venue-read-missing');
  await expect(notRead.first()).toBeVisible();
  for (const each of await notRead.allTextContents()) expect(each).toBe('Not read.');
  const unread = (panel) =>
    panel
      .getByTestId('venue-read-problem')
      .filter({ hasText: 'isn’t answering' })
      .or(panel.getByTestId('venue-read-missing').filter({ hasText: /^Not read\.$/ }))
      .first();
  const lastSaid = positions.getByTestId('venue-last-said');
  await expect(lastSaid).toContainText('Not current: the venue last answered');
  await expect(unread(chart)).toBeVisible();
  expect(await deskAt()).toBe(deskBefore);
  await expect(row).toBeVisible();
  await expect(row.locator('[data-cell="size"]')).toHaveText(sizeBefore);
  await expect(positions.getByTestId('perps-empty-positions')).toHaveCount(0);
  await expect(positions).not.toContainText(/no (open )?positions?\b/i);

  await page.clock.setFixedTime(new Date(DEMO_NOW + 120_000));
  await expect(lastSaid).toContainText('2 min');
  await expect(page.getByTestId('venue-last-said').filter({ hasNotText: '2 min' })).toHaveCount(0);
  await expect(row).toBeVisible();
  await expect(row.locator('[data-cell="size"]')).toHaveText(sizeBefore);
  await expect(share).toHaveValue('25');
  await expect(outage).toHaveCount(1);
  expect(await deskAt()).toBe(deskBefore);
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/venue-silent-position-kept.png` });
  await expect(positions.getByTestId('perps-empty-positions')).toHaveCount(0);
  await expect(positions).not.toContainText(/no (open )?positions?\b/i);
  await expect(positions.getByTestId('venue-positions-loading')).toHaveCount(0);
  await expect(last).not.toHaveText(priceBefore);

  answeredAgain = true;
  silent = false;
  await expect(last).toHaveText('61,234.5');
  await expect(outage).toHaveCount(0);
  await expect(lastSaid).toHaveCount(0);
  await expect(share).toHaveValue('25');
  expect(await deskAt()).toBe(deskBefore);
  await expect(notRead).toHaveCount(0);
  await expect(row).toBeVisible();
  await expect(row.locator('[data-cell="size"]')).toHaveText(sizeBefore);
  await expect.poll(() => down.allTextContents()).toEqual(warnedBefore);
  expect(await page.evaluate(() => window.__sameDesk)).toBe(true);

  await expect(ticket.getByRole('textbox', { name: 'Price', exact: true })).toHaveValue('57125');
  await expect(ticket.getByRole('textbox', { name: /^Size/ })).toHaveValue('0.37');
});
