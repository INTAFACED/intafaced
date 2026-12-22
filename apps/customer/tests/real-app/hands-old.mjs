import { expect } from './journey.mjs';
import { figureOf, sumOf } from './figures.mjs';
import { moreOrderOptions } from './ticket-more.mjs';
import { continueInWallet, openVenueDesk, shownBalance } from './venue.mjs';

// The hands and eyes of a walk on the front of today: where to press and where to read on this one. What a step proves is
// never here; it is in the journey's shared proof (first-position.mjs), which both fronts must pass. Goes with this front.

const line = (sheet, name) => sheet.locator(`[data-line="${name}"]`);
const read = async (at) => {
  await expect(at).toBeVisible();
  return figureOf(await at.innerText());
};

export function oldHands(page) {
  const ticket = page.getByTestId('venue-ticket');
  const review = page.getByTestId('venue-review');
  const closeReview = page.getByTestId('venue-close-review');
  const row = (symbol) => page.getByTestId('venue-positions').locator(`tr[data-symbol="${symbol}"]`);
  let asked = null;

  async function fillOpen({ side, size, limit, base }) {
    await ticket.getByRole('button', { name: side === 'long' ? 'Long' : 'Short', exact: true }).click();
    await ticket.getByRole('combobox', { name: 'Order type', exact: true }).click();
    await ticket.getByRole('option', { name: 'Market', exact: true }).click();
    await ticket.getByRole('textbox', { name: `Size (${base})` }).fill(size);
    await ticket.getByRole('textbox', { name: 'Worst price (slippage limit)' }).fill(limit);
    await moreOrderOptions(ticket);
    await ticket.getByRole('combobox', { name: 'Margin asset' }).selectOption('USDC');
    await ticket.getByRole('button', { name: `Review ${side}` }).click();
  }
  /** Two presses in the same moment, or one. */
  const press = async (button, twice) => {
    if (!twice) return button.click();
    await button.evaluate((b) => {
      b.click();
      b.click();
    });
  };

  return {
    open: ({ who, key }) => openVenueDesk(page, who, '/trade/futures', key),

    async reviewOpen(trade) {
      await fillOpen(trade);
      await expect(review).toBeVisible();
      asked = { open: trade };
      return {
        side: (await line(review, 'side').innerText()).trim().toLowerCase(),
        size: await read(line(review, 'order-size')),
        worst: await read(line(review, 'worst-price')),
        margin: await read(line(review, 'initial-margin')),
        fee: sumOf([await read(line(review, 'venue-fee')), await read(line(review, 'builder-fee'))]),
        liquidation: await read(line(review, 'liquidation')),
        leverage: await read(line(review, 'leverage')),
      };
    },

    /** Presses Close for a part (40 percent here) or for the whole position, and reads the review. */
    async reviewClose(symbol, part) {
      const percent = part ? '40' : '100';
      const close = row(symbol).getByTestId('venue-close');
      await expect(close).toBeVisible();
      await close.getByRole('textbox').fill(percent);
      await close.getByRole('button', { name: `Close ${percent}%` }).click();
      await expect(closeReview).toBeVisible();
      asked = { close: symbol, part };
      const size = await read(line(closeReview, 'close-size'));
      return {
        size,
        side: /^Sell\b/.test((await line(closeReview, 'close-side').innerText()).trim()) ? 'sell' : 'buy',
        worst: await read(line(closeReview, 'worst-price')),
        fee: sumOf([await read(line(closeReview, 'venue-fee')), await read(line(closeReview, 'builder-fee'))]),
      };
    },

    async send({ twice = false } = {}) {
      if (asked.open) await press(review.getByRole('button', { name: `Open ${asked.open.side}` }), twice);
      else await press(closeReview.getByRole('button', { name: 'Confirm close', exact: true }), twice);
      await continueInWallet(page);
    },

    /** What the desk answers once the exchange took it. The whole close takes its row, and its answer, away. */
    async answer() {
      if (asked.open) {
        await expect(review.getByTestId('venue-outcome').last()).toContainText('Filled on the venue.');
        return;
      }
      const outcome = row(asked.close).getByTestId('venue-close-outcome');
      if (asked.part) await expect(outcome).toContainText(/^Close of [\d.]+ BTC: Filled on the venue\./);
      else await expect(row(asked.close).getByTestId('venue-close')).toHaveCount(0);
    },

    async position(symbol) {
      await expect(row(symbol)).toBeVisible();
      const cell = (name) => row(symbol).locator(`[data-cell="${name}"]`);
      return {
        size: await read(cell('size')),
        entry: await read(cell('entry')),
        mark: await read(cell('mark')),
        profit: await read(cell('unrealised')),
        margin: await read(cell('margin')),
        leverage: await read(cell('leverage')),
        marginMode: (await cell('leverage').innerText()).toLowerCase(),
        liquidation: await read(cell('liquidation')),
      };
    },

    /** The desk itself says that nothing is held on `symbol`. */
    async holdsNothing(symbol) {
      await expect(page.getByTestId('venue-blotter')).toBeVisible();
      await expect(row(symbol)).toHaveCount(0);
    },

    marginUsed: async () => figureOf((await shownBalance(page, 'USDC')).used),

    async history() {
      await page.getByTestId('venue-blotter').getByRole('button', { name: 'History' }).click();
    },
    async fillProfit(fillId) {
      return read(page.getByTestId('venue-fills').locator(`tr[data-fill="${fillId}"] [data-cell="realised"]`));
    },
    /** This front shows a closed trade's result before fees, with the fees beside it. */
    async closedTrade(symbol) {
      const closed = page.getByTestId('venue-history').locator(`tr[data-closed="${symbol}"]`);
      const part = (name) => read(closed.locator(`[data-cell="${name}"]`));
      return { beforeFees: await part('realised'), fees: sumOf([await part('venue-fees'), await part('builder-fees')]) };
    },
  };
}
