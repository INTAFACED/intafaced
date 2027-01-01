// World: none
import { test, expect } from './journey.mjs';

// For one run only (#22209): the app's own reload paths, set off on purpose, in a walk that then fails.
test('a page that breaks and loads itself again is named', async ({ page }) => {
  await page.goto('/trade/futures?symbol=ETH-PERP');
  await expect(page.getByRole('button', { name: 'Search' }).first()).toBeVisible({ timeout: 30_000 });
  const again = page.waitForRequest((one) => one.isNavigationRequest());
  await page.evaluate(() => {
    setTimeout(() => {
      throw new Error('broke on purpose');
    });
    setTimeout(() => dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })), 200);
  });
  await again;
  expect('the walk').toBe('red on purpose');
});
test('a walk that passes says nothing', async ({ page }) => {
  await page.goto('/trade/futures');
});
