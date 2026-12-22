import { expect, test } from '@playwright/test';
import { openDesk, takeDockedTicketOff, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { shot } from '../testing/link-desk.test-util.mjs';

useDemoNode();

const quoteDrawn = (field) =>
  field.evaluate((el) => {
    const quote = el.querySelector(':scope > small');
    const range = document.createRange();
    range.selectNodeContents(quote);
    const said = document.createTreeWalker(quote, NodeFilter.SHOW_TEXT);
    const lines = [];
    while (said.nextNode()) {
      if (said.currentNode.parentElement.closest('.lt-sr')) continue;
      const words = document.createRange();
      words.selectNodeContents(said.currentNode);
      lines.push(...[...words.getClientRects()].filter((r) => r.width > 0));
    }
    const text = range.getBoundingClientRect();
    const box = el.querySelector(':scope > .lt-field-row').getBoundingClientRect();
    const name = el.querySelector(':scope > label').getBoundingClientRect();
    const panel = el.closest('.pdt-fields').getBoundingClientRect();
    const over = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
    return {
      lines: new Set(lines.map((r) => Math.round(r.top))).size,
      overItsName: over(text, name),
      overItsBox: over(text, box),
      cut: quote.scrollWidth > quote.clientWidth + 1 || text.left < panel.left - 0.5 || text.right > panel.right + 0.5,
    };
  });
const WHOLE = { lines: 1, overItsName: false, overItsBox: false, cut: false };

for (const [width, height] of [
  [1100, 900],
  [1440, 900],
  [1710, 985],
  [2560, 1440],
  [5120, 1440],
])
  // Catches: the ask's word at the end of one line and its price on the next, or the pair drawn over the price box; a render test has no layout to break a line in.
  test(`desk at ${width}x${height}: the ticket's bid and ask stand on one line, whole, beside no box they run over`, async ({ page }) => {
    await openDesk(page, width, height);
    const price = page.getByTestId('perps-ticket').locator('.lt-field:has([data-testid="perps-ticket-price"])');
    for (const symbol of ['BTC-PERP', 'ETH-PERP']) {
      await page.getByTestId('venue-positions').locator(`tbody tr[data-symbol="${symbol}"] [data-cell="size"]`).first().click();
      await expect(page.getByTestId('perps-chart').locator('input.chart-symbol')).toHaveValue(symbol);
      await expect(price.locator(':scope > small')).toHaveText(/^Bid [\d,.]+ · Ask [\d,.]+$/);
      await shot(page, `ticket-quote-${width}-${symbol}`);
      expect(await quoteDrawn(price), symbol).toEqual(WHOLE);
    }
  });

// Catches: the same pair breaking in the ticket that opens over a layout with no order panel, which has its own width.
test('desk at 1440x900: the ticket over the desk keeps its bid and ask on one line too', async ({ page }) => {
  await openDesk(page, 1440, 900);
  await page.getByTestId('perps-layouts').getByRole('button', { name: 'Chart focus', exact: true }).click();
  await takeDockedTicketOff(page);
  await page.getByTestId('perps-chart-long').click();
  const price = page.getByTestId('perps-floating-ticket').locator('.lt-field:has([data-testid="perps-ticket-price"])');
  await expect(price.locator(':scope > small')).toHaveText(/^Bid [\d,.]+ · Ask [\d,.]+$/);
  expect(await quoteDrawn(price)).toEqual(WHOLE);
  await shot(page, 'ticket-quote-floating');
});
