import { node, showPart, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

// The venue's list of markets answers 503 from the first load: the desk stays, drawn from the venue's public market list,
// with the open position's Close key, each open order's Cancel key, a plain line saying the list didn't load, and Try
// again, which reads the list once more. At a phone and at a computer.
for (const [name, size] of [
  ['390x844', { width: 390, height: 844 }],
  ['1440x900', { width: 1440, height: 900 }],
]) {
  test(`desk at ${name}: with the list of markets unreadable, positions keep Close and open orders keep Cancel, with Try again`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
    });
    let marketReads = 0;
    await page.route(
      (url) => url.pathname === '/api/v1/venue/markets',
      (route) => {
        marketReads += 1;
        return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ message: 'TEST no answer' }) });
      },
    );
    await page.goto('/trade/futures');
    await connectDeskWallet(page);
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

    const unread = page.getByTestId('venue-markets-unread');
    await expect(unread).toBeVisible();
    await expect(unread).toContainText('The list of markets didn’t load. Your positions and open orders are below');
    await expect(page.locator('[data-testid="if-futures"][data-listing="public"]')).toBeVisible();

    const phone = size.width < 600;
    if (phone) await showPart(page, 'Positions');
    const blotter = page.getByTestId('perps-blotter');
    const close = blotter.locator('tr[data-symbol="BTC-PERP"] [data-testid="venue-close"]').getByRole('button', { name: /^Close \d+%$/ });
    await expect(close).toBeVisible();
    await expect(close).toBeEnabled();

    await blotter.locator('.lit-segmented > button', { hasText: /^Open orders/ }).click();
    const orders = blotter.getByTestId('venue-open-orders').locator('tbody tr[data-client-order-id]');
    await expect(orders.first()).toBeVisible();
    const cancel = orders.first().getByRole('button', { name: /^Cancel/ });
    await expect(cancel).toBeVisible();
    await expect(cancel).toBeEnabled();

    const before = marketReads;
    await page.getByTestId('venue-markets-retry').click();
    await expect.poll(() => marketReads).toBeGreaterThan(before);
    await expect(page.getByTestId('venue-markets-unread')).toBeVisible();
  });
}
