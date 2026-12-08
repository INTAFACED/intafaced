import { connectDeskWallet, node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

// Issue 14362: the order ticket over the desk held the whole venue ticket, the wallet, the trading session, margin and
// leverage and the venue's balances under the order, 831px tall and scrolling through 1,786px at 1710x985. The redesign's
// ticket (S13) holds the order alone. Over the desk the rest folds under one key at the ticket's foot and opens in place;
// the docked Order panel keeps it all in view.
for (const [width, height] of [
  [1710, 985],
  [1440, 900],
]) {
  test(`desk at ${width}x${height}: the order ticket over the desk holds the order alone, its wallet, session and margin under one key`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
    });
    await page.goto('/trade/futures');
    await connectDeskWallet(page);
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

    // Options has its docked ticket below the window, so an order opens it over the desk.
    await page.getByTestId('perps-layouts').getByRole('button', { name: 'Options', exact: true }).click();
    await page.getByTestId('perps-chart-long').click();
    const card = page.getByTestId('perps-floating-ticket');
    await expect(card).toBeInViewport({ ratio: 0.5 });
    const ticket = card.getByTestId('perps-ticket');
    await expect(ticket.getByRole('button', { name: 'Review long' })).toBeVisible();

    const parts = ['venue-wallet', 'venue-session', 'venue-margin', 'venue-balances'];
    for (const part of parts) await expect(card.getByTestId(part), `${part} is folded`).toBeHidden();
    const more = card.getByRole('button', { name: 'Wallet and margin', exact: true });
    await expect(more).toHaveAttribute('aria-expanded', 'false');

    // At 1710x985 the order is whole, none of its fields scrolled out of their box. At 1440x900 the window is shorter than
    // the order, so its fields scroll in their own box and its foot stays in view (issue 12756).
    if (height >= 985) {
      for (const field of [
        ticket.getByRole('textbox', { name: 'Price', exact: true }),
        ticket.getByTestId('venue-ticket-tif'),
        ticket.getByRole('button', { name: 'More order options' }),
      ])
        await expect(field).toBeInViewport({ ratio: 1 });
      const fields = await ticket.locator('.pdt-fields').evaluate((el) => el.scrollHeight - el.clientHeight);
      expect(fields, 'the fields scroll in no box of their own').toBeLessThanOrEqual(1);
    }
    await expect(ticket.getByRole('button', { name: 'Review long' })).toBeInViewport({ ratio: 1 });

    // The order alone: the card ends under its Review key and this one key, all of it in the window, scrolling through
    // nothing (it scrolled through 1,881px at 1710x985).
    const scroll = await card.evaluate((el) => el.scrollHeight - el.clientHeight);
    expect(scroll, 'the folded ticket scrolls through nothing').toBeLessThanOrEqual(1);
    await expect(card).toBeInViewport({ ratio: 1 });

    // Opened, the wallet, the session, margin and leverage and the balances show in the ticket, as docked.
    await more.click();
    await expect(more).toHaveAttribute('aria-expanded', 'true');
    for (const part of ['venue-wallet', 'venue-margin']) await expect(card.getByTestId(part), `${part} opens`).toBeAttached();
    await card.getByTestId('venue-margin').scrollIntoViewIfNeeded();
    await expect(card.getByTestId('venue-margin')).toBeVisible();
    await more.click();
    await expect(card.getByTestId('venue-margin')).toBeHidden();

    // The docked Order panel keeps them in view, with no key.
    await page.keyboard.press('Escape');
    await expect(card).toHaveCount(0);
    await page.getByTestId('perps-layouts').getByRole('button', { name: 'Chart focus', exact: true }).click();
    const docked = page.locator('[data-type="order-entry"]');
    await expect(docked.getByTestId('venue-margin')).toBeAttached();
    await expect(docked.getByRole('button', { name: 'Wallet and margin', exact: true })).toHaveCount(0);
  });
}
