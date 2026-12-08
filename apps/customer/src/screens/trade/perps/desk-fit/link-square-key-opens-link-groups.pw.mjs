import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// Issue 13829: a panel's link square is the redesign's key, not only a mark. At its 1710x985 it is the head's whole first
// cell, 44 wide and 43 tall, square-cornered and still; under the pointer and while pressed its fill alone changes. It
// opens the link groups the panel may join, and joining one there moves the panel into that group. At phone size the
// key is still whole and big enough for a finger.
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

test('desk at 1710x985: the link square is a 44 by 43 key opening the groups to join (issue 13829)', async ({ page }) => {
  await openDesk(page, 1710, 985);
  const ticket = page.getByTestId('perps-ticket');
  const key = ticket.locator('.pd-panel-head .pd-link-key');
  await expect(key).toHaveCount(1);
  expect(await measure(key)).toEqual({ width: 44, height: 43, corners: '0px', motion: 'still' });

  // Trade's ticket waits below the window (issue 13830): the column is scrolled to it and rests on it whole
  // (restWhole in frame/DeskGrid.tsx) before the pointer comes, so the key is not carried away from under it (issue 14032).
  await key.scrollIntoViewIfNeeded();
  await expect.poll(async () => (await ticket.boundingBox()).y).toBeLessThan(985 / 2);

  // Under the pointer and while pressed, only the fill changes.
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

  // It opens the groups; the one in use is named and can't be chosen again; joining another moves the panel there.
  const chip = ticket.locator('.pd-panel-head .color-chip');
  const before = await chip.getAttribute('data-group');
  await key.click();
  const items = page.locator('[data-testid^="perps-ticket-link-"][data-testid$="-square"]');
  await expect(items).toHaveCount(4);
  await expect(page.getByRole('menuitem', { name: `Link group ${before} (in use)` })).toBeDisabled();
  const other = page.getByRole('menuitem', { name: /^Link to group \d$/ }).first();
  const n = (await other.textContent()).trim().slice(-1);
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
