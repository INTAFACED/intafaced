import { openDesk, publishLiveFigures, routeOwnerSignedReview, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { routeBusyAccount } from '../testing/busy-account.test-util.mjs';
import { routeSessionVenue, sessionWorld } from '../testing/session-venue.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

const shot = async (page, name) => {
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/${name}.png` });
};
const asksBeforeLeaving = (page) => page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })));

// Catches: the approval asked first in the middle of an order, a reload that drops the only session key over an open position without a word, or a second tab that holds it still asked about; only a real browser hands keys between tabs.
for (const [width, height] of [
  [1440, 900],
  [2560, 1440],
])
  test(`desk at ${width}x${height}: the ticket offers the trading session first, and only the last tab that holds it asks before it closes`, async ({
    page,
    context,
  }) => {
    test.setTimeout(120_000);
    const world = sessionWorld();
    const open = (tab) =>
      openDesk(tab, width, height, async () => {
        await publishLiveFigures(tab);
        await routeBusyAccount(tab);
        await routeOwnerSignedReview(tab);
        await routeSessionVenue(tab, world);
      });
    await open(page);
    const ticket = page.locator('.sm-cell[data-kind="order-entry"]');
    const offer = ticket.getByTestId('venue-session');
    await expect(offer.getByTestId('venue-session-line')).toHaveAttribute('data-session', 'none', { timeout: 30_000 });
    await expect(offer).toContainText('8 hours');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect((await offer.boundingBox()).y).toBeLessThan((await ticket.getByTestId('perps-ticket-size').boundingBox()).y);
    expect(await asksBeforeLeaving(page)).toBe(false);
    await shot(page, `session-offered-${width}`);

    await offer.getByRole('button', { name: 'Start trading session', exact: true }).click();
    await page
      .getByRole('dialog', { name: 'Check before you sign', exact: true })
      .getByRole('button', { name: 'Continue in wallet', exact: true })
      .click({ timeout: 20_000 });
    await expect(ticket.getByTestId('venue-session-start')).toHaveCount(0, { timeout: 20_000 });
    await expect.poll(() => asksBeforeLeaving(page), { timeout: 20_000 }).toBe(true);

    const second = await context.newPage();
    await open(second);
    await expect.poll(() => asksBeforeLeaving(page), { timeout: 30_000 }).toBe(false);
    await second.close();
    await expect.poll(() => asksBeforeLeaving(page), { timeout: 20_000 }).toBe(true);

    world.validUntil = new Date(DEMO_NOW + 10 * 60_000).toISOString();
    const ending = ticket.getByTestId('venue-session-ending');
    await expect(ending).toBeVisible({ timeout: 30_000 });
    await shot(page, `session-ends-soon-${width}`);
    await ending.getByRole('button', { name: 'Not now', exact: true }).click();
    await expect(ending).toHaveCount(0);

    const asked = page.waitForEvent('dialog');
    await page.close({ runBeforeUnload: true });
    const dialog = await asked;
    expect(dialog.type()).toBe('beforeunload');
    await dialog.dismiss();
    await expect(ticket.getByTestId('perps-ticket-size')).toBeVisible();
  });
