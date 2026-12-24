// World: book, restart, stack
import { randomBytes } from 'node:crypto';
import { privateKeyToAccount } from 'viem/accounts';
import { test, expect } from './journey.mjs';
import { api, fromUnits, restartService, testPerson, toUnits } from './stack.mjs';
import { PASSKEY_ORIGIN } from './identity-factors.mjs';
import { device, recorded } from './embedded-wallet.mjs';
import { aboutYou, reachAboutYou } from './way-in.mjs';
import { walletSection } from './wallet-page.mjs';
import { testWalletKey } from './test-wallet.mjs';
import { exchangeReads } from './exchange-reads.mjs';
import { DESK, SYMBOL, onSimulator, tradingWalk, withdrawalWalk } from './signing-walk.mjs';
import {
  continueInWallet,
  hyperliquidForThisFile,
  outsideRun,
  sameDecimal,
  testDeposit,
  venueMinutePassed,
  walletDoorAct,
} from './venue.mjs';

// The app's own wallet on Hyperliquid's own test network, once a day (intafaced#16632): a new person makes it with a passkey at
// the owner's wallet provider, money arrives in it, its trading session trades, and it withdraws.
//
// The daily run on main (.github/workflows/hl-venue-daily.yml) runs it live, at the owner's provider, which is paid for each
// signature: SIGNATURES is what one run costs. In a pull request it runs on the TEST wallet provider and the TEST venue
// simulator, as J-wallet-01-hl-venue does. Like that file it keeps no recording. Every figure is TEST.
const J = 'J-wallet-22';
const WITHDRAWN = '1.1';
/** The wallet joins the account, approves the session's key, approves our fee and signs the withdrawal: nothing else is signed. */
const SIGNATURES = 4;
/** The stack's monthly ceiling on paid signatures, of which one person gets a tenth: 6, so a run that goes wrong stops there. */
const PAID_SIGNATURES = '60';

test.describe.configure({ mode: 'default' });
test.use({ baseURL: PASSKEY_ORIGIN, actionTimeout: 60_000 });
const venue = hyperliquidForThisFile(test, 'J-wallet-22-hl-venue');
const exchange = exchangeReads(venue.kind);
const simulator = onSimulator(test, venue);
/**
 * Opening the account keeps 1 of it. The rest covers an order and keeps the liquidation price below the stop: at the 20x cross
 * Hyperliquid opens an account with, and at 5x on the simulator, which has isolated margin only.
 */
const SENT = simulator ? '6' : '3';
/** Whose wallet it is, and where the page asks it for a signature. */
const provider = simulator
  ? { id: 'test', test: true, signs: /\/__test-wallet-provider\/client\/sign(typed)?$/, settings: {} }
  : {
      id: 'turnkey',
      test: false,
      signs: /^https:\/\/api\.turnkey\.com\/public\/v1\/submit\/sign_raw_payload$/,
      settings: { LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET: 'turnkey' },
    };

test.beforeAll(async () => {
  test.setTimeout(300_000);
  await restartService('identity', provider.settings);
  await restartService('protocol', {
    ...provider.settings,
    ...venue.settings,
    LOCAL_STACK_VENUE_CONNECTION_TTL_SECONDS: '3600',
    LOCAL_STACK_PAID_SIGNATURES_PER_MONTH: PAID_SIGNATURES,
  });
});
test.afterAll(async () => {
  test.setTimeout(300_000);
  await restartService('protocol');
  await restartService('identity');
});

/** TEST setup on the simulator, which asks for a leverage before any order: 5x isolated, signed with the key the TEST provider exports. */
async function setLeverage(page, who, owner) {
  await page.goto('/wallet');
  await walletSection(page, 'My wallet');
  await page.getByRole('button', { name: 'Export my key', exact: true }).click();
  const shown = page.locator('[data-exported-key]');
  await expect(shown).toHaveText(/^0x[0-9a-f]{64}$/, { timeout: 20_000 });
  await walletDoorAct(await api(who), privateKeyToAccount(await shown.textContent()), {
    intent: { kind: 'update_leverage', symbol: SYMBOL, leverageBps: 50_000, marginMode: 'isolated' },
    actionKey: `leverage:${owner}:${SYMBOL.toLowerCase()}:5x`,
  });
}

test(`${J} the app's own wallet on Hyperliquid's test network: made with a passkey, money sent to it arrives and is seen, its trading session trades, and it withdraws; the exchange itself shows each step`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(900_000);
  const signed = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && provider.signs.test(r.url())) signed.push(r.url());
  });

  // Made and joined to the account on the way in, as every new person does it.
  const who = testPerson('hw22');
  await device(page);
  await reachAboutYou(page, who);
  await aboutYou(page, who);
  const card = page.getByRole('dialog', { name: 'Your wallet', exact: true });
  await card.getByRole('button', { name: 'Create with a passkey', exact: true }).click({ timeout: 30_000 });
  await card.getByRole('button', { name: 'Sign to connect', exact: true }).click({ timeout: 60_000 });
  await page
    .getByRole('dialog', { name: 'You’re in.', exact: true })
    .getByRole('button', { name: 'Look around first', exact: true })
    .click({ timeout: 60_000 });
  const record = await recorded(who);
  expect(record.provider, 'the wallet is at the provider this run is about').toMatchObject({ id: provider.id, test: provider.test });
  const owner = record.wallet.address.toLowerCase();

  // Money sent to it by an account outside the app: the exchange lists it, and the open ticket then shows it by itself.
  const sender = privateKeyToAccount(venue.key ?? testWalletKey());
  if (simulator) expect(await testDeposit(sender.address, 'USDC', '100', `84532:0x${randomBytes(32).toString('hex')}:0`)).toBe(true);
  expect(
    toUnits(await exchange.free(sender.address)) >= toUnits(SENT),
    `the daily run's own TEST wallet has ${SENT} TEST USDC to send; when it runs out, hl-testnet-send.yml fills it`,
  ).toBe(true);
  expect(await exchange.arrivals(owner), 'nothing was sent to this wallet before').toEqual([]);
  if (!simulator) await venueMinutePassed(Date.now()); // the desk under the sign-up sheet leaves the box's minute
  await page.goto(DESK);
  const available = page.getByTestId('venue-ticket').getByTestId('perps-ticket-available');
  await expect(available).toBeVisible({ timeout: 60_000 });
  await outsideRun(sender, { kind: 'usd_send', destination: owner, asset: 'USDC', amount: SENT, sendKey: `hl-daily:${owner}` });
  await expect
    .poll(async () => (await exchange.arrivals(owner)).length, { message: 'the exchange lists the arrival', timeout: 60_000 })
    .toBe(1);
  const [{ sent, kept }] = await exchange.arrivals(owner);
  expect(sameDecimal(sent, SENT), `the exchange lists ${sent}`).toBe(true);
  const arrived = fromUnits(toUnits(sent) - toUnits(kept));
  const shown = async () => sameDecimal((await available.getAttribute('data-value')) ?? '0', arrived);
  await expect.poll(shown, { message: `the ticket shows the ${arrived} that arrived`, timeout: 120_000 }).toBe(true);

  if (simulator) {
    await setLeverage(page, who, owner);
    await page.goto(DESK);
  }
  await tradingWalk(page, {
    exchange,
    owner,
    keysBefore: await exchange.tradingKeys(owner),
    start: async () => {
      const ask = page.getByRole('dialog', { name: 'Let the desk place your orders', exact: true });
      await ask.getByTestId('venue-session-start').click({ timeout: 30_000 });
      await continueInWallet(page);
    },
  });
  await stepPicture();

  await withdrawalWalk(page, {
    kind: venue.kind,
    exchange,
    owner,
    amount: WITHDRAWN,
    connect: () => expect(page.getByTestId('assets-total')).toBeVisible({ timeout: 60_000 }),
  });
  await stepPicture();
  expect(signed, 'what the wallet signed in the whole walk').toHaveLength(SIGNATURES);
});
