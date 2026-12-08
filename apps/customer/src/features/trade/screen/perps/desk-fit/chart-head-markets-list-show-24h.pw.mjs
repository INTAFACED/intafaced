import { routeDayTicker, across, node, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

// The new desk at the two computer sizes the beta is used at: one day's change, open orders' keys, a small scanner, the minimum.
const DESK_SIZES = [
  [1710, 985],
  [1440, 900],
];

async function prepareDesk(page, width, height) {
  await page.setViewportSize({ width, height });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
}

async function deskReady(page) {
  await page.goto('/trade/futures');
  await connectDeskWallet(page);
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
}

for (const [width, height] of DESK_SIZES) {
  test(`desk at ${width}x${height}: the chart head and the markets list show one 24h change for a market, named 24h`, async ({ page }) => {
    await prepareDesk(page, width, height);
    await routeDayTicker(page);
    await deskReady(page);
    const head = page.getByTestId('perps-chart').getByTestId('perps-chart-change');
    await expect(head).toHaveText('−3,813 (−6.09%) 24h');
    const row = page.getByTestId('perps-watchlist').locator('[data-symbol="BTC-PERP"]');
    await expect(row).toContainText('−3,813');
    await expect(row).toContainText('−6.09%');
    const columns = page.getByTestId('perps-watchlist').getByRole('columnheader');
    await expect(columns.filter({ hasText: /^24h chg$/ })).toHaveCount(1);
    await expect(columns.filter({ hasText: /^24h %$/ })).toHaveCount(1);
  });

  test(`desk at ${width}x${height}: each open order's Edit and Cancel show inside the positions panel`, async ({ page }) => {
    await prepareDesk(page, width, height);
    await deskReady(page);
    const panel = page.getByTestId('perps-frame').locator('[data-type="positions"]');
    await panel.getByText('Open orders', { exact: true }).click();
    const orders = panel.getByTestId('venue-open-orders');
    await expect(orders.getByRole('button', { name: 'Cancel', exact: true })).toHaveCount(3);
    const box = await panel.boundingBox();
    for (const key of [
      ...(await orders.getByRole('button', { name: /^Edit order/ }).all()),
      ...(await orders.getByRole('button', { name: 'Cancel', exact: true }).all()),
    ]) {
      const at = await key.boundingBox();
      expect(across(at, box), `${await key.textContent()} at ${JSON.stringify(at)} inside ${JSON.stringify(box)}`).toBe(true);
      // Nothing is drawn over the key: a press lands on it.
      const top = await key.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      });
      expect(top, `${await key.textContent()} is the topmost thing at its middle`).toBe(true);
    }
  });

  test(`desk at ${width}x${height}: a scanner added into a small slot keeps its title clear of its text`, async ({ page }) => {
    await prepareDesk(page, width, height);
    await deskReady(page);
    await page.getByTestId('perps-panel-add').click();
    await page.getByTestId('perps-gallery-scanner').click();
    await page.keyboard.press('Escape');
    const scan = page.getByTestId('perps-scan');
    await expect(scan.locator('.scan-empty')).toBeVisible();
    const { title, parts } = await scan.evaluate((el) => {
      const box = (n) => {
        const r = n.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom };
      };
      const empty = el.querySelector('.scan-empty');
      return { title: box(el.querySelector('.scan-title')), parts: [...empty.children].map(box) };
    });
    // Each part of the empty state starts below the title, never risen under it.
    for (const part of parts) expect(part.top, JSON.stringify({ title, part })).toBeGreaterThanOrEqual(title.bottom - 0.5);
  });

  test(`desk at ${width}x${height}: a book size lowered under the venue's minimum, or a size typed under it, says so on the ticket, before any review`, async ({
    page,
  }) => {
    await prepareDesk(page, width, height);
    await deskReady(page);
    if (width === 1440) await page.getByTestId('venue-book-tape-toggle').click();
    const ask = page.getByTestId('perps-book-row').filter({ hasText: '58,878' }).first();
    // 58,878 rests past the five levels the book opens at: Zoom out shows the ten the desk reads.
    await page.getByTestId('perps-book-zoom-out').click();
    const size = page.getByTestId('perps-book-size');
    await expect(size.locator('input')).toHaveValue('0.00018');
    await size.getByRole('button', { name: 'Less BTC' }).click({ clickCount: 2 });
    await expect(size.locator('input')).toHaveValue('0.00016');
    await ask.getByRole('button').first().click();
    const ticket = page
      .getByRole('dialog', { name: /Order ticket/ })
      .or(page.getByTestId('perps-ticket'))
      .first();
    // 0.00016 BTC at 58,878 is 9.42048 USDC; the venue's smallest order is 10 USDC, 17 lots here.
    const under = 'Under the venue’s smallest order: 0.00017 BTC, which is 10.00926 USDC at this price.';
    await expect(ticket.getByRole('alert').filter({ hasText: under })).toHaveText(`${under} Nothing was sent.`);
    await expect(page.getByRole('dialog', { name: /Review/ })).toHaveCount(0);
    await ticket.getByRole('textbox', { name: 'Size (BTC)', exact: true }).fill('0.00002');
    await expect(ticket.getByTestId('venue-ticket-below-minimum')).toHaveText(under);
  });
}
