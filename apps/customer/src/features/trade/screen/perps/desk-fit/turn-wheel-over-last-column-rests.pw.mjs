import { openDesk, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { DEMO_NOW } from '../../../../../../tests/demo-world/index.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

const MY_TWO_PAGES = {
  id: 'my-two-pages',
  name: 'My two pages',
  savedAt: new Date(DEMO_NOW - 86_400_000).toISOString(),
  desk: {
    v: 2,
    columns: 24,
    panels: [
      { id: 'chart', type: 'chart', settings: {}, grid: { x: 0, y: 0, w: 18, h: 24 } },
      { id: 'orders', type: 'orders', settings: {}, grid: { x: 18, y: 0, w: 6, h: 12 } },
      { id: 'positions', type: 'positions', settings: {}, grid: { x: 18, y: 12, w: 6, h: 12 } },
      { id: 'order', type: 'order-entry', settings: {}, grid: { x: 18, y: 24, w: 6, h: 24 } },
    ],
  },
};

test('desk at 1440x900: in a saved layout of two pages, one turn of the wheel over the last column rests on the whole order ticket, and one back on the panels above', async ({
  page,
}) => {
  await openDesk(page, 1440, 900, () =>
    routeDeskSettings(page, 'trade.desk.layouts', {
      layouts: [],
      active: null,
      deleted: [],
      perps: { active: MY_TWO_PAGES.id, layouts: [MY_TWO_PAGES] },
    }),
  );
  await page.getByTestId('perps-layouts').getByRole('button', { name: 'My two pages', exact: true }).click();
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
