import { expect, test } from '@playwright/test';
import { openDesk, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

for (const { width, height } of [
  { width: 1710, height: 985 },
  { width: 390, height: 844 },
])
  test(`desk at ${width}x${height}: on the demo world a new Options layout lists the TEST contracts`, async ({ page }) => {
    await openDesk(page, width, height);
    await page.getByTestId('perps-layout-add').first().click();
    await page.getByTestId('perps-preset-options').first().click();
    if (width < 1024) await showPart(page, 'Options');
    const chain = page.getByTestId('perps-option-chain');
    const contract = chain.locator('[data-symbol="TEST-BTC-25DEC26-60000-C"]');
    await expect(contract.getByRole('button', { name: /at 1,890 TEST$/ })).toBeVisible();
    await expect(chain.getByText('No option contract is listed', { exact: true })).toHaveCount(0);
    await expect(chain.getByRole('combobox').first()).toBeVisible();
  });
