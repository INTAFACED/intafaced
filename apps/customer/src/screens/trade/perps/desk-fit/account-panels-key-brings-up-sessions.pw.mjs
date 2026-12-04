import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

test('desk at 1440x900 with a wallet and no trading session: the account panel’s key brings up the session’s own', async ({ page }) => {
  await openDesk(page, 1440, 900);
  // Options keeps its ticket, and the session's own key above it, below the window (Trade's is in the window: issue 13097).
  await page.getByTestId('perps-layouts').getByRole('button', { name: 'Options', exact: true }).click();
  const start = page.getByRole('button', { name: 'Start trading session', exact: true });
  await expect(start).not.toBeInViewport();
  await page.getByTestId('perps-account').getByRole('button', { name: 'Start trading', exact: true }).click();
  await expect(start).toBeInViewport({ ratio: 1 });
  await expect(start).toBeFocused();
});
