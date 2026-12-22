import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

for (const { width, height } of [
  { width: 1710, height: 985 },
  { width: 1440, height: 900 },
])
  test(`desk at ${width}x${height}: a contract with no strike says so and gives its whole name on a second line`, async ({ page }) => {
    await openDesk(page, width, height);
    await page.getByTestId('perps-layout-add').first().click();
    await page.getByTestId('perps-preset-options').first().click();
    const row = page.locator('.pdo .chain-row[data-symbol="TEST-BTC-NOTERMS-C"]').first();
    await row.scrollIntoViewIfNeeded();
    await expect(row).toBeVisible();
    const drawn = await row.evaluate((el) => {
      const cell = el.querySelector('.chain-strike');
      const full = el.querySelector('.chain-full-name');
      const lineHeight = parseFloat(getComputedStyle(cell).lineHeight);
      const struck = el.parentElement.querySelector('.chain-row:not([data-symbol="TEST-BTC-NOTERMS-C"])');
      return {
        text: cell.textContent,
        title: cell.getAttribute('title'),
        lines: Math.round(cell.getBoundingClientRect().height / lineHeight),
        name: full.innerText,
        nameCut: full.scrollWidth > full.clientWidth,
        nameUnder: full.getBoundingClientRect().top >= cell.getBoundingClientRect().bottom - 0.5,
        struckRowHeight: struck.getBoundingClientRect().height,
      };
    });
    expect(drawn.lines, JSON.stringify(drawn)).toBe(1);
    expect(drawn.struckRowHeight, JSON.stringify(drawn)).toBe(36);
    expect(drawn.text, JSON.stringify(drawn)).toBe('—');
    expect(drawn.title, JSON.stringify(drawn)).toBe('TEST-BTC-NOTERMS-C');
    expect(drawn, JSON.stringify(drawn)).toMatchObject({ name: 'TEST-BTC-NOTERMS-C', nameCut: false, nameUnder: true });
  });
