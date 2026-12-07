import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// Issue 14624: Trade's last column rests on its docked panels or on the order ticket below the window, never between them
// (restWhole in frame/DeskGrid.tsx). A scroll that brings a key into view, then comes to rest after the pointer is
// pressed on it, moved the column under the held pointer: the press ended elsewhere and the key was never pressed (the
// positions panel's Open orders tab, in J-derivatives-02 #5). The column now waits for the pointer to let go, then rests.
test('desk at 1440x900: a press that starts before the last column comes to rest still presses its key', async ({ page }) => {
  await openDesk(page, 1440, 900);
  const ticket = page.getByTestId('perps-ticket');
  await ticket.scrollIntoViewIfNeeded();
  await expect(ticket).toBeInViewport({ ratio: 0.99 });
  const tab = page.getByTestId('venue-blotter').getByRole('button', { name: 'Open orders', exact: true });
  await expect(tab).toHaveAttribute('aria-pressed', 'false');

  // The column's scroll comes to rest only once the pointer is down: its scrollend is held back until then.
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
  // Let go, the column rests whole on the panels holding the pressed key.
  await expect.poll(() => tab.evaluate((el) => el.closest('.pd-column').scrollTop)).toBe(0);
  await expect(tab).toBeInViewport({ ratio: 1 });
});
