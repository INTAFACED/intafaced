import { deskRoles, openOwnDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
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

// Catches: a heading whose drag area is smaller or larger than the heading itself, or a drag that no longer moves the column
test('desk at 1710x985: a column heading is a drag area as large as itself, and moves its column', async ({ page }) => {
  await openOwnDesk(page, 1710, 985);
  const table = orders(page);
  await expect(table).toBeVisible();
  const drag = (key) => table.locator(`th[data-col-key="${key}"] > .lt-col-drag`);
  await expect(table.locator('th[data-col-key="market"] > .lt-col-drag')).toHaveCount(0);
  const area = drag('status');
  const roles = await deskRoles(page);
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
  ).toEqual({ height: roles.control, fills: true, font: `${roles.micro} 400`, corners: '0px', motion: 'still' });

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

  await table.locator('th[data-col-key="side"] .lt-sort').click();
  await expect(table.locator('th[data-col-key="side"]')).not.toHaveAttribute('aria-sort', sortedBefore ?? 'none');
  expect(await heads(table)).toEqual(after);
});

test('phone at 390x844: no column heading drag area shows (issue 13829)', async ({ page }) => {
  await openOwnDesk(page, 390, 844);
  const areas = page.locator('.lt-col-drag');
  expect(await areas.count()).toBeGreaterThan(0);
  expect(
    await areas.evaluateAll((els) => els.filter((el) => el.getClientRects().length > 0 && el.getBoundingClientRect().width > 1).length),
  ).toBe(0);
});
