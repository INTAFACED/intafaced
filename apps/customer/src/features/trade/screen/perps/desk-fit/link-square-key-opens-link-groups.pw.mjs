import { openDesk, openTradeDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

const measure = (locator) =>
  locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return {
      width: Math.round(r.width),
      height: Math.round(r.height),
      corners: s.borderTopLeftRadius,
      motion: s.transitionDuration.split(',').some((d) => Number.parseFloat(d) > 0) ? 'moves' : 'still',
    };
  });
const look = (locator) =>
  locator.evaluate((el) => {
    const s = getComputedStyle(el);
    return {
      fill: `${s.backgroundColor} ${s.backgroundImage}`,
      text: s.color,
      edge: `${s.borderTopColor} ${s.borderTopWidth} ${s.boxShadow}`,
    };
  });

test('desk at 1710x985: the link square is a 24 by 28 key opening the groups to join (issue 13829)', async ({ page }) => {
  await openTradeDesk(page, 1710, 985);
  const ticket = page.getByTestId('perps-ticket');
  const key = ticket.locator('.pd-panel-head .pd-link-key');
  await expect(key).toHaveCount(1);
  expect(await measure(key)).toEqual({ width: 24, height: 28, corners: '4px', motion: 'still' });

  await key.scrollIntoViewIfNeeded();
  await expect.poll(async () => (await ticket.boundingBox()).y).toBeLessThan(985 / 2);

  await page.mouse.move(1, 1);
  const rest = await look(key);
  await key.hover();
  const over = await look(key);
  expect(over.fill).not.toBe(rest.fill);
  expect({ text: over.text, edge: over.edge }).toEqual({ text: rest.text, edge: rest.edge });
  await page.mouse.down();
  const held = await look(key);
  expect(held.fill).not.toBe(rest.fill);
  expect({ text: held.text, edge: held.edge }).toEqual({ text: rest.text, edge: rest.edge });
  await page.mouse.move(1, 1);
  await page.mouse.up();

  const chip = ticket.locator('.pd-panel-head .color-chip');
  const before = await chip.getAttribute('data-group');
  await key.click();
  const items = page.locator('[data-testid^="perps-ticket-link-"][data-testid$="-square"]');
  await expect(items).toHaveCount(4);
  await expect(page.getByRole('menuitemradio', { name: new RegExp(`^Link group ${before}\\b`) })).toHaveAttribute('aria-checked', 'true');
  expect(await items.locator('.color-chip').evaluateAll((all) => all.map((one) => one.dataset.group))).toEqual(['1', '2', '3', '4']);
  const other = page.getByRole('menuitemradio', { name: /^Link to group \d\b/ }).first();
  const n = await other.locator('.color-chip').getAttribute('data-group');
  await other.click();
  await expect(chip).toHaveAttribute('data-group', n);
  expect(n).not.toBe(before);
});

test('phone at 390x844: the link square key is whole and big enough for a finger (issue 13829)', async ({ page }) => {
  await openDesk(page, 390, 844);
  const key = page.locator('.pd-panel-head .pd-link-key').first();
  await key.scrollIntoViewIfNeeded();
  await expect(key).toBeVisible();
  const box = await key.boundingBox();
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(43);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
});
