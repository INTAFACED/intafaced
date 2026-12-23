// World: book, restart, stack
import { createHash } from 'node:crypto';
import { test, expect } from './journey.mjs';
import { api, bestPrices, fromUnits, journeyState, otherTrader, signOutBrowser, toUnits, tool } from './stack.mjs';
import { awayBid, confirm, deskPath, fundedTrader, held, openOrders, reviewLimit, signIn, signUp, verify } from './desk.mjs';
import { activityList, activityRows, openActivityFilters, openTradeLines, showActivity, taxPlaces } from './activity-lines.mjs';

// J-portfolio-03, in the running app (docs/roadmap/journeys.json): "I find any movement of my money, open its detail, and
// annotate it". One test per step, titled "J-portfolio-03 #<n>", run in order on one TEST account funded with TEST 1000
// USDT. Every row is checked against the bank's own activity read and the ledger balances, never against fixtures.
// On the launch model, where INTAFACED holds none of the customer's money, steps #1, #3, #4, #5 and #8 read each place
// that holds the money, not our ledger: those steps, and #6 and #7, are J-portfolio-03-venue.pw.mjs's. The tests here keep
// #1's, #3's, #4's, #5's, #6's, #7's and #8's ledger branch (the custodial layer, kept and switched off) as it is, titled for
// the door off; #2 stays a step of this file. As a custodial part file it keeps today's custody switch
// (launch-custody.mjs CUSTODIAL_PART), since it funds its person through our ledger; all eight steps run custody off in
// J-portfolio-03-venue.pw.mjs.
//
// The kinds this stack can make: a deposit (the TEST welcome funds), a trade, a conversion (Convert, settled from the
// house's TEST inventory), an order set aside, a cancelled order and a move to one of the person's own spaces. Earn has no rate configured on the stack (`earn.pools` refuses, a blank setting
// stays blank), and a withdrawal is refused before anything is held (J-cex-spot-01 #12), so neither leaves a line to show.
const J = 'J-portfolio-03';
const run = journeyState(`${J}-${process.env.JOURNEY_RUN_ID ?? 'local'}`);
const ZONE = 'Pacific/Auckland';
const SPACE = 'Rent TEST';
const SAVED = '30';
const WITHDRAWN = '10';
const CONVERTED = '0.001';

test.describe.configure({ mode: 'default' });
// A zone far from UTC, so a time shown in UTC would not pass for local time.
test.use({ timezoneId: ZONE });

function account() {
  const who = run.read().account;
  if (!who) throw new Error(`${J}'s first test made no account, so this step has no one to act as`);
  return who;
}

const priceAt = (decimal, percent) => fromUnits(((toUnits(decimal) * BigInt(percent)) / 100n / 10n ** 16n) * 10n ** 16n);
const total = (balances, asset) => toUnits(balances[asset]?.total ?? '0');

/** A decimal string rounded half-up to `places`, in units (fills are never negative). */
const roundedUnits = (decimal, places) => {
  const step = 10n ** BigInt(18 - places);
  return ((toUnits(decimal) + step / 2n) / step) * step;
};
const number = (text) => text.replace(/,/g, '').match(/\d+(\.\d+)?/)?.[0] ?? '';

/**
 * What is wrong with one Activity trade row (cells: time, what, price, total, fee) against the service's fill, by the
 * room's own rules: a fill's price is on the market's tick, so it shows exactly; the total has the quote's fixed places
 * (6 for dollar coins, 8 for others), half-up; the fee has up to 8 places, half-up, and a non-zero fee never reads as zero;
 * an all-zero fee reads "Zero fee" and no fee reads "—". Returns "" when the row shows the fill.
 */
function rowMismatch(fill, cells) {
  if (!cells) return `fill ${fill.id}: no row`;
  const [, , price, total, fee] = cells;
  const quote = fill.symbol.split('/')[1] ?? '';
  const quotePlaces = ['USDT', 'USDC', 'USD'].includes(quote) ? 6 : 8;
  const shownPrice = number(price);
  if (!shownPrice || toUnits(shownPrice) !== toUnits(fill.price)) return `fill ${fill.id}: price "${price}", service ${fill.price}`;
  const shownTotal = number(total);
  if (
    (shownTotal.split('.')[1] ?? '').length !== quotePlaces ||
    toUnits(shownTotal) !== roundedUnits(fill.cost, quotePlaces) ||
    !total.includes(quote)
  )
    return `fill ${fill.id}: total "${total}", service ${fill.cost} ${quote}`;
  if (fill.fee === null) return fee.trim() === '—' ? '' : `fill ${fill.id}: fee "${fee}", service has none`;
  if (/^0+(\.0+)?$/.test(fill.fee.cost)) return fee.includes('Zero fee') ? '' : `fill ${fill.id}: fee "${fee}", service 0`;
  const eight = roundedUnits(fill.fee.cost, 8);
  const want = eight === 0n ? toUnits(fill.fee.cost) : eight;
  const shownFee = number(fee);
  if (!shownFee || toUnits(shownFee) !== want || !fee.includes(fill.fee.currency))
    return `fill ${fill.id}: fee "${fee}", service ${fill.fee.cost} ${fill.fee.currency}`;
  return '';
}

/** "24 Oct, 23:35" in the browser's zone, as the activity list writes a time this year. */
function local(iso) {
  const text = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: ZONE,
  })
    .format(Date.parse(iso))
    .replace(',', '');
  return `${text.slice(0, text.lastIndexOf(' '))}, ${text.slice(text.lastIndexOf(' ') + 1)}`;
}

/** A bank tRPC read as `who`. */
async function bankRead(who, path, input = {}) {
  const { status, body } = await (await api(who)).get(`/api/bank/trpc/${path}?input=${encodeURIComponent(JSON.stringify(input))}`);
  return { status, body, data: body?.result?.data };
}

/** Every activity line the bank has for `who`, all pages. */
async function allLines(who, input = {}) {
  const lines = [];
  let cursor;
  for (let i = 0; i < 20; i++) {
    const { status, data, body } = await bankRead(who, 'activity.list', { ...input, ...(cursor ? { cursor } : {}) });
    if (status !== 200) throw new Error(`activity.list refused: ${status} ${JSON.stringify(body).slice(0, 300)}`);
    lines.push(...data.items);
    if (!data.nextCursor) return lines;
    cursor = data.nextCursor;
  }
  throw new Error('activity.list did not end in 20 pages');
}

const activity = activityList;
const rows = activityRows;
const titled = (page, title) => rows(page).filter({ has: page.getByTestId('money-act__title').getByText(title, { exact: true }) });
const amountOf = (row) => row.getByTestId('money-act__amount');
const atOf = (row) => row.getByTestId('money-act__time').locator('time');

/** A TEST conversion of USDT into `qty` BTC through the customer's own Convert API: a firm quote, then accept it. */
async function convertNow(who, qty) {
  const me = await api(who);
  const input = encodeURIComponent(JSON.stringify({ symbol: 'BTC/USDT', side: 'buy', qty }));
  const quote = await me.get(`/api/trade/trpc/convert.quote?input=${input}`);
  expect(quote.status, `convert.quote: ${JSON.stringify(quote.body).slice(0, 300)}`).toBe(200);
  const { quoteId } = quote.body.result.data;
  const accept = await me.post('/api/trade/trpc/convert.accept', { quoteId, clientConvertId: `${J}-${Date.now()}` });
  expect(accept.status, `convert.accept: ${JSON.stringify(accept.body).slice(0, 300)}`).toBe(200);
  return quoteId;
}

async function openActivity(page, query = '') {
  await page.goto(`/money/activity${query}`);
  await expect(page.getByRole('heading', { name: 'Activity', level: 1 })).toBeVisible();
}

/** One limit buy over the best ask: it takes the maker's asks and fills at once. */
async function buyNow(page, who, amount) {
  await page.goto(deskPath('BTC/USDT'));
  const { ask } = await bestPrices('BTC/USDT');
  await reviewLimit(page, 'buy', priceAt(ask, 101), amount);
  await confirm(page, 'buy');
  await expect.poll(async () => held(await (await api(who)).balances(), 'USDT'), { timeout: 20_000 }).toBe(0n);
}

/** A limit buy far under the market: it rests, and its USDT is set aside. Returns the order. */
async function restBuy(page, who, percent, amount) {
  const before = new Set((await openOrders(who)).map((o) => o.id));
  await page.goto(deskPath('BTC/USDT'));
  await reviewLimit(page, 'buy', await awayBid(percent), amount);
  await confirm(page, 'buy');
  let order;
  await expect
    .poll(
      async () => {
        order = (await openOrders(who)).find((o) => !before.has(o.id));
        return Boolean(order);
      },
      { timeout: 20_000 },
    )
    .toBe(true);
  return order;
}

test(`${J}, with the user-venue door off, on our own ledger (the custodial branch): opens /money/activity: every kind of movement in one list, in plain words, with signed amounts and local time`, async ({
  page,
}) => {
  test.setTimeout(240_000);
  const who = await fundedTrader(page, 'pf3', '1000');
  run.reset({ account: who });
  await signIn(page, who);

  // TEST movements of every kind this stack can make.
  await buyNow(page, who, '0.004');
  await convertNow(who, CONVERTED);
  const resting = await restBuy(page, who, 80, '0.001');
  const cancelled = await restBuy(page, who, 85, '0.001');
  const cancel = await (await api(who)).delete(`/api/v1/orders/${cancelled.id}?symbol=${encodeURIComponent('BTC/USDT')}`);
  expect(cancel.status).toBe(200);

  // A move of TEST 20 USDT from the main account to a space of the person's own, made in the app.
  await page.goto('/bank/spaces');
  await page.getByRole('button', { name: 'Create space' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Asset', { exact: true }).selectOption('USDT');
  await dialog.getByLabel('Space name').fill(SPACE);
  await dialog.getByRole('button', { name: 'Review' }).click();
  await dialog.getByRole('button', { name: 'Confirm' }).click();
  await expect(dialog.getByText('Confirmed by the service')).toBeVisible();
  const spaces = (await bankRead(who, 'spaces.list', { limit: 50 })).data;
  const main = spaces.find((s) => s.kind === 'primary' && s.assetId === 'USDT');
  const space = spaces.find((s) => s.kind === 'named' && s.name === SPACE);
  await page.goto('/bank/transfers');
  await page.getByLabel('From your space').selectOption(main.id);
  await page.getByRole('button', { name: 'Continue' }).click();
  const move = page.getByRole('dialog');
  await move.getByLabel('To which of your accounts').selectOption(space.id);
  await move.getByLabel(/Amount/).fill('20');
  await move.getByRole('button', { name: 'Review' }).click();
  await move.getByRole('button', { name: 'Confirm' }).click();
  await expect(move.getByText(/ledger/i).first()).toBeVisible();
  await page.keyboard.press('Escape');

  // TEST 30 USDT into the stack's instant-access savings, made in the app: an earn line.
  const pools = (await bankRead(who, 'earn.pools', { limit: 50 })).data;
  const pool = pools.find((row) => row.assetId === 'USDT' && row.kind === 'flexible');
  expect(pool, 'the stack seeds a TEST instant-access USDT pool').toBeTruthy();
  await page.goto('/bank/spaces');
  await page
    .getByTestId('instant-savings')
    .locator(`[data-testid="instant-savings-pool"][data-pool="${pool.id}"]`)
    .getByRole('button', { name: 'Open instant-access savings', exact: true })
    .click();
  const save = page.getByRole('dialog');
  await save.getByLabel('Amount (USDT)').fill(SAVED);
  await save.getByRole('button', { name: 'Review' }).click();
  await save.getByRole('button', { name: 'Open instant-access savings' }).click();
  await expect
    .poll(async () => (await bankRead(who, 'earn.positions', { limit: 50 })).data.filter((p) => p.poolId === pool.id).length)
    .toBe(1);
  await page.keyboard.press('Escape');

  // A TEST withdrawal of 10 USDT, held: sending out is switched off on this stack, so the stack books the hold through the
  // ledger's own recipe exactly as svc-pay's withdraw does (local-test-stack.mjs seed-withdrawal, as J-wallet-06 does).
  const withdrawalRef = `${J}-${Date.now()}`;
  const seeded = tool('local-test-stack.mjs', 'seed-withdrawal', who.email, 'USDT', WITHDRAWN, '--state', 'held', '--ref', withdrawalRef);
  expect(seeded).toMatch(/withdrawal\s+[0-9a-f-]{36}/);
  run.write({ resting: resting.id, cancelled: cancelled.id, space: space.id, withdrawalRef });

  // The bank's lines add up to the ledger: per coin, what came in less what went out is what the main account holds.
  const lines = await allLines(who);
  const balances = await (await api(who)).balances();
  for (const asset of ['USDT', 'BTC']) {
    const sum = lines
      .filter((l) => l.asset === asset && !l.spaceName)
      .reduce((s, l) => s + (l.direction === 'in' ? toUnits(l.amount) : -toUnits(l.amount)), 0n);
    expect(sum, `${asset}: the lines sum to what is available`).toBe(total(balances, asset) - held(balances, asset));
  }

  await openActivity(page);
  const list = rows(page);
  // Each movement is one row, in plain words.
  await expect(titled(page, 'Welcome funds')).toHaveCount(1);
  const bought = titled(page, 'Bought BTC');
  await expect(bought).toHaveCount(1);
  // The conversion is its own row, called a conversion, with the coin it brought in: never a second desk trade.
  const converted = lines.filter((l) => l.kind === 'convert');
  expect(converted.map((l) => [l.direction, l.amount, l.asset])).toEqual([['in', CONVERTED, 'BTC']]);
  const conversion = page.locator('[data-testid="money-act"][data-kind="convert"]');
  await expect(conversion).toHaveCount(1);
  // Signed: the coin it brought in, plus; the row's own amount is that coin in, or the money it took out.
  await expect(conversion).toContainText(`+${CONVERTED} BTC`);
  await expect(amountOf(conversion)).toHaveText(/^(\+[\d,.]+ BTC|−[\d,.]+)$/);
  await expect(atOf(conversion)).toHaveAttribute('datetime', new Date(converted[0].postedAt).toISOString());
  await expect(titled(page, 'Set aside for an order')).toHaveCount(1);
  await expect(titled(page, 'Order cancelled')).toHaveCount(1);
  await expect(list.filter({ hasText: /Transfer|Moved/ })).not.toHaveCount(0);
  // Earn and withdrawal, each in its own words with its signed amount, as the bank's lines hold them.
  const earned = lines.filter((l) => l.kind === 'earn');
  expect(earned.map((l) => [l.direction, l.amount, l.asset])).toEqual([['out', SAVED, 'USDT']]);
  await expect(list.filter({ hasText: 'Moved to savings' })).toHaveCount(1);
  await expect(amountOf(list.filter({ hasText: 'Moved to savings' }))).toHaveText(`−${SAVED}.00`);
  const withdrawn = lines.filter((l) => l.kind === 'withdrawal');
  expect(withdrawn.map((l) => [l.direction, l.amount, l.asset])).toEqual([['out', WITHDRAWN, 'USDT']]);
  await expect(titled(page, 'Withdrawal')).toHaveCount(1);
  await expect(amountOf(titled(page, 'Withdrawal'))).toHaveText(`−${WITHDRAWN}.00`);
  // Signed amounts and local time, from the bank's own lines.
  const funds = lines.find((l) => l.kind === 'welcome_funds');
  const fundsRow = list.filter({ hasText: 'Welcome funds' });
  await expect(amountOf(fundsRow)).toHaveText('+1,000.00');
  await expect(atOf(fundsRow)).toHaveAttribute('datetime', new Date(funds.postedAt).toISOString());
  await expect(fundsRow.getByTestId('money-act__time')).toHaveText(new RegExp(`, ${local(funds.postedAt).split(', ')[1]}$`));
  const trade = lines.find((l) => l.kind === 'trade' && l.direction === 'in');
  await expect(bought).toContainText(`+${trade.amount} BTC`);
  await expect(amountOf(bought)).toHaveText(/^(\+[\d,.]+ BTC|−[\d,.]+)$/);
  await expect(list.filter({ hasText: 'Set aside for an order' }).getByTestId('money-act__status')).toHaveText('Set aside');
  await expect(fundsRow.getByTestId('money-act__status')).toHaveText('Completed');
});

// #1's convert part: a conversion settles as a house fill, the reason a desk order filled by the house also posts
// (svc-trade convert/settle.ts). The fill's own `product: convert` makes the bank call it a conversion. The bank's kind
// filter keeps it apart: Convert lists the conversion alone, Trade never lists it.
test(`${J}, with the user-venue door off, on our own ledger (the custodial branch): a conversion is listed as a convert, not as a desk trade`, async () => {
  const who = account();
  const res = await bankRead(who, 'activity.list', { kind: ['convert'], limit: 50 });
  expect(res.status, `activity.list kind convert: ${JSON.stringify(res.body).slice(0, 300)}`).toBe(200);
  const converts = res.data.items;
  expect(converts.map((l) => [l.kind, l.direction, l.amount, l.asset])).toEqual([['convert', 'in', CONVERTED, 'BTC']]);
  const trades = await allLines(who, { kind: ['trade'] });
  expect(trades.length, 'the desk trade is still a trade').toBeGreaterThan(0);
  expect(trades.filter((l) => l.txId === converts[0].txId)).toEqual([]);
});

/** The local calendar day `days` from today, as a date input takes it. */
function dayFromToday(days) {
  const at = new Date(Date.now() + days * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: ZONE }).format(at);
}

test(`${J} #2 filters by date, asset, type, account, address and year, and sorts: the list narrows`, async ({ page }) => {
  const who = account();
  const { space } = run.read();
  await signIn(page, who);
  await openActivity(page);
  const list = rows(page);
  await expect(list.filter({ hasText: 'Welcome funds' })).toHaveCount(1);
  const all = await list.count();
  expect(all).toBeGreaterThan(4);

  // Type: Deposits keeps only the deposit and the withdrawal; Money out keeps only lines that went out.
  const kind = (name) => page.getByTestId('money-tabs').getByRole('button', { name, exact: true });
  await kind('Deposits').click();
  await expect(list).toHaveCount(2);
  await expect(titled(page, 'Welcome funds')).toHaveCount(1);
  await expect(titled(page, 'Withdrawal')).toHaveCount(1);
  await kind('All').click();
  await expect(list).toHaveCount(all);
  const bar = page.getByRole('search', { name: 'Search activity' });
  const clear = async () => {
    await (await openActivityFilters(page)).getByRole('button', { name: 'Clear', exact: true }).click();
  };
  await bar.getByRole('combobox', { name: 'In or out' }).selectOption('out');
  await expect(list.filter({ hasText: 'Welcome funds' })).toHaveCount(0);
  for (const amount of await list.getByTestId('money-act__amount').allInnerTexts()) expect(amount).toMatch(/^−/);
  await clear();
  await expect(list).toHaveCount(all);

  // Date: from tomorrow, nothing; from the newest line's local day, exactly the lines dated that day in the zone. The
  // run's lines can straddle local midnight (11:00 UTC in Auckland's December), so "today" may hold only some of them.
  const dayOf = (iso) => new Intl.DateTimeFormat('en-CA', { timeZone: ZONE }).format(Date.parse(iso));
  const days = (
    await list.locator('[data-testid="money-act__time"] time').evaluateAll((els) => els.map((el) => el.getAttribute('datetime')))
  ).map(dayOf);
  expect(days, 'every line carries its posting time').toHaveLength(all);
  const newestDay = days.reduce((max, day) => (day > max ? day : max));
  const onNewestDay = days.filter((day) => day === newestDay).length;
  const dates = await openActivityFilters(page);
  await dates.getByLabel('From', { exact: true }).fill(dayFromToday(1));
  await expect(activity(page)).toContainText('Nothing matches');
  await dates.getByLabel('From', { exact: true }).fill(newestDay);
  await expect(list).toHaveCount(onNewestDay);
  await dates.getByRole('button', { name: 'Clear', exact: true }).click();

  // Sort: oldest first puts the deposit at the top.
  const newest = (await openActivityFilters(page)).getByRole('switch', { name: 'Newest first', exact: true });
  await newest.click();
  await expect(list.first()).toContainText('Welcome funds');
  await newest.click();
  await expect(list.last()).toContainText('Welcome funds');
  await showActivity(page);

  // Account: the space holds only what was moved into it.
  await bar.getByRole('combobox', { name: 'Account', exact: true }).selectOption(space);
  await expect(list).toHaveCount(1);
  await expect(list.first()).toContainText(`In ${SPACE}`);
  await expect(amountOf(list.first())).toHaveText('+20.00');
  await bar.getByRole('combobox', { name: 'Account', exact: true }).selectOption('');

  // Year: a UTC calendar year. The screen offers UTC years and asks the bank for one by number; the bank keeps exactly
  // the lines whose UTC posting year it is, in every year asked, and the screen shows what the bank kept. The browser
  // sits in a zone 13 hours ahead of UTC, so a local year would not pass for the UTC one.
  const year = bar.getByRole('combobox', { name: 'Year', exact: true });
  const thisYear = new Date().getUTCFullYear();
  const lines = await allLines(who);
  for (const asked of [thisYear, thisYear - 1, thisYear + 1]) {
    const kept = await allLines(who, { year: asked });
    const want = lines.filter((l) => new Date(l.postedAt).getUTCFullYear() === asked).map((l) => l.id);
    expect(kept.map((l) => l.id).sort(), `UTC year ${asked}`).toEqual(want.sort());
  }
  expect(lines.filter((l) => new Date(l.postedAt).getUTCFullYear() === thisYear)).toHaveLength(lines.length);
  // The year's edges are the UTC ones, to the millisecond: with a range that ends just before 1 January 00:00 UTC, or starts
  // at the next 1 January 00:00 UTC, nothing of the year is left and the bank refuses the empty range; a range that touches
  // the first or the last millisecond of the UTC year is answered. A year in any other zone moves at least one edge.
  const edge = async (range) => (await bankRead(who, 'activity.list', { limit: 10, year: thisYear, ...range })).status;
  expect(await edge({ to: `${thisYear - 1}-12-31T23:59:59.999Z` }), 'ends before the UTC year').toBe(400);
  expect(await edge({ to: `${thisYear}-01-01T00:00:00.000Z` }), 'touches its first UTC millisecond').toBe(200);
  expect(await edge({ from: `${thisYear}-12-31T23:59:59.999Z` }), 'touches its last UTC millisecond').toBe(200);
  expect(await edge({ from: `${thisYear + 1}-01-01T00:00:00.000Z` }), 'starts after the UTC year').toBe(400);
  const askedFor = (y) =>
    page.waitForRequest((r) => r.url().includes('activity.list') && decodeURIComponent(r.url()).includes(`"year":${y}`));
  const asks = askedFor(thisYear);
  await year.selectOption(String(thisYear));
  await asks;
  await expect(list).toHaveCount(all);
  const asksLast = askedFor(thisYear - 1);
  await year.selectOption(String(thisYear - 1));
  await asksLast;
  await expect(activity(page)).toContainText('Nothing matches');
  await expect(list).toHaveCount(0);
  // The tax year is offered and refused by name while its start date is unset: disabled on the screen, and the bank
  // refuses it by name, so the screen's disabled option is not the only guard.
  await expect(year.locator('option', { hasText: 'Tax year: not set up' })).toHaveAttribute('disabled', '');
  const taxYear = await bankRead(who, 'activity.list', { limit: 10, taxYear: thisYear });
  expect(taxYear.status).toBe(412);
  expect(JSON.stringify(taxYear.body)).toContain('portfolio.tax_year_start_unset');
  await year.selectOption('');
  await expect(list).toHaveCount(all);

  // Address: the TEST withdrawal #1 seeded went to the address the stack's seed names for its reference
  // (local-test-stack.mjs seed-withdrawal). Part of it, in capitals, keeps that withdrawal alone; an address nothing went
  // to keeps nothing.
  const { withdrawalRef } = run.read();
  expect(withdrawalRef, '#1 seeded the withdrawal').toBeTruthy();
  const address = `0x${createHash('sha256').update(`seed-withdrawal-to:${withdrawalRef}`).digest('hex').slice(0, 40)}`;
  const part = address.slice(6, 22);
  const byAddress = await allLines(who, { address: part.toUpperCase() });
  expect(byAddress.map((l) => [l.kind, l.direction, l.amount, l.asset, l.address])).toEqual([
    ['withdrawal', 'out', WITHDRAWN, 'USDT', address],
  ]);
  const to = (await openActivityFilters(page)).getByLabel('Withdrawal address');
  await to.fill(part.toUpperCase());
  await expect(list).toHaveCount(1);
  await expect(list.first()).toContainText('Withdrawal');
  await expect(amountOf(list.first())).toHaveText(`−${WITHDRAWN}.00`);
  await to.fill('0xabcdef0123456789');
  await expect(activity(page)).toContainText('Nothing matches');
  await showActivity(page);
  await clear();
  await expect(list).toHaveCount(all);

  // Asset: a removable chip; a coin the person never held reads as empty, not as an error.
  await openActivity(page, '?tab=all&asset=BTC');
  await expect(list).not.toHaveCount(0);
  // Each row moved BTC: a signed BTC amount, in the amount column or beside the money it took.
  for (const line of await list.allTextContents()) expect(line).toMatch(/[+−][\d,.]+ BTC/);
  await page.getByRole('button', { name: 'Remove the BTC filter' }).click();
  await expect(page).not.toHaveURL(/asset=/);
  await openActivity(page, '?tab=all&asset=ZZZ');
  await expect(activity(page)).toContainText('Nothing matches these filters.');
});

test(`${J}, with the user-venue door off, on our own ledger (the custodial branch): reads a traded order: its lines share one row, a cancelled order is one row, a resting order is set aside`, async ({
  page,
}) => {
  test.setTimeout(120_000);
  const who = account();
  await signIn(page, who);
  // TEST: a sell of 0.002 BTC inside the spread rests as the best ask; the stack's other trader buys it in two parts, so
  // one order has two fills.
  // The stack's TEST taker crosses the book every few seconds and may buy the sale before it is read back resting; that
  // spends the setup, not the step, so the sale is placed again (at most three times) until one rests untouched.
  let price;
  let sell;
  for (let attempt = 1; attempt <= 3 && !sell; attempt++) {
    const { bid, ask } = await bestPrices('BTC/USDT');
    expect(toUnits(ask) - toUnits(bid)).toBeGreaterThan(toUnits('0.02'));
    price = fromUnits(((toUnits(ask) - toUnits('0.01')) / 10n ** 16n) * 10n ** 16n);
    await page.goto(deskPath('BTC/USDT'));
    await reviewLimit(page, 'sell', price, '0.002');
    // The sheet closes before the order call answers, so the order is read back from the desk's own answer, by its id.
    const answer = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/v1/orders' && r.request().method() === 'POST');
    await confirm(page, 'sell');
    const res = await answer;
    expect(res.status(), await res.text()).toBeLessThan(300);
    const placed = await res.json();
    expect(placed).toMatchObject({ side: 'sell', status: 'open', price, amount: '0.002' });
    const resting = (await openOrders(who)).find((o) => o.id === placed.id);
    if (resting && toUnits(resting.filled ?? '0') === 0n) sell = resting;
    else if (resting) {
      // Partly bought already: cancel it, so it cannot sit under the next attempt's price and take the other trader's buys.
      const cancel = await (await api(who)).delete(`/api/v1/orders/${resting.id}?symbol=${encodeURIComponent('BTC/USDT')}`);
      expect(cancel.status, JSON.stringify(cancel.body).slice(0, 300)).toBeLessThan(300);
    }
  }
  expect(sell, 'a 0.002 BTC sale resting untouched after three tries').toMatchObject({ side: 'sell', price, amount: '0.002' });
  const other = await api(otherTrader());
  const open = async () => (await openOrders(who)).find((o) => o.id === sell.id);
  // Each round buys 0.001 of the sale at its price. The market maker may have quoted asks under it since, and those
  // fill first, so the buy also takes everything offered below the sale's price, as J-cex-spot-01 #8 does with bids.
  for (let part = 1; part <= 6; part++) {
    const before = await open();
    if (!before) break;
    const { body } = await bestPrices('BTC/USDT');
    const ahead = body.asks.filter(([p]) => toUnits(p) < toUnits(price)).reduce((sum, [, size]) => sum + toUnits(size), 0n);
    const buy = await other.post('/api/v1/orders', {
      symbol: 'BTC/USDT',
      type: 'limit',
      side: 'buy',
      amount: fromUnits(ahead + toUnits('0.001')),
      price,
      timeInForce: 'IOC',
      clientOrderId: `${J}-3-${sell.id}-${part}`,
    });
    expect(buy.status).toBeLessThan(300);
    await expect
      .poll(async () => toUnits((await open())?.filled ?? before.amount) > toUnits(before.filled), { timeout: 10_000 })
      .toBe(true)
      .catch(() => undefined);
  }
  await expect.poll(async () => (await openOrders(who)).some((o) => o.id === sell.id), { timeout: 20_000 }).toBe(false);
  const fills = (await (await api(who)).get('/api/v1/account/trades?limit=100')).body.filter((f) => f.order === sell.id);
  expect(fills.length).toBeGreaterThanOrEqual(2);
  run.write({ partial: sell.id });

  // The bank's lines for the sale: the BTC set aside, and the USDT of each fill, all under the one order.
  const lines = (await allLines(who)).filter((l) => l.orderId === sell.id);
  expect(lines.filter((l) => l.kind === 'trade').length).toBe(fills.length);

  await openActivity(page);
  const list = rows(page);
  // One row for the sale, however many fills and holds it had.
  const sale = list.and(page.locator(`[data-order="${sell.id}"]`));
  await expect(sale).toHaveCount(1);
  await expect(sale.getByTestId('money-act__title')).toHaveText('Sold BTC');
  await expect(amountOf(sale)).toHaveText(/^\+[\d,.]+$/);
  await expect(titled(page, 'Order cancelled')).toHaveCount(1);
  const resting = titled(page, 'Set aside for an order');
  await expect(resting).toHaveCount(1);
  await expect(resting.getByTestId('money-act__status')).toHaveText('Set aside');
});

test(`${J}, with the user-venue door off, on our own ledger (the custodial branch): opens an entry: its linked lines as one group with the shared reference, and from a purchase a link to the coin`, async ({
  page,
}) => {
  const who = account();
  await signIn(page, who);
  const lines = await allLines(who);
  const bought = lines.find((l) => l.kind === 'trade' && l.direction === 'in' && l.asset === 'BTC');
  const group = lines.filter((l) => l.orderId === bought.orderId);
  expect(
    group
      .filter((l) => l.kind !== 'fee')
      .map((l) => l.kind)
      .sort(),
  ).toEqual(['order_hold', 'order_release', 'trade']);
  // Both legs of the fill: the BTC that came in, and the USDT paid for it. A buy pays from its order's hold, so the USDT
  // leg is the hold that left the spendable balance less what was released back, and that is exactly what svc-trade's
  // fills of the order cost (the fee was taken in BTC, the asset received).
  const hold = group.find((l) => l.kind === 'order_hold');
  const release = group.find((l) => l.kind === 'order_release');
  expect([hold.asset, hold.direction, release.asset, release.direction]).toEqual(['USDT', 'out', 'USDT', 'in']);
  const fills = (await (await api(who)).get('/api/v1/account/trades?limit=100')).body.filter((f) => f.order === bought.orderId);
  expect(fills.length).toBeGreaterThan(0);
  const paid = fills.reduce((sum, f) => sum + toUnits(String(f.cost)), 0n);
  expect(toUnits(hold.amount) - toUnits(release.amount)).toBe(paid);
  expect(fills.every((f) => f.fee === null || f.fee.currency === 'BTC')).toBe(true);
  // The fee is its own line in the group (J-portfolio-11 #3's fee as its own figure): BTC out, exactly what svc-trade charged
  // on the order's fills, and the fill line is what the fills delivered before it.
  const charged = fills.reduce((sum, f) => sum + (f.fee === null ? 0n : toUnits(String(f.fee.cost))), 0n);
  const fee = group.filter((l) => l.kind === 'fee');
  const feeFills = fills.filter((f) => f.fee !== null && toUnits(String(f.fee.cost)) > 0n).length;
  expect(fee.map((l) => [l.asset, l.direction])).toEqual(Array.from({ length: feeFills }, () => ['BTC', 'out']));
  expect(fee.reduce((sum, l) => sum + toUnits(l.amount), 0n)).toBe(charged);
  const delivered = group.filter((l) => l.kind === 'trade').reduce((sum, l) => sum + toUnits(l.amount), 0n);
  expect(delivered).toBe(fills.reduce((sum, f) => sum + toUnits(String(f.amount)), 0n));

  await openActivity(page);
  await rows(page)
    .and(page.locator(`[data-order="${bought.orderId}"]`))
    .getByRole('button', { name: 'Bought BTC', exact: true })
    .click();
  await expect(page.getByTestId('money-entry')).toContainText(`${bought.amount} BTC`);
  // Its full record, behind the entry's reference.
  await page.getByTestId('money-entry-ref').getByRole('link').click();
  await expect(page).toHaveURL(/\/money\/activity\//);
  const parts = page.getByRole('region', { name: 'Parts of this transaction' });
  await expect(parts.locator('tbody tr')).toHaveCount(group.length);
  // The reference every part shares: the order.
  await expect(parts).toContainText(`Order reference ${bought.orderId}`);
  for (const line of group)
    await expect(parts.locator('tbody')).toContainText(`${line.amount.replace(/0+$/, '').replace(/\.$/, '')} ${line.asset}`);
  await page.getByText('See BTC history').click();
  await expect(page).toHaveURL(/\/coin\/BTC/);
});

test(`${J}, with the user-venue door off, on our own ledger (the custodial branch): opens Trades: one row per trade with price, total and fee, and partial fills grouped under their order and its type`, async ({
  page,
}) => {
  const who = account();
  const { partial } = run.read();
  if (!partial) throw new Error(`${J} #3 recorded no partly filled sale, so this step has no order to group fills under`);
  await signIn(page, who);
  const fills = (await (await api(who)).get('/api/v1/account/trades?limit=100')).body;
  const ofSale = fills.filter((f) => f.order === partial);
  await openTradeLines(page, '/money/activity?tab=trades');
  const table = activity(page).locator('table[data-testid="dk-table"]');
  // Each fill is a row with its price, total and fee.
  await expect(table.locator('tbody tr[data-fill]')).toHaveCount(fills.length);
  // Each row shows the price, total and fee the service recorded for that fill, read in one pass and retried until the
  // rows settle.
  await expect
    .poll(async () => {
      const shown = Object.fromEntries(
        await table
          .locator('tbody tr[data-fill]')
          .evaluateAll((trs) => trs.map((tr) => [tr.getAttribute('data-fill'), [...tr.querySelectorAll('td')].map((td) => td.innerText)])),
      );
      return fills.map((fill) => rowMismatch(fill, shown[fill.id])).filter(Boolean);
    })
    .toEqual([]);
  // One row per fill (the read above keys rows by fill id, so it would hide a repeat), and its fee cell names the
  // fee's currency, says "Zero fee" when the service charged exactly nothing (a maker fill at a zero rate), or shows none.
  for (const fill of fills) {
    const row = table.locator(`tbody tr[data-fill="${fill.id}"]`);
    await expect(row, `fill ${fill.id}`).toHaveCount(1);
    const feeCell = fill.fee === null ? '—' : /^0+(\.0+)?$/.test(fill.fee.cost) ? 'Zero fee' : fill.fee.currency;
    await expect(row.locator('td').nth(4)).toContainText(feeCell);
  }
  // The sale's fills sit together under one order row that names the order type.
  const order = table.locator(`tbody tr[data-order="${partial}"]`);
  await expect(order).toHaveCount(1);
  await expect(order).toContainText('Limit');
  await expect(order).toContainText(`${ofSale.length} fills`);
  await expect(table.locator(`tbody tr[data-fill][data-of="${partial}"]`)).toHaveCount(ofSale.length);
});

test(`${J}, with the user-venue door off, on our own ledger (the custodial branch): adds a note to an entry and presses save twice: one note, shown on reload and in the notes filter`, async ({
  page,
}) => {
  const who = account();
  await signIn(page, who);
  const lines = await allLines(who);
  const funds = lines.find((l) => l.kind === 'welcome_funds');
  await openActivity(page);
  await titled(page, 'Welcome funds').getByTestId('money-act__title').click();
  const note = page.getByLabel('Your note');
  const save = page.locator('form[data-testid="money-note-form"]').first().getByRole('button');
  // Whitespace alone cannot be sent.
  await note.fill('   ');
  await expect(save).toBeDisabled();
  const sent = [];
  page.on('request', (r) => {
    if (r.url().includes('activity.note.set')) sent.push(r.postData());
  });
  await note.fill('TEST note: first funds');
  await save.dblclick();
  await expect(page.getByText('Note saved.')).toBeVisible();
  expect(sent.length).toBe(1);
  await page.reload();
  await titled(page, 'Welcome funds').getByTestId('money-act__title').click();
  await expect(page.getByLabel('Your note')).toHaveValue('TEST note: first funds');
  // The bank keeps one note on the line.
  const after = (await allLines(who)).find((l) => l.id === funds.id);
  expect(after.privateNote).toBe('TEST note: first funds');

  await openActivity(page);
  const noted = (await openActivityFilters(page)).getByRole('switch', { name: 'Only lines with a note', exact: true });
  await noted.click();
  await expect(noted).toBeChecked();
  await showActivity(page);
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText('Welcome funds');
});

test(`${J}, with the user-venue door off, on our own ledger (the custodial branch): groups activity by tax effect: types grouped by whether they are income, disposal or neutral`, async ({
  page,
}) => {
  const who = account();
  await signIn(page, who);
  // The bank answers with an effect for every kind, each one of income, disposal or neutral.
  const answer = await bankRead(who, 'activity.taxEffects');
  expect(answer.status, JSON.stringify(answer.body).slice(0, 300)).toBe(200);
  const effects = answer.data.effects;
  const kinds = [...new Set((await allLines(who)).map((l) => l.kind))];
  expect(kinds.length).toBeGreaterThan(4);
  for (const kind of kinds) expect(['income', 'disposal', 'neutral'], `${kind}: ${effects[kind]}`).toContain(effects[kind]);
  for (const [kind, effect] of Object.entries(effects)) expect(['income', 'disposal', 'neutral'], kind).toContain(effect);

  // Each of the three holds at least one kind the bank named, so a map that puts everything under one effect does not pass.
  for (const effect of ['income', 'disposal', 'neutral']) {
    expect(Object.values(effects).filter((e) => e === effect).length, `${effect} holds a kind`).toBeGreaterThan(0);
  }

  // On the screen: every row under Income, Disposal or Neutral, in the group the bank named for its kind; a trade or a
  // conversion that spends money sold nothing, so it reads Neutral. None is left without a group.
  await openActivity(page);
  await expect(titled(page, 'Welcome funds')).toHaveCount(1);
  await page.getByRole('switch', { name: 'Group by tax effect' }).click();
  await expect(activity(page).getByTestId('money-tax-group')).not.toHaveCount(0);
  const placed = await taxPlaces(page);
  expect(placed.length).toBe(await rows(page).count());
  for (const { kind, out, effect } of placed) {
    const buys = (kind === 'trade' || kind === 'convert') && out;
    expect(effect, `${kind}${out ? ' out' : ''}`).toBe(effects[kind] === 'disposal' && buys ? 'neutral' : effects[kind]);
  }
  // Each group is named for its effect, none is unset, and every kind the person has on its own line (one with no order
  // to fold it into) shows, in the group the bank named.
  const named = { income: 'Income', disposal: 'Disposal', neutral: 'Neutral' };
  const groups = activity(page).getByTestId('money-tax-group');
  await expect(activity(page).locator('[data-testid="money-tax-group"][data-effect="unset"]')).toHaveCount(0);
  for (const [effect, word] of Object.entries(named)) {
    const group = activity(page).locator(`[data-testid="money-tax-group"][data-effect="${effect}"]`);
    if ((await group.count()) > 0) await expect(group).toHaveText(new RegExp(`^${word}`));
  }
  expect(await groups.count()).toBe(new Set(placed.map((p) => p.effect)).size);
  const alone = new Set((await allLines(who)).filter((l) => !l.orderId).map((l) => l.kind));
  const shown = new Set(placed.map((p) => p.kind));
  for (const kind of alone) expect(shown.has(kind), `${kind} shows`).toBe(true);
  // The list stays below the groups.
  await expect(rows(page)).not.toHaveCount(0);
});

test(`${J}, with the user-venue door off, on our own ledger (the custodial branch): opens activity when it is empty, fails or is refused: a way forward, Try again, or words with a reference`, async ({
  page,
}) => {
  test.setTimeout(180_000);
  // Refused: a new TEST account that is not verified yet is told so in words, with a reference and the way through.
  const fresh = await signUp(page, 'pf3e');
  await openActivity(page);
  const refused = activity(page).locator('[data-slot="state-block"][data-kind="refused"]');
  await expect(refused).toContainText('Needs Full verification');
  await expect(refused).toContainText('You’re verified for trading only.');
  // The support reference is one tap away, never on the list itself.
  await expect(page.getByText(/Ref [A-Z]+-\d+/)).toHaveCount(0);
  await refused.getByRole('button', { name: 'For support', exact: true }).click();
  await expect(refused).toContainText(/Ref [A-Z]+-\d+/);
  await expect(refused.getByRole('link', { name: 'Verify now', exact: true })).toHaveAttribute('href', '/verification');
  await expect(rows(page)).toHaveCount(0);

  // Empty: once verified, with nothing yet, it is offered a way forward.
  await verify(page, fresh);
  await signIn(page, fresh);
  await openActivity(page);
  const empty = page.getByTestId('money-state');
  await expect(empty).toContainText('No activity yet');
  // The way forward is a deposit.
  await empty.getByRole('button', { name: 'Deposit', exact: true }).click();
  const move = page.getByRole('dialog', { name: 'Move money', exact: true });
  await expect(move).toBeVisible();
  await expect(move.getByRole('tab', { name: 'Deposit', exact: true })).toHaveAttribute('aria-selected', 'true');
  await signOutBrowser(page.context());

  const who = account();
  await signIn(page, who);
  await openActivity(page);
  await expect(rows(page).filter({ hasText: 'Welcome funds' })).toHaveCount(1);
  const all = await rows(page).count();
  // Failed: with the bank stopped the list says so and offers Try again; once it is back, Try again shows the rows.
  try {
    tool('local-test-stack.mjs', 'stop', 'bank');
    await openActivity(page);
    const failed = activity(page).locator('[data-slot="state-block"][data-kind="error"]');
    await expect(failed).toContainText('Couldn’t load your activity', { timeout: 30_000 });
    await expect(failed.getByRole('button', { name: 'Try again' })).toBeVisible();
  } finally {
    tool('local-test-stack.mjs', 'start', '--only', 'bank');
  }
  await activity(page).getByRole('button', { name: 'Try again' }).click();
  await expect(rows(page)).toHaveCount(all, { timeout: 30_000 });

  // A failed Load more keeps the rows. More lines than one page (50): TEST moves of 0.01 USDT from the main account to
  // the person's own space and back, made through the bank's own transfer, two lines each.
  const { space } = run.read();
  const spaces = (await bankRead(who, 'spaces.list', { limit: 50 })).data;
  const main = spaces.find((s) => s.kind === 'primary' && s.assetId === 'USDT');
  const me = await api(who);
  const batch = Date.now();
  for (let i = 0; (await allLines(who)).length <= 60; i += 1) {
    expect(i, 'the moves made more than a page of lines').toBeLessThan(40);
    const [fromSpaceId, toSpaceId] = i % 2 === 0 ? [main.id, space] : [space, main.id];
    const moved = await me.post('/api/bank/trpc/transfers.create', {
      transferId: `${J}-more-${batch}-${i}`,
      fromSpaceId,
      toSpaceId,
      amount: '0.01',
    });
    expect(moved.status, `transfers.create: ${JSON.stringify(moved.body).slice(0, 300)}`).toBe(200);
  }
  const lineCount = (await allLines(who)).length;
  await openActivity(page);
  // Asked for this year, the bank answers a page at a time; unfiltered, the screen reads this month's pages by itself.
  const ofYear = page.waitForResponse((r) => r.url().includes('activity.list') && decodeURIComponent(r.url()).includes('"year":'));
  await page
    .getByRole('search', { name: 'Search activity' })
    .getByRole('combobox', { name: 'Year', exact: true })
    .selectOption(String(new Date().getUTCFullYear()));
  await ofYear;
  const more = activity(page).getByRole('button', { name: 'Load more' });
  await expect(more).toBeVisible();
  const firstPage = await rows(page).count();
  expect(firstPage).toBeGreaterThan(0);
  const shown = await rows(page).allInnerTexts();
  try {
    tool('local-test-stack.mjs', 'stop', 'bank');
    await more.click();
    await expect(activity(page).getByTestId('money-more__note')).toHaveText('Couldn’t load more. The rows above are kept.', {
      timeout: 30_000,
    });
    // The rows already on screen stay, every one as it was.
    await expect(rows(page)).toHaveCount(firstPage);
    expect(await rows(page).allInnerTexts()).toEqual(shown);
    await expect(activity(page).locator('[data-slot="state-block"][data-kind="error"]')).toHaveCount(0);
  } finally {
    tool('local-test-stack.mjs', 'start', '--only', 'bank');
  }
  // Back up, Try again loads the next page under the rows that stayed.
  await activity(page).getByTestId('money-more').getByRole('button', { name: 'Try again' }).click();
  await expect.poll(async () => rows(page).count(), { timeout: 30_000 }).toBeGreaterThan(firstPage);
  expect((await rows(page).allInnerTexts()).slice(0, firstPage)).toEqual(shown);
  expect(lineCount).toBeGreaterThan(50);
});
