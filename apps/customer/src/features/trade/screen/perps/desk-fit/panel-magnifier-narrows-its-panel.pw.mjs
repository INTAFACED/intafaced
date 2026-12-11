import { node, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

// The magnifier in a list panel's head (issue 12900), at the redesign's two computer sizes: a press opens its field, and
// a market chosen in it narrows that panel alone ("BTC ×", "You don't have any ETH positions."), by mouse in Positions
// and by keyboard in Recent orders, while the desk stays on its market. The Order panel's magnifier opens its field too.
for (const [width, height] of [
  [1710, 985],
  [1440, 900],
])
  test(`desk at ${width}x${height}: a list panel's magnifier opens its field and narrows that panel alone, by mouse and by keyboard`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
    });
    // TEST: the seeded trader's ETH position is closed, so the panel narrowed to ETH has none to show.
    await page.route(/\/api\/v1\/venue\/positions(\?|$)/, (route) => {
      const r = route.request();
      const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
      if (!answer) return route.fallback();
      return route.fulfill({
        status: answer.status,
        json: { ...answer.json, value: answer.json.value.filter((p) => p.symbol === 'BTC-PERP') },
      });
    });
    await page.goto('/trade/perps');
    await connectDeskWallet(page);
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

    const chartMarket = page.getByTestId('perps-chart').locator('.pd-panel-search input');
    const deskMarket = await chartMarket.inputValue();
    const blotter = page.getByTestId('perps-blotter');
    const field = blotter.locator('.pd-head-search input');
    const rows = blotter.getByTestId('venue-positions').locator('tbody tr');
    await expect(rows).toHaveCount(1);

    // By mouse: the magnifier opens a field wide enough to type in, with the caret in it.
    await blotter.locator('.pd-head-search [data-part="before"] label').click();
    await expect(field).toBeFocused();
    expect((await field.boundingBox()).width).toBeGreaterThan(60);
    await page.keyboard.type('btc');
    await page.keyboard.press('Enter');
    const narrowed = blotter.getByRole('button', { name: 'Showing BTC only. Show every market' });
    await expect(narrowed).toHaveText('BTC ×');
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toHaveAttribute('data-symbol', 'BTC-PERP');
    await expect(field).not.toBeFocused();
    await expect(chartMarket).toHaveValue(deskMarket);

    // A market the trader holds nothing in says so in that panel's own words.
    await blotter.locator('.pd-head-search [data-part="before"] label').click();
    await page.keyboard.type('eth');
    await page.keyboard.press('Enter');
    const eth = blotter.getByRole('button', { name: 'Showing ETH only. Show every market' });
    await expect(eth).toHaveText('ETH ×');
    await expect(blotter.getByTestId('perps-empty-positions')).toContainText('You don’t have any ETH positions.');
    if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/magnifier-${width}-narrowed.png` });
    await expect(chartMarket).toHaveValue(deskMarket);
    await eth.click();
    await expect(rows).toHaveCount(1);
    await expect(blotter.getByRole('button', { name: /^Showing .+ only/ })).toHaveCount(0);

    // By keyboard: Tab reaches Recent orders' field, a market typed and Enter narrows that panel alone, and its key clears it.
    const recent = page.getByTestId('perps-orders');
    const recentField = recent.locator('.pd-head-search input');
    const recentRows = page.getByTestId('perps-recent-orders').locator('tbody tr');
    const all = await recentRows.count();
    expect(all).toBeGreaterThan(1);
    await recent.getByRole('button', { name: 'Panel menu' }).focus();
    await page.keyboard.press('Shift+Tab');
    for (let i = 0; i < 6 && !(await recentField.evaluate((el) => el === document.activeElement)); i += 1)
      await page.keyboard.press('Shift+Tab');
    await expect(recentField).toBeFocused();
    expect((await recentField.boundingBox()).width).toBeGreaterThan(60);
    if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/magnifier-${width}-open.png` });
    await page.keyboard.type('eth');
    await page.keyboard.press('Enter');
    await expect(recent.getByRole('button', { name: 'Showing ETH only. Show every market' })).toHaveText('ETH ×');
    expect(await recentRows.count()).toBeLessThan(all);
    for (const cell of await recentRows.locator('td:first-child').allTextContents()) expect(cell).toBe('ETH-PERP');
    await expect(rows).toHaveCount(1);
    await expect(chartMarket).toHaveValue(deskMarket);
    await recent.getByRole('button', { name: 'Showing ETH only. Show every market' }).focus();
    await page.keyboard.press('Enter');
    await expect(recentRows).toHaveCount(all);

    // The Order panel's magnifier opens its field too.
    const ticket = page.getByTestId('perps-ticket');
    await ticket.locator('.pd-head-search [data-part="before"] label').click();
    await expect(ticket.locator('.pd-head-search input')).toBeFocused();
    expect((await ticket.locator('.pd-head-search input').boundingBox()).width).toBeGreaterThan(60);
  });
