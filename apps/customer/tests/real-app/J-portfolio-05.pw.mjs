// World: book, stack
import path from 'node:path';
import { test, expect } from './journey.mjs';
import { HOUR, closedMinute, hourStart, minuteStart } from './clock.mjs';
import { DEVICE_KEY, EDGE, ORIGIN, ROOT, api, bestPrices, fromUnits, fund, journeyState, tool, toUnits } from './stack.mjs';
import { confirm, deskPath, fundedTrader, held, reviewLimit, signIn } from './desk.mjs';
import { addAuthenticator, nextCode } from './identity-factors.mjs';

// J-portfolio-05, in the running app (docs/roadmap/journeys.json): "I see my profit and loss over time". One test per
// step, titled "J-portfolio-05 #<n>", run in order on one TEST account. Step 1 builds the starting state through the real
// product: TEST 1000 USDT, a buy of 0.01 BTC and the sale of all that arrived, a TEST deposit of 0.003 BTC whose price the person enters, and
// a cash-out of 0.001 BTC through the stack's TEST payout stand-in (BANK_PAYOUT_PARTNER=payout-sim, which pays nobody; its
// signed calls verify the account and say paid, as a partner would). Every figure is checked against a hand count from
// the ledger balances, the price entered and the public candles, never against the lot book itself. The fee each fill
// took is worked out from the balances too: the buy's is what did not arrive, which gives the rate, and the sale's is that
// rate on what it grossed. Steps 4 and 5 read the line over time and its breakdown against the same hand count: nothing
// was held before step 1, so the line starts at zero, and every split adds up to the change exactly. Steps 6 and 7 read
// what the money was worth over the same day: the bridge from the start to now adds up exactly, each leg matches the hand
// count within the day's own candle prices, and a holding with no market (TEST XAU, funded last) leaves the line missing,
// never zero.
const J = 'J-portfolio-05';
const run = journeyState(`${J}-${process.env.JOURNEY_RUN_ID ?? 'local'}`);
const ONE = toUnits('1');
// TEST: the price the person says they paid for the deposited coins, per BTC.
const PRICE = '61000.5';
// TEST: the standard example IBAN, not a customer's account.
const IBAN = 'GB82 WEST 1234 5698 7654 32';

test.describe.configure({ mode: 'default' });

function state() {
  const now = run.read();
  if (!now.who || !now.secret) throw new Error(`${J} #1 set up no account, so this step has no one to act as`);
  return now;
}

const CENT = toUnits('0.01');
/** The screen's dollar text for an exact amount: cents, half-up, and never a zero for a figure that is not zero. */
function usd(units, signed = false) {
  const negative = units < 0n;
  const abs = negative ? -units : units;
  const cents = (abs + CENT / 2n) / CENT;
  const frac = (cents % 100n).toString().padStart(2, '0');
  const sign = abs === 0n ? '' : negative ? '−' : signed ? '+' : '';
  if (cents === 0n && abs !== 0n) return `${sign}<$0.01`;
  return `${sign}$${(cents / 100n).toLocaleString('en-US')}.${frac}`;
}

/** Dollars on screen ("+$1,234.56", "−$0.0123") back to units, exact to what is shown. */
function dollars(text) {
  const m = /([+−-]?)\$([\d,]+\.\d+)/.exec(text);
  if (!m) throw new Error(`no dollar figure in "${text}"`);
  const units = toUnits(m[2].replaceAll(',', ''));
  return m[1] === '−' || m[1] === '-' ? -units : units;
}

/**
 * What one BTC would sell for now: the BTC/USDT best bid, the price Profit and loss values open coins at, so Unrealised is
 * what selling them would make; the last price only when the book has no bid, as the page does.
 */
async function sellPrice() {
  const res = await fetch(`${EDGE}/api/v1/ticker/BTC%2FUSDT`, { headers: { origin: ORIGIN } });
  expect(res.status).toBe(200);
  const { bid, last } = await res.json();
  const price = bid ?? last;
  expect(price, 'a BTC/USDT bid or last price').toBeTruthy();
  return String(price);
}

const near = (a, b, slack = CENT) => (a > b ? a - b : b - a) <= slack;
const times = (a, b) => (a * b) / ONE;
const total = (balances, asset) => toUnits(balances[asset]?.total ?? '0');
const priceAt = (decimal, percent) => fromUnits(((toUnits(decimal) * BigInt(percent)) / 100n / 10n ** 16n) * 10n ** 16n);

/** One limit order across the spread: it takes the maker's quotes and fills at once. Returns what moved each way. */
async function trade(page, who, side, amount) {
  const before = await (await api(who)).balances();
  await page.goto(deskPath('BTC/USDT'));
  const { ask, bid } = await bestPrices('BTC/USDT');
  await reviewLimit(page, side, side === 'buy' ? priceAt(ask, 101) : priceAt(bid, 99), amount);
  await confirm(page, side);
  const pot = side === 'buy' ? 'USDT' : 'BTC';
  await expect.poll(async () => held(await (await api(who)).balances(), pot), { timeout: 20_000 }).toBe(0n);
  const after = await (await api(who)).balances();
  return { usdt: total(after, 'USDT') - total(before, 'USDT'), btc: total(after, 'BTC') - total(before, 'BTC') };
}

const totpLib = () => import(path.join(ROOT, 'services/svc-identity/dist/auth/totp.js'));

/** The next authenticator code, keeping its step so no code is used twice. */
async function code() {
  const now = state();
  const { totp } = await totpLib();
  const next = await nextCode(totp, now.secret, now.step);
  run.write({ step: next.step });
  return next.code;
}

/** With an authenticator on, signing in takes a code. */
async function signInWithCode(page) {
  const { who } = state();
  const totpCode = await code();
  await page.goto('/login');
  await page.fill('input[name=totp]', totpCode);
  await page.fill('input[name=identifier]', who.email);
  await page.fill('input[name=password]', who.password);
  await page.getByRole('button', { name: /^sign in$/i }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

async function confirmItsMe(page) {
  const dialog = page.getByRole('dialog', { name: 'Confirm it’s you' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Authenticator code or recovery code').fill(await code());
  await dialog.getByRole('button', { name: 'Confirm' }).click();
  await expect(dialog).toHaveCount(0);
}

let jobCtx;
/** One call of the TEST payout partner's signed job door, as the partner would make it. */
async function partner(what, body) {
  jobCtx ??= import('../../../../tooling/scripts/local-test-gates.mjs').then((gates) => gates.makeContext({ log: () => {} }));
  const ctx = await jobCtx;
  const raw = JSON.stringify(body);
  const res = await fetch(`${ctx.url('bank')}/internal/jobs/payout-sim/${what}`, {
    method: 'POST',
    redirect: 'error',
    headers: {
      'content-type': 'application/json',
      ...ctx.contracts.serviceAuthHeadersForBody('local-test-stack', ctx.secrets.internal, raw),
    },
    body: raw,
    signal: AbortSignal.timeout(30_000),
  });
  const answer = await res.json().catch(() => null);
  if (res.status !== 200) throw new Error(`payout-sim/${what} refused: ${res.status} ${JSON.stringify(answer).slice(0, 300)}`);
  return answer;
}

/** The person's own bank API through Edge, signed in with a code (the authenticator is on by then). */
async function bank() {
  const { who } = state();
  const login = await fetch(`${EDGE}/api/identity/trpc/auth.login`, {
    method: 'POST',
    headers: { origin: ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify({
      deviceKey: DEVICE_KEY,
      identifier: who.email,
      password: who.password,
      totpCode: await code(),
    }),
  }).then((r) => r.json());
  const token = login?.result?.data?.accessToken;
  if (!token) throw new Error(`sign-in for ${who.email} refused`);
  return {
    query: async (procedure, input) => {
      const res = await fetch(
        `${EDGE}/api/bank/trpc/${procedure}${input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`}`,
        {
          headers: { origin: ORIGIN, authorization: `Bearer ${token}` },
        },
      );
      const body = await res.json();
      if (!res.ok) throw new Error(`${procedure} refused: ${res.status}`);
      return body.result.data;
    },
    /** { asset: { free, used, total } } from the ledger, as decimal strings. */
    balances: async () => {
      const res = await fetch(`${EDGE}/api/v1/account/balance`, { headers: { origin: ORIGIN, authorization: `Bearer ${token}` } });
      if (!res.ok) throw new Error(`balance read refused: ${res.status}`);
      return (await res.json()).balances;
    },
  };
}

/** What `qty` BTC was worth at each moment it may have been posted at, between `from` and `to`: the close of each
 * one-minute candle that started in that window, and of the last one before it (the price-at-time rule), from the public
 * candles. Read again each step: a candle still open when the coins left closes later at a different price. When its
 * one-minute read fails, svc-tax prices from the last hourly candle that ended before the moment (prices.ts, tested there),
 * so that close is a candidate too. */
async function valuesAt(qty, [from, to]) {
  const since = minuteStart(from) - HOUR;
  const res = await fetch(`${EDGE}/api/v1/ohlcv/${encodeURIComponent('BTC/USDT')}?timeframe=1m&since=${since}&limit=720`, {
    headers: { origin: ORIGIN },
  });
  expect(res.status).toBe(200);
  const candles = await res.json();
  const before = candles.filter((c) => c[0] <= from).at(-1);
  const closes = [...(before ? [before] : []), ...candles.filter((c) => c[0] > from && c[0] <= to)].map((c) => c[4]);
  expect(closes.length).toBeGreaterThan(0);
  const hourly = await fetch(
    `${EDGE}/api/v1/ohlcv/${encodeURIComponent('BTC/USDT')}?timeframe=1h&since=${hourStart(from) - 24 * HOUR}&limit=48`,
    { headers: { origin: ORIGIN } },
  );
  expect(hourly.status).toBe(200);
  const hours = await hourly.json();
  for (const at of [from, to]) {
    const ended = hours.filter((c) => c[0] + HOUR <= at).at(-1);
    if (ended) closes.push(ended[4]);
  }
  return [...new Set(closes)].map((close) => times(qty, toUnits(close)));
}

async function pnl(page, query = '') {
  await page.goto(`/money/pnl${query}`);
  await expect(page.getByRole('heading', { name: 'Profit and loss', level: 1 })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Your result' })).toBeVisible();
  // The positions load apart from the coins, and the figures say so until they are in.
  await expect(page.locator('[data-reason="perps_reading"]')).toHaveCount(0);
  return page;
}

/** Everything one view shows, read in one go so the price under it cannot move between the reads. */
async function snapshot(page, view) {
  const result = page.getByRole('region', { name: 'Your result' });
  await result.getByRole('group', { name: 'Show the result as' }).getByRole('button', { name: view, exact: true }).click();
  await expect(result.getByRole('button', { name: view, exact: true })).toHaveAttribute('aria-pressed', 'true');
  return page
    .locator('main')
    .first()
    .evaluate((main) => {
      const text = (sel) => main.querySelector(sel)?.textContent?.trim() ?? null;
      return {
        view: text('[data-figure="view"]'),
        viewName: main.querySelector('[data-figure="view"]')?.getAttribute('data-view') ?? null,
        realised: text('[data-figure="realised"]'),
        unrealised: text('[data-figure="unrealised"]'),
        worth: main.querySelector('tr[data-asset="BTC"]')?.querySelectorAll('td')[3]?.textContent?.trim() ?? null,
        last: text('[data-label="last-trade"]'),
        saleFees: text('[data-figure="sale-fees"]'),
      };
    });
}

/** The hand count, from what step 1 recorded and the candles now. */
async function handCount() {
  const s = state();
  const saleResult = toUnits(s.proceeds) - toUnits(s.cost);
  const depositCost = times(toUnits('0.001'), toUnits(PRICE));
  // The withdrawal's value is one of the candidate prices around its moment; each gives one realised figure.
  const withdrawals = await valuesAt(toUnits('0.001'), s.left);
  return {
    saleResult,
    depositCost,
    openCost: times(toUnits('0.002'), toUnits(PRICE)),
    withdrawals,
    realised: withdrawals.map((w) => saleResult + (w - depositCost)),
  };
}

test(`${J} #1 switches between all time, realised, unrealised, last transaction and 24 hours: each matches a hand count`, async ({
  page,
}) => {
  test.setTimeout(600_000);
  // The starting state, through the product. A buy of 0.01 BTC and the sale of what arrived: the bought lot is used up.
  const who = await fundedTrader(page, 'pf5', '1000');
  run.reset({ who });
  await signIn(page, who);
  const buy = await trade(page, who, 'buy', '0.01');
  // The buy's fee is what did not arrive, in BTC; it gives the taker rate in basis points, which the sale pays too.
  const buyFee = toUnits('0.01') - buy.btc;
  expect((buyFee * 10_000n) % toUnits('0.01')).toBe(0n);
  const bps = (buyFee * 10_000n) / toUnits('0.01');
  // All that arrived is sold, so no bought coin is left for the withdrawal to draw on (the desk's amount step is 0.00001).
  expect(buy.btc % toUnits('0.00001')).toBe(0n);
  await page.waitForTimeout(2_000);
  const saleFrom = Date.now();
  const sale = await trade(page, who, 'sell', fromUnits(buy.btc));
  expect(sale.btc).toBe(-buy.btc);
  run.write({
    cost: fromUnits(-buy.usdt),
    proceeds: fromUnits(sale.usdt),
    buyFee: fromUnits(buyFee),
    bps: String(bps),
    sold: [saleFrom, Date.now()],
  });

  // An outside deposit of TEST 0.003 BTC through the real ledger, and the price the person paid for it.
  expect(fund(who.email, 'BTC', '0.003').tx).toBeTruthy();
  await pnl(page, '?asset=BTC');
  const missing = page.getByRole('region', { name: 'Missing cost' });
  await missing.getByRole('button', { name: 'Enter a cost' }).click();
  const form = missing.getByRole('form', { name: 'Enter a cost for this lot' });
  await form.getByLabel('Price you paid per BTC, in USD').fill(PRICE);
  await form.getByLabel('Where this price comes from').fill('TEST receipt from an outside purchase');
  await form.getByRole('button', { name: 'Save price' }).click();
  await expect(page.getByTestId('basis-notice')).toHaveText('Price saved. The figures use it, marked customer-entered.');

  // A withdrawal of 0.001 BTC: a cash-out to a linked TEST bank account, confirmed with a fresh check.
  const { totp } = await totpLib();
  const { secret, step } = await addAuthenticator(page, totp);
  run.write({ secret, step });
  await page.goto('/bank/ramps/accounts');
  const link = page.getByRole('form', { name: 'Link a bank account' });
  await link.getByLabel('Name for this account').fill('TEST salary account');
  await link.getByLabel('Account holder').fill('TEST Holder');
  await link.getByLabel('IBAN', { exact: true }).fill(IBAN);
  await link.getByRole('button', { name: 'Link account' }).click();
  await confirmItsMe(page);
  await expect(link).toContainText('Linked TEST salary account.');
  const account = (await (await bank()).query('linkedAccounts.list', undefined)).accounts[0];
  expect(await partner('verify', { accountId: account.accountId })).toMatchObject({ state: 'verified' });
  expect(tool('local-test-stack.mjs', 'age-linked-accounts', who.email, '25')).toContain('1 linked account(s)');
  await page.goto('/bank/ramps/cash-out');
  await page.getByLabel('Currency to cash out').selectOption('BTC');
  await page.getByLabel('Amount').fill('0.001');
  await page.getByLabel('Bank account to pay into').selectOption({ label: 'TEST salary account (GB82 •••• 5432)' });
  await page.getByRole('button', { name: 'See what you get' }).click();
  await expect(page.getByTestId('cash-out-blocker')).toHaveCount(0);
  const leftFrom = Date.now();
  await page.getByRole('button', { name: 'Cash out', exact: true }).click();
  await confirmItsMe(page);
  await expect(page.getByTestId('cash-out-sent')).toContainText('Your cash-out is on its way');
  const [taken] = await (await bank()).query('cashOut.requests', { limit: 10 });
  expect(taken).toMatchObject({ amount: '0.001', assetId: 'BTC', status: 'processing' });
  expect(await partner('paid', { cashOutId: taken.requestId })).toMatchObject({ status: 'completed' });
  // From the tap to the partner's paid call: the coins left the balance somewhere in it.
  const left = [leftFrom, Date.now()];
  run.write({ left });
  // The withdrawal is valued at the close of the minute it left in, worked out from the fills on every read. While that
  // minute is open, any trade on this shared market moves the close between the hand count and the screen (main run
  // 42943158075: the screen's $65.11 was a close the hand count, read moments before, had seen as $65.15). So both read
  // it once the minute has ended.
  await closedMinute(page, left[1]);

  // The book, read by hand: the sale is what arrived less what the buy cost; the withdrawal moved out 0.001 of the
  // deposit (FIFO: the bought lot was used up) at its value when it left, less the price entered for it.
  const hand = await handCount();
  await pnl(page, '?asset=BTC');
  const sales = page.getByRole('region', { name: 'Sales' }).locator('tr[data-sale]');
  await expect(sales).toHaveCount(2);
  const out = sales.filter({ has: page.locator('th[data-kind="moved_out"]') });
  await expect(out.locator('th')).toContainText('Moved out');
  expect(hand.withdrawals.map((w) => usd(w))).toContain((await out.locator('td').nth(1).innerText()).trim());
  await expect(out.locator('td').nth(2)).toHaveText(usd(hand.depositCost));
  const sold = sales.filter({ has: page.locator('th[data-kind="sale"]') });
  await expect(sold.locator('td').nth(1)).toHaveText(usd(toUnits(state().proceeds)));
  await expect(sold.locator('[data-col="result"]')).toHaveText(usd(hand.saleResult, true));

  // Realised: the sale and the withdrawal, by hand.
  const realised = await snapshot(page, 'Realised');
  expect(realised.viewName).toBe('realised');
  expect(hand.realised.map((r) => usd(r, true))).toContain(realised.view);
  expect(realised.view).toBe(realised.realised);
  await expect(page).toHaveURL(/view=realised/);

  // Unrealised, by hand: the 0.002 BTC still open from the deposit at what it would sell for now (read on each side of the
  // screen read, as it can move), less 0.002 at the price entered. Money's worth is the same figure.
  const lastBefore = await sellPrice();
  const unrealised = await snapshot(page, 'Unrealised');
  const lasts = [lastBefore, await sellPrice()];
  const openAt = (last) => times(toUnits('0.002'), toUnits(last)) - hand.openCost;
  expect(
    lasts.some((last) => near(dollars(unrealised.view), openAt(last))),
    `${unrealised.view} at ${lasts}`,
  ).toBe(true);
  expect(near(dollars(unrealised.view), dollars(unrealised.worth) - hand.openCost)).toBe(true);
  expect(unrealised.view).toBe(unrealised.unrealised);

  // All time is realised plus unrealised, on the same price, and each part is the hand count's. The page may still hold
  // the price it drew Unrealised from, so the prices read around that view count too.
  const allBefore = await sellPrice();
  const all = await snapshot(page, 'All time');
  const allLasts = [...lasts, allBefore, await sellPrice()];
  expect(near(dollars(all.view), dollars(all.realised) + dollars(all.unrealised))).toBe(true);
  expect(hand.realised.map((r) => usd(r, true))).toContain(all.realised);
  expect(
    allLasts.some((last) => near(dollars(all.unrealised), openAt(last))),
    `${all.unrealised} at ${allLasts}`,
  ).toBe(true);
  await expect(page).not.toHaveURL(/view=/);

  // Last transaction: the newest trade is the sale (the deposit and the withdrawal are not trades), and its result.
  const last = await snapshot(page, 'Last trade');
  expect(last.view).toBe(usd(hand.saleResult, true));
  expect(last.last).toMatch(/^Sale of BTC on /);

  // 24 hours: everything open arrived inside the 24 hours, so it counts from its cost: the same as unrealised now.
  const dayBefore = await sellPrice();
  const day = await snapshot(page, '24 hours');
  const dayLasts = [dayBefore, await sellPrice()];
  expect(
    dayLasts.some((last) => near(dollars(day.view), openAt(last))),
    `${day.view} at ${dayLasts}`,
  ).toBe(true);
  expect(day.view).toBe(day.unrealised);
  await expect(page.getByRole('region', { name: 'Your result' })).toContainText(
    'A coin bought inside the 24 hours counts from what it cost',
  );

  // A copied link opens on the same view.
  await page.goto('/money/pnl?view=last');
  await expect(page.locator('[data-figure="view"]')).toHaveText(usd(hand.saleResult, true));
});

test(`${J} #2 turns "include transfers" off: the deposit and the withdrawal stop counting as gain or loss`, async ({ page }) => {
  test.setTimeout(240_000);
  const hand = await handCount();
  await signInWithCode(page);
  await pnl(page, '?asset=BTC');
  const transfers = page.getByRole('region', { name: 'Deposits and withdrawals' });
  const toggle = transfers.getByRole('switch', { name: 'Count deposits and withdrawals' });
  // On is where step 1 left it; an earlier attempt of this step may have stopped with it off, so it goes back on first.
  await expect(toggle).toBeEnabled();
  if ((await toggle.getAttribute('aria-checked')) !== 'true') {
    await toggle.click();
    await expect(toggle).toBeChecked();
  }
  await toggle.click();
  await expect(transfers.getByRole('status')).toHaveText('Saved. The figures above use it.');
  await expect(toggle).not.toBeChecked();
  await expect(transfers).toContainText('Off: coins you deposit and coins you withdraw are left out of every result here.');

  // Only the trade counts now: realised is the sale alone, nothing open is counted, and all time is the sale.
  await expect(page.locator('[data-figure="realised"]')).toHaveText(usd(hand.saleResult, true));
  expect((await snapshot(page, 'Realised')).view).toBe(usd(hand.saleResult, true));
  expect((await snapshot(page, 'Unrealised')).view).toBe('Nothing open to measure');
  expect((await snapshot(page, 'All time')).view).toBe(usd(hand.saleResult, true));
  expect((await snapshot(page, '24 hours')).view).toBe('Nothing open to measure');

  // They stay listed, marked: the deposit's lot and the withdrawal are not counted.
  const lots = page.getByRole('region', { name: 'Lots' });
  await expect(lots.locator('tbody tr[data-source="deposit"] [data-col="source"]')).toHaveText('Deposit Not counted');
  await expect(lots.locator('tbody tr[data-source="trade"] [data-col="source"]')).toHaveText('Bought');
  const out = page
    .getByRole('region', { name: 'Sales' })
    .locator('tr[data-sale]')
    .filter({ has: page.locator('th[data-kind="moved_out"]') });
  await expect(out.locator('th [data-label="not-counted"]')).toHaveText('Not counted');
  // The deposited coins still held are listed, named as not counted, with no unrealised figure.
  const held = page.locator('tr[data-asset="BTC"]');
  await expect(held.locator('[data-col="unrealised"]')).toHaveText('Not counted');
  await expect(held.locator('th [data-label="not-counted"]')).toHaveText('+ 0.002 BTC that arrived by deposit or transfer, not counted');

  // The choice is saved: a reload keeps it.
  await page.reload();
  await expect(page.getByRole('switch', { name: 'Count deposits and withdrawals' })).not.toBeChecked();
  await expect(page.locator('[data-figure="realised"]')).toHaveText(usd(hand.saleResult, true));

  // On again, the deposit and the withdrawal count again.
  await page.getByRole('switch', { name: 'Count deposits and withdrawals' }).click();
  await expect(page.getByRole('switch', { name: 'Count deposits and withdrawals' })).toBeChecked();
  // The hand count is read again on every try: a minute's candle can still change after the start of this step (a fill
  // stored late into it), and the screen prices the withdrawal from the candle as it is now.
  await expect
    .poll(async () => {
      const shown = await page.locator('[data-figure="realised"]').innerText();
      return (await handCount()).realised.map((r) => usd(r, true)).includes(shown);
    })
    .toBe(true);
  await expect(out.locator('th [data-label="not-counted"]')).toHaveCount(0);
});

/** A decimal shown on screen, with any grouping commas, back to units. */
const shownUnits = (text) => toUnits(text.replaceAll(',', ''));

/** The sale's fee and the buy's fee in dollars, by hand from the balances (see #3). */
function feesByHand() {
  const s = state();
  const bps = BigInt(s.bps);
  const saleFee = (toUnits(s.proceeds) * bps) / (10_000n - bps);
  const buyFeeUsd = (toUnits(s.buyFee) * toUnits(s.cost)) / toUnits('0.01');
  return { bps, saleFee, buyFeeUsd };
}

test(`${J} #3 reads a sale's fee: inside the realised result, and on its own line`, async ({ page }) => {
  test.setTimeout(180_000);
  const s = state();
  const hand = await handCount();
  // By hand: the sale received its gross less the fee, and the fee is the rate on the gross, so fee = net * bps / (10000 - bps).
  // The buy's fee in dollars: its share of what was paid (fee / what the buy grossed in BTC, 0.01).
  const { bps, saleFee, buyFeeUsd } = feesByHand();
  await signInWithCode(page);
  await pnl(page, '?asset=BTC');
  const sales = page.getByRole('region', { name: 'Sales' });
  await expect(sales.getByRole('columnheader', { name: 'Fee' })).toBeVisible();
  const sold = sales.locator('tr[data-sale]').filter({ has: page.locator('th[data-kind="sale"]') });
  // The fee the fill took, in the coin it was taken in (to 8 places on screen) and in dollars.
  const feeText = (await sold.locator('[data-col="fee"] [data-fee="known"]').innerText()).replace(/\s+/g, ' ').trim();
  const [, feeAmount, feeUsd] = /^([\d.,]+) USDT (\$[\d.,]+)$/.exec(feeText) ?? [];
  expect(feeAmount, `fee cell "${feeText}"`).toBeTruthy();
  expect(near(shownUnits(feeAmount), saleFee, toUnits('0.000000006'))).toBe(true);
  expect(near(dollars(feeUsd), saleFee, toUnits('0.0001'))).toBe(true);
  if (bps > 0n) expect(saleFee).toBeGreaterThan(0n);
  // Inside the result: what was received is what reached the balance after the fee, and the result is that less the cost.
  await expect(sold.locator('td').nth(1)).toHaveText(usd(toUnits(s.proceeds)));
  await expect(sold.locator('td').nth(2)).toHaveText(usd(toUnits(s.cost)));
  await expect(sold.locator('[data-col="result"]')).toHaveText(usd(hand.saleResult, true));
  // A withdrawal is not a fill: no trading fee.
  const out = sales.locator('tr[data-sale]').filter({ has: page.locator('th[data-kind="moved_out"]') });
  await expect(out.locator('[data-col="fee"]')).toHaveText('None');

  // On its own line: the sales' fees inside realised, and every trading fee paid, each said to be inside already.
  const realised = await snapshot(page, 'Realised');
  expect(realised.saleFees).toMatch(/^Fees on your sales, already taken out of this result: \$[\d.,]+$/);
  expect(near(dollars(realised.saleFees), saleFee, toUnits('0.0001'))).toBe(true);
  const fees = page.locator('[data-figure="fees"]');
  await expect(fees).toContainText(
    'Already inside the results: a buy’s fee is part of its cost, and a sale’s fee comes off what it received.',
  );
  await expect.poll(async () => near(dollars(await fees.innerText()), saleFee + buyFeeUsd)).toBe(true);
  await expect(page.locator('[data-figure="realised"]')).toHaveText(realised.view);
});

/** The over-time card for a range, once its line is drawn. */
async function overTime(page, query) {
  await page.goto(`/money/pnl${query}`);
  const card = page.getByRole('region', { name: 'Profit and loss over time' });
  await expect(card).toBeVisible();
  await expect(card.locator('svg[data-chart="pnl-cumulative"]')).toBeVisible({ timeout: 30_000 });
  return card;
}

/** Every point behind the line, the period and the breakdown rows, read in one go so a re-read cannot land between them. */
function readOverTime(page) {
  return page
    .locator('main')
    .first()
    .evaluate((main) => ({
      interval: main.querySelector('[data-interval]')?.getAttribute('data-interval') ?? null,
      points: [...main.querySelectorAll('tr[data-point]')].map((row) => ({
        at: row.getAttribute('data-point'),
        usd: row.getAttribute('data-usd'),
        realized: row.getAttribute('data-realized'),
      })),
      missing: Number(main.querySelector('[data-label="pnl-missing"]')?.getAttribute('data-count') ?? '0'),
      period: main.querySelector('[data-figure="period"]')?.getAttribute('data-usd') ?? null,
      by: main.querySelector('[data-breakdown]')?.getAttribute('data-breakdown') ?? null,
      rows: [...main.querySelectorAll('[data-breakdown] tbody tr')].map((row) => ({
        key: row.getAttribute('data-key'),
        usd: row.getAttribute('data-usd'),
        label: row.querySelector('th')?.textContent?.trim() ?? '',
      })),
      fees: main.querySelector('[data-figure="period-fees"]')?.textContent?.trim() ?? null,
    }));
}

const sumUnits = (rows) => rows.reduce((sum, row) => sum + toUnits(row.usd), 0n);

test(`${J} #4 draws the cumulative result over a range: from zero before the first trade to the realised result now`, async ({ page }) => {
  test.setTimeout(240_000);
  const hand = await handCount();
  await signInWithCode(page);
  let card = await overTime(page, '');
  await expect(card.getByRole('button', { name: '1M', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await card.getByRole('group', { name: 'Range' }).getByRole('button', { name: '1D', exact: true }).click();
  await expect(page).toHaveURL(/range=1D/);
  card = await overTime(page, '?range=1D');
  await expect(card.getByRole('button', { name: '1D', exact: true })).toHaveAttribute('aria-pressed', 'true');

  const day = await readOverTime(page);
  // A day at one point every 5 minutes, each on a candle edge between the two ends.
  expect(day.interval).toBe('5m');
  expect(day.points.length).toBeGreaterThan(280);
  const times = day.points.map((p) => Date.parse(p.at));
  for (let i = 1; i < times.length; i += 1) expect(times[i]).toBeGreaterThan(times[i - 1]);
  for (const at of times.slice(1, -1)) expect(at % 300_000).toBe(0);
  // The account was opened in step 1, inside this day: nothing was held at the start, so the line starts at zero.
  expect(toUnits(day.points[0].usd)).toBe(0n);
  // Now: the realised part is the sale and the withdrawal, by hand.
  const last = day.points.at(-1);
  expect(last.usd).not.toBe('missing');
  expect(hand.realised.some((r) => near(toUnits(last.realized), r, toUnits('0.0001')))).toBe(true);
  // Every point between the ends, by hand: nothing realised before the sale, the sale's result until the withdrawal left,
  // and the whole realised result after it (points inside the two moments' own windows can go either way).
  const { sold, left } = state();
  let checked = 0;
  for (const point of day.points) {
    const at = Date.parse(point.at);
    if (point.realized === null || point.realized === 'missing') continue;
    const realised = toUnits(point.realized);
    if (at < sold[0]) expect(realised, `${point.at} before the sale`).toBe(0n);
    else if (at > sold[1] && at < left[0])
      expect(near(realised, hand.saleResult, toUnits('0.0001')), `${point.at} after the sale`).toBe(true);
    else if (at > left[1])
      expect(
        hand.realised.some((r) => near(realised, r, toUnits('0.0001'))),
        `${point.at} after the withdrawal`,
      ).toBe(true);
    else continue;
    checked += 1;
  }
  expect(checked).toBeGreaterThan(280);
  // A point with no figure is a gap named under the line, never a zero.
  expect(day.missing).toBe(day.points.filter((p) => p.usd === 'missing').length);

  // A range of whole days, picked by date: today, from the customer's own midnight.
  const today = await page.evaluate(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    const pad = (n) => String(n).padStart(2, '0');
    return { day: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, midnight: d.toISOString() };
  });
  const dates = card.getByRole('form', { name: 'Pick your own dates' });
  await dates.getByLabel('From').fill(today.day);
  await dates.getByLabel('To').fill(today.day);
  await dates.getByRole('button', { name: 'Show these dates' }).click();
  await expect(page).toHaveURL(new RegExp(`from=${today.day}&to=${today.day}`));
  card = page.getByRole('region', { name: 'Profit and loss over time' });
  await expect(card.locator('svg[data-chart="pnl-cumulative"]')).toBeVisible({ timeout: 30_000 });
  await expect(card.getByRole('button', { name: '1D', exact: true })).toHaveAttribute('aria-pressed', 'false');
  const custom = await readOverTime(page);
  expect(custom.points[0].at).toBe(today.midnight);
  expect(hand.realised.some((r) => near(toUnits(custom.points.at(-1).realized), r, toUnits('0.0001')))).toBe(true);

  // The link keeps the range, and a link that makes no sense is refused in words.
  await page.reload();
  await expect(page.getByRole('form', { name: 'Pick your own dates' }).getByLabel('From')).toHaveValue(today.day);
  await page.goto('/money/pnl?from=2026-10-20&to=2026-10-01');
  await expect(page.getByRole('region', { name: 'Profit and loss over time' })).toContainText('This range can’t be read.');
});

test(`${J} #5 splits the change by coin, market and day: every split adds up to it, and matches the hand count`, async ({ page }) => {
  test.setTimeout(240_000);
  const hand = await handCount();
  const { saleFee, buyFeeUsd } = feesByHand();
  await signInWithCode(page);
  await overTime(page, '?range=1D');
  const breakdown = page.getByRole('region', { name: 'Where it came from' });
  await expect(breakdown).toBeVisible();

  // By coin: BTC is the only position (dollar coins are not one), and it is the whole change.
  const byCoin = await readOverTime(page);
  expect(byCoin.by).toBe('asset');
  expect(toUnits(byCoin.period)).toBe(toUnits(byCoin.points.at(-1).usd) - toUnits(byCoin.points[0].usd));
  expect(byCoin.rows.map((r) => r.key)).toEqual(['BTC']);
  expect(sumUnits(byCoin.rows)).toBe(toUnits(byCoin.period));

  // By market: the sale on BTC/USDT, the withdrawal (moved out at its value, less the price entered), and the price
  // move on the coins still held; together the change.
  await breakdown.getByRole('group', { name: 'Split the change' }).getByRole('button', { name: 'By market' }).click();
  await expect(page).toHaveURL(/by=market/);
  await expect(breakdown.locator('[data-breakdown="market"]')).toBeVisible();
  const byMarket = await readOverTime(page);
  const row = (key) => byMarket.rows.find((r) => r.key === key);
  expect(near(toUnits(row('BTC/USDT').usd), hand.saleResult, toUnits('0.0001'))).toBe(true);
  expect(hand.withdrawals.some((w) => near(toUnits(row('moved:BTC').usd), w - hand.depositCost, toUnits('0.0001')))).toBe(true);
  expect(row('moved:BTC').label).toBe('BTC moved out');
  expect(row('held').label).toBe('Price move on coins still held');
  expect(sumUnits(byMarket.rows)).toBe(toUnits(byMarket.period));
  // The fees of both trades are inside the change, and said to be.
  expect(byMarket.fees).toMatch(/^Trading fees already inside this change: \$[\d.,]+$/);
  expect(near(dollars(byMarket.fees), saleFee + buyFeeUsd)).toBe(true);

  // By day, at the customer's midnights: the days add up to the change too.
  await breakdown.getByRole('button', { name: 'By day' }).click();
  await expect(breakdown.locator('[data-breakdown="day"]')).toBeVisible();
  const byDay = await readOverTime(page);
  expect(byDay.rows.length).toBeGreaterThan(0);
  for (const r of byDay.rows) expect(r.key).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(sumUnits(byDay.rows)).toBe(toUnits(byDay.period));
  await expect(breakdown).toContainText('Days start at midnight in your time zone');

  // The breakdown follows the saved transfers setting: off, only the sale counts and nothing open moves.
  const toggle = page.getByRole('switch', { name: 'Count deposits and withdrawals' });
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await breakdown.getByRole('button', { name: 'By market' }).click();
  await expect.poll(async () => (await readOverTime(page)).rows.map((r) => r.key).join(','), { timeout: 30_000 }).toBe('BTC/USDT,held');
  const off = await readOverTime(page);
  expect(toUnits(off.rows.find((r) => r.key === 'held').usd)).toBe(0n);
  expect(near(toUnits(off.period), hand.saleResult, toUnits('0.0001'))).toBe(true);
  expect(sumUnits(off.rows)).toBe(toUnits(off.period));
  await toggle.click();
  await expect(toggle).toBeChecked();
  await expect.poll(async () => (await readOverTime(page)).rows.some((r) => r.key === 'moved:BTC'), { timeout: 30_000 }).toBe(true);
});

/** The value line's points and the bridge's lines, read in one go. */
function readValue(page) {
  return page
    .locator('main')
    .first()
    .evaluate((main) => ({
      interval: main.querySelector('[data-value-interval]')?.getAttribute('data-value-interval') ?? null,
      points: [...main.querySelectorAll('tr[data-value-point]')].map((row) => ({
        at: row.getAttribute('data-value-point'),
        usd: row.getAttribute('data-usd'),
      })),
      missing: Number(main.querySelector('[data-label="value-missing"]')?.getAttribute('data-count') ?? '0'),
      missingCoins: [...main.querySelectorAll('[data-label="value-missing"] li')].map((li) => li.getAttribute('data-asset')),
      legs: Object.fromEntries(
        [...main.querySelectorAll('[data-bridge="value"] tr[data-leg]')].map((row) => [
          row.getAttribute('data-leg'),
          row.getAttribute('data-usd'),
        ]),
      ),
      shown: Object.fromEntries(
        [...main.querySelectorAll('[data-bridge="value"] tr[data-leg]')].map((row) => [
          row.getAttribute('data-leg'),
          row.querySelector('td')?.textContent?.trim() ?? '',
        ]),
      ),
      bridgeMissing: main.querySelector('[data-label="bridge-missing"]')?.textContent?.trim() ?? null,
    }));
}

/** The lowest and highest BTC/USDT 5-minute close since `from`, from the public candles: the band any price the bridge
 * used for BTC in this range must lie in. */
async function btcBand(from) {
  const since = Math.floor(Date.parse(from) / 300_000) * 300_000 - 300_000;
  const res = await fetch(`${EDGE}/api/v1/ohlcv/${encodeURIComponent('BTC/USDT')}?timeframe=5m&since=${since}&limit=720`, {
    headers: { origin: ORIGIN },
  });
  expect(res.status).toBe(200);
  const closes = (await res.json()).map((c) => toUnits(c[4]));
  expect(closes.length).toBeGreaterThan(0);
  return { lo: closes.reduce((a, b) => (b < a ? b : a)), hi: closes.reduce((a, b) => (b > a ? b : a)) };
}

/** `usd` is `qty` BTC at some price inside the band (to the cent each side). */
const inBand = (usdUnits, qty, band) => usdUnits >= times(qty, band.lo) - CENT && usdUnits <= times(qty, band.hi) + CENT;

/** The closes of the newest two BTC/USDT 5-minute candles, from the public candles: now's price is the newest one's, or
 * the one before it if a candle opened between this read and the line's. */
async function liveCloses() {
  const res = await fetch(`${EDGE}/api/v1/ohlcv/${encodeURIComponent('BTC/USDT')}?timeframe=5m&since=${Date.now() - 900_000}&limit=10`, {
    headers: { origin: ORIGIN },
    signal: AbortSignal.timeout(15_000),
  });
  expect(res.status).toBe(200);
  const candles = await res.json();
  expect(candles.length).toBeGreaterThan(0);
  return candles.slice(-2).map((c) => toUnits(c[4]));
}

/**
 * The page's answers for its value line while `act` runs, each with the newest two BTC/USDT 5-minute closes read as its
 * request left and as its answer came back (and, for the first, when `act` began). The service values the live end at
 * the newest candle's close when it answers, between those reads. (Run 1128 read the closes only after the chart had
 * drawn, and a trade in between failed #7.) A request the page dropped, such as the old range's when the range changes,
 * has no answer; a failed read is kept with its answer and thrown only if the screen draws that answer.
 */
async function valueAnswers(page, act) {
  const atStart = await liveCloses();
  const answers = [];
  const listen = (request) => {
    if (!request.url().includes('/trpc/portfolio.valueOverTime')) return;
    const opening = answers.length === 0 ? atStart : [];
    const sent = liveCloses();
    answers.push(
      (async () => {
        try {
          const asked = await sent;
          const response = await request.response();
          if (!response) return { data: null, closes: [] };
          const [back, body] = await Promise.all([liveCloses(), response.json().catch(() => null)]);
          return { data: body?.result?.data ?? null, closes: [...new Set([...opening, ...asked, ...back])] };
        } catch (error) {
          return { data: null, closes: [], error };
        }
      })(),
    );
  };
  page.on('request', listen);
  let result;
  try {
    result = await act();
  } finally {
    page.off('request', listen);
  }
  const read = await Promise.all(answers);
  const failed = read.find((a) => a.error);
  return { result, answers: read.filter((a) => !a.error), failed: failed?.error };
}

/**
 * The service's moments up to the screen's last grid moment (the live end aside on both). The two are read seconds apart:
 * a 5-minute edge passing between them may add one newer moment to the service's line, never more, and nothing earlier.
 */
function sharedMoments(told, shown) {
  const last = Date.parse(shown.points.at(-2).at);
  const grid = told.points.slice(0, -1);
  const shared = grid.filter((q) => Date.parse(q.at) <= last);
  expect(grid.length - shared.length).toBeLessThanOrEqual(1);
  return shared;
}

/** What the value chart draws: how many vertices its runs have, and the x of the rightmost one (the plot is 1000 wide). */
async function drawn(card) {
  return card.locator('svg[data-chart="value-over-time"]').evaluate((svg) => {
    const xs = [...svg.querySelectorAll('[data-run]')].flatMap((run) =>
      run.tagName === 'polyline'
        ? run
            .getAttribute('points')
            .trim()
            .split(/\s+/)
            .map((pair) => Number(pair.split(',')[0]))
        : [Number(run.getAttribute('x1'))],
    );
    return { vertices: xs.length, lastX: Math.max(...xs) };
  });
}

async function valueCards(page, query) {
  await page.goto(`/money/pnl${query}`);
  const card = page.getByRole('region', { name: 'What your money was worth' });
  await expect(card).toBeVisible();
  await expect(card.locator('svg[data-chart="value-over-time"]')).toBeVisible({ timeout: 30_000 });
  await expect(card.locator('[data-value-interval]')).toHaveCount(1);
  return card;
}

test(`${J} #6 bridges the change in value: start, deposits, withdrawals, fees, market move and end add up exactly`, async ({ page }) => {
  test.setTimeout(240_000);
  const { saleFee, buyFeeUsd } = feesByHand();
  await signInWithCode(page);
  await valueCards(page, '?range=1D');
  const bridge = page.getByRole('region', { name: 'Change in value' });
  await expect(bridge).toBeVisible();
  await expect(bridge.locator('tr[data-leg]')).toHaveCount(7);

  const v = await readValue(page);
  const leg = (name) => {
    expect(v.legs[name], `bridge line ${name}`).toMatch(/^-?\d+(\.\d+)?$/);
    return toUnits(v.legs[name]);
  };
  // Exactly: start + deposits − withdrawals − fees + other money + market move = end.
  expect(leg('opening') + leg('deposits') - leg('withdrawals') - leg('fees') + leg('otherFlows') + leg('marketMove')).toBe(leg('closing'));
  // The ends are the line's own ends: nothing was held at the start of the day (the account was opened in step 1).
  expect(leg('opening')).toBe(0n);
  expect(toUnits(v.points[0].usd)).toBe(leg('opening'));
  expect(toUnits(v.points.at(-1).usd)).toBe(leg('closing'));

  // By hand, inside the day's BTC prices: deposits are the TEST 1000 USDT and the 0.003 BTC; the withdrawal is 0.001 BTC.
  const band = await btcBand(v.points[0].at);
  expect(inBand(leg('deposits') - toUnits('1000'), toUnits('0.003'), band)).toBe(true);
  expect(inBand(leg('withdrawals'), toUnits('0.001'), band)).toBe(true);
  // The fees are both trades' fees, valued then (the buy's was taken in BTC).
  expect(near(leg('fees'), saleFee + buyFeeUsd, toUnits('0.05'))).toBe(true);
  // Nothing else came in or went out.
  expect(leg('otherFlows')).toBe(0n);
  // The end is what is held now: the USDT, and the BTC at a price inside the band.
  const balances = await (await bank()).balances();
  expect(inBand(leg('closing') - total(balances, 'USDT'), total(balances, 'BTC'), band)).toBe(true);

  // On screen, a withdrawal and a fee read as what they take away; the market move carries its sign.
  expect(v.shown.withdrawals).toBe(usd(-leg('withdrawals'), true));
  expect(v.shown.fees).toBe(usd(-leg('fees'), true));
  expect(v.shown.marketMove).toBe(usd(leg('marketMove'), true));
  expect(v.shown.closing).toBe(usd(leg('closing')));
  await expect(bridge).toContainText('Moves between your own accounts cancel out.');
});

test(`${J} #7 draws what the money was worth over time: a moment with no price is missing, never zero`, async ({ page }) => {
  test.setTimeout(900_000);
  const { who, left } = state();
  expect(left, '#1 recorded when the withdrawal left').toHaveLength(2);
  // The withdrawal in #1 is the last movement before XAU. From the first 5-minute edge after its bucket, every moment holds
  // what is held now; wait until one such moment is past, so the line has one to check by hand (at most five minutes).
  const settled = Math.floor(left[1] / 300_000) * 300_000 + 300_000;
  if (Date.now() < settled + 5_000) await page.waitForTimeout(settled + 5_000 - Date.now());
  await signInWithCode(page);
  // One sign-in to the service for this half, before any read, so no code wait falls between the screen's line and the service's.
  const svc = await bank();
  // The day is picked with the range control, as a person picks it, not typed into the link.
  await valueCards(page, '');
  const range = page.getByRole('group', { name: 'Range' }).first();
  const card = page.getByRole('region', { name: 'What your money was worth' });
  // Now's BTC price, read around each of the page's requests for the day's line: the live end is valued at the newest
  // 5-minute candle's close when the service answered.
  const {
    result: before,
    answers,
    failed,
  } = await valueAnswers(page, async () => {
    await range.getByRole('button', { name: '1D', exact: true }).click();
    await expect(page).toHaveURL(/range=1D/);
    await expect(range.getByRole('button', { name: '1D', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(card.locator('svg[data-chart="value-over-time"]')).toBeVisible({ timeout: 30_000 });
    await expect(card.locator('[data-value-interval]')).toHaveCount(1);
    return readValue(page);
  });
  const told = await svc.query('portfolio.valueOverTime', { from: before.points[0].at });
  // A day at one point every 5 minutes, ordered, on candle edges, every one known: BTC and USDT both have prices.
  expect(before.interval).toBe('5m');
  expect(before.points.length).toBeGreaterThan(280);
  const times = before.points.map((p) => Date.parse(p.at));
  for (let i = 1; i < times.length; i += 1) expect(times[i]).toBeGreaterThan(times[i - 1]);
  for (const at of times.slice(1, -1)) expect(at % 300_000).toBe(0);
  expect(before.points.every((p) => p.usd !== 'missing')).toBe(true);
  expect(before.missing).toBe(0);
  // Each moment is never below zero and the line ends at what is held now.
  for (const p of before.points) expect(toUnits(p.usd) >= 0n).toBe(true);
  // By hand: the ledger's USDT plus its BTC at now's price, exactly, nothing else held yet.
  const held = await svc.balances();
  expect(Object.entries(held).filter(([asset, b]) => !['USDT', 'BTC'].includes(asset) && toUnits(b.total) !== 0n)).toEqual([]);
  const end = toUnits(before.points.at(-1).usd);
  // The screen draws one of the page's answers for this day, and that answer's live end is the holdings at a close read
  // around it.
  const liveEnd = (a) => a.data?.points?.at(-1)?.valueUsd;
  const shown = answers.filter(
    (a) => a.data?.points?.[0]?.at === before.points[0].at && typeof liveEnd(a) === 'string' && toUnits(liveEnd(a)) === end,
  );
  if (shown.length === 0 && failed) throw failed;
  expect(shown.length, `the screen's live end ${before.points.at(-1).usd} is one of the page's answers`).toBeGreaterThan(0);
  const worth = [...new Set(shown.flatMap((a) => a.closes))].map((close) => total(held, 'USDT') + (total(held, 'BTC') * close) / ONE);
  expect(worth.includes(end), `last point ${before.points.at(-1).usd} vs by hand ${worth.map(fromUnits).join(' or ')}`).toBe(true);
  // The account was opened in #1, inside this day: the line starts at zero.
  expect(toUnits(before.points[0].usd)).toBe(0n);
  // Every moment after the last movement, up to the live end, is the same holdings at the close of the last 5-minute candle
  // that had ended by then, exactly.
  const res = await fetch(`${EDGE}/api/v1/ohlcv/${encodeURIComponent('BTC/USDT')}?timeframe=5m&since=${settled - 600_000}&limit=300`, {
    headers: { origin: ORIGIN },
  });
  expect(res.status).toBe(200);
  const candles = await res.json();
  const quiet = before.points.slice(0, -1).filter((p) => Date.parse(p.at) >= settled);
  expect(quiet.length).toBeGreaterThan(0);
  for (const p of quiet) {
    const ended = candles.filter((c) => c[0] <= Date.parse(p.at) - 300_000).at(-1);
    expect(ended, `a candle ended by ${p.at}`).toBeTruthy();
    const byHand = total(held, 'USDT') + (total(held, 'BTC') * toUnits(ended[4])) / ONE;
    expect(toUnits(p.usd), `the moment ${p.at}`).toBe(byHand);
  }
  // The line is the service's own answer, read back over the same range just after the screen's: the start is a real zero
  // (nothing missing), and every moment before the live end matches.
  expect(told.interval).toBe(before.interval);
  expect(told.points[0]).toMatchObject({ at: before.points[0].at, valueUsd: expect.any(String), missing: [] });
  expect(toUnits(told.points[0].valueUsd)).toBe(0n);
  // One for one: the same moments in the same order (the live end aside, which moves), each with the same value. A
  // 5-minute edge passing between the two reads adds one newer moment to the service's line, and nothing else.
  const shared = sharedMoments(told, before);
  expect(shared.map((q) => q.at)).toEqual(before.points.slice(0, -1).map((p) => p.at));
  before.points.slice(0, -1).forEach((p, i) => expect(toUnits(shared[i].valueUsd), `the moment ${p.at}`).toBe(toUnits(p.usd)));
  // The drawing has a vertex for every moment: nothing is missing, so the line is unbroken.
  expect(await drawn(card)).toEqual({ vertices: before.points.length, lastX: 1000 });

  // TEST XAU arrives, which has no market here: from then on the moment cannot be priced, so it is missing and named, never zero.
  const fundFrom = Date.now();
  expect(fund(who.email, 'XAU', '1').tx).toBeTruthy();
  const fundTo = Date.now();
  // A movement counts from the 5-minute edge after its bucket starts; the posting landed between those two clocks, so that
  // edge is one of theirs. Wait past the later one, so a moment already gone by, not only the live end, holds XAU (at
  // most five minutes).
  const edgeAfter = (t) => Math.floor(t / 300_000) * 300_000 + 300_000;
  if (Date.now() < edgeAfter(fundTo) + 5_000) await page.waitForTimeout(edgeAfter(fundTo) + 5_000 - Date.now());
  const svcAfter = await bank();
  await page.reload();
  await expect(card.locator('svg[data-chart="value-over-time"]')).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => (await readValue(page)).points.at(-1)?.usd, { timeout: 90_000 }).toBe('missing');
  const after = await readValue(page);
  const toldAfter = await svcAfter.query('portfolio.valueOverTime', { from: after.points[0].at });
  expect(after.missing).toBe(after.points.filter((p) => p.usd === 'missing').length);
  expect(after.missingCoins).toEqual(['XAU']);
  // Missing are exactly the moments from that edge on, at least one of them past, and the live end.
  const pastGaps = after.points.slice(0, -1).filter((p) => p.usd === 'missing');
  expect(pastGaps.length).toBeGreaterThan(0);
  expect([edgeAfter(fundFrom), edgeAfter(fundTo)]).toContain(Date.parse(pastGaps[0].at));
  expect(pastGaps.map((p) => p.at)).toEqual(
    after.points
      .slice(0, -1)
      .filter((p) => Date.parse(p.at) >= Date.parse(pastGaps[0].at))
      .map((p) => p.at),
  );
  // The service says the same, one for one: those moments have no value (null, never zero) and name XAU's missing price.
  const sharedAfter = sharedMoments(toldAfter, after);
  expect(sharedAfter.map((q) => q.at)).toEqual(after.points.slice(0, -1).map((p) => p.at));
  expect(sharedAfter.filter((q) => q.valueUsd === null).map((q) => q.at)).toEqual(pastGaps.map((p) => p.at));
  for (const q of toldAfter.points.filter((q) => q.valueUsd === null)) expect(q.missing).toEqual([{ assetId: 'XAU', reason: 'no_price' }]);
  // The drawing leaves them out: a vertex for each priced moment only, and the line stops before the first missing one.
  const t0 = Date.parse(after.points[0].at);
  const gapX = ((Date.parse(pastGaps[0].at) - t0) / (Date.parse(after.points.at(-1).at) - t0)) * 1000;
  const line = await drawn(card);
  expect(line.vertices).toBe(after.points.length - after.missing);
  expect(line.lastX).toBeLessThan(gapX);
  await expect(card.locator('[data-label="value-missing"]')).toContainText('no price for XAU at that time');
  // The moments before it arrived keep their figures; none of the missing ones is a zero.
  const firstMissing = after.points.findIndex((p) => p.usd === 'missing');
  expect(firstMissing).toBeGreaterThan(0);
  expect(after.points.slice(0, firstMissing).every((p) => /^\d/.test(p.usd))).toBe(true);
  expect(after.points.slice(firstMissing).every((p) => p.usd === 'missing')).toBe(true);
  // The bridge to now is not known, and says which coin.
  await expect(page.getByRole('region', { name: 'Change in value' }).locator('tr[data-leg="closing"]')).toHaveAttribute(
    'data-usd',
    'unknown',
  );
  expect(after.bridgeMissing).toBe('Not known, because there is no price at that time for: XAU.');
});
