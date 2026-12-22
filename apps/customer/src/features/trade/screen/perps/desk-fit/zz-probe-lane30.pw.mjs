import { expect, test } from '@playwright/test';
import { useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { openTradingDesk, signInWallet } from '../testing/trading-venue.test-util.mjs';
useDemoNode();
const shots = process.env.PERPS_FIT_SHOTS;
for (const [name, price, approved, refuse] of [
  ['filled', null, true, false],
  ['rests-bare', '40000', false, false],
  ['rests-covered', '40000', true, false],
])
  test('lane30 ' + name, async ({ page }) => {
    test.setTimeout(90_000);
    const desk = await openTradingDesk(page, 1440, 900);
    if (!approved)
      await page.route(/venue\/protection-agent(\?|$)/, (r) =>
        r.fulfill({ json: { agentAddress: '0x' + '1'.repeat(40), agentName: 'TEST', approved: false, validUntil: null } }),
      );
    await desk.size.fill('0.01');
    if (price) {
      const box = desk.ticket.getByTestId('perps-ticket-price');
      await box.fill(price);
    } else {
      const type = desk.ticket.getByTestId('venue-order-types').getByRole('combobox').first();
      await type.click();
      await page.getByRole('option', { name: 'Market', exact: true }).click();
    }
    await desk.stop.fill(price ? '39000' : '55000');
    await desk.ticket
      .getByRole('textbox', { name: /take profit/i })
      .first()
      .fill('70000');
    await desk.ticket
      .getByRole('button', { name: /^Review/ })
      .first()
      .click();
    await expect(desk.review).toBeVisible({ timeout: 20_000 });
    await page.screenshot({ path: shots + '/' + name + '-review.png' });
    await desk.confirm.click();
    await signInWallet(page, desk.venue, () => page.locator('[data-testid^="venue-attached"]').first().isVisible());
    await page.waitForLoadState('networkidle');
    await page.screenshot({ path: shots + '/' + name + '-after.png' });
    console.log(name, JSON.stringify(desk.venue.sent), await page.locator('[data-testid^="venue-attached"]').allTextContents());
  });
