import { node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../tests/demo-world/page.mjs';
import { DEMO_NOW, demoAnswer } from '../../../../../tests/demo-world/index.mjs';

useDemoNode();

// An order the venue refuses twice over, a price outside its band and a size above its largest order: with both refusals
// and the split offer showing, the ticket's fields keep a usable height and take a click, so the price can be moved to the
// band's edge and the order reviewed again (issue 12756).
for (const [width, height, place] of [
  [1280, 800, 'docked'],
  [1440, 900, 'docked'],
  [1440, 900, 'over the desk'],
]) {
  test(`desk at ${width}x${height}: a refused order keeps its fields and Review within reach to correct it, the ticket ${place}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
    });
    // The wallet signs each order, so Review is open without a trading session.
    await page.route(/\/api\/v1\/venue\/status(\?|$)/, (route) => {
      const r = route.request();
      const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
      if (!answer) return route.fallback();
      return route.fulfill({ status: answer.status, json: { ...answer.json, tradesSignedBy: 'owner_wallet' } });
    });
    await page.route(/\/api\/v1\/venue\/markets(\?|$)/, (route) => {
      const r = route.request();
      const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
      if (!answer) return route.fallback();
      const width = { widthBps: '500', usualWidthBps: '500', widened: false, reason: null };
      const band = { ...width, bandReference: '60000', bandLow: '57000', bandHigh: '63000' };
      const value = answer.json.value.map((m) =>
        m.symbol === 'BTC-PERP' ? { ...m, priceBand: { known: true, value: band }, maxOrderQty: '1', maxOrderNotional: null } : m,
      );
      return route.fulfill({ status: answer.status, json: { ...answer.json, value } });
    });
    await page.goto('/trade/perps');
    await connectDemoWallet(page, { signedIn: true });
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

    // Chart focus has the ticket in the window; Options has it below, so an order opens it over the desk.
    const layout = place === 'docked' ? 'Chart focus' : 'Options';
    await page.getByTestId('perps-layouts').getByRole('button', { name: layout, exact: true }).click();
    if (place !== 'docked') await page.getByTestId('perps-chart-long').click();
    await expect(page.getByTestId('perps-floating-ticket')).toHaveCount(place === 'docked' ? 0 : 1);
    const ticket = page.getByTestId('perps-ticket');
    await ticket.getByRole('combobox', { name: 'Order type', exact: true }).click();
    await ticket.getByRole('option', { name: 'Limit', exact: true }).click();
    await ticket.getByRole('textbox', { name: 'Price', exact: true }).fill('50000');
    await ticket.getByRole('textbox', { name: /^Size/ }).fill('2');
    const review = ticket.getByRole('button', { name: 'Review long' });
    await expect(review).toBeInViewport({ ratio: 0.95 });
    await review.click({ timeout: 5_000 });
    const bandRefusal = ticket.locator('[data-code="trade.venue.price_outside_venue_band"]');
    // Both refusals come into view by themselves.
    await expect(bandRefusal).toBeInViewport({ ratio: 0.95 });
    await expect(ticket.locator('[data-code="trade.venue.order_above_venue_max"]')).toBeInViewport({ ratio: 0.95 });
    await expect(ticket.getByTestId('venue-split-offer')).toBeVisible();

    // Room for three rows of the ticket at least: a field, its words and the next one.
    const fields = await ticket.locator('.pdt-fields').boundingBox();
    expect(fields.height, 'the fields keep a usable height under the refusals').toBeGreaterThanOrEqual(9 * 16);
    await ticket.getByRole('switch', { name: 'Move a price outside the band to its edge' }).click({ timeout: 5_000 });
    await expect(bandRefusal).toHaveCount(0);
    await review.click({ timeout: 5_000 });
    await expect(ticket.getByTestId('venue-price-moved')).toContainText('57000');
    await expect(ticket.getByTestId('venue-split-offer').getByRole('button')).toBeEnabled();
  });
}
