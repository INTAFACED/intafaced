// World: book, gates, restart, stack
import { readFileSync } from 'node:fs';
import { test, expect } from './journey.mjs';
import { EDGE, journeyState } from './stack.mjs';
import { signIn, signUp } from './desk.mjs';
import { ownSpotMarket } from './own-market.mjs';
import { testVenue, venueForThisFile } from './venue.mjs';

// J-charts-desk-12, in the running app (docs/roadmap/journeys.json): a person screens the market for what fits their
// rules, picks the columns and the change column's timeframe, saves the screen and updates it, reads the same results as
// a table and as charts, and screens one watchlist and exports the rows. One test per step, titled
// "J-charts-desk-12 #<n>", run in order on one TEST account (the run file keeps it).
//
// One workspace (intafaced issue 13043): /trade/screener is the desk's Scanner layout now, so every step opens that
// address and screens on the desk, which draws while svc-trade's user-venue door is on (on for this file only). The
// screen is over the stack's TEST venue's spot markets. So that "change above 5 percent and quote USDT" has rows to
// match and rows to leave out, the file lists TEST spot markets of its own on the TEST venue (`/test/market-add`, listed
// by two operators): three quoted in USDT and one in USDC, each with its price 24 hours ago (`/test/day-open`) and two
// prints, one three hours back and one now (`/test/seed-prints`). Every expected row and figure is worked from what
// Edge serves of the venue (its market states, tickers and candles), never typed from the page. Every figure is TEST.
const J = 'J-charts-desk-12';
const ROOM = '/trade/screener';
const run = journeyState(`${J}-${process.env.JOURNEY_RUN_ID ?? 'local'}`);

test.describe.configure({ mode: 'default' });
venueForThisFile(test);

/** This file's TEST markets: a quote, the price 24 hours ago, then a print three hours back and one now. */
const MARKETS = [
  { tag: 'A', quote: 'USDT', open: '100', before: '104', now: '112' },
  { tag: 'B', quote: 'USDT', open: '100', before: '101', now: '107' },
  { tag: 'C', quote: 'USDT', open: '100', before: '99', now: '101' },
  { tag: 'D', quote: 'USDC', open: '100', before: '110', now: '120' },
];

const scan = (page) => page.getByTestId('perps-scan');
const filters = (page) => page.getByRole('form', { name: 'Screen filters', exact: true });
const results = (page) => scan(page).getByRole('grid', { name: 'Screener results', exact: true });
const charts = (page) => scan(page).getByRole('list', { name: 'Screener charts', exact: true });
const count = (page) => scan(page).getByTestId('screener-count');
const applied = (page) => scan(page).getByTestId('perps-scan-applied');
const rows = (page) => results(page).locator('tbody tr[data-symbol]');

function account() {
  const held = run.read();
  if (!held.account) throw new Error(`${J} #1 made no account, so this step has no one to act as`);
  return held;
}

/** Signed in, the old address: it forwards to the desk's Scanner layout, which draws the scan. */
async function openScanner(page, { signedIn = false } = {}) {
  if (!signedIn) await signIn(page, account().account);
  await page.goto(ROOM);
  await expect.poll(() => new URL(page.url()).pathname).toBe('/trade/futures');
  expect(new URL(page.url()).searchParams.get('open')).toBe('scanner');
  await expect(page.getByTestId('perps-layouts').getByRole('button', { name: 'Scanner', exact: true })).toHaveAttribute(
    'aria-current',
    'true',
  );
  await expect(scan(page)).toBeVisible({ timeout: 30_000 });
}

/**
 * Set the filter form as a person would and press Apply: spot markets, every market or one watchlist, a quote and the
 * bounds. A key left out is cleared (blank: not set).
 */
async function apply(
  page,
  { quote = 'Any quote', changeMin = '', changeMax = '', volumeMin = '', lastMin = '', lastMax = '', over = 'All markets' } = {},
) {
  await scan(page).getByRole('button', { name: 'Add filter', exact: true }).click();
  const form = filters(page);
  await form.getByRole('combobox', { name: 'Market kind', exact: true }).selectOption({ label: 'Spot' });
  await form.getByRole('combobox', { name: 'Screen over', exact: true }).selectOption({ label: over });
  await form.getByRole('combobox', { name: 'Quote', exact: true }).selectOption({ label: quote });
  await form.getByRole('textbox', { name: 'Change 24h above (%)', exact: true }).fill(changeMin);
  await form.getByRole('textbox', { name: 'Change 24h below (%)', exact: true }).fill(changeMax);
  await form.getByRole('textbox', { name: 'Volume 24h above', exact: true }).fill(volumeMin);
  await form.getByRole('textbox', { name: 'Last price from', exact: true }).fill(lastMin);
  await form.getByRole('textbox', { name: 'Last price to', exact: true }).fill(lastMax);
  await form.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(form).toBeHidden();
  await expect(scan(page)).toHaveAttribute('data-kind', 'spot');
  await expect(count(page)).toHaveText(/match/);
}

/** The Columns menu, opened: its boxes and the change column's timeframe. Escape closes it. */
async function openColumns(page) {
  await scan(page).getByTestId('perps-scan-columns').click();
  const columns = page.getByRole('group', { name: 'Columns', exact: true });
  await expect(columns).toBeVisible();
  return columns;
}

/** The saved screens menu, opened. */
async function openSaved(page) {
  await scan(page).getByTestId('perps-scan-saved').click();
  const saved = page.getByRole('combobox', { name: 'Saved screens', exact: true });
  await expect(saved).toBeEnabled();
  return saved;
}

/** The symbols the table shows, top to bottom. */
const shownSymbols = (page) => rows(page).evaluateAll((trs) => trs.map((tr) => tr.dataset.symbol));

/** A shown percent ("+5.12%", "−0.10%" with the typographic minus) as a number of percent points; NaN when none. */
const percentPoints = (text) => {
  const plain = String(text)
    .replace(/−/g, '-')
    .replace(/[,%+\s]/g, '');
  return /^-?\d+(\.\d+)?$/.test(plain) ? Number(plain) : NaN;
};

async function edgeJson(path) {
  const res = await fetch(`${EDGE}/api/v1${path}`);
  expect(res.status, `${path} answers`).toBe(200);
  return res.json();
}

/**
 * The markets the Scanner screens, as Edge publishes the venue's: spot markets that take an order now, listed open with
 * no delisting, in the trading state, and not a tokenized equity.
 */
async function edgeMarkets() {
  const body = await edgeJson('/venue/market-states');
  return body.value.markets.filter(
    (m) =>
      m.kind === 'spot' &&
      m.listing.open &&
      !m.listing.delisted &&
      m.listing.delistsAt === null &&
      m.listing.routing === 'show' &&
      m.status === 'trading' &&
      !(m.session?.known && m.session.value?.state === 'closed') &&
      m.assetClass !== 'equity',
  );
}

/** The venue's tickers as Edge serves them, by symbol. */
const edgeTickers = async () => (await edgeJson('/venue/tickers')).value;

/** A ticker's 24 h change in percent points, from the venue's published change; null when it publishes none. */
const changePoints = (ticker) => (ticker?.changePct == null ? null : Number(ticker.changePct) * 100);

/**
 * What Edge says a screen of "change above `min` percent, quote `quote`" should hold, and the markets too close to the
 * bound to judge (a print between the two reads may move one across it).
 */
async function edgeScreen({ quote, changeMin }) {
  const [markets, tickers] = await Promise.all([edgeMarkets(), edgeTickers()]);
  const match = new Set();
  const edge = new Set();
  for (const market of markets) {
    if (quote && market.quoteAsset !== quote) continue;
    const change = changePoints(tickers[market.symbol]);
    if (change === null) continue;
    if (Math.abs(change - changeMin) < 0.05) edge.add(market.symbol);
    else if (change > changeMin) match.add(market.symbol);
  }
  return { match, edge, markets, tickers };
}

test(`${J} #1 applies "change above 5 percent and quote USDT": the rows match both, with a count, and no match shows the empty state`, async ({
  page,
}) => {
  test.setTimeout(240_000);
  // Setup, not the step: the person, and this file's TEST markets on the venue.
  const who = await signUp(page, 'scr');
  const markets = [];
  const nowMs = Date.now();
  for (const m of MARKETS) {
    const { symbol, base } = await ownSpotMarket(J, 'S12', m.tag, { quote: m.quote });
    const opened = await testVenue('/test/day-open', { symbol, price: m.open });
    expect(opened.status, JSON.stringify(opened.body)).toBe(200);
    const seeded = await testVenue('/test/seed-prints', {
      symbol,
      entries: [
        { tradedAt: new Date(nowMs - 3 * 3_600_000).toISOString(), price: m.before, amount: '2', takerSide: 'buy' },
        { tradedAt: new Date(nowMs - 1_000).toISOString(), price: m.now, amount: '1', takerSide: 'buy' },
      ],
    });
    expect(seeded.status, JSON.stringify(seeded.body)).toBe(200);
    markets.push({ ...m, symbol, base });
  }
  run.reset({ account: who, markets });
  await openScanner(page, { signedIn: true });

  // The step's own screen: every row Edge says is quoted in USDT with a 24 h change above 5 %, and no other, with the
  // count. This file's two USDT markets above 5 % are among them; its USDT market at +1 % and its USDC market are not.
  await apply(page, { quote: 'USDT', changeMin: '5' });
  await expect(applied(page)).toContainText('Change 24h above 5%');
  await expect(applied(page)).toContainText('Quote USDT');
  const judge = async (changeMin) => {
    await expect
      .poll(
        async () => {
          const { match, edge } = await edgeScreen({ quote: 'USDT', changeMin });
          const shown = await shownSymbols(page);
          return JSON.stringify(shown.filter((s) => !edge.has(s)).sort()) === JSON.stringify([...match].sort());
        },
        { message: `the rows are exactly Edge's USDT markets with a change above ${changeMin}%` },
      )
      .toBe(true);
    return { shown: await shownSymbols(page) };
  };
  const five = await judge(5);
  const [above, alsoAbove, below, otherQuote] = markets;
  expect(five.shown).toEqual(expect.arrayContaining([above.symbol, alsoAbove.symbol]));
  expect(five.shown).not.toContain(below.symbol);
  expect(five.shown).not.toContain(otherQuote.symbol);
  await expect(count(page)).toHaveText(`${five.shown.length} ${five.shown.length === 1 ? 'market matches' : 'markets match'}`);
  const usdt = new Set((await edgeMarkets()).filter((m) => m.quoteAsset === 'USDT').map((m) => m.symbol));
  for (const symbol of five.shown) {
    expect(usdt.has(symbol), `${symbol} is quoted in USDT`).toBe(true);
    await expect
      .poll(async () => percentPoints(await results(page).locator(`tr[data-symbol="${symbol}"] td[data-column="change"]`).innerText()), {
        message: `${symbol} change`,
      })
      .toBeGreaterThan(4.95);
  }

  // Rows and their count, on a bound every USDT market with a change clears: the lowest USDT change on Edge, less one
  // point, so every market quoted in anything else is screened out by the quote alone.
  const { markets: listed, tickers } = await edgeScreen({ quote: 'USDT', changeMin: 0 });
  const usdtChanges = listed
    .filter((m) => m.quoteAsset === 'USDT')
    .map((m) => changePoints(tickers[m.symbol]))
    .filter((c) => c !== null);
  expect(usdtChanges.length, 'Edge serves USDT markets with a 24 h change').toBeGreaterThan(0);
  const low = Math.floor(Math.min(...usdtChanges)) - 1;
  await apply(page, { quote: 'USDT', changeMin: String(low) });
  const loose = await judge(low);
  expect(loose.shown).toEqual(expect.arrayContaining([above.symbol, alsoAbove.symbol, below.symbol]));
  await expect(count(page)).toHaveText(`${loose.shown.length} ${loose.shown.length === 1 ? 'market matches' : 'markets match'}`);
  for (const symbol of loose.shown) expect(usdt.has(symbol), `${symbol} is quoted in USDT`).toBe(true);
  // Each row's change agrees with Edge's ticker read at the same moment as the page.
  await expect
    .poll(
      async () => {
        const fresh = await edgeTickers();
        const off = [];
        for (const symbol of loose.shown) {
          const shown = percentPoints(await results(page).locator(`tr[data-symbol="${symbol}"] td[data-column="change"]`).innerText());
          const want = changePoints(fresh[symbol]);
          if (!(Math.abs(shown - want) < 0.1)) off.push(`${symbol}: shown ${shown}, Edge ${want}`);
        }
        return off;
      },
      { message: "every row's change agrees with Edge within 0.1 points" },
    )
    .toEqual([]);

  // No match: a bound no market clears shows the empty state, naming the filter that removed every row.
  await apply(page, { quote: 'USDT', changeMin: '900' });
  await expect(rows(page)).toHaveCount(0);
  await expect(count(page)).toHaveText('0 markets match');
  await expect(scan(page)).toContainText('No market fits this screen. Change 24h above 900% removed every market.');
});

test(`${J} #2 picks the columns and the change column's timeframe; the columns change`, async ({ page, stepPicture }) => {
  await openScanner(page);
  await apply(page, { quote: 'USDT' });
  const headers = () => results(page).locator('thead th').allInnerTexts();
  await expect.poll(headers).toEqual(['Market', 'Last', 'Change 24h', 'Volume 24h']);

  // Columns: drop Volume, add High and Low.
  const columns = await openColumns(page);
  await columns.getByRole('checkbox', { name: 'Volume 24h', exact: true }).uncheck();
  await columns.getByRole('checkbox', { name: 'High 24h', exact: true }).check();
  await columns.getByRole('checkbox', { name: 'Low 24h', exact: true }).check();
  await expect.poll(headers).toEqual(['Market', 'Last', 'Change 24h', 'High 24h', 'Low 24h']);
  // This file's market at +12 %: its high and low are the venue's own.
  const symbol = account().markets[0].symbol;
  const row = results(page).locator(`tr[data-symbol="${symbol}"]`);
  await expect(row).toBeVisible();
  await expect(row.locator('td[data-column="volume"]')).toHaveCount(0);
  const tickers = await edgeTickers();
  for (const column of ['high', 'low']) {
    const served = Number(tickers[symbol][column]);
    expect(served, `Edge serves ${symbol}'s ${column}`).toBeGreaterThan(0);
    const shown = Number((await row.locator(`td[data-column="${column}"]`).innerText()).replace(/[^0-9.]/g, ''));
    expect(Math.abs(shown - served) / served, `${symbol} ${column} agrees with Edge`).toBeLessThan(0.005);
  }

  // The change column's own timeframe: 1h measures from the close of the hour bar before the current one, as the
  // venue's candles give it, and the header names the timeframe.
  await page.getByRole('combobox', { name: 'Change timeframe', exact: true }).selectOption({ label: '1 hour' });
  await expect.poll(headers).toEqual(['Market', 'Last', 'Change 1h', 'High 24h', 'Low 24h']);
  const cell = row.locator('td[data-column="change"]');
  await expect(cell).toHaveAttribute('data-state', 'value');
  await expect
    .poll(
      async () => {
        const [candles, ticker] = await Promise.all([
          edgeJson(`/venue/chart-candles?symbol=${encodeURIComponent(symbol)}&interval=1h&limit=2`),
          edgeTickers().then((all) => all[symbol]),
        ]);
        const barStart = Math.floor(Date.now() / 3_600_000) * 3_600_000;
        const before = candles.value.filter((c) => Date.parse(c.openAt) < barStart).at(-1);
        if (!before) return 'Edge serves no hour bar before the current one';
        const want = ((Number(ticker.last) - Number(before.closePrice)) / Number(before.closePrice)) * 100;
        const shown = percentPoints(await cell.innerText());
        return Math.abs(shown - want) < 0.1 ? 'agrees' : `shown ${shown}, Edge ${want}`;
      },
      { message: `${symbol}: the 1h change agrees with the venue's hour candles` },
    )
    .toBe('agrees');
  // Back to 24h: the header and the figure return to the ticker's own.
  await page.getByRole('combobox', { name: 'Change timeframe', exact: true }).selectOption({ label: '24 hours' });
  await expect.poll(headers).toEqual(['Market', 'Last', 'Change 24h', 'High 24h', 'Low 24h']);
  await expect.poll(async () => percentPoints(await cell.innerText())).toBeCloseTo(changePoints(tickers[symbol]), 1);
  // The menu closed, the changed columns are what the table shows.
  await page.keyboard.press('Escape');
  await expect(page.getByRole('group', { name: 'Columns', exact: true })).toBeHidden();
  await expect(results(page).locator('thead th')).toHaveText(['Market', 'Last', 'Change 24h', 'High 24h', 'Low 24h']);
  await stepPicture();
});

test(`${J} #3 saves the screen and updates it later; it appears in the list and reopens with its filters`, async ({ page }) => {
  await openScanner(page);
  await apply(page, { quote: 'USDT', changeMin: '-50' });
  const columns = await openColumns(page);
  await columns.getByRole('checkbox', { name: 'High 24h', exact: true }).check();
  await columns.getByRole('checkbox', { name: 'Low 24h', exact: true }).uncheck();
  await columns.getByRole('checkbox', { name: 'Volume 24h', exact: true }).uncheck();
  await page.getByRole('combobox', { name: 'Change timeframe', exact: true }).selectOption({ label: '1 day' });
  await page.keyboard.press('Escape');

  const saved = await openSaved(page);
  await page.getByRole('textbox', { name: 'Screen name', exact: true }).fill('Momentum');
  await page.getByRole('button', { name: 'Save screen', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved Momentum' })).toBeVisible();
  await expect(saved.locator('option', { hasText: 'Momentum' })).toHaveCount(1);

  // A second save with the same name asks before it replaces.
  await page.getByRole('textbox', { name: 'Screen name', exact: true }).fill('Momentum');
  await page.getByRole('button', { name: 'Save screen', exact: true }).click();
  await expect(page.getByText('A screen named Momentum is saved already. Replace it?')).toBeVisible();
  await page.getByRole('button', { name: 'Keep the saved one', exact: true }).click();
  await expect(saved.locator('option', { hasText: 'Momentum' })).toHaveCount(1);
  await page.keyboard.press('Escape');

  // Reopened on a fresh load: the scan is cleared first (the desk keeps the last scan with its layout), then the saved
  // screen brings back its filters, columns and timeframe.
  const form = filters(page);
  const reopen = async () => {
    await page.reload();
    await expect(scan(page)).toBeVisible();
    const list = await openSaved(page);
    await list.selectOption({ label: 'Open a saved screen' });
    await page.keyboard.press('Escape');
    await scan(page).getByRole('button', { name: 'Clear filters', exact: true }).click();
    await expect(applied(page)).toHaveCount(0);
    await scan(page).getByRole('button', { name: 'Add filter', exact: true }).click();
    await expect(form.getByRole('textbox', { name: 'Change 24h above (%)', exact: true })).toHaveValue('');
    await page.keyboard.press('Escape');
    await (await openSaved(page)).selectOption({ label: 'Momentum' });
    await page.keyboard.press('Escape');
    await expect(scan(page).getByTestId('perps-scan-saved')).toContainText('Momentum');
  };
  await reopen();
  await expect(applied(page)).toContainText('Spot');
  await expect(applied(page)).toContainText('Quote USDT');
  await expect(applied(page)).toContainText('Change 24h above -50%');
  // A bound left blank stays blank: never named as set.
  await expect(applied(page)).not.toContainText('Last price from');
  await scan(page).getByRole('button', { name: 'Add filter', exact: true }).click();
  await expect(form.getByRole('combobox', { name: 'Quote', exact: true })).toHaveValue('USDT');
  await expect(form.getByRole('textbox', { name: 'Change 24h above (%)', exact: true })).toHaveValue('-50');
  await expect(form.getByRole('textbox', { name: 'Volume 24h above', exact: true })).toHaveValue('');
  await expect(form.getByRole('textbox', { name: 'Last price from', exact: true })).toHaveValue('');
  await page.keyboard.press('Escape');
  const kept = await openColumns(page);
  await expect(kept.getByRole('checkbox', { name: 'High 24h', exact: true })).toBeChecked();
  await expect(kept.getByRole('checkbox', { name: 'Volume 24h', exact: true })).not.toBeChecked();
  await expect(page.getByRole('combobox', { name: 'Change timeframe', exact: true })).toHaveValue('1d');
  await page.keyboard.press('Escape');
  await expect(results(page).locator('thead th')).toHaveText(['Market', 'Last', 'Change 1d', 'High 24h']);

  // Updated later: a new bound saved over the open screen, and it reopens with that bound.
  await scan(page).getByRole('button', { name: 'Add filter', exact: true }).click();
  await form.getByRole('textbox', { name: 'Change 24h above (%)', exact: true }).fill('-40');
  await form.getByRole('button', { name: 'Apply', exact: true }).click();
  await openSaved(page);
  await page.getByRole('button', { name: 'Update Momentum', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Updated Momentum' })).toBeVisible();
  await page.keyboard.press('Escape');
  await reopen();
  await scan(page).getByRole('button', { name: 'Add filter', exact: true }).click();
  await expect(form.getByRole('textbox', { name: 'Change 24h above (%)', exact: true })).toHaveValue('-40');
  await page.keyboard.press('Escape');
  await expect((await openSaved(page)).locator('option', { hasText: 'Momentum' })).toHaveCount(1);
});

test(`${J} #4 switches between table and chart view; each shows the same results`, async ({ page, stepPicture }) => {
  await openScanner(page);
  await (await openSaved(page)).selectOption({ label: 'Momentum' });
  await page.keyboard.press('Escape');
  const view = scan(page).getByRole('group', { name: 'View', exact: true });
  await view.getByRole('button', { name: 'Table', exact: true }).click();
  await expect(rows(page).first()).toBeVisible();
  const inTable = await shownSymbols(page);
  expect(inTable).toEqual(
    expect.arrayContaining(
      account()
        .markets.filter((m) => m.quote === 'USDT')
        .map((m) => m.symbol),
    ),
  );
  const tableCount = await count(page).innerText();
  await view.getByRole('button', { name: 'Chart', exact: true }).click();
  await expect(view.getByRole('button', { name: 'Chart', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(results(page)).toHaveCount(0);
  const cards = charts(page).getByRole('listitem');
  await expect(cards).toHaveCount(inTable.length);
  expect(await cards.evaluateAll((items) => items.map((item) => item.dataset.symbol))).toEqual(inTable);
  await expect(count(page)).toHaveText(tableCount);
  // Each card draws its market's chart: this file's markets have prints within the day, so theirs are drawn; a market
  // another file listed may have no history to draw, and says so.
  const own = new Set(account().markets.map((m) => m.symbol));
  for (const symbol of inTable) {
    const card = charts(page).locator(`li[data-symbol="${symbol}"]`);
    // The card's heading reads its market; its key's own name says what pressing it does ("Open market …").
    await expect(card.getByRole('heading')).toHaveText(symbol);
    await expect(card.locator('[data-chart]')).toHaveAttribute('data-chart', own.has(symbol) ? 'drawn' : /^(drawn|no-history)$/);
  }
  await stepPicture();
  await view.getByRole('button', { name: 'Table', exact: true }).click();
  await expect(rows(page)).toHaveCount(inTable.length);
  expect(await shownSymbols(page)).toEqual(inTable);
});

test(`${J} #5 screens one watchlist only, and exports the results as a file of the rows`, async ({ page }) => {
  const { account: who, markets } = account();
  const [first, second] = markets;
  // The person's watchlist, kept on the account from the chart workbench's Watchlists panel (J-charts-desk-11): two of
  // this file's USDT markets.
  await signIn(page, who);
  await page.goto(`/charts/${first.symbol}`);
  const panel = page.getByRole('region', { name: 'Watchlists', exact: true });
  await expect(panel).toHaveAttribute('data-status', 'ready');
  for (const market of [first, second]) {
    await panel.getByRole('searchbox', { name: 'Add a market', exact: true }).fill(market.base.toLowerCase());
    const saved = page.waitForResponse((res) => /preferences/.test(res.url()) && res.request().method() !== 'GET' && res.ok());
    await panel.getByRole('button', { name: `Add ${market.symbol}`, exact: true }).click();
    await saved;
  }
  await expect(panel.locator(`tr[data-symbol="${second.symbol}"]`)).toBeVisible();

  await openScanner(page, { signedIn: true });
  // The plain columns, so the file's columns are the screen's own: Last, Change 24h and Volume 24h.
  const columns = await openColumns(page);
  await columns.getByRole('checkbox', { name: 'Volume 24h', exact: true }).check();
  await columns.getByRole('checkbox', { name: 'High 24h', exact: true }).uncheck();
  await columns.getByRole('checkbox', { name: 'Low 24h', exact: true }).uncheck();
  await page.getByRole('combobox', { name: 'Change timeframe', exact: true }).selectOption({ label: '24 hours' });
  await page.keyboard.press('Escape');
  await scan(page).getByRole('group', { name: 'View', exact: true }).getByRole('button', { name: 'Table', exact: true }).click();

  await apply(page, {});
  const everyMarket = (await edgeMarkets()).map((m) => m.symbol);
  expect(everyMarket.length, 'the listing has markets beyond the watchlist').toBeGreaterThan(2);
  await expect.poll(async () => (await shownSymbols(page)).sort()).toEqual([...everyMarket].sort());
  await apply(page, { over: 'Watchlist: Watchlist' });
  await expect.poll(async () => (await shownSymbols(page)).sort()).toEqual([first.symbol, second.symbol].sort());
  await expect(count(page)).toHaveText('2 markets match');
  await expect(applied(page)).toContainText('Over Watchlist');

  // Export: a file of exactly the rows shown, each with the last price Edge serves for it.
  const downloading = page.waitForEvent('download');
  await scan(page).getByRole('button', { name: 'Export CSV', exact: true }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^screen-.*\.csv$/);
  const lines = readFileSync(await download.path(), 'utf8')
    .trim()
    .split('\n');
  expect(lines[0]).toBe('symbol,last,change_pct_24h,volume_24h');
  const body = lines.slice(1).map((line) => line.split(','));
  expect(body.map((cells) => cells[0])).toEqual(await shownSymbols(page));
  const tickers = await edgeTickers();
  for (const cells of body) {
    const served = Number(tickers[cells[0]].last);
    expect(Math.abs(Number(cells[1]) - served) / served, `${cells[0]} last in the file`).toBeLessThan(0.005);
  }
});
