import { node, showPart, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';
import { testChain } from '../../options/fixtures.ts';
import { OPTIONS_CATALOGUE, OPTIONS_POLICY } from '../testing/options-world.test-util.mjs';

useDemoNode();

for (const { width, height } of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
])
  test(`desk at ${width}x${height}: the Options layout shows a paper contract, its ticket and its returns`, async ({ page }) => {
    await page.setViewportSize({ width, height });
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
    if (width < 1024) await showPart(page, 'Options');
    const chain = page.getByTestId('perps-option-chain');
    const shot = (name) =>
      process.env.PERPS_FIT_SHOTS ? page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/${name}-${width}.png` }) : undefined;
    const contract = chain.locator('[data-symbol="TEST-BTC-25DEC26-60000-C"]');
    await expect(contract.getByRole('button', { name: /at 1,890 DEMO$/ })).toBeVisible();
    await contract.scrollIntoViewIfNeeded();
    await shot('options-chain');
    const cells = await contract.getByRole('cell').evaluateAll((all) => all.map((el) => [el.textContent, el.scrollWidth - el.clientWidth]));
    expect(cells.slice(2, 6)).toEqual([
      ['312 DEMO', 0],
      ['845 DEMO', 0],
      ['21.8% DEMO', 0],
      ['0.3301 DEMO', 0],
    ]);
    await expect(chain.getByRole('radiogroup', { name: 'Buy or sell' })).toBeVisible();
    await expect(chain.getByRole('radiogroup', { name: 'Call or put' })).toBeVisible();
    await expect(chain.getByLabel('Expiry')).toBeVisible();
    await contract.locator('.chain-strike').click();
    const ticket = page.getByTestId('perps-option-ticket');
    await expect(ticket.getByLabel('Size in contracts')).toHaveValue('1');
    await expect(ticket.getByLabel('Limit price')).toHaveValue('1890');
    await expect(ticket.getByTestId('perps-option-quote')).toHaveText('Mark 1,860 DEMO · Ask 1,890 DEMO');
    await expect(ticket.getByTestId('perps-option-paper-only')).toHaveText('Options here are paper: no live option order is offered.');
    await expect(ticket.getByTestId('perps-option-paper-only')).toBeInViewport();
    await ticket.getByRole('button', { name: 'Close the option ticket' }).click();
    await expect(ticket).toBeHidden();
    await contract.focus();
    await page.keyboard.press('Enter');
    await expect(ticket).toBeVisible();
    await ticket.getByLabel('Limit price').fill('500');
    await shot('option-ticket');
    const box = await ticket.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width + 0.5);
    expect(box.y + box.height).toBeLessThanOrEqual(height + 0.5);
    await expect(ticket.getByRole('button', { name: 'Review order' })).toBeEnabled();
    await expect(page.getByTestId('venue-phone-bar')).toBeHidden();
    await ticket.getByLabel('Limit price').blur();
    await expect(page.getByTestId('venue-phone-bar')).toBeHidden();
    await ticket.getByRole('button', { name: 'Review order' }).click({ trial: true, timeout: 5_000 });
    await ticket.getByRole('button', { name: 'Close the option ticket' }).click();
    await page.locator('body').click({ position: { x: 1, y: 1 } });
    await page.keyboard.press('/');
    await expect(page.locator('.pd-room .pd-panel-search input:visible').first()).toBeFocused();
    await page.keyboard.press('Escape');
    await page.getByRole('radiogroup', { name: 'Options chain view' }).getByText('Simulated returns', { exact: true }).click();
    await expect(page.getByRole('radio', { name: 'Simulated returns', exact: true })).toBeChecked();
    await expect(chain.getByText('60,500 DEMO')).toBeVisible();
    const line = await chain.getByRole('img', { name: 'Line chart of the result at expiry' }).boundingBox();
    const panel = await chain.boundingBox();
    await shot('option-returns');
    expect(line.y + line.height).toBeLessThanOrEqual(panel.y + panel.height + 0.5);
    if (width < 1024) await showPart(page, 'Chart');
    const contractChart = page.getByTestId('perps-contract-chart');
    await expect(contractChart).toContainText('No trade on this contract, so there is no price history to draw.');
    await expect(contractChart.locator('svg:not(.icon)')).toHaveCount(0);
    await shot('contract-chart');
    await contractChart.getByRole('button', { name: /^Sell to open/ }).click();
    await expect(ticket.getByLabel('Limit price')).toHaveValue('1830');
    await ticket.getByRole('button', { name: 'Close the option ticket' }).click();
  });
