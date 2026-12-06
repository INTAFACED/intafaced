import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// Issue 13829: an arranged desk table's column heading is the redesign's drag area. At its 1710x985 each free column's
// heading is a 40px cell, square-cornered and still, its words 13px bold; under the pointer and while pressed only its fill
// changes. Dragged along the heading row it moves its column there, and the table keeps the new order; a press that doesn't
// move still sorts. At phone size the heading row is hidden, so no drag area shows and none can be pressed by mistake.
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

test('desk at 1710x985: a column heading is a 40px drag area that moves its column (issue 13829)', async ({ page }) => {
  await openDesk(page, 1710, 985);
  const table = orders(page);
  await expect(table).toBeVisible();
  const drag = (key) => table.locator(`th[data-col-key="${key}"] > .lt-col-drag`);
  // Every free column has one, the fixed market column none.
  await expect(table.locator('th[data-col-key="market"] > .lt-col-drag')).toHaveCount(0);
  const area = drag('status');
  expect(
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
  ).toEqual({ height: 40, fills: true, font: '13px 700', corners: '0px', motion: 'still' });

  // The table's settings key in the header's start corner sits on the heading words' line.
  const middle = (box) => box.y + box.height / 2;
  const key = page.locator('[data-panel="orders"] .lt-table-tools[data-corner] .lt-table-key').first();
  const market = table.locator('th[data-col-key="market"] .lt-sort');
  expect(Math.abs(middle(await key.boundingBox()) - middle(await market.boundingBox()))).toBeLessThanOrEqual(2);

  // Under the pointer (on the heading's sort key, its middle) and while pressed, only the area's fill changes.
  await page.mouse.move(1, 1);
  const rest = await look(area);
  await area.hover({ force: true });
  const over = await look(area);
  expect(over.fill).not.toBe(rest.fill);
  expect({ text: over.text, edge: over.edge }).toEqual({ text: rest.text, edge: rest.edge });
  await page.mouse.down();
  const held = await look(area);
  expect(held.fill).not.toBe(rest.fill);
  expect(held.fill).not.toBe(over.fill);
  expect({ text: held.text, edge: held.edge }).toEqual({ text: rest.text, edge: rest.edge });
  await page.mouse.move(1, 1);
  await page.mouse.up();

  // Dragging Type onto Status's first half puts Type before Status, and the drag sorts nothing.
  const before = await heads(table);
  expect(before.indexOf('status')).toBeLessThan(before.indexOf('type'));
  const sorts = await sortState(table);
  const from = await drag('type').boundingBox();
  const onto = await drag('status').boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 - 10, from.y + from.height / 2, { steps: 3 });
  await expect(table.locator('th[data-col-key="type"]')).toHaveAttribute('data-moving', '');
  await page.mouse.move(onto.x + onto.width / 4, onto.y + onto.height / 2, { steps: 5 });
  await expect(table.locator('th[data-col-key="status"]')).toHaveAttribute('data-drop', 'before');
  await page.mouse.up();
  const after = await heads(table);
  expect(after.indexOf('type')).toBe(after.indexOf('status') - 1);
  expect(after.filter((k) => k !== 'type')).toEqual(before.filter((k) => k !== 'type'));
  await expect(table.locator('th[data-moving], th[data-drop]')).toHaveCount(0);
  expect(sorts).toEqual(await sortState(table));
  const sortedBefore = await table.locator('th[data-col-key="side"]').getAttribute('aria-sort');

  // A press that doesn't move still sorts by that column.
  await table.locator('th[data-col-key="side"] .lt-sort').click();
  await expect(table.locator('th[data-col-key="side"]')).not.toHaveAttribute('aria-sort', sortedBefore ?? 'none');
  expect(await heads(table)).toEqual(after);
});

test('phone at 390x844: no column heading drag area shows (issue 13829)', async ({ page }) => {
  await openDesk(page, 390, 844);
  const areas = page.locator('.lt-col-drag');
  expect(await areas.count()).toBeGreaterThan(0);
  expect(
    await areas.evaluateAll((els) => els.filter((el) => el.getClientRects().length > 0 && el.getBoundingClientRect().width > 1).length),
  ).toBe(0);
});
