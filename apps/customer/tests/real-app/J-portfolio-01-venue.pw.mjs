// World: book, gates, restart, stack
import { randomBytes } from 'node:crypto';
import { createWalletClient, encodeFunctionData, http, parseAbi, parseUnits } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { test, expect } from './journey.mjs';
import { ownSpotMarket } from './own-market.mjs';
import { api, journeyState, restartWithSetting, startService, stopService } from './stack.mjs';
import { confirm, reviewSheet, signUp, verify } from './desk.mjs';
import { CHAIN_ID, connectWhenAsked, fundOnTestChain, testChain, openMoneyBreakdown } from './dex.mjs';
import { testWalletKey } from './test-wallet.mjs';
import { setPartner } from './partner.mjs';
import {
  indexedTransfers,
  partnerLines,
  pricesPublished,
  signInWithWallet,
  signedOnVenue,
  testChainRead,
  walletPerson,
} from './sources.mjs';
import {
  continueInWallet,
  otherTraderKey,
  otherTraderRun,
  testDeposit,
  testVenue,
  venueAccount,
  venueBalance,
  venueForThisFile,
  venueInfo,
  venueRecord,
} from './venue.mjs';

// J-portfolio-01 #1 #2 #3 #4 #5 #6 #7 #8, in the running app (docs/roadmap/journeys.json): after I trade, I see what I hold, what is locked and what it is worth, on the launch
// model: INTAFACED holds none of this person's money. With svc-trade's user-venue door on for this file
// (venueForThisFile), /money lists what each place holding it reports: the connected wallet (read from the stack's TEST
// chain at one block), the venue account (the stack's TEST venue simulator) and the partner account (the stack's TEST
// partner bank), each figure checked here against that source's own record, never against the page. #8 stops svc-ops,
// which publishes the prices: Assets refuses in words with its reference and values nothing.
//
// TEST setup (beforeAll, not a step), the journey's start: one verified TEST person with one TEST browser wallet, funded
// on the TEST chain (`fund <address> venue`: TEST ETH for gas and 100 TEST USD) and sending TEST 10 USD from it to the
// venue's published deposit address (a chain transaction the wallet's record keeps); TEST 500 USDC in the venue account
// by the TEST venue's deposit control; one TEST buy of BTC filled there against a sell another TEST trader rests first
// (a venue fill); one TEST limit buy resting on the venue, far under the market (the open order the journey starts
// with); and the person's bank money at the TEST partner bank (`testPartner.set({ custody: 'off' })`) with TEST 50 USDT
// paid in there (a partner line). svc-ops publishes its TEST price list (`LOCAL_STACK_VALUATION_PRICES=test`: USDC and
// USDT at 1, nothing for BTC or the TEST chain's tokens), put back after the file.
//
// #4 takes, inside the step, a TEST stake of USDC on the venue (its `/test/stake` control: the TEST stand-in for a
// venue's own staking, which no venue adapter reaches yet) and opens a TEST isolated perpetual long, signed by the
// wallet's key, whose posted margin is the collateral. Every amount is exact decimal arithmetic at 18 places.
const J = 'J-portfolio-01';
const DESK = '/trade/spot/BTC-USDC';
const SYMBOL = 'BTC-USDC';
const PERP = 'BTC-PERP';
/** svc-bank's TEST partner bank's own name (`partner/test-partner.ts`). */
const PARTNER_BANK = 'TEST partner bank';
/** The TEST chain's network as the app names it (features/protocol/blockers networkLabel). */
const NETWORK = 'Base Sepolia';
const VENUE_USDC = '500';
const CHAIN_DEPOSIT = '10';
const PARTNER_USDT = '50';
const BOUGHT = { amount: '0.002', price: '60100' };
/** The open order the journey starts with: a TEST buy far under the market, so it rests. */
const RESTING = { amount: '0.001', price: '30000' };
/** Where the desk keeps the business keys of the orders it placed, per wallet (VenueKit `heldKeys`). */
const deskKeysName = (owner) => `if.venue.keys.${owner.toLowerCase()}`;
/** #3's TEST limit sell of BTC, far over the market, so it rests until #5 cancels it. */
const SELL = { amount: '0.001', price: '90000' };
const STAKE = '25';
const LONG = { amount: '0.001', price: '61000', leverageBps: 100_000 };
const run = journeyState(`${J}-venue-${process.env.JOURNEY_RUN_ID ?? 'local'}`);

test.describe.configure({ mode: 'default' });
venueForThisFile(test);
test.beforeAll(() => {
  test.setTimeout(240_000);
  restartWithSetting('ops', 'LOCAL_STACK_VALUATION_PRICES', 'test');
});
test.afterAll(() => {
  test.setTimeout(240_000);
  restartWithSetting('ops', 'LOCAL_STACK_VALUATION_PRICES', null);
});

const state = () => walletPerson(run, J);
const withWallet = (page) => signInWithWallet(page, state());

// ── exact decimals ───────────────────────────────────────────────────────────
const SCALE = 10n ** 18n;
function units(decimal) {
  const text = String(decimal).replace(/,/g, '');
  const negative = text.startsWith('-');
  const [whole, frac = ''] = text.replace('-', '').split('.');
  const v = BigInt(whole || '0') * SCALE + BigInt((frac + '0'.repeat(18)).slice(0, 18));
  return negative ? -v : v;
}
function decimal(v) {
  const negative = v < 0n;
  const a = negative ? -v : v;
  const frac = (a % SCALE).toString().padStart(18, '0').replace(/0+$/, '');
  return `${negative ? '-' : ''}${a / SCALE}${frac ? `.${frac}` : ''}`;
}
const grouped = (whole) => whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
/** A decimal as Assets prints an amount: thousands grouped, no trailing zeros. */
function shown(value) {
  const [whole, frac = ''] = decimal(units(value)).split('.');
  return `${grouped(whole)}${frac ? `.${frac}` : ''}`;
}
/** A scaled value rounded once, half up, to `places`. */
const round = (v, places) => {
  const step = 10n ** BigInt(18 - places);
  return ((v + step / 2n) / step) * step;
};
function fixed(v, places) {
  const [whole, frac = ''] = decimal(v).split('.');
  return `${whole}.${frac.padEnd(places, '0').slice(0, places)}`;
}
/** Dollars as Assets prints them: grouped, to the cent, rounded half up. */
const dollars = (v) => {
  const [whole, cents] = fixed(round(v, 2), 2).split('.');
  return `$${grouped(whole)}.${cents}`;
};
/** Signed dollar figure as Movers prints it: cents, half-up, and never a zero for a figure that is not zero. */
function signedDollars(v) {
  const negative = v < 0n;
  const abs = negative ? -v : v;
  const rounded = round(abs, 2);
  const [whole, frac] = fixed(rounded, 2).split('.');
  const sign = abs === 0n ? '' : negative ? '−' : '+';
  if (rounded === 0n && abs !== 0n) return `${sign}<$0.01`;
  return `${sign}$${grouped(whole)}.${frac}`;
}
/** Signed percent as Movers prints it (fmtPct: half-up to 2 places). */
function signedPct(ratioUnits) {
  const negative = ratioUnits < 0n;
  const abs = negative ? -ratioUnits : ratioUnits;
  const rounded = round(abs * 100n, 2);
  const sign = rounded === 0n ? '' : negative ? '−' : '+';
  return `${sign}${fixed(rounded, 2)}%`;
}
/** A share as Assets prints it: value × 100 / total, cut at 18 places, then half up to 0.01. */
const share = (value, total) => `${fixed(round((value * 100n * SCALE) / total, 2), 2)}%`;
const sum = (list) => list.reduce((a, b) => a + b, 0n);

/** The venue's own spot candle quote (last trade price and 24h open) for `symbol`, read directly from the TEST venue. */
async function venueSpotQuote(symbol) {
  const { status, body } = await testVenue('/candles', { symbol, interval: '1h', limit: 25 });
  expect(status, JSON.stringify(body).slice(0, 300)).toBe(200);
  const candles = [...body.value].sort((a, b) => Date.parse(a.openAt) - Date.parse(b.openAt));
  if (candles.length === 0) return { symbol, last: null, open: null };
  const last = units(candles[candles.length - 1].closePrice);
  const open = units(candles[0].openPrice);
  return { symbol, last, open };
}

// ── each source's own record ─────────────────────────────────────────────────
/** The stack's TEST chain's TEST USD (services/svc-protocol/scripts/seed-test-chain.ts TEST_TOKENS.USD), 6 decimals. */
const TEST_USD = '0x000000000000000000000000000000000000d011';
/** The chain's own figures for `owner` at `block`: TEST ETH and TEST USD as decimals. */
async function chainAt(owner, block) {
  const tag = `0x${BigInt(block).toString(16)}`;
  const data = `0x70a08231${owner.slice(2).padStart(64, '0')}`;
  const [eth, usd] = await Promise.all([
    testChainRead('eth_getBalance', [owner, tag]),
    testChainRead('eth_call', [{ to: TEST_USD, data }, tag]),
  ]);
  return { ETH: decimal(BigInt(eth)), TESTUSD: decimal(BigInt(usd) * 10n ** 12n) };
}
/** The partner's own figure for the person, as svc-bank reads it from the partner (`spaces.list` rows with `heldAt`). */
async function partnerHeld(who, asset) {
  const session = await api(who);
  const input = encodeURIComponent(JSON.stringify({ limit: 200 }));
  const res = await session.get(`/api/bank/trpc/spaces.list?input=${input}`);
  expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBe(200);
  return sum(res.body.result.data.filter((s) => s.heldAt && s.assetId === asset).map((s) => units(s.balance)));
}
const openOrders = async (owner) => (await venueRecord(owner, '/open-orders')).value;
const lockOn = (orders, asset) => sum(orders.filter((o) => o.lockedAsset === asset).map((o) => units(o.locked)));

const order = (owner, side, type, { amount, price }, timeInForce, tag) => ({
  kind: 'place_order',
  symbol: SYMBOL,
  side,
  type,
  amount,
  price,
  timeInForce,
  reduceOnly: false,
  clientOrderKey: `order:${owner}:btc-usdc:pf1${tag}${randomBytes(4).toString('hex')}`,
  builderFee: null,
});

// ── the page ─────────────────────────────────────────────────────────────────
/** Assets open with the wallet connected. */
async function openAssets(page, { fresh = true } = {}) {
  const { owner } = state();
  if (fresh) await withWallet(page);
  await page.goto('/money');
  await page.mouse.move(0, 600);
  const sources = page.getByTestId('assets-by-source');
  await expect(sources).toBeVisible({ timeout: 30_000 });
  await openMoneyBreakdown(page);
  await expect(page.locator(`[data-testid="source-wallet"][data-address="${owner}"]`)).toBeVisible();
  return sources;
}
const cell = async (row, name) =>
  (
    (
      await row
        .locator(`[data-cell="${name}"]`)
        .innerText()
        .catch(() => '')
    ).split('\n')[0] ?? ''
  ).trim();
/** The venue row for `asset` once it shows exactly the venue's own free, locked and total, and the venue's figures. */
async function venueRowAgrees(page, owner, asset) {
  const row = page.getByTestId('source-venue').locator(`tr[data-asset="${asset}"]`);
  let venue;
  await expect
    .poll(
      async () => {
        venue = await venueBalance(owner, asset);
        return (
          (await cell(row, 'free')) === shown(venue.free) &&
          (await cell(row, 'locked')) === shown(venue.locked) &&
          (await cell(row, 'total')) === shown(venue.total) &&
          (venue.lockedBy
            ? (await row
                .locator('[data-part="in-orders"]')
                .getAttribute('data-amount')
                .catch(() => null)) !== null
            : true) &&
          (!venue.lockedBy || sameUnits(await row.locator('[data-part="in-orders"]').getAttribute('data-amount'), venue.lockedBy.inOrders))
        );
      },
      { timeout: 20_000 },
    )
    .toBe(true);
  return { row, venue };
}
const sameUnits = (a, b) => a !== null && units(a) === units(b);
/** The lock's parts as the page shows them, each from its own element, and its words. */
async function splitShown(row) {
  const part = (name) => row.getByTestId('source-venue-split').locator(`[data-part="${name}"]`);
  return {
    inOrders: units(await part('in-orders').getAttribute('data-amount')),
    collateral: units(await part('collateral').getAttribute('data-amount')),
    stake: units(await part('stake').getAttribute('data-amount')),
    words: {
      inOrders: (await part('in-orders').innerText()).trim(),
      collateral: (await part('collateral').innerText()).trim(),
      stake: (await part('stake').innerText()).trim(),
    },
  };
}

test.beforeAll(async ({ browser }) => {
  if (process.env.JOURNEY_RUN_ID && run.read().account) return;
  test.setTimeout(300_000);
  const page = await browser.newPage();
  try {
    const who = await signUp(page, 'pf1v');
    await verify(page, who);
    const walletKey = testWalletKey();
    run.reset({ account: who, walletKey });
    const session = await api(who);
    const key = privateKeyToAccount(walletKey);
    const owner = key.address.toLowerCase();
    expect(testChain().chain, 'the stack runs its TEST chain').toBe('running');

    // Wallet: TEST USD minted into it, then TEST 10 USD sent from it to the venue's deposit address.
    fundOnTestChain(owner, 'venue');
    const door = await session.get('/api/v1/venue/status');
    expect(door.status, JSON.stringify(door.body)).toBe(200);
    const deposit = door.body.deposit;
    expect(deposit, 'the TEST venue publishes where a wallet deposits').toMatchObject({ chainId: CHAIN_ID, asset: 'USDC' });
    const wallet = createWalletClient({
      account: key,
      transport: http(testChain().gateUrl),
      chain: {
        id: CHAIN_ID,
        name: 'TEST',
        nativeCurrency: { name: 'TEST ETH', symbol: 'ETH', decimals: 18 },
        rpcUrls: { default: { http: [testChain().gateUrl] } },
      },
    });
    const txHash = await wallet.sendTransaction({
      to: deposit.token,
      data: encodeFunctionData({
        abi: parseAbi(['function transfer(address to, uint256 amount) returns (bool)']),
        functionName: 'transfer',
        args: [deposit.address, parseUnits(CHAIN_DEPOSIT, deposit.tokenDecimals)],
      }),
    });
    await expect
      .poll(
        async () => (await venueRecord(owner, '/deposits')).value.find((d) => d.txHash.toLowerCase() === txHash.toLowerCase())?.status,
        {
          timeout: 120_000,
        },
      )
      .toBe('credited');

    // Venue: TEST 500 USDC, then one TEST buy of BTC filled against a sell another TEST trader rests first.
    expect(await testDeposit(owner, 'USDC', VENUE_USDC, `${CHAIN_ID}:0x${randomBytes(32).toString('hex')}:0`)).toBe(true);
    const seller = `${J}-${process.env.JOURNEY_RUN_ID ?? 'local'}-${owner.slice(2, 10)}`;
    await testVenue('/test/deposit', {
      account: await venueAccount(otherTraderKey(seller).address),
      asset: 'BTC',
      amount: '1',
      depositRef: `seed:${seller}:BTC`,
    });
    const rested = await otherTraderRun(seller, {
      ...order(otherTraderKey(seller).address.toLowerCase(), 'sell', 'limit', BOUGHT, 'GTC', 'ask'),
    });
    expect(rested.definite && rested.accepted, JSON.stringify(rested)).toBe(true);
    await signedOnVenue(walletKey, order(owner, 'buy', 'limit', BOUGHT, 'IOC', 'buy'));
    await expect.poll(async () => (await venueRecord(owner, '/fills', { since: new Date(0).toISOString() })).value.length).toBe(1);

    // The open order the journey starts with.
    await signedOnVenue(walletKey, order(owner, 'buy', 'limit', RESTING, 'GTC', 'rest'));
    const [resting] = await openOrders(owner);
    expect(resting?.status).toBe('open');

    // Partner: the person's bank money at the TEST partner bank, with TEST USDT paid in there.
    await setPartner(who, { custody: 'off' });
    const tag = `${process.env.JOURNEY_RUN_ID ?? 'local'}${session.userId}`.replace(/[^A-Za-z0-9-]/g, '').slice(-40);
    const funded = await session.post('/api/bank/trpc/testPartner.fund', { fundId: `pf1v-${tag}`, assetId: 'USDT', amount: PARTNER_USDT });
    expect(funded.status, JSON.stringify(funded.body)).toBe(200);
    expect(funded.body.result.data).toMatchObject({ label: PARTNER_BANK, assetId: 'USDT' });
    run.write({ resting: resting.venueClientOrderId, txHash: txHash.toLowerCase(), ledgerStart: await session.balances() });
  } finally {
    await page.close();
  }
});

test(`${J} #1 opens /money: every holding in the wallet, the venue account and the partner account with amount, price, value, share and source; the total with its breakdown by source and quick actions`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(180_000);
  const { account: who, owner, ledgerStart } = state();
  const { displayName: venueName } = await venueInfo();
  const prices = await pricesPublished();
  expect(prices).toMatchObject({ published: true, test: true, source: "INTAFACED's beta price list" });
  const price = new Map(prices.prices.map((row) => [row.asset, units(row.usd)]));
  const btcFill = (await venueRecord(owner, '/fills', { since: new Date(0).toISOString() })).value.find((f) => f.symbol === SYMBOL);
  expect(btcFill, 'the TEST venue recorded the BTC-USDC fill from setup').toBeTruthy();
  const btcQuote = await venueSpotQuote(SYMBOL);
  expect(btcQuote.last, 'the TEST venue candle matches the BTC-USDC fill price').toBe(units(btcFill.price));
  price.set('BTC', btcQuote.last);
  await openAssets(page);
  await expect(page.getByTestId('source-venue').locator('tr[data-asset="BTC"] [data-cell="price"]')).toContainText('$', {
    timeout: 30_000,
  });

  // Each source's own figures; the total is what is priced, worked out here from those figures.
  const walletSection = page.getByTestId('source-wallet');
  const block = await walletSection.getByTestId('source-wallet-block').getAttribute('data-block');
  const chain = await chainAt(owner, block);
  const venueRows = (await venueRecord(owner, '/balances')).value.filter((b) => units(b.total) !== 0n);
  const partnerUsdt = await partnerHeld(who, 'USDT');
  expect(partnerUsdt).toBe(units(PARTNER_USDT));
  const valued = [
    ...Object.entries(chain).map(([asset, amount]) => ({ part: 'wallet', asset, amount: units(amount) })),
    ...venueRows.map((b) => ({ part: 'venue', asset: b.asset, amount: units(b.total) })),
    { part: 'partner', asset: 'USDT', amount: partnerUsdt },
  ]
    .filter((row) => row.amount !== 0n)
    .map((row) => ({ ...row, price: price.get(row.asset) ?? null }))
    .map((row) => ({ ...row, value: row.price === null ? null : (row.amount * row.price) / SCALE }));
  const total = sum(valued.filter((row) => row.value !== null).map((row) => row.value));
  expect(total, 'the venue USDC and the partner USDT are priced').toBeGreaterThan(0n);

  /** One holding's row: its amount as its source reports it, then price, value, share and source. */
  async function holding(section, row, { amountCells, source }) {
    const el = page.getByTestId(section).locator(`tr[data-asset="${row.asset}"]`);
    for (const [name, value] of Object.entries(amountCells))
      // The whole figure, exactly: no further digit, point or comma may follow it (500 never passes for 5000 or 500.5).
      await expect(el.locator(`[data-cell="${name}"]`).first()).toHaveText(new RegExp(`^${shown(value).replace(/\./g, '\\.')}(?![\\d.,])`));
    if (row.price === null) {
      await expect(el.locator('[data-cell="price"]')).toHaveText('No price published');
      await expect(el.locator('[data-cell="value"]')).toHaveText('No price published');
      await expect(el.locator('[data-cell="share"]')).toHaveText('—');
    } else {
      await expect(el.locator('[data-cell="price"]')).toHaveText(dollars(row.price));
      await expect(el.locator('[data-cell="value"]')).toHaveText(dollars(row.value));
      await expect(el.locator('[data-cell="share"]')).toHaveText(share(row.value, total));
    }
    const sourceCell = el.locator('[data-cell="source"]');
    await expect(sourceCell).toHaveAttribute('data-source', row.part);
    if (typeof source === 'function') await expect.poll(source(sourceCell), `${row.asset}'s source names the page's block`).toBe(true);
    else await expect(sourceCell).toContainText(source);
  }
  /**
   * A wallet row's source names the network and the block the wallet section reads at, read together: the page
   * re-reads the chain while the TEST chain mines, so the block moves on while this test runs.
   */
  const atPageBlock = (cell) => async () => {
    const now = await walletSection.getByTestId('source-wallet-block').getAttribute('data-block');
    return (await cell.innerText()).includes(`${NETWORK}, block ${now}`);
  };
  // The wallet: every token the chain holds for the address at the block the page names.
  const walletRows = valued.filter((row) => row.part === 'wallet');
  await expect(walletSection.locator('tbody tr')).toHaveCount(walletRows.length);
  for (const row of walletRows) await holding('source-wallet', row, { amountCells: { amount: decimal(row.amount) }, source: atPageBlock });
  // The venue account: free, locked and total exactly as the venue reports them, each asset it holds.
  // Counted by the rows' asset mark: the panel's fold also holds the then-and-now table, whose rows are not holdings.
  await expect(page.getByTestId('source-venue').locator('tbody > tr[data-asset]')).toHaveCount(venueRows.length);
  for (const b of venueRows) {
    const row = valued.find((r) => r.part === 'venue' && r.asset === b.asset);
    await holding('source-venue', row, { amountCells: { free: b.free, locked: b.locked, total: b.total }, source: venueName });
  }
  // The partner account: what the partner reports it holds.
  await holding(
    'source-partner',
    valued.find((r) => r.part === 'partner'),
    { amountCells: { amount: decimal(partnerUsdt) }, source: PARTNER_BANK },
  );

  // The total value header: the sum of what is priced, to the cent, with its breakdown by source, each named with its
  // source and as-of time, and what is left out named.
  const standing = page.getByTestId('assets-total');
  await expect(standing.getByTestId('standing-figure')).toHaveAttribute('data-total-usd', fixed(round(total, 2), 2));
  await expect(standing.getByTestId('standing-prices')).toContainText("INTAFACED's beta price list");
  const parts = standing.getByTestId('standing-part');
  await expect(parts).toHaveCount(3);
  for (const [id, label] of [
    ['wallet', NETWORK],
    ['venue', venueName],
    ['partner', PARTNER_BANK],
  ]) {
    const part = standing.locator(`[data-testid="standing-part"][data-part="${id}"]`);
    const partValue = sum(valued.filter((r) => r.part === id && r.value !== null).map((r) => r.value));
    await expect(part).toHaveAttribute('data-value-usd', partValue === 0n ? '' : decimal(partValue));
    await expect(part.getByTestId('standing-part-label')).toContainText(label);
    if (id !== 'wallet') await expect(part.getByTestId('standing-part-value')).toHaveText(dollars(partValue));
    await expect(part.getByTestId('standing-part-as-of')).toHaveAttribute('datetime', /\d{4}-\d\d-\d\dT/);
  }
  await expect(standing.getByTestId('standing-unpriced')).toHaveAttribute(
    'data-assets',
    [...new Set(valued.filter((r) => r.price === null).map((r) => r.asset))].join(','),
  );

  // Quick actions beside the total (intafaced#15061, the app system's Money): Deposit and Withdraw each open Move money at
  // their own tab, and the trading account's panel goes to the desk; the full activity is the Activity section's own link.
  const actions = page.getByTestId('assets-actions');
  await expect(page.getByRole('link', { name: /^Open the desk/ })).toHaveAttribute('href', /^\/trade\/spot$/);
  await expect(page.getByTestId('assets-recent').getByRole('link', { name: 'All activity', exact: true })).toHaveAttribute(
    'href',
    /^\/money\/activity$/,
  );
  await stepPicture();
  for (const name of ['Deposit', 'Withdraw']) {
    await actions.getByRole('button', { name, exact: true }).click();
    const sheet = page.getByRole('dialog', { name: 'Move money', exact: true });
    await expect(sheet.getByRole('tab', { name, exact: true })).toHaveAttribute('aria-selected', 'true');
    await sheet.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(sheet).toHaveCount(0);
  }

  // INTAFACED holds none of it: the ledger holds nothing for this person and posted nothing.
  expect(await (await api(who)).balances()).toEqual(ledgerStart);
});

test(`${J} #2 reads the valuation note: the price source and refresh rate, stable coins counted at exactly 1, and a coin with no market listed as unpriced and never valued at zero`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(180_000);
  const { owner } = state();
  const { displayName: venueName } = await venueInfo();
  const prices = await pricesPublished();
  expect(prices).toMatchObject({ published: true, test: true, source: "INTAFACED's beta price list" });
  // Read the venue's own record for the BTC holding and its BTC-USDC spot market print.
  const btcHolding = await venueBalance(owner, 'BTC');
  expect(units(btcHolding.total)).toBeGreaterThan(0n);
  const btcFill = (await venueRecord(owner, '/fills', { since: new Date(0).toISOString() })).value.find((f) => f.symbol === SYMBOL);
  expect(btcFill).toBeTruthy();
  const btcQuote = await venueSpotQuote(SYMBOL);
  expect(btcQuote.last).toBe(units(btcFill.price));

  await openAssets(page);
  const note = page.getByRole('region', { name: 'How these values are worked out', exact: true });
  await expect(note).toBeVisible({ timeout: 30_000 });
  await expect(note.locator('tr[data-coin="BTC"] [data-col="price"]')).toHaveText(dollars(btcQuote.last), { timeout: 30_000 });

  // Price source and refresh rate.
  await expect(note.getByTestId('valuation-time')).toHaveText(/^Valued at \d{2}:\d{2}\. This page asks for new prices every 30 seconds\.$/);
  await expect(note.getByTestId('valuation-source')).toHaveText(`Prices come from ${prices.source} and last trades on ${venueName}.`);
  // Stable coins counted at exactly 1; a coin with no market listed as unpriced, never valued at zero.
  await expect(note).toContainText('USDT, USDC and USD count as exactly $1.');
  await expect(note).toContainText('never as zero');
  for (const [asset, expectedSource, expectedPrice] of [
    ['USDC', 'Counted at exactly $1', '$1.00'],
    ['USDT', 'Counted at exactly $1', '$1.00'],
    ['BTC', 'Last trade on BTC/USDC', dollars(btcQuote.last)],
    ['TESTUSD', 'Not counted: no USDT or USDC market', 'Not counted'],
    ['ETH', 'Not counted: no USDT or USDC market', 'Not counted'],
  ]) {
    const row = note.locator(`tr[data-coin="${asset}"]`);
    await expect(row.locator('[data-col="source"]')).toHaveText(expectedSource);
    await expect(row.locator('[data-col="price"]')).toHaveText(expectedPrice);
  }
  await expect(note).not.toContainText(/\$\s?0(\.0+)?\b/);
  // The total header names the unpriced coins too, leaving them out rather than counting them as zero.
  const unpriced = page.getByTestId('assets-total').getByTestId('standing-unpriced');
  await expect(unpriced).toContainText('TESTUSD');
  await expect(unpriced).toContainText('ETH');
  await note.scrollIntoViewIfNeeded();
  await stepPicture();
});

/** Places #3's TEST limit sell of BTC on the desk, signed in the wallet; returns the venue's order. */
async function sellOnDesk(page, owner) {
  await page.goto('/money');
  await openMoneyBreakdown(page);
  await page
    .getByRole('link', { name: /^Open the desk/ })
    .first()
    .click();
  await expect(page).toHaveURL(new RegExp(`${DESK}$`), { timeout: 30_000 });
  await expect(page.getByTestId('venue-header')).toBeVisible({ timeout: 30_000 });
  await connectWhenAsked(page, page.getByTestId('venue-wallet-address').filter({ hasText: new RegExp(owner, 'i') }));
  await page
    .locator('[role=tab]', { hasText: /^Limit$/ })
    .first()
    .click();
  // The ticket shows one side at a time: Sell first.
  await page
    .getByTestId('dk-order')
    .getByRole('group', { name: 'Buy or sell', exact: true })
    .getByRole('button', { name: 'Sell', exact: true })
    .click();
  await page.locator('form[data-testid="dk-form"][data-side="sell"]').getByRole('textbox', { name: 'Price', exact: true }).fill(SELL.price);
  const preview = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/v1/venue/preview');
  await page
    .locator('form[data-testid="dk-form"][data-side="sell"]')
    .getByRole('textbox', { name: 'Amount', exact: true })
    .fill(SELL.amount);
  expect((await preview).status()).toBe(200);
  await page.locator('form[data-testid="dk-form"][data-side="sell"]').getByRole('button', { name: 'Sell BTC', exact: true }).click();
  // A sell carries the builder fee: the review asks the wallet to approve it first, and Confirm sell waits for that.
  const sheet = reviewSheet(page);
  await sheet.getByRole('button', { name: 'Approve our builder fee in your wallet', exact: true }).click();
  await continueInWallet(page);
  await expect(sheet.locator('[data-line="builder-fee"]')).not.toContainText('Not signed', { timeout: 20_000 });
  await confirm(page, 'sell');
  await continueInWallet(page);
  await expect(page.getByTestId('venue-bottom').getByTestId('venue-outcome')).toContainText('Open on the venue.');
  const sold = (await openOrders(owner)).find((o) => o.side === 'sell' && o.symbol === SYMBOL);
  expect(sold?.status).toBe('open');
  return sold;
}

test(`${J} #3 places a TEST limit order on the venue, then opens the balance breakdown: the venue's free falls and its locked by open orders rises by the order's hold, and the parts add to the venue's total`, async ({
  page,
}) => {
  test.setTimeout(240_000);
  const { owner } = state();
  await openAssets(page);
  const before = await venueRowAgrees(page, owner, 'BTC');
  const beforeSplit = await splitShown(before.row);

  const sold = await sellOnDesk(page, owner);
  // The desk keeps the business key of each order it placed for this browser tab (sessionStorage); #5 opens a new tab
  // as the same browser, so it carries them, and Cancel there names this order as the desk's own.
  const deskKeys = await page.evaluate((name) => sessionStorage.getItem(name), deskKeysName(owner));
  expect(deskKeys, "the desk's own key for the sell").toContain(sold.venueClientOrderId);
  run.write({ sold: sold.venueClientOrderId, deskKeys });
  expect(sold.lockedAsset).toBe('BTC');
  const hold = units(sold.locked);
  expect(hold).toBe(units(SELL.amount));

  await openAssets(page, { fresh: false });
  const after = await venueRowAgrees(page, owner, 'BTC');
  // Free falls by the hold, locked by open orders rises by it, and the total is unchanged: the venue's own figures.
  expect(units(after.venue.free)).toBe(units(before.venue.free) - hold);
  expect(units(after.venue.locked)).toBe(units(before.venue.locked) + hold);
  expect(units(after.venue.total)).toBe(units(before.venue.total));
  const split = await splitShown(after.row);
  expect(split.inOrders).toBe(beforeSplit.inOrders + hold);
  expect(split.inOrders).toBe(units(after.venue.lockedBy.inOrders));
  expect(split.words.inOrders).toBe(`In orders ${shown(decimal(split.inOrders))}`);
  // The lock names the order behind it.
  await expect(after.row.locator(`li[data-order="${sold.venueClientOrderId}"]`)).toContainText(
    `(sell ${SYMBOL}) locks ${shown(sold.locked)} BTC`,
  );
  // The parts add to the venue's total exactly, as shown: free + in orders + collateral + stake.
  expect(units(await cell(after.row, 'free')) + split.inOrders + split.collateral + split.stake).toBe(
    units(await cell(after.row, 'total')),
  );
  expect(units(await cell(after.row, 'locked'))).toBe(split.inOrders + split.collateral + split.stake);
});

test(`${J} #4 reads stake and collateral separately: a TEST stake and a TEST futures margin sit under Locked, not under In orders`, async ({
  page,
}) => {
  test.setTimeout(240_000);
  const { owner, walletKey } = state();
  // TEST, inside the step: a stake of USDC on the venue, and an isolated perpetual long whose posted margin is collateral.
  const staked = await testVenue('/test/stake', {
    account: await venueAccount(owner),
    asset: 'USDC',
    amount: STAKE,
    stakeRef: `stake:${owner}:pf1`,
  });
  expect(staked.status, JSON.stringify(staked.body)).toBe(200);
  await signedOnVenue(walletKey, { kind: 'update_leverage', symbol: PERP, leverageBps: LONG.leverageBps, marginMode: 'isolated' });
  await signedOnVenue(walletKey, { ...order(owner, 'buy', 'limit', LONG, 'IOC', 'long'), symbol: PERP });
  let positions;
  await expect.poll(async () => (positions = (await venueRecord(owner, '/positions')).value).length, { timeout: 20_000 }).toBe(1);
  const margin = sum(positions.map((p) => units(p.margin)));
  expect(margin).toBeGreaterThan(0n);
  const orders = await openOrders(owner);

  await openAssets(page);
  const { row, venue } = await venueRowAgrees(page, owner, 'USDC');
  const split = await splitShown(row);
  // Stake and collateral are read apart, each as the venue reports it, and both sit under Locked.
  expect(split.stake).toBe(units(STAKE));
  expect(split.collateral).toBe(margin);
  expect(split.words.stake).toBe(`Stake ${shown(STAKE)}`);
  expect(split.words.collateral).toBe(`Collateral ${shown(decimal(margin))}`);
  expect(units(venue.locked)).toBe(split.inOrders + split.collateral + split.stake);
  expect(units(await cell(row, 'locked'))).toBe(units(venue.locked));
  // Not under In orders: that part is the open orders' locks alone, and the order list names only orders.
  expect(split.inOrders).toBe(lockOn(orders, 'USDC'));
  await expect(row.getByTestId('source-venue-locks').locator('li')).toHaveCount(orders.filter((o) => o.lockedAsset === 'USDC').length);
  for (const li of await row.getByTestId('source-venue-locks').locator('li').all()) await expect(li).toContainText('Open order');
  // Free is what is left: the venue's total less every lock.
  expect(units(await cell(row, 'free'))).toBe(units(venue.total) - units(venue.locked));
});

test(`${J} #5 cancels the order: the venue's lock returns to free and the locked list is empty`, async ({ page }) => {
  test.setTimeout(240_000);
  const { owner, sold, deskKeys } = state();
  expect(sold, "#3's order").toBeTruthy();
  expect(deskKeys, "#3's desk keys").toBeTruthy();
  await page.addInitScript(
    ([name, keys]) => {
      if (!sessionStorage.getItem(name)) sessionStorage.setItem(name, keys);
    },
    [deskKeysName(owner), deskKeys],
  );
  await openAssets(page);
  const before = await venueRowAgrees(page, owner, 'BTC');
  const held = (await openOrders(owner)).find((o) => o.venueClientOrderId === sold);
  expect(held?.status).toBe('open');

  await page.goto(DESK);
  await expect(page.getByTestId('venue-header')).toBeVisible({ timeout: 30_000 });
  const address = page.getByTestId('venue-wallet-address').filter({ hasText: new RegExp(owner, 'i') });
  await connectWhenAsked(page, address);
  await expect(address).toBeVisible({ timeout: 30_000 });
  await page
    .getByTestId('venue-open-orders')
    .locator(`tr[data-client-order-id="${sold}"]`)
    .getByRole('button', { name: 'Cancel', exact: true })
    .click();
  await continueInWallet(page);
  await expect(page.getByTestId('venue-bottom').getByTestId('venue-outcome')).toContainText(
    'Cancelled on the venue; its lock is released.',
  );
  await expect.poll(async () => (await openOrders(owner)).some((o) => o.venueClientOrderId === sold)).toBe(false);

  await openAssets(page, { fresh: false });
  const after = await venueRowAgrees(page, owner, 'BTC');
  // The lock is back in free, as the venue reports: free rises by it, locked falls to nothing, the total is the same.
  expect(units(after.venue.free)).toBe(units(before.venue.free) + units(held.locked));
  expect(units(after.venue.locked)).toBe(0n);
  expect(units(after.venue.total)).toBe(units(before.venue.total));
  // The cell starts with the locked amount, then its split's lines: the amount is exactly 0, not 0.5 or 05.
  await expect(after.row.locator('[data-cell="locked"]')).toHaveText(/^0(?![\d.,])/);
  // The locked list is empty: no order lock, and every part of the split is 0.
  await expect(after.row.getByTestId('source-venue-locks')).toHaveCount(0);
  const split = await splitShown(after.row);
  expect([split.inOrders, split.collateral, split.stake]).toEqual([0n, 0n, 0n]);
  await expect(after.row.locator('[data-cell="withdrawable"]')).toHaveText(shown(after.venue.total));
});

test(`${J} #6 opens what makes a number: the source records behind it (chain transactions, venue fills, partner lines), newest first, each with its reference`, async ({
  page,
}) => {
  test.setTimeout(240_000);
  const { account: who, owner, txHash } = state();
  // Each source's own records for one figure on Assets.
  const chain = (await indexedTransfers(who, owner)).flatMap((row) =>
    row.transfers
      .filter((t) => t.direction !== 'self' && t.token.symbol === 'TESTUSD')
      .map(() => ({ ref: row.hash.toLowerCase(), at: row.timestamp * 1000 })),
  );
  expect(chain.map((r) => r.ref)).toContain(txHash);
  const fills = (await venueRecord(owner, '/fills', { since: new Date(0).toISOString() })).value
    // Every fill whose bought or sold coin is BTC: the spot buy, and #4's perpetual long.
    .filter((f) => f.symbol.split('-')[0] === 'BTC')
    .map((f) => ({ ref: f.fillId, at: Date.parse(f.filledAt) }));
  expect(fills.length).toBeGreaterThan(0);
  const partner = (await partnerLines(who))
    .filter((item) => item.asset === 'USDT' || item.assetId === 'USDT')
    .map((item) => ({ ref: item.txId, at: Date.parse(item.postedAt ?? item.at) }));
  expect(partner.length).toBeGreaterThan(0);
  const newestFirst = (rows) => [...rows].sort((a, b) => b.at - a.at || a.ref.localeCompare(b.ref)).map((r) => r.ref);

  test.setTimeout(900_000);
  await openAssets(page);
  await page.addInitScript(() => {
    window.__seen = [];
    const top = () =>
      Math.round(
        document
          .querySelector('[data-testid="source-venue"] tr[data-asset="BTC"] [data-testid="source-entries-link"]')
          ?.getBoundingClientRect().top ?? -1,
      );
    const note = (what, extra = '') => window.__seen.push(`${Math.round(performance.now())} ${what} link@${top()} ${extra}`);
    for (const type of ['pointerdown', 'pointerup', 'click'])
      window.addEventListener(
        type,
        (e) =>
          note(
            type,
            `y=${Math.round(e.clientY)} on ${e.target.closest?.('[data-testid]')?.getAttribute('data-testid') ?? e.target.tagName}`,
          ),
        true,
      );
    let was = '';
    const look = () => {
      const reads = document.querySelector('[data-testid="standing-prices"]')?.getAttribute('data-state') ?? 'none';
      const rows = document.querySelectorAll('[data-holding]').length;
      const now = `${top()}|${reads}|${rows}`;
      if (now !== was) {
        was = now;
        note('drawn', `reads=${reads} holdings=${rows}`);
      }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  const link = page.getByTestId('source-venue').locator('tr[data-asset="BTC"]').getByTestId('source-entries-link');
  const open = async (wait) => {
    await page.goto('/money');
    await openMoneyBreakdown(page);
    await expect(page.locator(`[data-testid="source-wallet"][data-address="${owner}"]`)).toBeVisible();
    if (wait) await expect(page.getByTestId('standing-prices')).not.toHaveAttribute('data-state', 'reading', { timeout: 30_000 });
  };
  const landed = () =>
    page.waitForURL(/\/money\/balance\/BTC\?source=venue$/, { timeout: 1_500 }).then(
      () => true,
      () => false,
    );
  const out = [];
  for (const wait of [false, true]) {
    let lost = 0;
    for (let i = 0; i < 40; i += 1) {
      await open(wait);
      await link.click();
      if (await landed()) continue;
      lost += 1;
      out.push(`LOST natural wait=${wait} press ${i}: ${(await page.evaluate(() => window.__seen.slice(-14))).join(' ; ')}`);
    }
    out.push(`RESULT natural wait=${wait}: ${lost} of 40 presses opened nothing`);
  }
  // The same moment, forced: the partner's figures come in once the link is pressed down, or 2.5 s after they were asked for.
  let release = () => {};
  await page.route('**/api/bank/trpc/spaces.list*', async (route) => {
    await new Promise((resolve) => {
      release = resolve;
      setTimeout(resolve, 2_500);
    });
    await route.continue();
  });
  for (const wait of [false, true]) {
    let lost = 0;
    for (let i = 0; i < 6; i += 1) {
      await open(wait);
      await link.hover();
      await page.mouse.down();
      release();
      await page.waitForTimeout(600);
      await page.mouse.up();
      if (await landed()) continue;
      lost += 1;
      if (i < 2) out.push(`LOST forced wait=${wait} press ${i}: ${(await page.evaluate(() => window.__seen.slice(-14))).join(' ; ')}`);
    }
    out.push(`RESULT forced wait=${wait}: ${lost} of 6 presses opened nothing`);
  }
  for (const line of out) console.log(`PROBE ${line}`);
});

test(`${J} #7 reads best and worst movers: the assets that moved most today, from the same valuation as the total`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(240_000);
  const { account: who, owner, walletKey } = state();
  // Two fresh TEST spot markets of our own so the open and last trade prices are deterministic:
  // `up` rises from 100 to 120 (+20.00%), `down` falls from 200 to 170 (-15.00%), while BTC stays flat at its 60100 print.
  const up = await ownSpotMarket(J, 'PF1', 'U');
  const down = await ownSpotMarket(J, 'PF1', 'D');
  const makerA = `${J}-mv-a-${process.env.JOURNEY_RUN_ID ?? 'local'}-${owner.slice(2, 8)}`;
  const makerB = `${J}-mv-b-${process.env.JOURNEY_RUN_ID ?? 'local'}-${owner.slice(2, 8)}`;
  const makerAAddr = otherTraderKey(makerA).address.toLowerCase();
  const makerBAddr = otherTraderKey(makerB).address.toLowerCase();
  const makerAAcct = await venueAccount(makerAAddr);
  const makerBAcct = await venueAccount(makerBAddr);

  for (const [acct, asset, amount, ref] of [
    [makerAAcct, up.base, '2', `seed:${makerA}:${up.base}`],
    [makerAAcct, down.base, '2', `seed:${makerA}:${down.base}`],
    [makerBAcct, 'USDC', '1000', `seed:${makerB}:USDC`],
  ]) {
    const dep = await testVenue('/test/deposit', { account: acct, asset, amount, depositRef: ref });
    expect(dep.status, JSON.stringify(dep.body)).toBe(200);
  }
  const marketOrder = (whoAddr, symbol, side, amount, price, tif, tag) => ({
    kind: 'place_order',
    symbol,
    side,
    type: 'limit',
    amount,
    price,
    timeInForce: tif,
    reduceOnly: false,
    clientOrderKey: `order:${whoAddr}:${symbol.toLowerCase()}:pf1${tag}${randomBytes(4).toString('hex')}`,
    builderFee: null,
  });

  // First print on each market: the person buys 0.1 of `up` at 100 and 0.1 of `down` at 200.
  for (const [mkt, price, tag] of [
    [up, '100', 'u1'],
    [down, '200', 'd1'],
  ]) {
    const ask = await otherTraderRun(makerA, marketOrder(makerAAddr, mkt.symbol, 'sell', '0.1', price, 'GTC', `${tag}s`));
    expect(ask.definite && ask.accepted, JSON.stringify(ask)).toBe(true);
    await signedOnVenue(walletKey, marketOrder(owner, mkt.symbol, 'buy', '0.1', price, 'IOC', `${tag}b`));
  }
  // Second print on each market (between two outside TEST traders): `up` trades at 120 (+20%), `down` trades at 170 (-15%).
  for (const [mkt, price, tag] of [
    [up, '120', 'u2'],
    [down, '170', 'd2'],
  ]) {
    const ask = await otherTraderRun(makerA, marketOrder(makerAAddr, mkt.symbol, 'sell', '0.1', price, 'GTC', `${tag}s`));
    expect(ask.definite && ask.accepted, JSON.stringify(ask)).toBe(true);
    const bid = await otherTraderRun(makerB, marketOrder(makerBAddr, mkt.symbol, 'buy', '0.1', price, 'IOC', `${tag}b`));
    expect(bid.definite && bid.accepted, JSON.stringify(bid)).toBe(true);
  }

  // Read every holding and market quote straight from the TEST venue and partner.
  const [upBal, downBal, btcBal, usdcBal, upQuote, downQuote, btcQuote, partnerUsdt] = await Promise.all([
    venueBalance(owner, up.base),
    venueBalance(owner, down.base),
    venueBalance(owner, 'BTC'),
    venueBalance(owner, 'USDC'),
    venueSpotQuote(up.symbol),
    venueSpotQuote(down.symbol),
    venueSpotQuote(SYMBOL),
    partnerHeld(who, 'USDT'),
  ]);
  const btcFill = (await venueRecord(owner, '/fills', { since: new Date(0).toISOString() })).value.find((f) => f.symbol === SYMBOL);
  expect(btcFill).toBeTruthy();
  expect(upQuote).toEqual({ symbol: up.symbol, last: units('120'), open: units('100') });
  expect(downQuote).toEqual({ symbol: down.symbol, last: units('170'), open: units('200') });
  expect(btcQuote).toEqual({ symbol: SYMBOL, last: units(btcFill.price), open: units(btcFill.price) });

  const upVal = (units(upBal.total) * upQuote.last) / SCALE;
  const upChange = (units(upBal.total) * (upQuote.last - upQuote.open)) / SCALE;
  const upRatio = ((upQuote.last - upQuote.open) * SCALE) / upQuote.open;
  const downVal = (units(downBal.total) * downQuote.last) / SCALE;
  const downChange = (units(downBal.total) * (downQuote.last - downQuote.open)) / SCALE;
  const downRatio = ((downQuote.last - downQuote.open) * SCALE) / downQuote.open;
  const btcVal = (units(btcBal.total) * btcQuote.last) / SCALE;
  const expectedTotal = units(usdcBal.total) + btcVal + upVal + downVal + partnerUsdt;

  await openAssets(page);
  const movers = page.getByRole('region', { name: 'Best and worst today', exact: true });
  await expect(movers).toBeVisible({ timeout: 30_000 });
  await expect(movers.locator(`[data-side="best"] li[data-asset="${up.base}"]`)).toBeVisible({ timeout: 30_000 });

  // Same valuation as the total: the holding rows and the header total use these exact same venue prices.
  const venueTable = page.getByTestId('source-venue');
  await expect(venueTable.locator(`tr[data-asset="${up.base}"] [data-cell="price"]`)).toHaveText(dollars(upQuote.last));
  await expect(venueTable.locator(`tr[data-asset="${up.base}"] [data-cell="value"]`)).toHaveText(dollars(upVal));
  await expect(venueTable.locator(`tr[data-asset="${down.base}"] [data-cell="price"]`)).toHaveText(dollars(downQuote.last));
  await expect(venueTable.locator(`tr[data-asset="${down.base}"] [data-cell="value"]`)).toHaveText(dollars(downVal));
  await expect(page.getByTestId('assets-total').getByTestId('standing-figure')).toHaveAttribute(
    'data-total-usd',
    fixed(round(expectedTotal, 2), 2),
  );

  // Best and worst movers: exact figures, drawn direction arrows and screen-reader direction words.
  const sideItems = async (name) =>
    movers.locator(`[data-side="${name}"] li`).evaluateAll((items) =>
      items.map((li) => {
        const arrows = [...li.querySelectorAll('[data-arrow]')].map((a) =>
          a.getBoundingClientRect().width > 0 && getComputedStyle(a).maskImage !== 'none' ? `[drawn ${a.dataset.arrow}]` : '[not drawn]',
        );
        const change = li.querySelector('[data-slot="change-text"]')?.innerText.replace(/\s+/g, ' ').trim() ?? '';
        return `${li.getAttribute('data-asset')} ${arrows.join(' ')} ${change}`;
      }),
    );
  // The arrow is the sign (SYSTEM.md, issue 15595): the figures beside it carry no + or − of their own.
  const bare = (text) => text.replace(/^[+−]/u, '');
  expect(await sideItems('best')).toEqual([`${up.base} [drawn up] up ${bare(signedDollars(upChange))} (${bare(signedPct(upRatio))})`]);
  expect(await sideItems('worst')).toEqual([
    `${down.base} [drawn down] down ${bare(signedDollars(downChange))} (${bare(signedPct(downRatio))})`,
  ]);
  await expect(movers.getByTestId('movers-flat')).toHaveText('No move: BTC');
  await expect(movers.getByTestId('movers-unranked')).toHaveCount(0);
  await expect(movers).not.toContainText('USDC');
  await expect(movers).not.toContainText('USDT');
  await expect(movers).not.toContainText('TESTUSD');
  await expect(movers).toContainText('Not profit and loss.');
  await movers.scrollIntoViewIfNeeded();
  await expect(movers).toBeInViewport({ ratio: 1 });
  await stepPicture();
});

test(`${J} #8 opens /money while prices cannot be read: the refusal in plain words with a short reference, and no guessed total`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(420_000);
  const { owner } = state();
  // svc-ops publishes the prices Assets values with (`valuation.prices`); with it stopped they can't be read.
  await stopService('ops');
  try {
    await openAssets(page);
    const refused = page.getByTestId('assets-prices-refused');
    await expect(refused).toBeVisible({ timeout: 60_000 });
    await expect(refused.locator('[data-part="title"]')).toHaveText("Prices can't be loaded");
    await expect(refused.locator('[data-part="body"]')).toHaveText("Prices can't be loaded right now. Try again in a minute.");
    await expect(refused.locator('[data-part="reference"]')).toHaveText('Ref PRC-1');
    await expect(refused).not.toContainText('prices_unavailable');
    // No guessed total: no figure at all, and no holding is valued, though the venue's own prices are still there to
    // multiply by. Each amount stays as its source reports it.
    const figure = page.getByTestId('assets-total').getByTestId('standing-figure');
    await expect(figure).toHaveAttribute('data-total-usd', '');
    await expect(figure.getByTestId('standing-no-total')).toHaveText('No total');
    expect((await venueSpotQuote(SYMBOL)).last, 'the venue still prints a BTC price').not.toBeNull();
    const { row: btc } = await venueRowAgrees(page, owner, 'BTC');
    await expect(btc.locator('[data-cell="value"]')).toHaveText('No price published');
    await expect(btc.locator('[data-cell="price"]')).toHaveText('No price published');
    const { row: usdc } = await venueRowAgrees(page, owner, 'USDC');
    await expect(usdc.locator('[data-cell="value"]')).toHaveText('No price published');
    await expect(page.getByTestId('assets-by-source').locator('[data-cell="value"]', { hasText: '$' })).toHaveCount(0);
    await refused.scrollIntoViewIfNeeded();
    await stepPicture();
  } finally {
    // Back as the file started it, with its TEST price list.
    await startService('ops', { LOCAL_STACK_VALUATION_PRICES: 'test' });
  }
  // Prices readable again: the refusal goes and the total is back (the same page, its wallet already signed in).
  await openAssets(page, { fresh: false });
  await expect(page.getByTestId('assets-total').getByTestId('standing-figure')).not.toHaveAttribute('data-total-usd', '', {
    timeout: 60_000,
  });
  await expect(page.getByTestId('assets-prices-refused')).toHaveCount(0);
});
