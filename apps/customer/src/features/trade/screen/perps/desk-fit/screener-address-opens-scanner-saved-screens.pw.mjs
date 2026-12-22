import { expect, test } from '@playwright/test';
import { connectDeskWallet, openTradeDesk, publishLiveFigures, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

const savedKey = (page) => page.getByTestId('perps-scanner').getByTestId('perps-scan-saved');

for (const [width, height] of [
  [1440, 900],
  [390, 844],
]) {
  test(`desk at ${width}x${height}: /trade/screener opens the Scanner layout with the person's saved screens`, async ({ page }) => {
    await openTradeDesk(page, width, height, () => publishLiveFigures(page));
    await page.getByTestId('perps-layouts').getByRole('button', { name: 'Scanner', exact: true }).click();
    if (width < 1024) await showPart(page, 'Markets');
    const scan = page.getByTestId('perps-scanner').getByTestId('perps-scan');
    await scan.scrollIntoViewIfNeeded();

    await scan.getByRole('button', { name: 'Add filter', exact: true }).click();
    const form = page.getByRole('form', { name: 'Screen filters' });
    await form.getByRole('combobox', { name: 'Market kind' }).selectOption({ label: 'Spot' });
    await form.getByRole('combobox', { name: 'Quote' }).selectOption({ label: 'USDC' });
    await form.getByRole('button', { name: 'Apply', exact: true }).click();
    await savedKey(page).click();
    await page.getByRole('textbox', { name: 'Screen name' }).fill('USDC spot');
    await page.getByRole('button', { name: 'Save screen' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Saved USDC spot' })).toBeVisible();
    await page.keyboard.press('Escape');

    const tabs = page.getByTestId('perps-layouts');
    const scannerTab = tabs.locator('.tab-main', { hasText: 'Scanner' });
    await tabs.locator('.tab-main', { hasText: 'Trade' }).first().click();
    await expect(scannerTab).not.toHaveAttribute('aria-current', 'true');
    await page.goto('/trade/screener');
    await connectDeskWallet(page);
    await expect.poll(() => new URL(page.url()).pathname).toBe('/trade/futures');
    expect(new URL(page.url()).searchParams.get('open')).toBe('scanner');
    await expect(scannerTab).toHaveAttribute('aria-current', 'true');
    if (width < 1024) await showPart(page, 'Markets');
    const opened = page.getByTestId('perps-scanner').getByTestId('perps-scan');
    await opened.scrollIntoViewIfNeeded();
    await expect(opened).toBeVisible();

    await savedKey(page).click();
    const saved = page.getByRole('combobox', { name: 'Saved screens' });
    await expect(saved.locator('option', { hasText: 'USDC spot' })).toHaveCount(1);
    await saved.selectOption({ label: 'USDC spot' });
    await page.keyboard.press('Escape');
    await expect(opened).toHaveAttribute('data-kind', 'spot');
    await expect(opened.getByTestId('perps-scan-applied')).toContainText('Quote USDC');
    await expect(savedKey(page)).toContainText('USDC spot');
    const inside = await savedKey(page).boundingBox();
    expect(inside, 'the saved screen key is drawn').not.toBeNull();
    expect(inside.x + inside.width, 'the saved screen key ends inside the window').toBeLessThanOrEqual(width + 0.5);
  });
}
