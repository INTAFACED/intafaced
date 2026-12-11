import { connectDeskWallet, node, openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';
import { testChain } from '../../options/fixtures.ts';
import { OPTIONS_CATALOGUE, OPTIONS_POLICY } from '../testing/options-world.test-util.mjs';

useDemoNode();

// Issue 13172: the desk's own popovers leave as the kit's popover does: on close each stays drawn, marked and inert, while
// it fades and lifts the enter distance over 100ms (lo-leave), then it goes. The browser's animations run 20 times slower
// here, so "just after close" is a 2s window; the motion itself still says 100ms.
test.use({ reducedMotion: 'no-preference' });

const SLOW = 0.05;

async function slowMotion(page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Animation.enable');
  await cdp.send('Animation.setPlaybackRate', { playbackRate: SLOW });
}

/**
 * Closes `panel` with `close`; it must still be drawn, leaving on lo-leave's 100ms, and then gone (`gone`). It is closed
 * once it has come in, as a person sees it: slowed 20 times, its entrance drops it from over its own key for 2s, so a
 * press on that key at once lands on the panel instead (issue 13839).
 */
async function leaves(panel, close, gone) {
  await expect(panel).toBeVisible();
  await panel.evaluate((el) => Promise.all(el.getAnimations().map((one) => one.finished)));
  await close();
  await expect(panel).toHaveAttribute('data-leaving', '');
  const now = await panel.evaluate((el) => ({
    drawn: el.checkVisibility(),
    inert: el.inert,
    motions: el.getAnimations().map((one) => [one.animationName, one.effect.getComputedTiming().duration]),
  }));
  expect(now).toEqual({ drawn: true, inert: true, motions: [['lo-leave', 100]] });
  await gone(panel);
}
const unmounted = (panel) => expect(panel).toHaveCount(0);
const folded = (panel) => expect(panel).toBeHidden();

test('desk at 1440x900: the new-layout chooser, the gallery, what is new, the alerts, the chart menu and the order ticket leave, then go', async ({
  page,
}) => {
  await openDesk(page, 1440, 900);
  await slowMotion(page);

  const plus = page.getByTestId('perps-layout-add');
  await plus.click();
  await leaves(page.getByTestId('perps-presets'), () => plus.click(), unmounted);

  const add = page.getByTestId('perps-panel-add');
  await add.click();
  await leaves(page.getByTestId('perps-gallery'), () => page.keyboard.press('Escape'), unmounted);

  const news = page.getByTestId('perps-news-key');
  await news.click();
  await leaves(page.getByTestId('perps-news'), () => news.click(), unmounted);

  const bell = page.getByTestId('perps-alerts-bell');
  await bell.click();
  await leaves(page.getByTestId('perps-alerts'), () => bell.click(), unmounted);

  const chart = page.getByTestId('perps-chart').first();
  await chart.getByTestId('perps-chart-studies').click();
  await leaves(page.getByTestId('perps-fly-studies'), () => page.keyboard.press('Escape'), folded);

  // Options keeps its docked ticket below the window, so an order opens it over the desk (as issue 13017's test does).
  await page.getByTestId('perps-layouts').getByRole('button', { name: 'Options', exact: true }).click();
  await page.getByTestId('perps-chart-long').click();
  const ticket = page.getByTestId('perps-floating-ticket');
  // Its fields stay in it while it leaves.
  await leaves(
    ticket,
    async () => {
      await ticket.getByRole('button', { name: 'Close order ticket' }).click();
      await expect(ticket.getByTestId('perps-ticket')).toHaveCount(1);
    },
    unmounted,
  );
});

test('desk at 1440x900: the option ticket leaves, then goes', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.route(/\/api\/v1\/markets(\?|$)/, (route) => route.fulfill({ json: testChain }));
  await page.route(/\/options\.policy(\?|$)/, (route) => route.fulfill({ json: { result: { data: OPTIONS_POLICY } } }));
  await page.route(/\/options\.catalogue(\?|$)/, (route) => route.fulfill({ json: { result: { data: OPTIONS_CATALOGUE } } }));
  await page.route(/\/api\/v1\/ohlcv\/TEST-BTC-/, (route) => route.fulfill({ json: [] }));
  await page.goto('/trade/futures');
  await connectDeskWallet(page);
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  await page.getByTestId('perps-layouts').getByRole('button', { name: 'Options', exact: true }).click();
  await slowMotion(page);
  const contract = page.getByTestId('perps-option-chain').locator('[data-symbol="TEST-BTC-25DEC26-60000-C"]');
  await contract.locator('.chain-strike').click();
  const ticket = page.getByTestId('perps-option-ticket');
  await leaves(ticket, () => ticket.getByRole('button', { name: 'Close the option ticket' }).click(), unmounted);
});
