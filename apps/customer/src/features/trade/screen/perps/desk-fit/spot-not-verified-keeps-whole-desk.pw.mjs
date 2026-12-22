import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';
import { node, refuseUnverified, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

// Catches: someone who only has to verify given the bare two-form page again, or the one next step cut off or doubled on the desk; the markup is right either way, so only a drawn page shows it.
for (const [width, height] of [
  [1440, 900],
  [2560, 1440],
]) {
  test(`spot at ${width}x${height}, not verified: the whole desk with real prices, and one next step beside the Buy key`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
    });
    await refuseUnverified(page);
    await page.goto('/trade/spot/PURR-USDC');
    const desk = page.getByTestId('if-desk');
    await expect(desk).toHaveAttribute('data-access', 'verify');
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
    await expect(page.getByTestId('pc-host').first()).toHaveAttribute('data-bars', /^[1-9]/);
    for (const type of ['chart', 'order-entry', 'depth', 'positions', 'account'])
      await expect(page.locator(`section.pd-panel[data-type="${type}"]`).first(), `${type} widget`).toBeVisible();
    const ticket = page.locator('section.pd-panel[data-type="order-entry"]');
    const verify = ticket.getByRole('link', { name: 'Verify now', exact: true });
    await expect(verify).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('link', { name: 'Verify now', exact: true })).toHaveCount(1);
    await expect(ticket.getByRole('button', { name: 'Buy PURR', exact: true })).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId('venue-read-problem')).toHaveCount(0);
    await expect(page.locator('section.pd-panel[data-type="tape"]')).toContainText('Verify your identity to use this.');
    await expect(page.getByTestId('venue-last')).toHaveText('4.5342 USDC');
    for (const type of ['chart', 'order-entry', 'depth'])
      await expect(
        page.locator(`section.pd-panel[data-type="${type}"]`).first(),
        `${type}: prices as the venue quotes them`,
      ).not.toContainText(/\d\.\d{6}/, { useInnerText: true });
    const [types, sides] = [ticket.getByRole('tab', { name: 'Limit', exact: true }), ticket.getByRole('group', { name: 'Buy or sell' })];
    expect(Math.abs((await types.boundingBox()).x - (await sides.boundingBox()).x)).toBeLessThanOrEqual(8);
    await expect(ticket.getByRole('textbox', { name: 'Price', exact: true })).toHaveValue('4.5795');
    if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/spot-not-verified-${width}.png` });
    const address = page.url();
    await ticket.getByRole('button', { name: 'Buy PURR', exact: true }).click({ force: true });
    await expect(verify).toBeFocused();
    await verify.click();
    await expect(page.getByTestId('way-in').getByLabel('Legal name', { exact: true })).toBeVisible();
    await expect(page).toHaveURL(address);
  });
}
