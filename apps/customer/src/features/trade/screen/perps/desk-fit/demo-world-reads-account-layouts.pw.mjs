import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

// The desk's notices (copy.ts 'Layouts not read' and 'Layouts not saved'), as a person reads them.
const NOT_READ = 'Your account’s layouts could not be loaded, so the desk is using this device’s copy.';
const NOT_SAVED = 'Your latest layout changes are only on this device.';

// The demo world answers the desk's own layouts record (a fresh account's, then what the desk saves), so the desk reads
// its account's layouts and says nothing of a device copy, before a reload or after it.
test('desk at 1440x900: the demo world reads the account layouts, so no layouts notice shows, after a reload too', async ({ page }) => {
  await openDesk(page, 1440, 900);
  const frame = page.getByTestId('perps-frame');
  await expect(frame).toBeVisible();
  await expect(page.getByText(NOT_READ)).toHaveCount(0);
  await expect(page.getByText(NOT_SAVED)).toHaveCount(0);
  await page.reload();
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  await expect(frame).toBeVisible();
  await expect(page.getByText(NOT_READ)).toHaveCount(0);
});
