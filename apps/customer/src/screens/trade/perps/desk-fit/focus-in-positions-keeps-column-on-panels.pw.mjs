import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// Issue 13830: Trade's positions sit at the foot of the last column's docked panels, just above the order ticket below the
// window. A key that opens a form in the positions focuses its field and centres it (a position's Margin: `useFocusOn`,
// block centre), which scrolls the column a little way down towards the ticket. The column then rests on the panels the
// focused field is in, never on the ticket with the field out of view. A turn of the wheel still goes the way it turned.
test('desk at 1440x900: a field focused and centred in the positions keeps the last column on its panels, the field in view', async ({
  page,
}) => {
  await openDesk(page, 1440, 900);
  const ticket = page.getByTestId('perps-ticket');
  await expect(ticket).not.toBeInViewport();
  const field = page.getByTestId('perps-blotter').getByRole('button', { name: 'Panel menu' });
  const at = await field.evaluate((el) => {
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: 'center' });
    return el.closest('.pd-column').scrollTop;
  });
  // The centring moved the column part of the way down: what the column does next is what this checks.
  expect(at).toBeGreaterThan(1);
  await expect(field).toBeFocused();
  await expect.poll(() => field.evaluate((el) => el.closest('.pd-column').scrollTop)).toBe(0);
  await expect(field).toBeInViewport({ ratio: 1 });
  await expect(ticket).not.toBeInViewport();
  // The wheel, after: one turn down rests on the whole ticket, the focus where it was.
  const head = await page.getByTestId('perps-blotter').locator('header').first().boundingBox();
  await page.mouse.move(head.x + head.width / 2, head.y + head.height / 2);
  await page.mouse.wheel(0, 100);
  await expect(ticket).toBeInViewport({ ratio: 0.99 });
});
