import { showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

/** The desk as a new tester opens it: signed in, with no wallet in the browser. */
async function openNewTester(page, width, height, routes = async () => {}) {
  await page.setViewportSize({ width, height });
  await prepareDemoPage(page, {
    signedIn: true,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await routes();
  await page.goto('/trade/futures');
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
}

/** svc-trade's answers for a person below the trading level: its private reads refuse, its public ones answer. */
async function refuseUnverified(page) {
  await page.route(/\/api\/v1\/venue\/(markets|book|trades|candles|best-prices)(\?|$)/, (route) =>
    route.fulfill({
      status: 403,
      json: {
        code: 'PermissionDenied',
        message: 'Verification tier "basic" required for trade in GB',
        intafacedCode: 'denied.kyc_required',
        requiredTier: 'basic',
      },
    }),
  );
  await page.route(/\/api\/v1\/venue\/chart-candles\?/, (route) => {
    const r = route.request();
    const answer = demoAnswer(r.url().replace('chart-candles', 'candles'), 'GET', null, { signedIn: true, now: DEMO_NOW });
    return route.fulfill({ status: answer.status, json: { ...answer.json, depth: 720 } });
  });
}

for (const [width, height] of [
  [1440, 900],
  [390, 844],
]) {
  test(`desk at ${width}x${height} with no wallet: the account panel's key makes one, in the first screen, and Positions shows positions`, async ({
    page,
  }) => {
    await openNewTester(page, width, height);
    const go = page.getByTestId('perps-account').getByRole('link', { name: 'Make a wallet to trade', exact: true });
    await expect(go).toBeInViewport({ ratio: 1 });
    await expect(go).toHaveAttribute('href', '/wallet/embedded');

    if (width < 1024) await showPart(page, 'Positions');
    const blotter = page.getByTestId('perps-blotter');
    const empty = await blotter.getByTestId('perps-empty-positions').boundingBox();
    const facts = await blotter.getByTestId('venue-header').boundingBox();
    expect(empty.y + empty.height, 'the contract facts come after the positions').toBeLessThanOrEqual(facts.y);
    if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/no-wallet-${width}.png` });
  });

  test(`desk at ${width}x${height}, not verified: the chart shows, and the account panel's key asks for the trading checks over the desk`, async ({
    page,
  }) => {
    await openNewTester(page, width, height, () => refuseUnverified(page));
    await expect(page.getByTestId('perps-chart').getByTestId('pc-host').locator('canvas').first()).toBeVisible();
    await expect(page.getByTestId('perps-chart-last')).toHaveText(/\d/);
    const account = page.getByTestId('perps-account');
    const go = account.getByRole('link', { name: 'Verify now', exact: true });
    await expect(go).toBeInViewport({ ratio: 1 });
    // One step at a time: no wallet is asked for yet, and no read is called a failure.
    await expect(page.getByText(/wallet to trade|Connect (the|a) wallet/)).toHaveCount(0);
    await expect(page.getByTestId('venue-read-problem')).toHaveCount(0);
    if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/unverified-${width}.png` });
    const desk = page.url();
    await go.click();
    await expect(page.getByTestId('way-in').getByLabel('Legal name', { exact: true })).toBeVisible();
    await expect(page).toHaveURL(desk);
  });
}
