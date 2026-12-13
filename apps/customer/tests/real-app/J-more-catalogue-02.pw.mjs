// World: book, restart
// Stack: fresh
import { randomUUID } from 'node:crypto';
import { test, expect } from './journey.mjs';
import { api, fund, journeyState, ORIGIN, signedOutRead, toUnits, tool } from './stack.mjs';
import { signIn, signUp, verify } from './desk.mjs';
import { tableIn, bodyRows } from './tables.mjs';
import { approvedSeller, publishStrategyListing } from './market-listing.mjs';

// J-more-catalogue-02, in the running app (docs/roadmap/journeys.json): find a strategy in the Market and buy it. One test
// per step, titled "J-more-catalogue-02 #<n>". The buyer is a TEST account on the local stack, verified and funded with
// TEST USDT through the real ledger. The listing is a TEST strategy listing this run publishes through the product's own
// doors (market-listing.mjs: a TEST seller stakes, applies, is approved by the stack's TEST operators, and lists). The
// file runs on a fresh stack (`// Stack: fresh`, world-line.mjs), so #1 first sees svc-market's catalogue empty, and the
// seller lists only then. The purchase is held, then released or refunded once; the steps read the buyer's ledger
// balance to check each moves once.
const J = 'J-more-catalogue-02';
const run = journeyState(`${J}-${process.env.JOURNEY_RUN_ID ?? 'local'}`);
const UNBUILT = { timeout: 5_000 };

test.describe.configure({ mode: 'default' });

const usdt = async (who) => (await (await api(who)).balances()).USDT ?? { free: '0', used: '0' };

/** The buyer's purchases of this run's listing, newest first, as svc-market stores them (`myPurchases`). */
async function purchasesOf(who) {
  const { listingId } = run.read();
  const client = await api(who);
  const mine = await client.get(`/api/market/trpc/myPurchases?input=${encodeURIComponent(JSON.stringify({ limit: 50 }))}`);
  expect(mine.status, JSON.stringify(mine.body).slice(0, 300)).toBe(200);
  return mine.body.result.data.filter((row) => row.listingId === listingId);
}

async function openMarket(page) {
  await signIn(page, run.read().who);
  await page.goto('/market');
  await expect(page.getByRole('heading', { name: 'Market', level: 1 })).toBeVisible();
}

async function openListing(page) {
  await openMarket(page);
  const card = page.getByRole('article').filter({ hasText: run.read().title });
  await expect(card).toBeVisible(UNBUILT);
  await card.getByRole('button', { name: /View/ }).click();
  return page.getByRole('dialog');
}

/** A tRPC read of svc-market as `who` (or signed out with no `who`): { status, body }. */
async function marketRead(who, procedure, input) {
  const route = `/api/market/trpc/${procedure}?input=${encodeURIComponent(JSON.stringify(input))}`;
  if (who) return (await api(who)).get(route);
  return signedOutRead(`${ORIGIN}${route}`);
}

/** The public listing read (`market.listing`) of this run's listing, as svc-market answers it. */
async function listingRead(who) {
  const res = await marketRead(who, 'listing', { listingId: run.read().listingId });
  expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBe(200);
  return res.body.result.data;
}

/** svc-market's rows newest first by the time it registered each (the Market's default sort, Newest). */
const byNewest = (rows) => [...rows].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

/** Two rows by price as exact decimals, low first. */
const byPrice = (a, b) => (toUnits(a.price) < toUnits(b.price) ? -1 : toUnits(a.price) > toUnits(b.price) ? 1 : 0);

/** The typed code of a refused tRPC call, as svc-market sends it. */
const codeOf = (reply) => reply.body?.error?.message ?? reply.body?.error?.json?.message;

test(`${J} starts: a verified TEST account with 100 USDT, and an approved TEST seller who lists a TEST strategy in #1`, async ({
  page,
}) => {
  test.setTimeout(240_000);
  const title = `TEST strategy with a refund window ${Date.now().toString(36)}`;
  const { seller } = await approvedSeller(page);
  // The seller's track record (#2's performance): one market buy of their own, filled against the TEST book's maker.
  expect(fund(seller.email, 'USDT', '200').tx).toBeTruthy();
  const record = await (
    await api(seller)
  ).post('/api/v1/orders', {
    symbol: 'BTC/USDT',
    type: 'market',
    side: 'buy',
    amount: '0.0002',
    clientOrderId: `${J}-record-${Date.now()}`,
  });
  expect(record.status, JSON.stringify(record.body).slice(0, 300)).toBeLessThan(300);
  const who = await signUp(page, 'mk');
  await verify(page, who);
  expect(fund(who.email, 'USDT', '100').tx).toBeTruthy();
  run.reset({ who, seller, title, recordOrderId: record.body.id });
});

test(`${J} #1 opens /market: listings with terms, a listing-type switch and four entry points to their own rooms, ordered by registration, price or title, never by returns`, async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { title, seller } = run.read();
  const cards = page
    .getByRole('main')
    .getByRole('article')
    .filter({ has: page.getByRole('button', { name: /^View / }) });

  // An empty state when none: on this fresh stack svc-market's public catalogue holds no listing yet, and the Market says
  // so rather than drawing a blank. Soft, so the listing below is still published for the later steps if this fails.
  const none = await marketRead(null, 'listings', { limit: 50 });
  expect.soft(none.status, JSON.stringify(none.body).slice(0, 300)).toBe(200);
  expect.soft(none.body?.result?.data, 'svc-market lists nothing on a fresh stack').toEqual([]);
  await openMarket(page);
  await expect.soft(page.getByRole('main').getByText('No listings are available', { exact: true })).toBeVisible();
  await expect.soft(cards).toHaveCount(0);

  // The approved TEST seller lists the run's TEST strategy with a refund window; the catalogue now holds it.
  const listing = await publishStrategyListing(await api(seller), { title });
  expect(listing).toMatchObject({ title, offerType: 'subscription', status: 'active' });
  run.write({ listingId: listing.id });
  const listingId = listing.id;
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Market', level: 1, exact: true })).toBeVisible();
  const catalogue = (await marketRead(null, 'listings', { limit: 50 })).body.result.data;
  const mine = catalogue.find((row) => row.id === listingId);
  expect(mine, 'the run listing is in the public catalogue').toBeDefined();

  // Listings with their terms: the run's card shows its price and asset as the service stores them.
  const card = cards.filter({ hasText: title });
  await expect(card).toHaveCount(1);
  await expect(card).toContainText(`${Number(mine.price).toLocaleString('en-US')}`);
  await expect(card).toContainText(mine.assetId);
  await expect(cards).toHaveCount(catalogue.length);

  // The listing-type switch: each choice shows exactly the service's listings of that type.
  const types = page.getByRole('radiogroup', { name: 'Listing type' });
  await expect(types.getByRole('radio')).toHaveCount(3);
  for (const [name, offerType] of [
    ['Strategy subscription', 'subscription'],
    ['Access listing', 'one_time'],
  ]) {
    await types.getByRole('radio', { name }).check();
    const expected = catalogue.filter((row) => row.offerType === offerType).map((row) => row.title);
    await expect(cards).toHaveCount(expected.length);
    await expect.poll(async () => (await cards.getByRole('heading', { level: 3 }).allInnerTexts()).sort()).toEqual([...expected].sort());
    await expect(card).toHaveCount(offerType === mine.offerType ? 1 : 0);
  }
  await types.getByRole('radio', { name: 'All listings' }).check();
  await expect(cards).toHaveCount(catalogue.length);

  // Ordered by registration, price or title, and never by returns.
  const sort = page.getByRole('combobox', { name: 'Sort by' });
  await expect
    .poll(async () => await sort.getByRole('option').allInnerTexts())
    .toEqual(['Newest', 'Price, low to high', 'Price, high to low', 'Title']);
  expect((await sort.getByRole('option').allInnerTexts()).join(' ')).not.toMatch(/return|profit|performance|rank/i);
  const shownTitles = () => cards.getByRole('heading', { level: 3 }).allInnerTexts();
  // By registration: the Market opens on Newest, each listing in the order svc-market registered it, latest first
  // (its stored `createdAt`; listings registered in the same instant keep the service's own order).
  await expect(sort).toHaveValue('newest');
  expect(catalogue.every((row) => Number.isFinite(Date.parse(row.createdAt)))).toBe(true);
  const byRegistration = [...catalogue].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  expect(await shownTitles()).toEqual(byRegistration.map((row) => row.title));
  await sort.selectOption({ label: 'Title' });
  expect(await shownTitles()).toEqual([...catalogue.map((row) => row.title)].sort((a, b) => a.localeCompare(b)));
  // By price, as exact decimals, both ways; listings at the same price stay in title order.
  const priceOrder = (a, b) => (toUnits(a.price) < toUnits(b.price) ? -1 : toUnits(a.price) > toUnits(b.price) ? 1 : 0);
  await sort.selectOption({ label: 'Price, low to high' });
  const byPrice = [...catalogue].sort((a, b) => priceOrder(a, b) || a.title.localeCompare(b.title));
  expect(await shownTitles()).toEqual(byPrice.map((row) => row.title));
  await sort.selectOption({ label: 'Price, high to low' });
  const byPriceDown = [...catalogue].sort((a, b) => priceOrder(b, a) || a.title.localeCompare(b.title));
  expect(await shownTitles()).toEqual(byPriceDown.map((row) => row.title));
  // Back to registration order: Newest again shows the latest registered listing first.
  await sort.selectOption({ label: 'Newest' });
  expect(await shownTitles()).toEqual(byRegistration.map((row) => row.title));

  // And when the filters match none of the loaded listings.
  await page.getByRole('textbox', { name: 'Search listings' }).fill(`no listing is called this ${Date.now()}`);
  await expect(cards).toHaveCount(0);
  await expect(page.getByRole('main').getByText('No loaded listing matches these filters.')).toBeVisible();

  // Four entry points, each linking to its owning room. All four rooms are built (the copy room's sections), so each door
  // names no blocker, and following it opens that room's own section with its own heading.
  const doors = page.getByRole('navigation', { name: 'More in the Market', exact: true });
  await expect(doors.getByRole('link')).toHaveCount(4);
  await expect(doors).not.toContainText(/blocked|not built|coming soon|unavailable/i);
  for (const [name, note, tab, heading, href] of [
    ['Spot copy trading', 'Follow a spot leader.', 'Spot', 'Spot leaders', '/trade/copy?tab=spot'],
    ['Futures copy trading', 'Follow a futures leader.', 'Futures', 'Futures leaders', '/trade/copy?tab=futures'],
    ['Bot marketplace', 'Copy a listed trading bot.', 'Bots', 'Bot leaders', '/trade/copy?tab=bots'],
    ['Signal marketplace', 'Follow a listed signal.', 'Signal', 'Signal leaders', '/trade/copy?tab=signal'],
  ]) {
    await page.goto('/market');
    const entry = page.getByRole('navigation', { name: 'More in the Market', exact: true }).getByRole('listitem').filter({ hasText: name });
    await expect(entry).toHaveText(`${name}${note}`);
    const door = entry.getByRole('link', { name, exact: true });
    await expect(door).toHaveAttribute('href', href);
    await door.click();
    await expect(page).toHaveURL((url) => url.pathname + url.search === href);
    await expect(page.getByRole('tab', { name: tab, exact: true })).toHaveAttribute('aria-selected', 'true');
    const section = page.getByRole('tabpanel');
    await expect(section.getByRole('heading', { level: 2, name: heading, exact: true })).toBeVisible();
  }
});

test(`${J} #2 opens a listing by id: the seller profile, review summary and performance figures with their stated basis; an unknown id is a typed not-found`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(120_000);
  const { title, listingId, seller, recordOrderId } = run.read();
  // The seller's record is the market buy from Starts: wait until svc-trade has settled it, then read its fills.
  const sellerApi = await api(seller);
  await expect.poll(async () => (await sellerApi.get(`/api/v1/orders/${recordOrderId}`)).body?.status, { timeout: 60_000 }).toBe('closed');
  const trades = await sellerApi.get(`/api/v1/orders/${recordOrderId}/trades?limit=100`);
  expect(trades.status, JSON.stringify(trades.body).slice(0, 300)).toBe(200);
  expect(trades.body.length).toBeGreaterThan(0);
  const firstFill = Math.min(...trades.body.map((fill) => fill.timestamp));

  // The public read names the seller by their vendor profile, never by their user id.
  const signedOut = await marketRead(null, 'listing', { listingId });
  expect(signedOut.status, JSON.stringify(signedOut.body).slice(0, 300)).toBe(200);
  const read = signedOut.body.result.data;
  const vendor = (await marketRead(seller, 'mine', {})).body.result.data;
  expect(vendor.id).toBe(read.vendor.id);
  expect(JSON.stringify(read)).not.toContain(vendor.userId);
  // Performance is the seller's track record from stored fills: every fill of their own orders (this run's seller has
  // only the one order), and the first one's time. A count, never a return.
  expect(read.performance).toEqual({
    reported: true,
    basis: 'seller_own_fills',
    fills: trades.body.length,
    firstFillAt: expect.any(String),
  });
  expect(Date.parse(read.performance.firstFillAt)).toBe(firstFill);
  // No one has reviewed this run's new listing yet: the summary is svc-market's zero, with no mean.
  expect(read.reviews).toEqual({ count: '0', mean: null, meanRounding: 'half-up-scale-18' });

  // The review list loads apart from the listing, with its own loading status in the same Reviews region. Hold it
  // open until the summary is read, so the summary is checked beside that second status on every run, not by luck.
  let release = () => {};
  const held = new Promise((resolve) => (release = resolve));
  const reviewsList = '**/api/market/trpc/reviews.list?**';
  await page.route(reviewsList, async (route) => {
    await held;
    await route.continue().catch(() => {});
  });

  // From the catalogue: the listing's dialog links to its own page.
  const dialog = await openListing(page);
  await dialog.getByRole('link', { name: 'Open the listing page', exact: true }).click();
  await expect(page).toHaveURL((url) => url.pathname === `/market/${listingId}`);
  const main = page.getByRole('main');
  await expect(main.getByText(title, { exact: true }).first()).toBeVisible();

  const terms = main.getByRole('region', { name: 'Terms', exact: true });
  await expect(terms).toContainText('Strategy subscription');
  await expect(terms).toContainText(`${read.terms.price} ${read.terms.assetId}`);
  // The TEST listing's period is whole days (market-listing.mjs), worded as the catalogue card words it.
  expect(read.terms.periodSeconds % 86_400).toBe(0);
  await expect(terms).toContainText(`${read.terms.periodSeconds / 86_400} days`);

  const sellerPart = main.getByRole('region', { name: 'Seller', exact: true });
  await expect(sellerPart).toContainText(read.vendor.displayName);
  await expect(sellerPart).toContainText(read.vendor.description);
  await expect(sellerPart).toContainText(`Active listings: ${read.activeListingCount}`);

  const reviews = main.getByRole('region', { name: 'Reviews', exact: true });
  await expect(reviews.getByRole('status')).toHaveCount(2);
  const summary = reviews.getByTestId('market-review-summary');
  await expect(summary).toHaveAttribute('role', 'status');
  await expect(summary).toHaveText('No reviews yet.');
  release();
  await page.unroute(reviewsList);
  // The list answers and its loading status goes; the summary is the region's one status left.
  await expect(reviews.getByRole('status')).toHaveCount(1);
  await expect(reviews.getByRole('status')).toHaveAttribute('data-testid', 'market-review-summary');

  // The figures, each from the read, and the basis they are counted on, word for word.
  const performance = main.getByRole('region', { name: 'Performance', exact: true });
  await expect(performance.getByRole('heading', { level: 3 })).toHaveText('Performance');
  await expect(performance.locator('dt')).toHaveText(['Fills of the seller’s own orders', 'First fill']);
  await expect(performance.locator('dd')).toHaveText([
    String(read.performance.fills),
    ((part) => (part.year === String(new Date().getFullYear()) ? `${part.day} ${part.month}` : `${part.day} ${part.month} ${part.year}`))(
      Object.fromEntries(
        new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', year: 'numeric' })
          .formatToParts(new Date(read.performance.firstFillAt))
          .map((p) => [p.type, p.value]),
      ),
    ),
  ]);
  await expect(performance.locator('p')).toHaveText([
    'Basis: the seller’s own trading, counted from the fills INTAFACED stored. A count of fills, not a return or a profit. Nothing in the Market is ranked by returns.',
  ]);
  await expect(performance).not.toContainText('%');
  // The step's picture: the listing page with its figures and basis, before the not-found branch leaves it.
  await stepPicture();

  // An unknown id: the service's typed not-found, and the page says so, never a blank page.
  const unknown = '00000000-0000-4000-8000-000000000000';
  const missing = await marketRead(null, 'listing', { listingId: unknown });
  expect(missing.status).toBe(404);
  // svc-market maps market.listing_not_found to tRPC NOT_FOUND, with its user copy as the message.
  expect(missing.body.error.data.code).toBe('NOT_FOUND');
  await page.goto(`/market/${unknown}`);
  await expect(main).toContainText('No listing has this id.');
  await expect(main.locator('code', { hasText: 'market.listing_not_found' })).toBeVisible();
  await expect(main.getByRole('link', { name: 'Back to the Market', exact: true })).toHaveAttribute('href', '/market');
});

test(`${J} #3 browses vendor listings by category: the taxonomy is svc-market's, and each category shows exactly the listings filed under it, and no listing is ranked or placed above another (RC-more-catalogue-18)`, async ({
  page,
  browser,
}) => {
  test.setTimeout(420_000);
  const taxonomy = (await marketRead(null, 'listingCategories', {})).body.result.data.categories;
  expect(taxonomy).toEqual([
    'bots',
    'defi',
    'compliance',
    'payment_extensions',
    'security_custody',
    'data',
    'advisory',
    'partner_integrations',
  ]);

  // Two TEST sellers (one listing slot each) file a one-time listing under Data through the seller form's category picker,
  // one after the other. Their titles and prices are chosen so each sort puts a different one first: the first filed is
  // the cheaper and the later in title order, so Newest and Title put the second above it and Price, low to high, the first.
  const tag = Date.now().toString(36);
  const first = { title: `TEST data listing b ${tag}`, price: '5' };
  const second = { title: `TEST data listing a ${tag}`, price: '7' };
  for (const listing of [first, second]) {
    const sellerContext = await browser.newContext({ baseURL: ORIGIN });
    try {
      const sellerPage = await sellerContext.newPage();
      const { seller, client } = await approvedSeller(sellerPage);
      await signIn(sellerPage, seller);
      await sellerPage.goto('/market/mine');
      const form = sellerPage.locator('form').filter({ has: sellerPage.getByRole('textbox', { name: 'Listing title' }) });
      await form.getByRole('textbox', { name: 'Listing title' }).fill(listing.title);
      await form.getByRole('textbox', { name: 'Listing description' }).fill('TEST data listing on the local test stack. Not real data.');
      await form.getByRole('combobox', { name: 'Offer type' }).selectOption('one_time');
      await form.getByRole('combobox', { name: 'Category' }).selectOption({ label: 'Data' });
      await form.getByRole('textbox', { name: 'Price asset ID' }).fill('USDT');
      await form.getByRole('textbox', { name: 'Price', exact: true }).fill(listing.price);
      await form.getByRole('button', { name: 'Review listing' }).click();
      await sellerPage.getByRole('dialog').getByRole('button', { name: 'Publish listing' }).click();
      await expect(sellerPage.getByRole('main').getByRole('status').filter({ hasText: 'Listing published' })).toBeVisible();
      const filed = (await client.get(`/api/market/trpc/myListings?input=${encodeURIComponent(JSON.stringify({ limit: 50 }))}`)).body.result
        .data;
      expect(filed.filter((row) => row.title === listing.title)).toEqual([
        expect.objectContaining({ offerType: 'one_time', price: listing.price, status: 'active' }),
      ]);
    } finally {
      await sellerContext.close();
    }
  }

  // The buyer browses by category: the choices are the service's taxonomy, in its words, and each category shows exactly
  // svc-market's own listings for it (strategy subscriptions are never filed); a category with none is honestly empty.
  await openMarket(page);
  const select = page.getByRole('combobox', { name: 'Category' });
  const words = {
    bots: 'Bots',
    defi: 'DeFi',
    compliance: 'Compliance',
    payment_extensions: 'Payment extensions',
    security_custody: 'Security and custody',
    data: 'Data',
    advisory: 'Advisory',
    partner_integrations: 'Partner integrations',
  };
  await expect
    .poll(async () => await select.getByRole('option').allInnerTexts())
    .toEqual(['Every category', ...taxonomy.map((slug) => words[slug])]);
  const cards = page
    .getByRole('main')
    .getByRole('article')
    .filter({ has: page.getByRole('button', { name: /^View / }) });
  let empty = 0;
  for (const slug of taxonomy) {
    await select.selectOption({ label: words[slug] });
    const filedUnder = (await marketRead(null, 'listingsByCategory', { category: slug, limit: 50 })).body.result.data;
    expect(filedUnder.every((row) => row.category === slug && row.offerType === 'one_time')).toBe(true);
    await expect(cards).toHaveCount(filedUnder.length);
    // In the Market's own order, Newest by default: newest first by the time svc-market registered each, nothing else.
    await expect(cards.getByRole('heading', { level: 3 })).toHaveText(byNewest(filedUnder).map((row) => row.title));
    if (filedUnder.length === 0) {
      empty += 1;
      await expect(page.getByRole('main').getByText('No listing is filed under this category yet.')).toBeVisible();
    }
    if (slug === 'data') expect(filedUnder.map((row) => row.title)).toEqual(expect.arrayContaining([first.title, second.title]));
  }
  // On a stack where only this journey files listings, most categories are empty: both branches above ran.
  expect(empty).toBeGreaterThan(0);

  // No listing is ranked or placed above another: in Data the cards' order is exactly the chosen sort over svc-market's
  // rows, and the two TEST listings swap places as the sort changes, so neither holds a place of its own.
  await select.selectOption({ label: 'Data' });
  const data = (await marketRead(null, 'listingsByCategory', { category: 'data', limit: 50 })).body.result.data;
  const sortBy = page.getByRole('combobox', { name: 'Sort by', exact: true });
  const shown = async () => (await cards.getByRole('heading', { level: 3 }).allInnerTexts()).filter((t) => t.endsWith(tag));
  const exact = async (rows) => {
    await expect(cards).toHaveCount(data.length);
    await expect(cards.getByRole('heading', { level: 3 })).toHaveText(rows.map((row) => row.title));
  };
  await sortBy.selectOption({ label: 'Newest' });
  await exact(byNewest(data));
  expect(await shown()).toEqual([second.title, first.title]);
  await sortBy.selectOption({ label: 'Price, low to high' });
  await exact([...data].sort((a, b) => byPrice(a, b) || a.title.localeCompare(b.title)));
  expect(await shown()).toEqual([first.title, second.title]);
  await sortBy.selectOption({ label: 'Price, high to low' });
  await exact([...data].sort((a, b) => byPrice(b, a) || a.title.localeCompare(b.title)));
  expect(await shown()).toEqual([second.title, first.title]);
  await sortBy.selectOption({ label: 'Title' });
  await exact([...data].sort((a, b) => a.title.localeCompare(b.title)));
  expect(await shown()).toEqual([second.title, first.title]);
  await sortBy.selectOption({ label: 'Newest' });
  await select.selectOption({ label: 'Every category' });
  await expect(cards.filter({ hasText: run.read().title })).toHaveCount(1);

  // No listing is ranked or placed above another (the owner's "no for now" on premium placement): the Market says so,
  // no card is labelled promoted, featured or sponsored, and no sort orders by placement, ranking or returns.
  await expect(page.getByRole('main').getByText('There is no ranking or featured placement.', { exact: false })).toBeVisible();
  await expect(cards.filter({ hasText: /promoted|featured|sponsored/i })).toHaveCount(0);
  const sorts = await page.getByRole('combobox', { name: 'Sort by' }).getByRole('option').allInnerTexts();
  expect(sorts.join(' ')).not.toMatch(/promot|featur|rank|placement|return|profit|performance/i);
});

test(`${J} #3 every kind of listing shows its review state: svc-market's own, on every card in every category`, async ({ page }) => {
  // svc-market answers each catalogue row with its review state. A row reaches the public catalogue only when its seller
  // passed the operators' four-eyes review and the listing is not taken down, so every public row reads `approved`.
  const everyRow = (await marketRead(null, 'listings', { limit: 50 })).body.result.data;
  expect(everyRow.length).toBeGreaterThan(0);
  expect(everyRow.map((row) => row.reviewState)).toEqual(everyRow.map(() => 'approved'));
  // Both kinds are there: this run's strategy subscription and a one-time listing (#3's TEST data listing).
  expect(everyRow.filter((row) => row.id === run.read().listingId)).toEqual([expect.objectContaining({ offerType: 'subscription' })]);
  expect(everyRow.some((row) => row.offerType === 'one_time' && row.title.startsWith('TEST data listing'))).toBe(true);

  await openMarket(page);
  const cards = page
    .getByRole('main')
    .getByRole('article')
    .filter({ has: page.getByRole('button', { name: /^View / }) });
  const review = (card) => card.locator('[data-review-state]');
  // svc-market's words for each state, as the customer copy names them (en).
  const words = {
    in_review: 'In review by the Market’s operators',
    approved: 'Approved by the Market’s operators',
    rejected: 'Rejected by the Market’s operators',
    suspended: 'Seller suspended by the Market’s operators',
    taken_down: 'Taken down by the Market’s operators',
  };
  const showsItsState = async (rows) => {
    // Every card on screen shows a review state (no card without one, none unreported). Counts are not pinned to the
    // read above: another journey on the shared stack may list or take down a listing in between.
    await expect(cards.first()).toBeVisible();
    const shown = await cards.count();
    await expect(cards.locator('[data-review-state]')).toHaveCount(shown);
    await expect(cards.locator('[data-review-state="unreported"]')).toHaveCount(0);
    // Each listing svc-market answered shows the state svc-market gave it, in words.
    for (const row of rows) {
      const card = cards.filter({ has: page.getByRole('heading', { level: 3, name: row.title, exact: true }) }).first();
      await expect(review(card)).toHaveAttribute('data-review-state', row.reviewState);
      await expect(review(card)).toHaveText(words[row.reviewState]);
    }
  };
  await showsItsState(everyRow);
  const strategy = cards.filter({ hasText: run.read().title });
  await expect(review(strategy)).toHaveAttribute('data-review-state', 'approved');
  const data = cards.filter({ hasText: 'TEST data listing' }).first();
  await expect(review(data)).toHaveAttribute('data-review-state', 'approved');

  // The same in each category of the taxonomy: its listings carry their review state from svc-market's category read.
  const select = page.getByRole('combobox', { name: 'Category' });
  const taxonomy = (await marketRead(null, 'listingCategories', {})).body.result.data.categories;
  expect(taxonomy.length).toBeGreaterThan(0);
  for (const slug of taxonomy) {
    const filedUnder = (await marketRead(null, 'listingsByCategory', { category: slug, limit: 50 })).body.result.data;
    expect(filedUnder.map((row) => row.reviewState)).toEqual(filedUnder.map(() => 'approved'));
    await select.selectOption({ value: slug });
    if (filedUnder.length === 0) {
      await expect(page.getByRole('main').getByText('No listing is filed under this category yet.')).toBeVisible();
      continue;
    }
    await showsItsState(filedUnder);
  }
});

test(`${J} #4 presses Buy on the strategy: the charge into the held account once, the record shows held, and the seller sees nothing yet`, async ({
  page,
}) => {
  const { who, seller, title } = run.read();
  const before = await usdt(who);
  const sellerBefore = await usdt(seller);
  const listing = await openListing(page);
  const price = /([\d.]+) USDT/.exec((await listing.getByRole('group', { name: 'Price' }).textContent()) ?? '')?.[1];
  expect(price).toBeTruthy();
  await listing.getByRole('button', { name: 'Buy' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Confirm purchase' }).click();
  // The page also carries the stack's own TEST banner as a status, so the outcome is read where the buyer is: the listing.
  await expect(listing.getByRole('status').filter({ hasText: 'Held until the refund window ends' })).toBeVisible();
  expect(toUnits((await usdt(who)).free)).toBe(toUnits(before.free) - toUnits(price));
  // The record, read back from the service, is held with its refund window; the seller's balance has not moved.
  const [bought, ...more] = await purchasesOf(who);
  expect(more).toHaveLength(0);
  expect(bought).toMatchObject({ status: 'held', flow: 'hold', outcome: null, outcomeTxId: null, refundRequestedAt: null });
  expect(toUnits(bought.price)).toBe(toUnits(price));
  expect(Date.parse(bought.refundWindowEndsAt)).toBeGreaterThan(Date.now());
  // The charge is in the held account, once: the ledger booked the price from the buyer's available into an empty
  // market pot under the purchase's own key. The buyer still owns it until the window ends, so it shows as theirs, set
  // aside: the total is unchanged and "used" rose by exactly the price.
  await heldOnce(bought.id, price);
  const after = await usdt(who);
  expect(toUnits(after.total)).toBe(toUnits(before.total));
  expect(toUnits(after.used)).toBe(toUnits(before.used) + toUnits(price));
  expect(await usdt(seller)).toEqual(sellerBefore);
  await page.goto('/market/purchases');
  await expect(tableIn(page, 'Your purchases').getByRole('row', { name: new RegExp(title) })).toContainText(
    'Held until the refund window ends',
  );
  run.write({ price, purchaseId: bought.id });
});

test(`${J} #5 presses Buy again, or loses the reply: one purchase, and the screen re-reads the stored state`, async ({ page }) => {
  const { who, seller, title, listingId, price, purchaseId } = run.read();
  expect(purchaseId, 'a purchase from #4').toBeTruthy();
  const before = await usdt(who);
  const sellerBefore = await usdt(seller);
  const [stored] = await purchasesOf(who);
  const { txId } = await heldOnce(purchaseId, price);

  // The reply is lost: the buyer's app sends the same purchase again, under the same purchase id. svc-market finds the
  // hold by that key and answers with the stored purchase; the ledger still holds one charge under `market:hold:<id>`.
  const replay = await (await api(who)).post('/api/market/trpc/purchase', { listingId, purchaseId });
  expect(replay.status, JSON.stringify(replay.body).slice(0, 300)).toBe(200);
  expect(replay.body.result.data).toMatchObject({ id: purchaseId, listingId, status: 'held', flow: 'hold', outcome: null });
  expect(toUnits(replay.body.result.data.price)).toBe(toUnits(price));
  expect(replay.body.result.data.refundWindowEndsAt).toBe(stored.refundWindowEndsAt);
  expect((await heldOnce(purchaseId, price)).txId).toBe(txId);

  // Buy pressed again: a new purchase of the same strategy while the first is held is refused with its typed code,
  // books nothing under the new id, and leaves one purchase.
  const again = randomUUID();
  const second = await (await api(who)).post('/api/market/trpc/purchase', { listingId, purchaseId: again });
  expect([second.status, codeOf(second)]).toEqual([400, 'market.purchase_already_held']);
  expect(await booked(`market:hold:${again}`)).toMatchObject({ found: false });
  const after = await purchasesOf(who);
  expect(after.map((row) => [row.id, row.status])).toEqual([[purchaseId, 'held']]);
  expect(await usdt(who)).toEqual(before);
  expect(await usdt(seller)).toEqual(sellerBefore);

  // The screen re-reads the stored state: the listing shows it owned and held, with Buy off, and the purchases table
  // shows the one stored purchase at its price, held.
  const listing = await openListing(page);
  await expect(listing.getByRole('button', { name: 'Buy' })).toBeDisabled();
  await expect(listing).toContainText('You own this. Held until the refund window ends.');
  await page.goto('/market/purchases');
  const rows = tableIn(page, 'Your purchases').getByRole('row', { name: new RegExp(title) });
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('Held until the refund window ends');
  // The stored price, exactly as svc-market stores it (whole part grouped by thousands), with its asset.
  const [whole, fraction] = stored.price.split('.');
  const shown = `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${fraction ? `.${fraction}` : ''}`;
  await expect(rows).toContainText(`${shown} ${stored.assetId}`);
  await page.reload();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('Held until the refund window ends');
});

/**
 * Market restarted with the owner's refund policy blank, or back on the stack's TEST policy
 * (tooling/profiles/test-owner-values/market.json). The stack sets the policy by default, so #6 sets up "undecided" itself.
 */
function marketRefundPolicy(on) {
  const before = process.env.LOCAL_STACK_MARKET_REFUND_POLICY;
  if (on) delete process.env.LOCAL_STACK_MARKET_REFUND_POLICY;
  else process.env.LOCAL_STACK_MARKET_REFUND_POLICY = 'off';
  try {
    tool('local-test-stack.mjs', 'restart', 'market');
  } finally {
    if (before === undefined) delete process.env.LOCAL_STACK_MARKET_REFUND_POLICY;
    else process.env.LOCAL_STACK_MARKET_REFUND_POLICY = before;
  }
}

/** The ledger's own record of a business key (svc-ledger's lookup door, read by the stack's TEST founder). */
let operator;
async function booked(key) {
  const gates = await import('../../../../tooling/scripts/local-test-gates.mjs');
  operator ??= await gates.makeContext({ log: () => undefined, shareSessions: true });
  return gates.ledgerTrace(operator, key);
}

const sumOf = (postings) => postings.reduce((total, e) => total + toUnits(e.amount), 0n);

/** The hold under `market:hold:<id>`, booked once: the price from the buyer's available into an empty pot. */
async function heldOnce(purchaseId, price) {
  const hold = await booked(`market:hold:${purchaseId}`);
  expect(hold).toMatchObject({ found: true, module: 'market', reason: 'market.purchase.held' });
  expect(hold.postings).toHaveLength(2);
  const from = hold.postings.find((e) => e.side === 'source');
  const pot = hold.postings.find((e) => e.side === 'destination');
  expect(from).toMatchObject({ assetId: 'USDT', direction: 'credit' });
  expect(pot).toMatchObject({ assetId: 'USDT', direction: 'debit' });
  expect([toUnits(from.amount), toUnits(pot.amount), toUnits(pot.balanceBefore), toUnits(pot.balanceAfter)]).toEqual([
    toUnits(price),
    toUnits(price),
    0n,
    toUnits(price),
  ]);
  return { txId: hold.txId, pot: pot.accountId };
}

/** The pot emptied by one outcome: its only source leg takes the whole price out of `pot`, leaving it at zero. */
function emptiesPot(trace, pot, price) {
  const out = trace.postings.filter((e) => e.side === 'source');
  expect(out.map((e) => [e.accountId, toUnits(e.amount), toUnits(e.balanceAfter)])).toEqual([[pot, toUnits(price), 0n]]);
}

/** A refused market call: its typed code, exactly, from the service's error body. */
const refusedWith = (reply) => [reply.status, reply.body?.error?.message ?? reply.body?.error?.json?.message];

test(`${J} #6 requests a refund inside the window: the amount returns once; with the refund policy undecided the refund shows its named blocker`, async ({
  page,
  browser,
}) => {
  const { who, seller, title, price, purchaseId } = run.read();
  expect(purchaseId, 'a purchase from #4').toBeTruthy();
  test.setTimeout(420_000);
  // The buyer holds a real USDT row (never the zero fallback), with the price held in `used`; a new seller has none yet.
  expect((await (await api(who)).balances()).USDT, "the buyer's USDT balance row").toBeDefined();
  const before = await usdt(who);
  const sellerBefore = await usdt(seller);
  expect(toUnits(before.used)).toBeGreaterThanOrEqual(toUnits(price));
  await signIn(page, who);
  const row = tableIn(page, 'Your purchases').getByRole('row', { name: new RegExp(title) });
  // The refund policy undecided (blank): the refund shows its named blocker, moves nothing, and the purchase stays held.
  marketRefundPolicy(false);
  try {
    const programme = await (await api(who)).get('/api/market/trpc/commerceProgramme');
    expect(programme.body?.result?.data, JSON.stringify(programme.body).slice(0, 300)).toMatchObject({ refundPolicy: null });
    await page.goto('/market/purchases');
    const blocker = row.getByRole('note').filter({ hasText: 'The refund policy is not set' });
    await expect(blocker).toBeVisible();
    await expect(blocker).toHaveAttribute('data-code', 'owner.decision');
    await expect(blocker).toContainText('owner.decision');
    await row.getByRole('button', { name: 'Ask for a refund' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Request refund' }).click();
    await expect(
      page.getByRole('main').getByTestId('failure').filter({ hasText: 'The refund policy is not set. No refund can be asked for or made' }),
    ).toBeVisible();
    // The service's own answer to the buyer's request and to the seller's refund: the typed code, exactly.
    expect(refusedWith(await (await api(who)).post('/api/market/trpc/requestRefund', { purchaseId }))).toEqual([412, 'owner.decision']);
    expect(refusedWith(await (await api(seller)).post('/api/market/trpc/refund', { purchaseId }))).toEqual([412, 'owner.decision']);
    // The seller, who makes the refund, sees the same named blocker in their Refund requests, and no request to act on.
    const sellerBlank = await (await browser.newContext()).newPage();
    await signIn(sellerBlank, seller);
    await sellerBlank.goto('/market/mine');
    const requests = sellerBlank
      .getByRole('main')
      .locator('section')
      .filter({ has: sellerBlank.getByRole('heading', { name: 'Refund requests', level: 2 }) });
    const sellerBlocker = requests.getByRole('note').filter({ hasText: 'The refund policy is not set' });
    await expect(sellerBlocker).toBeVisible();
    await expect(sellerBlocker).toHaveAttribute('data-code', 'owner.decision');
    await expect(sellerBlocker).toContainText('owner.decision');
    await expect(requests.getByRole('row', { name: new RegExp(title) })).toHaveCount(0);
    await sellerBlank.context().close();
    // Re-read: still held, never asked, no outcome; neither balance moved.
    const [unchanged] = await purchasesOf(who);
    expect(unchanged).toMatchObject({ id: purchaseId, status: 'held', refundRequestedAt: null, outcome: null, outcomeTxId: null });
    expect(await usdt(who)).toEqual(before);
    expect(await usdt(seller)).toEqual(sellerBefore);
  } finally {
    marketRefundPolicy(true);
  }
  // The policy set again (the stack's TEST value, read back), and the buyer asks inside the window. Asking moves nothing.
  const restored = await (await api(who)).get('/api/market/trpc/commerceProgramme');
  expect(restored.body?.result?.data, JSON.stringify(restored.body).slice(0, 300)).toMatchObject({ refundPolicy: 'seller_full' });
  const [open] = await purchasesOf(who);
  expect(open).toMatchObject({ id: purchaseId, status: 'held' });
  expect(Date.parse(open.refundWindowEndsAt)).toBeGreaterThan(Date.now());
  await page.goto('/market/purchases');
  await expect(row.getByRole('button', { name: 'Ask for a refund' })).toBeEnabled();
  await expect(row.getByRole('note').filter({ hasText: 'The refund policy is not set' })).toHaveCount(0);
  await row.getByRole('button', { name: 'Ask for a refund' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Request refund' }).click();
  await expect(page.getByRole('main').getByRole('status').filter({ hasText: 'Refund requested.' })).toBeVisible();
  await expect(row).toContainText('Held · refund requested');
  await expect(row.getByRole('button', { name: 'Ask for a refund' })).toBeDisabled();
  expect(await usdt(who)).toEqual(before);
  // The seller decides in their own workspace and refunds: the whole price returns to the buyer once.
  const sellerPage = await (await browser.newContext()).newPage();
  await signIn(sellerPage, seller);
  await sellerPage.goto('/market/mine');
  const asked = tableIn(sellerPage, 'Refund requests').getByRole('row', { name: new RegExp(title) });
  await asked.getByRole('button', { name: 'Refund' }).click();
  await sellerPage.getByRole('dialog').getByRole('button', { name: 'Refund the buyer' }).click();
  await expect(sellerPage.getByRole('main').getByRole('status').filter({ hasText: 'Refunded.' })).toBeVisible();
  await expect(asked).toHaveCount(0);
  // The whole price comes back: out of the held `used` and into `free`.
  const refunded = await usdt(who);
  expect(toUnits(refunded.free)).toBe(toUnits(before.free) + toUnits(price));
  expect(toUnits(refunded.used)).toBe(toUnits(before.used) - toUnits(price));
  expect(await usdt(seller)).toEqual(sellerBefore);
  // Once: the seller's retry answers with the stored refund and moves nothing again.
  const retry = await (await api(seller)).post('/api/market/trpc/refund', { purchaseId });
  expect(retry.body?.result?.data, JSON.stringify(retry.body).slice(0, 300)).toMatchObject({ id: purchaseId, status: 'refunded' });
  const [stored] = await purchasesOf(who);
  expect(stored).toMatchObject({ id: purchaseId, status: 'refunded', outcome: 'refund' });
  expect(stored.outcomeTxId).toBeTruthy();
  // And the buyer cannot ask again: the purchase is no longer held.
  expect(refusedWith(await (await api(who)).post('/api/market/trpc/requestRefund', { purchaseId }))).toEqual([
    409,
    'market.refund_not_held',
  ]);
  const [still] = await purchasesOf(who);
  expect(still).toMatchObject({ id: purchaseId, status: 'refunded', outcome: 'refund', outcomeTxId: stored.outcomeTxId });
  expect(await usdt(who)).toEqual(refunded);
  expect(await usdt(seller)).toEqual(sellerBefore);
  await page.reload();
  await expect(row).toContainText('Refunded');
  await expect(row.getByRole('link', { name: 'Receipt' })).toHaveCount(0);
  // Or the window ends. Two more purchases, held in the same seconds: the buyer's companion is left alone and released by
  // the sweep once its window ends; a second TEST buyer's racer (one held purchase per buyer and listing) gets the
  // seller's refund sent every 150 ms across its window's end, racing the sweep. Each gets exactly one outcome, read back
  // from the ledger by its business key, and the companion's release shows the sweep really ran past both windows' end.
  const { listingId } = run.read();
  const otherPage = await (await browser.newContext()).newPage();
  const other = await signUp(otherPage, 'mkr');
  await verify(otherPage, other);
  expect(fund(other.email, 'USDT', '100').tx).toBeTruthy();
  await otherPage.context().close();
  const otherStart = await usdt(other);
  const buyerStart = await usdt(who);
  const sellerStart = await usdt(seller);
  await page.goto('/market');
  await page.getByRole('article').filter({ hasText: title }).getByRole('button', { name: /^Buy/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Confirm purchase' }).click();
  await expect(page.getByRole('main').getByRole('status').filter({ hasText: 'Held until the refund window ends' })).toBeVisible();
  const [second] = await purchasesOf(who);
  expect(second).toMatchObject({ status: 'held', flow: 'hold', outcome: null });
  expect(second.id).not.toBe(purchaseId);
  const bought = await (await api(other)).post('/api/market/trpc/purchase', { listingId, purchaseId: randomUUID() });
  expect(bought.status, JSON.stringify(bought.body).slice(0, 300)).toBe(200);
  const racer = bought.body.result.data;
  expect(racer).toMatchObject({ status: 'held', flow: 'hold', outcome: null });
  const companionPot = (await heldOnce(second.id, price)).pot;
  const racePot = (await heldOnce(racer.id, price)).pot;
  const ends = Date.parse(racer.refundWindowEndsAt);
  const companionEnds = Date.parse(second.refundWindowEndsAt);
  expect(Math.abs(companionEnds - ends)).toBeLessThan(10_000);
  expect(Date.now(), 'the race starts before the window ends').toBeLessThan(ends - 1_000);
  const sellerAsker = await api(seller);
  const asks = [];
  for (let at = ends - 1_000; at <= ends + 1_000; at += 150) {
    await new Promise((r) => setTimeout(r, Math.max(0, at - Date.now())));
    const sentAt = Date.now();
    asks.push(sellerAsker.post('/api/market/trpc/refund', { purchaseId: racer.id }).then((answer) => ({ ...answer, sentAt })));
  }
  const answers = await Promise.all(asks);
  // Every answer is the stored refund or the typed too-late refusal; every ask sent well inside the window refunded.
  for (const answer of answers) {
    if (answer.status === 200) expect(answer.body.result.data).toMatchObject({ id: racer.id, status: 'refunded', outcome: 'refund' });
    else expect(refusedWith(answer)).toEqual([409, 'market.refund_not_held']);
  }
  const inside = answers.filter((answer) => answer.sentAt < ends - 500);
  expect(inside.length).toBeGreaterThan(0);
  expect(inside.map((answer) => answer.status)).toEqual(inside.map(() => 200));
  // The sweep's run past the window's end is seen, not assumed: it released the companion, once, out of its pot, and
  // only after its window ended.
  await expect
    .poll(async () => (await purchasesOf(who)).find((p) => p.id === second.id)?.status, { timeout: 200_000, intervals: [2_000] })
    .toBe('released');
  const released = (await purchasesOf(who)).find((p) => p.id === second.id);
  const release = await booked(`market:release:${second.id}`);
  expect(release).toMatchObject({ found: true, module: 'market', reason: 'market.purchase.released' });
  expect(released).toMatchObject({ status: 'released', outcome: 'release', outcomeTxId: release.txId });
  expect(toUnits(released.price)).toBe(toUnits(price));
  expect(Date.parse(released.outcomeAt)).toBeGreaterThanOrEqual(companionEnds);
  emptiesPot(release, companionPot, released.price);
  const net = toUnits(released.price) - (toUnits(released.price) * BigInt(released.commissionBps)) / 10_000n;
  const legs = release.postings.filter((e) => e.side === 'destination').map((e) => toUnits(e.amount));
  expect(legs.sort()).toEqual([toUnits(released.price) - net, net].filter((amount) => amount > 0n).sort());
  expect(await booked(`market:refund:${second.id}:1`)).toMatchObject({ found: false });
  // The racer: refunded once, and the same sweep run left it unreleased.
  const refund = await booked(`market:refund:${racer.id}:1`);
  expect(refund).toMatchObject({ found: true, module: 'market', reason: 'market.purchase.refunded' });
  emptiesPot(refund, racePot, price);
  expect(await booked(`market:release:${racer.id}`)).toMatchObject({ found: false });
  const raced = (await purchasesOf(other)).find((p) => p.id === racer.id);
  expect(raced).toMatchObject({ status: 'refunded', outcome: 'refund', outcomeTxId: refund.txId });
  // The seller's real balance row gains the companion's net, once; the second buyer has the racer's price back, and the
  // buyer's companion price has left for good.
  expect((await sellerAsker.balances()).USDT, "the seller's USDT balance row").toBeDefined();
  const sellerAfter = await usdt(seller);
  expect(toUnits(sellerAfter.free)).toBe(toUnits(sellerStart.free) + net);
  const buyerAfter = await usdt(who);
  expect(toUnits(buyerAfter.free)).toBe(toUnits(buyerStart.free) - toUnits(price));
  expect(toUnits(buyerAfter.used)).toBe(toUnits(buyerStart.used));
  const otherAfter = await usdt(other);
  expect([toUnits(otherAfter.free), toUnits(otherAfter.used)]).toEqual([toUnits(otherStart.free), toUnits(otherStart.used)]);
  // Once: two more sweeps (5 s each on the stack) post nothing again, and neither record changes.
  await page.waitForTimeout(12_000);
  expect(await usdt(seller)).toEqual(sellerAfter);
  expect(await usdt(who)).toEqual(buyerAfter);
  expect(await usdt(other)).toEqual(otherAfter);
  const settled = [...(await purchasesOf(who)), ...(await purchasesOf(other))];
  expect(settled.find((p) => p.id === second.id)).toMatchObject({ status: 'released', outcomeTxId: release.txId });
  expect(settled.find((p) => p.id === racer.id)).toMatchObject({ status: 'refunded', outcomeTxId: refund.txId });
  expect(await booked(`market:release:${racer.id}`)).toMatchObject({ found: false });
  expect(await booked(`market:refund:${second.id}:1`)).toMatchObject({ found: false });
  // Reconciliation over every purchase of this run's listing by both buyers, from the ledger by key: each pot pays out exactly what it
  // held, through one outcome; both outcomes occur, so the totals can't agree by being zero.
  let held = 0n;
  let paidOut = 0n;
  const kinds = new Set();
  for (const p of settled) {
    const hold = await booked(`market:hold:${p.id}`);
    expect(hold.found, `purchase ${p.id} was held`).toBe(true);
    const back = await booked(`market:refund:${p.id}:1`);
    const on = await booked(`market:release:${p.id}`);
    expect([back.found, on.found].filter(Boolean), `purchase ${p.id} has exactly one outcome`).toHaveLength(1);
    const into = sumOf(hold.postings.filter((e) => e.side === 'destination'));
    const outOf = sumOf((back.found ? back : on).postings.filter((e) => e.side === 'destination'));
    expect(outOf, `purchase ${p.id} pays out what it held`).toBe(into);
    kinds.add(back.found ? 'refund' : 'release');
    held += into;
    paidOut += outOf;
  }
  expect([...kinds].sort()).toEqual(['refund', 'release']);
  expect(held).toBeGreaterThan(0n);
  expect(paidOut).toBe(held);
  await page.goto('/market/purchases');
  await expect(bodyRows(tableIn(page, 'Your purchases')).filter({ hasText: 'Released to the seller' })).toHaveCount(1);
  run.write({ releasedId: second.id });
});

test(`${J} #7 writes a review after a settled purchase: one review stored, a second refused as already reviewed, and a visitor with no purchase refused`, async ({
  page,
  browser,
}) => {
  test.setTimeout(300_000);
  const { who, listingId, releasedId } = run.read();
  expect(releasedId, 'the purchase #6 let its window end on').toBeTruthy();
  const released = (await purchasesOf(who)).find((row) => row.id === releasedId);
  expect(released?.status).toBe('released');
  const reviewsOf = async () => {
    const res = await marketRead(who, 'reviews.list', { listingId, limit: 50 });
    expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBe(200);
    return res.body.result.data.reviews;
  };
  const before = await listingRead(who);
  const listedBefore = await reviewsOf();

  // A visitor with no purchase is refused, in the room and by the service.
  const visitorContext = await browser.newContext({ baseURL: ORIGIN });
  try {
    const visitorPage = await visitorContext.newPage();
    // Verified, as a buyer must be to read the Market's purchases at all; it simply has bought nothing here.
    const visitor = await signUp(visitorPage, 'mkv');
    await verify(visitorPage, visitor);
    await signIn(visitorPage, visitor);
    await visitorPage.goto(`/market/${listingId}`);
    const visitorReviews = visitorPage.getByRole('main').getByRole('region', { name: 'Reviews' });
    await visitorReviews.getByRole('button', { name: 'Write a review' }).click();
    await expect(visitorReviews.getByRole('alert')).toContainText(
      'Only a buyer whose purchase of this listing has been paid to the seller can review it.',
    );
    await expect(visitorReviews.locator('[data-code="market.review_not_settled"]')).toHaveCount(1);
    await expect(visitorPage.getByRole('form', { name: 'Your review' })).toHaveCount(0);
  } finally {
    await visitorContext.close();
  }
  // The buyer's refunded purchase (#6) is not settled either: the service refuses it by name.
  const refunded = (await purchasesOf(who)).find((row) => row.status === 'refunded');
  expect(refunded, 'the purchase #6 refunded').toBeDefined();
  const notSettled = await (
    await api(who)
  ).post('/api/market/trpc/reviews.submit', {
    purchaseId: refunded.id,
    score: 3,
    text: 'TEST review of a refunded purchase',
    clientRequestId: `${J}:${refunded.id}:refunded`,
  });
  expect([notSettled.status, codeOf(notSettled)]).toEqual([412, 'market.review_not_settled']);

  // The buyer of the released purchase writes one review: stored once, read back from the service.
  const text = `TEST review ${Date.now().toString(36)}`;
  await signIn(page, who);
  await page.goto(`/market/${listingId}`);
  const reviews = page.getByRole('main').getByRole('region', { name: 'Reviews' });
  await reviews.getByRole('button', { name: 'Write a review' }).click();
  const form = page.getByRole('form', { name: 'Your review' });
  await form.getByRole('combobox', { name: 'Score' }).selectOption({ label: '4 of 5' });
  await form.getByRole('textbox', { name: 'Review' }).fill(text);
  await form.getByRole('button', { name: 'Post review' }).click();
  await expect(reviews.getByRole('status').filter({ hasText: 'Review posted.' })).toBeVisible();
  const listedAfter = await reviewsOf();
  expect(listedAfter).toHaveLength(listedBefore.length + 1);
  const stored = listedAfter.filter((row) => row.text === text);
  expect(stored).toEqual([expect.objectContaining({ score: 4, listingId })]);
  const after = await listingRead(who);
  expect(BigInt(after.reviews.count)).toBe(BigInt(before.reviews.count) + 1n);
  await expect(reviews.getByTestId('market-review-summary')).toContainText(`Reviews: ${after.reviews.count} `);
  await expect(reviews.locator(`[data-review="${stored[0].id}"]`)).toContainText(text);

  // A second review of the same purchase is refused as already reviewed, and nothing more is stored.
  await reviews.getByRole('button', { name: 'Write a review' }).click();
  await form.getByRole('combobox', { name: 'Score' }).selectOption({ label: '2 of 5' });
  await form.getByRole('textbox', { name: 'Review' }).fill(`${text}, again`);
  await form.getByRole('button', { name: 'Post review' }).click();
  await expect(reviews.getByRole('alert')).toContainText('You have already reviewed this listing.');
  await expect(reviews.locator('[data-code="market.review_exists"]')).toHaveCount(1);
  const again = await (
    await api(who)
  ).post('/api/market/trpc/reviews.submit', {
    purchaseId: releasedId,
    score: 1,
    text: 'TEST review, a third try',
    clientRequestId: `${J}:${releasedId}:third`,
  });
  expect([again.status, codeOf(again)]).toEqual([409, 'market.review_exists']);
  expect(await reviewsOf()).toHaveLength(listedBefore.length + 1);
  expect((await listingRead(who)).reviews.count).toBe(after.reviews.count);
});

test(`${J} #8 opens /market/purchases: price, window and status for each; a pending settlement is not shown as a receipt`, async ({
  page,
}) => {
  const { who, title, releasedId } = run.read();
  expect(releasedId, 'the purchase #6 let its window end on').toBeTruthy();
  await signIn(page, who);
  // A held purchase (money not yet with the seller) next to a released one: only the released one is a receipt.
  await page.goto('/market');
  const card = page.getByRole('article').filter({ hasText: title });
  await card.getByRole('button', { name: /^Buy/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Confirm purchase' }).click();
  await expect(page.getByRole('main').getByRole('status').filter({ hasText: 'Held until the refund window ends' })).toBeVisible();
  const [held] = await purchasesOf(who);
  expect(held.status).toBe('held');
  await page.goto('/market/purchases');
  const table = tableIn(page, 'Your purchases');
  await expect(table).toBeVisible(UNBUILT);
  for (const column of ['Price', 'Refund window', 'Status']) await expect(table.getByRole('columnheader', { name: column })).toBeVisible();
  const rows = bodyRows(table);
  const stored = (await (await api(who)).get(`/api/market/trpc/myPurchases?input=${encodeURIComponent('{"limit":50}')}`)).body.result.data;
  await expect(rows).toHaveCount(stored.length);
  // Each stored purchase has its own row: its exact price and its refund window's moment, read from the service.
  for (const purchase of stored) {
    const grouped = (whole) => whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    const [whole, fraction] = purchase.price.split('.');
    const priceText = fraction ? `${grouped(whole)}.${fraction}` : grouped(whole);
    expect(purchase.refundWindowEndsAt, `${purchase.id} has a refund window`).toBeTruthy();
    const row = rows.filter({ has: page.locator(`time[datetime="${purchase.refundWindowEndsAt}"]`) });
    await expect(row, `the row of ${purchase.id}`).toHaveCount(1);
    await expect(row.locator('td').nth(1)).toContainText(`${priceText} ${purchase.assetId}`);
  }
  const heldRow = rows.filter({ hasText: 'Held until the refund window ends' });
  await expect(heldRow).toHaveCount(1);
  await expect(heldRow.locator(`time[datetime="${held.refundWindowEndsAt}"]`)).toHaveCount(1);
  await expect(heldRow.getByRole('link', { name: 'Receipt' })).toHaveCount(0);
  // The purchase #6 let its window end was released to the seller: that one is a receipt.
  expect((await purchasesOf(who)).find((row) => row.id === releasedId)?.status).toBe('released');
  const released = rows.filter({ hasText: 'Released to the seller' });
  await expect(released).toHaveCount(1);
  await expect(released.getByRole('link', { name: 'Receipt' })).toHaveCount(1);
});
