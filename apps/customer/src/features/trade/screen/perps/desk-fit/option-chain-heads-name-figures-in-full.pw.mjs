import { expect, test } from '@playwright/test';
import { openDesk, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

// The options chain names its figure columns as the redesign's options picture does (S02, issue 12921): Volume, Open
// interest, Chance of profit, each whole in its column, where the chain has room (1710x985: 130 a column). A narrower
// chain (1440x900, a phone) draws the short names instead, each whole, never a full name cut.
for (const { width, height, full } of [
  { width: 1710, height: 985, full: true },
  { width: 1440, height: 900, full: false },
  { width: 390, height: 844, full: false },
])
  test(`desk at ${width}x${height}: the chain's figure columns are named ${full ? 'in full' : 'short'}, each whole`, async ({ page }) => {
    await openDesk(page, width, height);
    await page.getByTestId('perps-layout-add').first().click();
    await page.getByTestId('perps-preset-options').first().click();
    if (width < 1024) await showPart(page, 'Options');
    const chain = page.getByTestId('perps-option-chain');
    await expect(chain.getByRole('columnheader').nth(2)).toBeVisible();
    const drawn = await chain.evaluate((root) =>
      [...root.querySelectorAll('.chain-head [role="columnheader"]')].slice(2, 6).map((cell) => {
        // The words the eye sees: the one name whose box is drawn, and whether it fits its column.
        const shown = [...cell.children].find((name) => name.getBoundingClientRect().width > 1);
        return {
          words: shown?.textContent ?? '',
          whole: shown ? shown.getBoundingClientRect().width <= cell.getBoundingClientRect().width + 0.5 : false,
        };
      }),
    );
    expect(drawn).toEqual(
      (full ? ['Volume', 'Open interest', 'Chance of profit', 'Delta'] : ['Vol', 'OI', 'COP', 'Delta']).map((words) => ({
        words,
        whole: true,
      })),
    );
    // A screen reader reads the full names at every width.
    await expect(chain.getByRole('columnheader', { name: 'Chance of profit' })).toHaveCount(1);
  });
