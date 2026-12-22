import { openTwoPageDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

test('desk at 1440x900: in a saved layout of two pages, a press that starts before the last column comes to rest still presses its key', async ({
  page,
}) => {
  await openTwoPageDesk(page, 1440, 900);
  const ticket = page.getByTestId('perps-ticket');
  await expect(ticket).not.toBeInViewport();
  await ticket.scrollIntoViewIfNeeded();
  await expect(ticket).toBeInViewport({ ratio: 0.99 });
  const tab = page.getByTestId('perps-blotter').getByRole('button', { name: 'Open orders', exact: true });
  await expect(tab).toHaveAttribute('aria-pressed', 'false');

  await page.evaluate(() => {
    window.held = null;
    document.addEventListener(
      'scrollend',
      (e) => {
        if (!window.holding) return;
        e.stopImmediatePropagation();
        window.held = e.target;
      },
      true,
    );
    window.holding = true;
  });
  const at = await tab.evaluate((el) => {
    el.scrollIntoView({ block: 'center' });
    return el.closest('.pd-column').scrollTop;
  });
  expect(at).toBeGreaterThan(1);
  await page.waitForFunction(() => window.held !== null);
  const box = await tab.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.evaluate(async () => {
    window.holding = false;
    window.held.dispatchEvent(new Event('scrollend'));
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  });
  await page.mouse.up();

  await expect(tab).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('venue-open-orders')).toBeVisible();
  await expect.poll(() => tab.evaluate((el) => el.closest('.pd-column').scrollTop)).toBe(0);
  await expect(tab).toBeInViewport({ ratio: 1 });
});
