import { useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { openWindow, picture, row, venueAnswers } from '../testing/command-window.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

const ON_OTHER_LISTS = {
  'io:NVDA': { names: { display: 'NVDA', words: ['nvda', 'nvidia'] }, last: '187.42', volume: '16447000.5', leverage: '10' },
  'xyz:NVDA': { names: { display: 'NVDA', words: ['nvidia', 'semis'] }, last: '187.66', volume: '194925000.1', leverage: '20' },
  'xyz:KR200': { names: { display: 'KR200', words: ['kospi200', 'korea'] }, last: '562.3', volume: '20856000', leverage: '25' },
};

async function severalLists(page) {
  await venueAnswers(page);
  const widen = (markets) => {
    const like = markets.find((market) => market.symbol === 'ETH-PERP');
    return [
      ...markets,
      ...Object.entries(ON_OTHER_LISTS).map(([base, { names, leverage }]) => ({
        ...like,
        symbol: `${base}-PERP`,
        baseAsset: base,
        names,
        maxLeverage: leverage,
      })),
    ];
  };
  const answerOf = (route) => demoAnswer(route.request().url(), 'GET', null, { signedIn: true, now: DEMO_NOW }).json;
  await page.route(/\/api\/v1\/venue\/markets(\?|$)/, (route) => {
    const json = answerOf(route);
    return route.fulfill({ json: { ...json, value: widen(json.value).map((market) => ({ ...market, triggerSources: ['mark'] })) } });
  });
  await page.route(/\/api\/v1\/venue\/market-states(\?|$)/, (route) => {
    const json = answerOf(route);
    return route.fulfill({ json: { ...json, value: { ...json.value, markets: widen(json.value.markets) } } });
  });
  await page.route(/\/api\/v1\/venue\/tickers(\?|$)/, (route) => {
    const json = answerOf(route);
    const value = { ...json.value };
    for (const [base, { last, volume }] of Object.entries(ON_OTHER_LISTS))
      value[`${base}-PERP`] = {
        ...Object.fromEntries(['high', 'low', 'baseVolume', 'bid', 'ask', 'spread'].map((name) => [name, null])),
        symbol: `${base}-PERP`,
        last,
        open: last,
        change: '0',
        changePct: '0',
        quoteVolume: volume,
      };
    return route.fulfill({ json: { ...json, value } });
  });
}

async function pricedLikeEth(page) {
  await page.route(/\/api\/v1\/venue\/.*io(:|%3A)NVDA-PERP/i, (route) => {
    const { status = 200, json } = demoAnswer(
      route
        .request()
        .url()
        .replace(/io(:|%3A)NVDA-PERP/gi, 'ETH-PERP'),
      'GET',
      null,
      {
        signedIn: true,
        now: DEMO_NOW,
      },
    );
    return route.fulfill({
      status,
      json: JSON.parse(JSON.stringify(json).replaceAll('"ETH-PERP"', '"io:NVDA-PERP"').replaceAll('"ETH"', '"io:NVDA"')),
    });
  });
}

// Catches: ↵ on "long nvda" trading whichever NVDA was listed first; only the drawn window shows that neither is chosen and which list each is on.
test('a name that is two markets is asked about with nothing chosen, and the answer keeps the rest of the line', async ({ page }) => {
  const { input, rows, sent } = await openWindow(page, { answers: severalLists });
  await pricedLikeEth(page);
  await input.fill('korea');
  const korea = page.locator('.finder-dialog [data-market="xyz:KR200-PERP"]');
  await expect(korea).toContainText('Korea 200');
  await picture(page, 'korea-1440');
  await input.fill('long nvda $200');
  await expect(page.getByTestId('finder-say')).toHaveText('Which NVDA?');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('xyz');
  await expect(rows.first()).toContainText('187.66');
  await expect(page.locator('.finder-dialog .finder-results [aria-selected=true]')).toHaveCount(0);
  await input.press('Enter');
  await expect(input).toHaveValue('long nvda $200');
  await input.press('ArrowDown');
  await input.press('ArrowDown');
  await expect(row(page, 'NVDA on io')).toHaveAttribute('aria-selected', 'true');
  await picture(page, 'which-nvda-1440');
  await input.press('Enter');
  await expect(input).toHaveValue('long io:nvda-perp $200');
  await expect(rows.first()).toContainText('(io)');
  await picture(page, 'which-nvda-answered-1440');
  await input.press('Enter');
  await expect(input).toHaveCount(0);
  await expect(page.getByTestId('venue-review')).toContainText('io:NVDA');
  await picture(page, 'which-nvda-review-1440');
  expect(sent).toEqual([]);
});

// Catches: R taking the price of another place on the chart, the wrong side, or a key typed into a field; only a drawn chart has a price under the pointer.
test('R over the chart writes a trade with that price as its stop, the last risk ready to type over', async ({ page }) => {
  const { input, sent } = await openWindow(page);
  await input.press('Escape');
  await expect(input).toHaveCount(0);
  const plot = page.getByTestId('perps-chart').getByTestId('pc-host');
  const box = await plot.boundingBox();
  const last = 58_847;
  const stopIn = async () => Number((await input.inputValue()).split(' stop ')[1].replaceAll(',', ''));
  const point = (share) => page.mouse.move(box.x + box.width * 0.4, box.y + box.height * share, { steps: 4 });

  await point(0.7);
  await page.keyboard.press('r');
  await expect(input).toBeFocused();
  await expect(input).toHaveValue(/^long btc risk {2}stop [\d,.]+$/);
  const below = await stopIn();
  expect(below).toBeLessThan(last);
  await page.keyboard.type('$150');
  await expect(input).toHaveValue(/^long btc risk \$150 stop [\d,.]+$/);
  await expect(plot).toHaveAttribute('data-price-lines', /Draft stop/);
  await picture(page, 'r-on-chart-1440');
  await input.press('Enter');
  await expect(input).toHaveCount(0);
  await expect(page.getByTestId('venue-review')).toBeVisible();
  await expect(plot, 'one line, now drawn for the ticket').toHaveAttribute('data-price-lines', /Draft stop/);
  await picture(page, 'r-on-chart-review-1440');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('venue-review')).toHaveCount(0);

  await point(0.04);
  await page.keyboard.press('r');
  await expect(input).toHaveValue(/^short btc risk \$150 stop [\d,.]+$/);
  expect(await stopIn()).toBeGreaterThan(last);
  expect(await input.evaluate((field) => field.value.slice(field.selectionStart, field.selectionEnd))).toBe('150');
  await input.press('Escape');

  await plot.focus();
  await page.mouse.move(1, 1);
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('r');
  await expect(input).toHaveValue(/^long btc risk \$150 stop [\d,.]+$/);
  await input.press('Escape');

  await point(0.7);
  const size = page.getByTestId('perps-ticket').getByRole('textbox', { name: /^Size/ }).first();
  await size.focus();
  await page.keyboard.press('r');
  await expect(input).toHaveCount(0);
  expect(sent).toEqual([]);
});
