import { openDesk, openTradeDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

const orders = (page) => page.locator('[data-panel="orders"] .lt-table[data-view]').first();
const heads = (table) => table.locator(':scope > thead > tr > th').evaluateAll((ths) => ths.map((th) => th.dataset.colKey));
const sortState = (table) => table.locator(':scope > thead > tr > th').evaluateAll((ths) => ths.map((th) => th.getAttribute('aria-sort')));
const look = (locator) =>
  locator.evaluate((el) => {
    const s = getComputedStyle(el);
    return {
      fill: `${s.backgroundColor} ${s.backgroundImage}`,
      text: s.color,
      edge: `${s.borderTopColor} ${s.borderTopWidth} ${s.boxShadow}`,
    };
  });

test('desk at 1710x985: a column heading is a 30px drag area that moves its column (issue 13829)', async ({ page }) => {
  await openTradeDesk(page, 1710, 985);
  const table = orders(page);
  await expect.soft(table).toBeVisible();
  const drag = (key) => table.locator(`th[data-col-key="${key}"] > .lt-col-drag`);
  await expect.soft(table.locator('th[data-col-key="market"] > .lt-col-drag')).toHaveCount(0);
  const area = drag('status');
  expect.soft(
    await area.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      const th = el.parentElement.getBoundingClientRect();
      return {
        height: Math.round(r.height),
        fills: Math.round(r.width) === Math.round(th.width) && Math.round(r.height) === Math.round(th.height),
        font: `${Math.round(Number.parseFloat(s.fontSize))}px ${s.fontWeight}`,
        corners: s.borderTopLeftRadius,
        motion: s.transitionDuration.split(',').some((d) => Number.parseFloat(d) > 0) ? 'moves' : 'still',
      };
    }),
  ).toEqual({ height: 30, fills: true, font: '11px 500', corners: '0px', motion: 'still' });

  await page.mouse.move(1, 1);
  const rest = await look(area);
  await area.hover({ force: true });
  const over = await look(area);
  expect.soft(over.fill).not.toBe(rest.fill);
  expect.soft({ text: over.text, edge: over.edge }).toEqual({ text: rest.text, edge: rest.edge });
  await page.mouse.down();
  const held = await look(area);
  expect.soft(held.fill).not.toBe(rest.fill);
  expect.soft(held.fill).not.toBe(over.fill);
  expect.soft({ text: held.text, edge: held.edge }).toEqual({ text: rest.text, edge: rest.edge });
  await page.mouse.move(1, 1);
  await page.mouse.up();

  const before = await heads(table);
  expect.soft(before.indexOf('status')).toBeLessThan(before.indexOf('type'));
  const sorts = await sortState(table);
  const from = await drag('type').boundingBox();
  const onto = await drag('status').boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 - 10, from.y + from.height / 2, { steps: 3 });
  await expect.soft(table.locator('th[data-col-key="type"]')).toHaveAttribute('data-moving', '');
  await page.mouse.move(onto.x + onto.width / 4, onto.y + onto.height / 2, { steps: 5 });
  await expect.soft(table.locator('th[data-col-key="status"]')).toHaveAttribute('data-drop', 'before');
  await page.mouse.up();
  const after = await heads(table);
  expect.soft(after.indexOf('type')).toBe(after.indexOf('status') - 1);
  expect.soft(after.filter((k) => k !== 'type')).toEqual(before.filter((k) => k !== 'type'));
  await expect.soft(table.locator('th[data-moving], th[data-drop]')).toHaveCount(0);
  expect.soft(sorts).toEqual(await sortState(table));
  const sortedBefore = await table.locator('th[data-col-key="side"]').getAttribute('aria-sort');

  await table.locator('th[data-col-key="side"] .lt-sort').click();
  await expect.soft(table.locator('th[data-col-key="side"]')).not.toHaveAttribute('aria-sort', sortedBefore ?? 'none');
  expect.soft(await heads(table)).toEqual(after);
});

test('phone at 390x844: no column heading drag area shows (issue 13829)', async ({ page }) => {
  await openDesk(page, 390, 844);
  const areas = page.locator('.lt-col-drag');
  expect.soft(await areas.count()).toBeGreaterThan(0);
  expect.soft(
    await areas.evaluateAll((els) => els.filter((el) => el.getClientRects().length > 0 && el.getBoundingClientRect().width > 1).length),
  ).toBe(0);
});
