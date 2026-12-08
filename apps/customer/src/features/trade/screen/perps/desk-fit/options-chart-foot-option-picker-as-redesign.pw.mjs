// The redesign's options picture (S02, issue 12921), in a production build on the demo world (perps-fit.playwright.config.mjs):
// the chart's foot ends "Option ⇕  🔒 Auto-scale". The picker says what the chart panel draws, the contract picked in the
// chain or its underlying market. Measured on S02 at 1710x985: the word "Option" 13px bold, ending at 1116.5; the ⇕'s
// middle at 1133.25, 16.75 after it; the lock's middle at 1177.25, 44 after the ⇕'s. Checked on the Options layout at
// 1710x985 and 1440x900, where the foot stays whole on its one line.
import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

const footOf = (foot) =>
  foot.evaluate((row) => {
    const middleY = (el) => {
      const box = el.getBoundingClientRect();
      return box.top + box.height / 2;
    };
    const middle = (el) => {
      const box = el.getBoundingClientRect();
      return box.left + box.width / 2;
    };
    const key = row.querySelector('[data-testid="perps-chart-of-menu"]');
    const word = [...key.childNodes].find((n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim() !== '');
    const range = document.createRange();
    range.selectNodeContents(word);
    const style = getComputedStyle(key);
    const lock = row.querySelector('[data-testid="perps-chart-autoscale"] svg');
    const drawn = [...row.querySelectorAll('*')].filter((el) => {
      const box = el.getBoundingClientRect();
      return el.children.length === 0 && box.width > 2 && box.height > 2 && el.textContent.trim() !== '';
    });
    return {
      text: word.textContent.trim(),
      font: `${style.fontSize} ${style.fontWeight}`,
      wordEnd: range.getBoundingClientRect().right,
      markMiddle: middle(key.querySelector('svg')),
      lockMiddle: lock ? middle(lock) : null,
      spill: row.scrollWidth - row.clientWidth,
      cut: drawn.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent.trim()),
      // One line: every word's middle within 3px of the picker's.
      offLine: drawn.filter((el) => Math.abs(middleY(el) - middleY(key)) > 3).map((el) => el.textContent.trim()),
    };
  });

for (const { width, height } of [
  { width: 1710, height: 985 },
  { width: 1440, height: 900 },
])
  test(`desk at ${width}x${height}: the Options layout's chart foot carries S02's Option ⇕ picker before Auto-scale, and it turns the panel between the contract and its underlying`, async ({
    page,
  }) => {
    await openDesk(page, width, height);
    await page.getByTestId('perps-layout-add').first().click();
    await page.getByTestId('perps-preset-options').first().click();
    const chart = page.getByTestId('perps-chart');
    const foot = chart.getByTestId('perps-chart-foot');
    await expect(foot.getByTestId('perps-chart-of-menu')).toBeVisible();

    // No contract picked: the market's chart says Underlying, placed as S02 places Option.
    const market = await footOf(foot);
    const at = JSON.stringify(market);
    expect(market.text, at).toBe('Underlying');
    expect(market.spill, at).toBeLessThanOrEqual(0);
    expect(market.cut, at).toEqual([]);
    expect(market.offLine, at).toEqual([]);
    if (width === 1710) {
      expect(market.font, at).toBe('13px 700');
      expect(market.markMiddle - market.wordEnd, at).toBeGreaterThanOrEqual(15.5);
      expect(market.markMiddle - market.wordEnd, at).toBeLessThanOrEqual(18);
      expect(market.lockMiddle - market.markMiddle, at).toBeGreaterThanOrEqual(42.5);
      expect(market.lockMiddle - market.markMiddle, at).toBeLessThanOrEqual(45.5);
    }
    // Option is refused until a contract is picked, and says how to get one.
    await foot.getByTestId('perps-chart-of-menu').click();
    await expect(page.getByTestId('perps-chart-of-option')).toBeDisabled();
    await expect(page.getByText('Pick a contract in the chain to chart it.')).toBeVisible();
    await page.keyboard.press('Escape');

    // A contract picked in the chain: the panel draws it, its foot saying Option.
    await page.locator('[data-symbol] .chain-strike').first().click();
    await page.getByRole('button', { name: 'Close the option ticket' }).click();
    const contract = chart.getByTestId('perps-contract-chart');
    await expect(contract).toBeVisible();
    await expect(contract.getByTestId('perps-chart-of-menu')).toHaveText('Option');
    // Underlying turns the panel back to the market's chart; Option draws the contract again.
    await contract.getByTestId('perps-chart-of-menu').click();
    await page.getByTestId('perps-chart-of-underlying').click();
    await expect(contract).toHaveCount(0);
    await expect(foot.getByTestId('perps-chart-of-menu')).toHaveText('Underlying');
    await foot.getByTestId('perps-chart-of-menu').click();
    await page.getByTestId('perps-chart-of-option').click();
    await expect(chart.getByTestId('perps-contract-chart')).toBeVisible();
  });
