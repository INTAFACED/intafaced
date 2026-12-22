import { openTwoPageDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

test('desk at 1440x900: in a saved layout of two pages, one turn of the wheel over the last column rests on the whole order ticket, and one back on the panels above', async ({
  page,
}) => {
  await openTwoPageDesk(page, 1440, 900);
  const ticket = page.getByTestId('perps-ticket');
  const turn = async (over, by) => {
    const head = await page.getByTestId(over).locator('header').first().boundingBox();
    await page.mouse.move(head.x + head.width / 2, head.y + head.height / 2);
    await page.mouse.wheel(0, by);
  };
  await expect(ticket).not.toBeInViewport();
  await turn('perps-blotter', 100);
  await expect(ticket).toBeInViewport({ ratio: 0.99 });
  await turn('perps-ticket', -100);
  await expect(page.getByTestId('perps-orders')).toBeInViewport({ ratio: 0.99 });
  await expect(ticket).not.toBeInViewport();
});
