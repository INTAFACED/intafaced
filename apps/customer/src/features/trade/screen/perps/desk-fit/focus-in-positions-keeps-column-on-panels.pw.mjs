import { openTwoPageDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

test('desk at 1440x900: in a saved layout of two pages, a field focused and centred in the positions keeps the last column on its panels, the field in view', async ({
  page,
}) => {
  await openTwoPageDesk(page, 1440, 900);
  const ticket = page.getByTestId('perps-ticket');
  await expect(ticket).not.toBeInViewport();
  const field = page.getByTestId('perps-blotter').getByRole('button', { name: 'Panel menu' });
  const at = await field.evaluate((el) => {
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: 'center' });
    return el.closest('.pd-column').scrollTop;
  });
  expect(at).toBeGreaterThan(1);
  await expect(field).toBeFocused();
  await expect.poll(() => field.evaluate((el) => el.closest('.pd-column').scrollTop)).toBe(0);
  await expect(field).toBeInViewport({ ratio: 1 });
  await expect(ticket).not.toBeInViewport();
  const head = await page.getByTestId('perps-blotter').locator('header').first().boundingBox();
  await page.mouse.move(head.x + head.width / 2, head.y + head.height / 2);
  await page.mouse.wheel(0, 100);
  await expect(ticket).toBeInViewport({ ratio: 0.99 });
});
