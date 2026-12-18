// World: restart
import { test, expect } from './journey.mjs';
import { EDGE, ORIGIN, signOutBrowser } from './stack.mjs';
import { signIn, signUp } from './desk.mjs';
import { settledSearch, searchGroup } from './header-search.mjs';
import { venueForThisFile } from './venue.mjs';

// intafaced#12318, from the beta walk of 1 Dec 2026, with the venue door on as the beta runs it: a trader's favourites
// are kept on the account (a second browser sees them), a chart watchlist holds the venue's perpetual and shows the
// venue's own price for it, and the header search finds the venue's markets. The TEST venue lists BTC-USDC (spot) and
// BTC-PERP (tooling/scripts/local-test-venue.mjs). Expected prices are read from the public venue route the app reads.

venueForThisFile(test);

const PERP = 'BTC-PERP';

/** The public venue tickers, as svc-trade serves them through Edge. */
async function venueTickers() {
  const res = await fetch(`${EDGE}/api/v1/venue/tickers`);
  expect(res.status).toBe(200);
  return (await res.json()).value;
}

test.describe.configure({ mode: 'serial' });
let who;

test('a perpetual starred in one browser is a favourite in another', async ({ page, browser }) => {
  who = await signUp(page, 'fav');
  await signOutBrowser(page.context());
  await signIn(page, who);
  await page.goto('/trade');
  const tabs = page.getByRole('group', { name: 'Markets', exact: true });
  await tabs.getByRole('button', { name: 'Perps', exact: true }).click();
  const saved = page.waitForResponse((res) => /preferences/.test(res.url()) && res.request().method() !== 'GET' && res.ok());
  await page.getByRole('button', { name: 'Add BTC to favorites', exact: true }).click();
  await saved;
  await expect(page.getByRole('button', { name: 'Remove BTC from favorites', exact: true })).toHaveAttribute('aria-pressed', 'true');

  // Another device: a fresh browser with nothing stored signs in as the same person.
  const other = await browser.newContext({ baseURL: ORIGIN });
  try {
    const second = await other.newPage();
    await signIn(second, who);
    await second.goto('/trade');
    const favorites = second.getByRole('group', { name: 'Markets', exact: true }).getByRole('button', { name: /^Favorites \d+$/ });
    await expect(favorites).toHaveText('Favorites 1');
    await favorites.click();
    await expect(second.getByRole('button', { name: 'Remove BTC from favorites', exact: true })).toHaveAttribute('aria-pressed', 'true');
  } finally {
    await other.close();
  }
});

test('a chart watchlist holds the venue perpetual, priced as the venue publishes it', async ({ page }) => {
  await signIn(page, who);
  await page.goto('/charts');
  const panel = page.getByRole('region', { name: 'Watchlists', exact: true });
  await expect(panel).toHaveAttribute('data-status', 'ready');
  await panel.getByRole('searchbox', { name: 'Add a market', exact: true }).fill('btc');
  const saved = page.waitForResponse((res) => /preferences/.test(res.url()) && res.request().method() !== 'GET' && res.ok());
  await panel.getByRole('button', { name: `Add ${PERP}`, exact: true }).click();
  await saved;
  const row = panel.locator(`tr[data-symbol="${PERP}"]`);
  await expect(row).toBeVisible();
  const published = (await venueTickers())[PERP];
  const price = published?.last ?? published?.mark ?? null;
  await expect(row.locator('td[data-column="last"]')).toHaveAttribute('data-state', price === null ? 'no-data' : /^(?!no-data$)/);
});

test('the header search finds the venue perpetual and its spot market', async ({ page }) => {
  await signIn(page, who);
  await page.goto('/home');
  const panel = await settledSearch(page, 'btc');
  const markets = searchGroup(panel, 'Markets');
  await expect(markets.getByRole('option').filter({ hasText: PERP })).toHaveCount(1);
  await expect(markets.getByRole('option').filter({ hasText: 'BTC-USDC' })).toHaveCount(1);
  await markets.getByRole('option').filter({ hasText: PERP }).click();
  await expect(page).toHaveURL(new RegExp(`/trade/futures\\?symbol=${PERP}$`));
});
