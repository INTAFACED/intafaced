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

test('desk at 1710x985: the link square is a 44 by 32 key opening the groups to join (issue 13829)', async ({ page }) => {
  await openTradeDesk(page, 1710, 985);
  const ticket = page.getByTestId('perps-ticket');
  const key = ticket.locator('.pd-panel-head .pd-link-key');
  await expect.soft(key).toHaveCount(1);
  expect.soft(await measure(key)).toEqual({ width: 44, height: 32, corners: '0px', motion: 'still' });

  await key.scrollIntoViewIfNeeded();
  await expect.poll(async () => (await ticket.boundingBox()).y).toBeLessThan(985 / 2);

  await page.mouse.move(1, 1);
  const rest = await look(key);
  await key.hover();
  const over = await look(key);
  expect.soft(over.fill).not.toBe(rest.fill);
  expect.soft({ text: over.text, edge: over.edge }).toEqual({ text: rest.text, edge: rest.edge });
  await page.mouse.down();
  const held = await look(key);
  expect.soft(held.fill).not.toBe(rest.fill);
  expect.soft({ text: held.text, edge: held.edge }).toEqual({ text: rest.text, edge: rest.edge });
  await page.mouse.move(1, 1);
  await page.mouse.up();

  const chip = ticket.locator('.pd-panel-head .color-chip');
  const before = await chip.getAttribute('data-group');
  await key.click();
  const items = page.locator('[data-testid^="perps-ticket-link-"][data-testid$="-square"]');
  await expect.soft(items).toHaveCount(4);
  await expect.soft(page.getByRole('menuitem', { name: `Link group ${before} (in use)` })).toBeDisabled();
  const other = page.getByRole('menuitem', { name: /^Link to group \d$/ }).first();
  const n = (await other.textContent()).trim().slice(-1);
  await other.click();
  await expect.soft(chip).toHaveAttribute('data-group', n);
  expect.soft(n).not.toBe(before);
});

test('phone at 390x844: the link square key is whole and big enough for a finger (issue 13829)', async ({ page }) => {
  await openDesk(page, 390, 844);
  const key = page.locator('.pd-panel-head .pd-link-key').first();
  await key.scrollIntoViewIfNeeded();
  await expect.soft(key).toBeVisible();
  const box = await key.boundingBox();
  expect.soft(box.width).toBeGreaterThanOrEqual(44);
  expect.soft(box.height).toBeGreaterThanOrEqual(43);
  expect.soft(box.x).toBeGreaterThanOrEqual(0);
  expect.soft(box.x + box.width).toBeLessThanOrEqual(390);
});
