import { connectDeskWallet, node, takeDockedTicketOff, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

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

    await page.getByTestId('perps-layouts').getByRole('button', { name: 'Chart focus', exact: true }).click();
    await takeDockedTicketOff(page);
    await page.getByTestId('perps-chart-long').click();
    const card = page.getByTestId('perps-floating-ticket');
    await expect(card).toBeInViewport({ ratio: 0.5 });
    const ticket = card.getByTestId('perps-ticket');
    await expect(ticket.getByRole('button', { name: 'Review long' })).toBeVisible();

    const parts = ['venue-wallet', 'venue-session', 'venue-margin', 'venue-balances'];
    for (const part of parts) await expect(card.getByTestId(part), `${part} is folded`).toBeHidden();
    const more = card.getByRole('button', { name: 'Wallet and margin', exact: true });
    await expect(more).toHaveAttribute('aria-expanded', 'false');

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

    const scroll = await card.evaluate((el) => el.scrollHeight - el.clientHeight);
    expect(scroll, 'the folded ticket scrolls through nothing').toBeLessThanOrEqual(1);
    await expect(card).toBeInViewport({ ratio: 1 });

    await more.click();
    await expect(more).toHaveAttribute('aria-expanded', 'true');
    for (const part of ['venue-session', 'venue-wallet', 'venue-balances'])
      await expect(card.getByTestId(part), `${part} opens`).toBeVisible();
    await more.click();
    for (const part of ['venue-session', 'venue-wallet', 'venue-balances']) await expect(card.getByTestId(part)).toBeHidden();
    const leverage = card.locator('details.sm-leverage > summary');
    await leverage.click();
    await expect(card.getByTestId('venue-margin')).toBeVisible();
    await leverage.click();
    await expect(card.getByTestId('venue-margin')).toBeHidden();

    await page.keyboard.press('Escape');
    await expect(card).toHaveCount(0);
    await page.getByTestId('perps-layouts').getByRole('button', { name: 'Chart focus', exact: true }).click();
    const docked = page.locator('[data-type="order-entry"]');
    await expect(docked.getByTestId('venue-margin')).toBeAttached();
    await expect(docked.getByRole('button', { name: 'Wallet and margin', exact: true })).toHaveCount(0);
  });
}
