import { openDesk, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// Issue 12942: a phone's desk shows one part of its layout at a time, with a bar to switch, the chart first. An order is
// made ready and its Review reached, and an open order's Cancel reached, without the markets ever passing by; every part
// is one press away, nothing scrolls sideways, and exactly one Long and Short is in reach on each part.
for (const [width, height] of [
  [390, 844],
  [360, 780],
]) {
  test(`desk at ${width}x${height}: one part at a time, an order made and an open order's Cancel reached without passing the markets`, async ({
    page,
  }) => {
    await openDesk(page, width, height);
    const tabs = page.getByTestId('perps-phone-tabs');
    const shown = (name) => expect(tabs.getByRole('button', { name, exact: true })).toHaveAttribute('aria-pressed', 'true');
    const markets = page.getByTestId('perps-markets');
    const sideways = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    const pairs = () =>
      page.evaluate(
        () =>
          [
            '[data-testid="perps-chart-long"]',
            '[data-testid="perps-book-long"]',
            '[data-testid="venue-phone-bar"]',
            '[data-testid="perps-ticket"] [data-lit-part="sides"]',
          ].filter((q) => [...document.querySelectorAll(q)].some((el) => el.getBoundingClientRect().height > 0)).length,
      );

    // 1. The bar lists the Trade layout's parts in order, the chart shown, the rest not drawn on screen.
    await expect(tabs.getByRole('button')).toHaveText(['Chart', 'Order', 'Positions', 'Markets']);
    await shown('Chart');
    await expect(page.getByTestId('pc-host')).toBeVisible();
    await expect(markets).toBeHidden();

    // 2, 3. Every part is one press away; none scrolls sideways; each has exactly one Long and Short.
    for (const part of ['Order', 'Positions', 'Markets', 'Chart']) {
      await showPart(page, part);
      await shown(part);
      expect(await sideways(), `${part} scrolls sideways`).toBeLessThanOrEqual(0);
      expect(await pairs(), `${part}: one Long and Short`).toBe(1);
    }

    // 4. Long shows the ticket's part; a limit order is filled in and its Review is in reach, the markets never shown.
    await page.getByTestId('perps-chart-long').click();
    await shown('Order');
    const ticket = page.getByTestId('perps-ticket');
    await expect(ticket).toBeInViewport();
    await expect(markets).toBeHidden();
    await ticket.getByRole('combobox', { name: 'Order type', exact: true }).click();
    await ticket.getByRole('option', { name: 'Limit', exact: true }).click();
    await ticket.getByRole('textbox', { name: 'Price', exact: true }).fill('50000');
    await ticket.getByRole('textbox', { name: /^Size/ }).fill('0.01');
    const review = ticket.getByRole('button', { name: /^Review long/ });
    await review.scrollIntoViewIfNeeded();
    await expect(review).toBeInViewport({ ratio: 1 });
    await expect(markets).toBeHidden();

    // The open orders, and an order's Cancel, are one press away, clear of the foot's Long and Short.
    await showPart(page, 'Positions');
    const blotter = page.getByTestId('perps-blotter');
    await blotter.getByText('Open orders', { exact: true }).click();
    const cancel = blotter.getByRole('button', { name: 'Cancel', exact: true }).first();
    await cancel.evaluate((el) => el.scrollIntoView({ block: 'nearest' }));
    await expect(cancel).toBeInViewport({ ratio: 1 });
    await expect(markets).toBeHidden();
    const key = await cancel.boundingBox();
    const foot = await page.getByTestId('venue-phone-bar').boundingBox();
    expect(key.y + key.height, JSON.stringify({ key, foot })).toBeLessThanOrEqual(foot.y);
    // The foot's Long and Short sit above the app's dock, never over its doors (issue 13482).
    const dock = await page.locator('.mobile-doors').boundingBox();
    expect(foot.y + foot.height, JSON.stringify({ foot, dock })).toBeLessThanOrEqual(dock.y);

    // 5. The chart draws again after it was put away.
    await showPart(page, 'Chart');
    const plot = await page.getByTestId('pc-host').boundingBox();
    expect(plot.width).toBeGreaterThan(200);
    await expect(page.getByTestId('pc-host').locator('canvas').first()).toBeVisible();

    // 6. A market picked in the markets shows its chart.
    await showPart(page, 'Markets');
    await markets
      .getByRole('button', { name: /^ETH-PERP · / })
      .first()
      .click();
    await shown('Chart');
    await expect(page.getByTestId('perps-chart')).toContainText('ETH-PERP');

    // 8. A field being typed in hides the foot's Long and Short, so the keyboard covers nothing of it.
    await showPart(page, 'Positions');
    await expect(page.getByTestId('venue-phone-bar')).toBeVisible();
    await page.getByTestId('perps-blotter').locator('input:visible').first().focus();
    await expect(page.getByTestId('venue-phone-bar')).toBeHidden();
    await page.evaluate(() => document.activeElement?.blur());
    await expect(page.getByTestId('venue-phone-bar')).toBeVisible();

    // 7. Turned on its side the desk keeps its parts and the one shown, and nothing scrolls sideways.
    await page.setViewportSize({ width: height, height: width });
    await shown('Positions');
    expect(await sideways()).toBeLessThanOrEqual(0);
    if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/phone-parts-${width}.png` });
  });
}
