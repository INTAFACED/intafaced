// World: gates, restart
import { test, expect } from './journey.mjs';
import { journeyState, signOutBrowser } from './stack.mjs';
import { signIn, signUp } from './desk.mjs';
import { MINUTE, minuteStart } from './clock.mjs';
import { testVenue, venueForThisFile } from './venue.mjs';

// J-charts-desk-13, in the running app (docs/roadmap/journeys.json): a signed-in person reads market news on /trade/news
// and the economic calendar on /trade/calendar, filters both, and opens a symbol's news widget on the chart. No news data
// vendor is connected (feed.news), so every vendor read ends in the named notice with its code, while the layout and the
// filters work on what the store holds: nothing. One test per step, titled "J-charts-desk-13 #<n>", run in order on one
// TEST account (the run file keeps it).
//
// One workspace (intafaced issue 13043): a market's chart is the desk's Chart focus layout now, the address
// `/charts/:symbol` is to forward to (`chartFocusHref`, places.ts), so #4 opens the news from that chart. The desk draws
// while svc-trade's user-venue door is on (on for this file only), on the stack's TEST venue's BTC-PERP.
const J = 'J-charts-desk-13';
const run = journeyState(`${J}-${process.env.JOURNEY_RUN_ID ?? 'local'}`);
const NEWS_NOTICE = 'News needs a news data feed. It is switched off in this build.';
const CALENDAR_NOTICE = 'The calendar needs a news data feed. It is switched off in this build.';
const EMPTY = 'The store holds no items, so there is nothing to list.';

function account() {
  const who = run.read().account;
  if (!who) throw new Error(`${J} #1 made no account, so this step has no one to act as`);
  return who;
}

/** The notice the vendor read ends in: the sentence and the allowlist code, in one status. */
async function expectNotice(page, sentence) {
  const notice = page.getByRole('status').filter({ hasText: sentence });
  await expect(notice).toHaveCount(1);
  await expect(notice.locator('code')).toHaveText('feed.news');
}

const newsFilters = (page) => page.getByRole('form', { name: 'News', exact: true });
const calendarFilters = (page) => page.getByRole('form', { name: 'Economic calendar', exact: true });

venueForThisFile(test);

test(`${J} #1 opens news: the feed.news notice with its code, and the filters still render`, async ({ page }) => {
  const who = await signUp(page, 'nws');
  run.reset({ account: who });
  await signOutBrowser(page.context());
  await signIn(page, who);
  await page.goto('/trade/news');
  await expect(page.getByRole('heading', { level: 1, name: 'News', exact: true })).toBeVisible();
  await expectNotice(page, NEWS_NOTICE);
  // The filters render and are usable, not greyed out behind the notice.
  const form = newsFilters(page);
  for (const name of ['Category', 'Language']) await expect(form.getByRole('combobox', { name, exact: true })).toBeEnabled();
  await expect(form.getByRole('textbox', { name: 'Symbol', exact: true })).toBeEditable();
  await expect(page.getByText(EMPTY)).toBeVisible();
  await expect(page.locator('body')).not.toContainText(/coming soon/i);
});

test(`${J} #2 filters by category and language: the filters apply to what the store holds, and empty reads as empty`, async ({ page }) => {
  await signIn(page, account());
  await page.goto('/trade/news');
  const form = newsFilters(page);
  const category = form.getByRole('combobox', { name: 'Category', exact: true });
  const language = form.getByRole('combobox', { name: 'Language', exact: true });
  // The filters offer their own choices even with an empty store, so a person can filter at all.
  await expect(category.locator('option')).toHaveText(['All categories', 'Markets', 'Crypto', 'Macro', 'Company', 'Regulation']);
  await expect(language.locator('option')).toHaveText(['All languages', 'English', 'Spanish', 'French']);
  // What the filters apply to: the store's items, counted before any filter is set.
  const applied = page.getByTestId('news-applied');
  await expect(applied).toHaveText('No filter applied. 0 stored items.');
  await category.selectOption({ label: 'Crypto' });
  await expect(applied).toHaveText('Filtered by Category Crypto. 0 of 0 stored items match.');
  await language.selectOption({ label: 'English' });
  await expect(category).toHaveValue('crypto');
  await expect(language).toHaveValue('en');
  await expect(applied).toHaveText('Filtered by Category Crypto · Language English. 0 of 0 stored items match.');
  // The filters are applied: the clear control appears, and the store's answer (nothing) reads as empty, never as a sample.
  const clear = form.getByRole('button', { name: 'Clear filters', exact: true });
  await expect(clear).toBeVisible();
  await expect(page.getByText(EMPTY)).toBeVisible();
  await expect(page.locator('[data-news-list] li')).toHaveCount(0);
  await form.getByRole('textbox', { name: 'Symbol', exact: true }).fill('btc');
  await expect(form.getByRole('textbox', { name: 'Symbol', exact: true })).toHaveValue('BTC');
  await expect(applied).toHaveText('Filtered by Category Crypto · Language English · Symbol BTC. 0 of 0 stored items match.');
  await expect(page.getByText(EMPTY)).toBeVisible();
  await clear.click();
  await expect(category).toHaveValue('');
  await expect(language).toHaveValue('');
  await expect(clear).toHaveCount(0);
  await expect(applied).toHaveText('No filter applied. 0 stored items.');
  await expectNotice(page, NEWS_NOTICE);
});

test(`${J} #3 opens the economic calendar and highlights events: the layout with highlighting and filters, and the notice on the vendor fetch`, async ({
  page,
}) => {
  await signIn(page, account());
  await page.goto('/trade/news');
  await page.getByRole('link', { name: 'Open the economic calendar', exact: true }).click();
  await expect(page).toHaveURL(/\/trade\/calendar$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Economic calendar', exact: true })).toBeVisible();
  await expectNotice(page, CALENDAR_NOTICE);
  const form = calendarFilters(page);
  const highlight = form.getByRole('checkbox', { name: 'Colour actual against forecast', exact: true });
  await expect(highlight).toBeChecked();
  await highlight.uncheck();
  await expect(highlight).not.toBeChecked();
  await highlight.check();
  await expect(highlight).toBeChecked();
  const priority = form.getByRole('combobox', { name: 'Priority', exact: true });
  await expect(priority.locator('option')).toHaveText(['All priorities', 'Low', 'Medium', 'High']);
  await priority.selectOption({ label: 'High' });
  await expect(priority).toHaveValue('high');
  await expect(form.getByRole('combobox', { name: 'Country', exact: true })).toBeEnabled();
  // The store holds no events, so the filtered calendar reads empty, with no table of made-up releases.
  await expect(page.getByText(EMPTY)).toBeVisible();
  await expect(page.locator('[data-news-table]')).toHaveCount(0);
});

/**
 * TEST prints on this file's own TEST venue's BTC-PERP across the last 24 hours, so its chart has candles to draw (with
 * none the desk chart shows its empty state, and no chart).
 */
async function seedChartPrints(symbol) {
  const nowMin = minuteStart(Date.now());
  const entries = [];
  for (let i = 0; i < 25; i += 1)
    entries.push({
      tradedAt: new Date(nowMin - (24 - i) * 60 * MINUTE).toISOString(),
      price: String(60000 + i),
      amount: '0.02',
      takerSide: i % 2 === 0 ? 'buy' : 'sell',
    });
  const seeded = await testVenue('/test/seed-prints', { symbol, entries });
  expect(seeded.status, JSON.stringify(seeded.body)).toBe(200);
}

test(`${J} #4 opens a symbol's news widget on the chart: the widget with the same notice`, async ({ page, stepPicture }) => {
  await seedChartPrints('BTC-PERP');
  await signIn(page, account());
  // The desk's Chart focus address for the TEST venue's BTC-PERP: `chartFocusHref('BTC-PERP', 'perpetual')`.
  await page.goto('/trade/futures?symbol=BTC-PERP&open=chart');
  const chart = page.getByTestId('perps-chart');
  await expect(chart.getByTestId('pc-host').locator('canvas').first()).toBeVisible({ timeout: 30_000 });
  const widget = chart.getByRole('region', { name: 'News for BTC-PERP', exact: true });
  // Closed until the person opens it from the chart's menu.
  await expect(widget).toHaveCount(0);
  await chart.getByRole('button', { name: 'Panel menu', exact: true }).click();
  const open = page.getByTestId('perps-chart-news');
  await expect(open).toHaveText('News');
  await open.click();
  await expect(widget).toBeVisible();
  await expect(widget.getByRole('button', { name: 'Hide news', exact: true })).toHaveAttribute('aria-expanded', 'true');
  // The same notice as the News room, with its code, inside the widget.
  const notice = widget.getByRole('status');
  await expect(notice).toContainText(NEWS_NOTICE);
  await expect(notice.locator('code')).toHaveText('feed.news');
  await expect(widget).toContainText('The store holds no items for BTC-PERP, so there is nothing to list.');
  await stepPicture();
  await widget.getByRole('link', { name: 'Open news for every market', exact: true }).click();
  await expect(page).toHaveURL(/\/trade\/news$/);
  await expectNotice(page, NEWS_NOTICE);
});
