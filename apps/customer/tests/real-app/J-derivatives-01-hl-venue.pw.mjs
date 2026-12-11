// World: book, gates, restart, stack
import { test, expect } from './journey.mjs';
import { fromUnits, journeyState, toUnits } from './stack.mjs';
import { signUp, verify } from './desk.mjs';
import { testWalletKey } from './test-wallet.mjs';
import { hyperliquidForThisFile, openVenueDesk, recordPerpDesk, sameDecimal, venueInfo, venueRecord } from './venue.mjs';

// J-derivatives-01 #4, #5 and #7 on Hyperliquid's own test network: the steps every figure of which the test network
// serves to any wallet, funded or not. The daily run on main (.github/workflows/hl-venue-daily.yml) runs this file live
// and writes its recording; every other run replays that recording strictly, and until the first one lands the file runs
// on the TEST venue simulator (hyperliquidForThisFile). Each step reads the contract's terms from the venue's own record
// and checks the desk against them, so the same words hold on either venue.
//
// #6 and #8 to #11 sign and trade with the funded account: J-derivatives-01-hl-orders-venue.pw.mjs. Simulator-only, in
// J-derivatives-01-venue.pw.mjs: #1 (its "no contract listed" and "venue down" branches are the simulator's TEST
// switches) and #2 (the venue's halt is the simulator's TEST control). Every figure is TEST.
const J = 'J-derivatives-01';
const DESK = '/trade/futures';
const SYMBOL = 'BTC-PERP';
const MODES = ['isolated', 'cross'];
const MODE_WORD = { isolated: 'Isolated', cross: 'Cross' };
const RESTING = { stop: 'Stop', take_profit: 'Take profit', trailing_stop: 'Trailing stop' };
const run = journeyState(`${J}-hl-venue-${process.env.JOURNEY_RUN_ID ?? 'local'}`);

test.describe.configure({ mode: 'default' });
const venue = hyperliquidForThisFile(test, 'J-derivatives-01-hl-venue');

/**
 * TEST setup, not a journey step: a verified account and the wallet it signs with, the trader's own key on Hyperliquid
 * (live or replayed) and a fresh TEST key on the simulator. Neither step here moves money, so nothing is funded.
 */
test.beforeAll(async ({ browser }) => {
  if (process.env.JOURNEY_RUN_ID && run.read().account) return;
  test.setTimeout(300_000);
  const page = await browser.newPage();
  try {
    const account = await signUp(page, 'vhl');
    await verify(page, account);
    // The trader's key is never written to the run's state file: it is read from the environment each time.
    run.reset({ account, walletKey: venue.key ? null : testWalletKey() });
  } finally {
    await page.close();
  }
});

recordPerpDesk(test, venue, run, '/trade/futures');

/** The desk on BTC-PERP with the wallet connected, and the contract as the venue's own record lists it. */
async function desk(page) {
  const s = run.read();
  const walletKey = venue.key ?? s.walletKey;
  if (!s.account || !walletKey) throw new Error(`${J} setup made no account and wallet, so this step has no one to act as`);
  const wallet = await openVenueDesk(page, s.account, DESK, walletKey);
  const owner = wallet.address.toLowerCase();
  const { displayName } = await venueInfo();
  await page
    .getByTestId('venue-contract-list')
    .getByRole('button', { name: `${SYMBOL} · ${displayName}`, exact: true })
    .click();
  const market = (await venueRecord(owner, '/markets')).value.find((m) => m.symbol === SYMBOL);
  expect(market, `${SYMBOL} is on the venue's own market list`).toBeTruthy();
  return { wallet, owner, market };
}

test(`${J} #4 picks a contract: a strip with family, settle asset, contract size, mark price and funding, each as the venue publishes it, on Hyperliquid's test network`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(240_000);
  const { wallet, owner, market } = await desk(page);
  const { displayName } = await venueInfo();
  const pick = page.getByTestId('venue-contract-list').getByRole('button', { name: `${SYMBOL} · ${displayName}`, exact: true });
  await expect(pick).toHaveAttribute('aria-pressed', 'true');
  const strip = page.getByTestId('venue-contract-strip');
  await expect(strip.getByRole('heading')).toContainText(SYMBOL);
  await expect(strip.getByTestId('venue-test')).toHaveText('TEST');
  // The venue's own record of the contract: a perpetual, its settle asset, and a contract size, mark and funding it reads.
  expect(market.kind).toBe('perpetual');
  await expect(strip.getByTestId('venue-family')).toHaveText('Perpetual');
  await expect(strip.getByTestId('venue-settle-asset')).toHaveText(market.quoteAsset);
  expect(market.contractSize.known, `${SYMBOL}'s contract size is read from the venue`).toBe(true);
  await expect(strip.getByTestId('venue-contract-size')).toHaveText(`${market.contractSize.value} ${market.baseAsset} per contract`);
  expect(market.mark.known, `${SYMBOL}'s mark is read from the venue`).toBe(true);
  expect(market.funding.known, `${SYMBOL}'s funding is read from the venue`).toBe(true);
  // The mark and funding are the venue's now: read the venue and the strip together until one poll agrees, since the mark
  // moves between two reads.
  const funding = strip.getByTestId('venue-funding');
  await expect(async () => {
    const now = (await venueRecord(owner, '/markets')).value.find((m) => m.symbol === SYMBOL);
    const shown = await strip.getByTestId('venue-mark').innerText();
    expect(sameDecimal(shown, now.mark.value), `strip ${shown}, venue ${now.mark.value}`).toBe(true);
    const { rate, intervalSeconds, nextFundingAt } = now.funding.value;
    await expect(funding).toHaveAttribute('data-rate', rate, { timeout: 2_000 });
    const rateShown = (await strip.getByTestId('venue-funding-rate').innerText()).match(/^(-?[\d.]+)% every (\d+)h$/);
    expect(rateShown, 'the rate reads "<percent>% every <hours>h"').not.toBeNull();
    expect(sameDecimal(rateShown[1], fromUnits(toUnits(rate) * 100n)), `${rateShown[1]}% is ${rate} as a percent`).toBe(true);
    expect(Number(rateShown[2]) * 3600).toBe(intervalSeconds);
    await expect(strip.getByTestId('venue-funding-next')).toHaveAttribute('dateTime', nextFundingAt, { timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  await strip.scrollIntoViewIfNeeded();
  await stepPicture();
  // Picking a contract signs and sends nothing.
  expect(wallet.requests).toHaveLength(0);
});

test(`${J} #5 chooses the margin mode: the modes the venue offers for the contract, the others listed as not offered by this venue; nothing changes, on Hyperliquid's test network`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(240_000);
  const { wallet, owner, market } = await desk(page);
  const before = await venueRecord(owner, '/balances');
  const offered = MODES.filter((m) => market.marginModes.includes(m));
  const notOffered = MODES.filter((m) => !market.marginModes.includes(m));
  expect(offered.length, `${SYMBOL} offers at least one margin mode`).toBeGreaterThan(0);

  const margin = page.getByTestId('venue-margin');
  // Each mode the venue offers is a choice; each it does not is listed, disabled, as not offered by this venue.
  for (const m of offered) {
    await expect(margin.locator(`[data-mode="${m}"]`)).toHaveAttribute('data-offered', 'true');
    await expect(margin.locator(`[data-mode="${m}"]`)).toHaveText(MODE_WORD[m]);
    await expect(margin.locator(`[data-mode="${m}"] input`)).toBeEnabled();
  }
  for (const m of notOffered) {
    await expect(margin.locator(`[data-mode="${m}"]`)).toHaveAttribute('data-offered', 'false');
    await expect(margin.locator(`[data-mode="${m}"]`)).toContainText(`${MODE_WORD[m]} · not offered by this venue`);
    await expect(margin.locator(`[data-mode="${m}"] input`)).toBeDisabled();
  }
  // Choosing each offered mode changes nothing on the venue: no signature, and its balances are the same.
  for (const m of offered) {
    await margin.locator(`[data-mode="${m}"] input`).check();
    await expect(margin.locator(`[data-mode="${m}"] input`)).toBeChecked();
  }
  await stepPicture();
  expect(wallet.requests).toHaveLength(0);
  expect((await venueRecord(owner, '/balances')).value).toEqual(before.value);
});

test(`${J} #7 looks at the order types: market and limit as offered; resting types that are not live are listed with the honest refusal and no network write, on Hyperliquid's test network`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(240_000);
  const { wallet, owner, market } = await desk(page);
  // The venue's own record offers market and limit, and none of the resting types.
  expect(market.orderTypes).toEqual(expect.arrayContaining(['limit', 'market']));
  const resting = Object.keys(RESTING).filter((x) => !market.orderTypes.includes(x));
  expect(resting).toEqual(Object.keys(RESTING));

  const types = page.getByTestId('venue-order-types');
  await types.getByRole('combobox', { name: 'Order type', exact: true }).click();
  await expect(types.getByRole('option', { name: 'Market', exact: true })).not.toHaveAttribute('aria-disabled', 'true');
  await expect(types.getByRole('option', { name: 'Limit', exact: true })).not.toHaveAttribute('aria-disabled', 'true');
  const writes = [];
  page.on('request', (r) => r.method() !== 'GET' && new URL(r.url()).pathname.startsWith('/api/') && writes.push(r.url()));
  // Each refused type is pressed on itself. Playwright counts an aria-disabled option as not clickable, and a forced
  // click lands on a point of the screen without waiting for the ticket to stop moving: when the ticket shifted, that
  // point was Market, which was chosen and closed the list. After each press the list is still open, on Limit.
  const choice = types.getByRole('combobox', { name: 'Order type', exact: true });
  for (const x of resting) {
    const option = types.getByRole('option', { name: `${RESTING[x]}: not offered by this venue`, exact: true });
    await expect(option).toHaveAttribute('aria-disabled', 'true');
    await option.dispatchEvent('click');
    await expect(choice).toHaveAttribute('aria-expanded', 'true');
    await expect(types).toHaveAttribute('data-value', 'limit');
  }
  // Each pressed type stays refused and the desk still offers market and limit: nothing was chosen or sent.
  for (const x of resting)
    await expect(types.getByRole('option', { name: `${RESTING[x]}: not offered by this venue`, exact: true })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  await expect(types.getByRole('option', { name: 'Market', exact: true })).not.toHaveAttribute('aria-disabled', 'true');
  await expect(types).toHaveAttribute('data-value', 'limit');
  await stepPicture();
  expect(writes).toEqual([]);
  expect(wallet.requests).toHaveLength(0);
  expect((await venueRecord(owner, '/open-orders')).value.filter((o) => o.symbol === SYMBOL)).toEqual([]);
});
