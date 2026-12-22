import { openDesk, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { venueAnswers } from '../testing/command-window.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

async function withKorea(page) {
  await venueAnswers(page);
  const widen = (markets) => {
    const like = markets.find((market) => market.symbol === 'ETH-PERP');
    return [
      ...markets,
      { ...like, symbol: 'xyz:KR200-PERP', baseAsset: 'xyz:KR200', names: { display: 'KR200', words: ['kospi200', 'korea'] } },
    ];
  };
  const answerOf = (route) => demoAnswer(route.request().url(), 'GET', null, { signedIn: true, now: DEMO_NOW }).json;
  await page.route(/\/api\/v1\/venue\/markets(\?|$)/, (route) => {
    const json = answerOf(route);
    return route.fulfill({ json: { ...json, value: widen(json.value) } });
  });
  await page.route(/\/api\/v1\/venue\/market-states(\?|$)/, (route) => {
    const json = answerOf(route);
    return route.fulfill({ json: { ...json, value: { ...json.value, markets: widen(json.value.markets) } } });
  });
}

const shot = (page, name) =>
  process.env.PERPS_FIT_SHOTS ? page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/phone-search-${name}-390.png` }) : null;

// Catches: a name, a list or another order that the computer's search gained showing up in the phone's rows, which share its code.
test('at 390x844 the market searches draw the rows they always drew, and a name people say still finds the market', async ({ page }) => {
  await openDesk(page, 390, 844, () => withKorea(page));
  await expect(page.getByTestId('perps-chart').getByTestId('pc-host')).toHaveAttribute(
    'aria-description',
    'Arrow keys move the chart, plus and minus zoom, Home shows the newest bars.',
  );
  await showPart(page, 'Markets');
  await page.getByTestId('perps-watchlist-add').click();
  const search = page.getByRole('dialog', { name: 'Search markets' });
  const field = search.getByRole('combobox');
  const rows = search.locator('.pdm-hit');
  const words = (symbol) =>
    search
      .locator(`.pdm-hit[data-symbol="${symbol}"] :is(.pdm-hit-symbol, .pdm-hit-kind, .pdm-hit-coin)`)
      .evaluateAll((parts) => parts.map((part) => part.textContent));

  await field.fill('kr200');
  await expect(rows).toHaveCount(1);
  expect(await words('xyz:KR200-PERP')).toEqual(['xyz:KR200-PERP', 'Perp']);
  await shot(page, 'kr200');
  await field.fill('btc');
  await expect(rows.first()).toHaveAttribute('data-symbol', 'BTC-PERP');
  expect(await words('BTC-PERP')).toEqual(['BTC-PERP', 'Perp', 'Bitcoin']);
  await shot(page, 'btc');

  await page.goto('/home');
  await page.getByRole('button', { name: 'Search', exact: true }).first().click();
  const everywhere = page.locator('input[name=global-search]');
  const korea = page.getByTestId('tb-search-panel').locator('[data-market="xyz:KR200-PERP"]');
  await everywhere.fill('kr200');
  await expect(korea.locator('.app-row__name')).toHaveText('KR200-PERP');
  await expect(korea.locator('.app-row__sub')).toHaveText('KR200');
  await shot(page, 'everywhere');
  await everywhere.fill('korea');
  await expect(korea.locator('.app-row__sub')).toHaveText('KR200');
});

test('probe: compare by name', async ({ page }) => {
  await openDesk(page, 1440, 900, () => withKorea(page));
  await page.getByTestId('perps-chart-compare').first().click();
  const fly = page.getByTestId('perps-fly-compare').first();
  await fly.locator('[data-action="add-symbol"]').click();
  await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/compare-blank.png` });
  await fly.getByRole('textbox', { name: 'Find a market to compare' }).fill('ethereum');
  await expect(fly.getByRole('button', { name: 'ETH-PERP', exact: true })).toContainText('Ethereum');
  await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/compare-ethereum.png` });
  await page.keyboard.press('Enter');
  await expect(fly.locator('.cc-comp-row')).toHaveCount(1);
  await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/compare-added.png` });
});
