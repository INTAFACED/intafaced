import { openDesk, routeDeskSettings, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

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

    await expect(tabs.getByRole('button')).toHaveText(['Chart', 'Order', 'Positions', 'Markets']);
    await shown('Chart');
    await expect(page.getByTestId('pc-host')).toBeVisible();
    await expect(markets).toBeHidden();

    for (const part of ['Order', 'Positions', 'Markets', 'Chart']) {
      await showPart(page, part);
      await shown(part);
      expect(await sideways(), `${part} scrolls sideways`).toBeLessThanOrEqual(0);
      expect(await pairs(), `${part}: one Long and Short`).toBe(1);
    }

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

    await showPart(page, 'Chart');
    const plot = await page.getByTestId('pc-host').boundingBox();
    expect(plot.width).toBeGreaterThan(200);
    await expect(page.getByTestId('pc-host').locator('canvas').first()).toBeVisible();

    await showPart(page, 'Markets');
    await markets
      .getByRole('button', { name: /^ETH-PERP · / })
      .first()
      .click();
    await shown('Chart');
    await expect(page.getByTestId('perps-chart')).toContainText('ETH-PERP');

    await showPart(page, 'Positions');
    await expect(page.getByTestId('venue-phone-bar')).toBeVisible();
    await page.getByTestId('perps-blotter').locator('input:visible').first().focus();
    await expect(page.getByTestId('venue-phone-bar')).toBeHidden();
    await page.evaluate(() => document.activeElement?.blur());
    await expect(page.getByTestId('venue-phone-bar')).toBeVisible();

    await page.setViewportSize({ width: height, height: width });
    await shown('Positions');
    expect(await sideways()).toBeLessThanOrEqual(0);
    if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/phone-parts-${width}.png` });
  });
}

// Catches: the positions address opening a phone on the chart, or falling back to it when the person's saved layout lands
// after the desk opened (#16797); types and the tab tests don't see the address, and the journeys open it on a desktop.
test('desk at 390x844: /trade/positions opens on Positions, also when the saved layout lands late, until another layout is pressed', async ({
  page,
}) => {
  const panel = (type, x, w) => ({ id: type, type, settings: {}, grid: { x, y: 0, w, h: 24 } });
  const desk = { v: 2, columns: 24, panels: [panel('chart', 0, 18), panel('positions', 18, 6)] };
  const saved = ['Mine', 'Other'].map((name) => ({ id: name.toLowerCase(), name, savedAt: '2026-01-01T00:00:00.000Z', desk }));
  const value = { layouts: [], active: null, deleted: [], perps: { active: 'mine', layouts: saved } };
  let land = () => {};
  const landed = new Promise((resolve) => (land = resolve));
  await openDesk(
    page,
    390,
    844,
    async () => {
      await routeDeskSettings(page, 'trade.desk.layouts', value);
      await page.route(/\/preferences\.get(\?|$)/, async (route) => {
        await landed;
        await route.fallback();
      });
    },
    '/trade/positions',
  );
  const frame = page.getByTestId('perps-frame');
  const layouts = page.getByTestId('perps-layouts');
  const mine = layouts.getByRole('button', { name: 'Mine', exact: true });
  await expect(frame).toHaveAttribute('data-tab', 'positions');
  await expect(page.getByTestId('perps-blotter')).toBeInViewport();
  await expect(mine).toHaveCount(0);
  land();
  await expect(mine).toHaveAttribute('aria-current', 'true');
  await expect(frame).toHaveAttribute('data-tab', 'positions');

  await layouts.getByRole('button', { name: 'Other', exact: true }).click();
  await expect(frame).toHaveAttribute('data-tab', 'chart');
});
