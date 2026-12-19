import { expect, test } from '@playwright/test';
import { deskRoles, openOwnDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

const measure = (orders) =>
  orders.evaluate((panel) => {
    const words = (el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const r = range.getBoundingClientRect();
      return r.top + r.height / 2;
    };
    const sorted = panel.querySelector('thead th[aria-sort="ascending"] .lt-sort');
    const plain = panel.querySelector('thead th[aria-sort="none"] .lt-sort');
    const arrow = sorted.querySelector('.lt-arrow-up');
    const market = panel.querySelector('tbody tr td:first-child > bdi');
    const box = arrow.getBoundingClientRect();
    return {
      title: words(panel.closest('.pd-panel').querySelector('[data-panel-title]')),
      heading: words(sorted.firstChild),
      market: words(market),
      sortedColour: getComputedStyle(sorted).color,
      plainColour: getComputedStyle(plain).color,
      arrowColour: getComputedStyle(arrow).backgroundColor,
      arrow: { x: box.x, y: box.y, width: box.width, height: box.height },
      marketWeight: getComputedStyle(market).fontWeight,
    };
  });

async function arrowShape(page, box) {
  const png = await page.screenshot({ clip: { x: box.x - 1, y: box.y - 1, width: box.width + 2, height: box.height + 2 } });
  return page.evaluate(async (b64) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0);
    const { data, width, height } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    const lit = (y) => {
      let n = 0;
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        if ((data[i] + data[i + 1] + data[i + 2]) / 3 > 60) n++;
      }
      return n;
    };
    const widest = (from, to) => Math.max(...Array.from({ length: to - from }, (_, k) => lit(from + k)));
    return { top: widest(0, Math.ceil(height / 2)), bottom: widest(height - Math.floor(height / 3), height) };
  }, png.toString('base64'));
}

for (const [width, height] of [
  [1710, 985],
  [1440, 900],
]) {
  test(`desk at ${width}x${height}: Recent orders' headings sit right above the first order, the market bold, the sort mark a full arrow (#12921)`, async ({
    page,
  }) => {
    await openOwnDesk(page, width, height);
    const roles = await deskRoles(page);
    const orders = page.getByTestId('perps-recent-orders');
    await expect(orders.locator('tbody tr td:first-child > bdi').first()).toBeVisible();
    await expect(orders.locator('thead th[aria-sort="ascending"] .lt-arrow-up')).toBeVisible();
    const m = await measure(orders);

    const pitch = (roles.columns + roles.row) / 2;
    expect(Math.abs(m.market - m.heading - pitch), 'headings one row above the first order').toBeLessThanOrEqual(1.5);
    expect(m.heading - m.title, 'headings under the title').toBeGreaterThanOrEqual(roles.columns);
    expect(m.heading - m.title, 'headings under the title').toBeLessThanOrEqual(roles.head + 4);
    expect(m.marketWeight, 'the order’s market bold').toBe(roles.strong);
    expect(m.sortedColour, 'the sorted heading in the headings’ grey').toBe(m.plainColour);
    expect(m.arrowColour, 'its arrow in the same grey').toBe(m.plainColour);
    expect(m.arrow.height, 'the arrow a cap tall').toBeGreaterThanOrEqual(9);

    const shape = await arrowShape(page, m.arrow);
    expect(shape.top, `a full arrow, wide at its head and narrow at its stem: ${JSON.stringify(shape)}`).toBeGreaterThan(shape.bottom * 2);
  });
}
