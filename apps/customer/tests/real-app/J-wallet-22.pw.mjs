// World: restart, stack, book
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { privateKeyToAccount } from 'viem/accounts';
import { test, expect } from './journey.mjs';
import { walletSection } from './wallet-page.mjs';
import { signIn, signUp, verify } from './desk.mjs';
import { api, journeyState, restartService, stackUrl, startService, stopService, testPerson, toUnits } from './stack.mjs';
import { PASSKEY_ORIGIN } from './identity-factors.mjs';
import {
  otherTraderKey,
  otherTraderRun,
  sameDecimal,
  testDeposit,
  venueBalance,
  venueForThisFile,
  venueInfo,
  venueRecord,
} from './venue.mjs';
import { device, openRoom, recorded } from './embedded-wallet.mjs';
import { asBeta } from './as-beta.mjs';
import { aboutYou, reachAboutYou, sheet } from './way-in.mjs';
import { moreOrderOptions } from './ticket-more.mjs';

// J-wallet-22, in the running app: I get my own wallet when I sign up, without a seed phrase. One test per step, titled
// "J-wallet-22 #<n>", run in order by one signed-up TEST person. The provider is the stack's labelled TEST embedded-wallet
// provider (tooling/scripts/local-test-wallet-provider.mjs), its own process: it keeps the TEST keys in itself and its own state file, never in a svc-* database, and
// signs only after a WebAuthn assertion from a passkey bound to the wallet. Passkeys belong to the stack's relying party
// `localhost`, so this file uses the customer app at http://localhost:3210 and Chromium's virtual authenticator for the
// person's device. The passkey is carried between steps (and to the "new device" of #6) as the authenticator's own
// credential, kept only in this run's state file, as a synced passkey or a saved recovery passkey would be.
// #1 restarts svc-protocol once with the provider setting blank (`LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET=off`,
// tooling/scripts/local-stack-services/protocol.mjs), and svc-protocol and Edge once with the TEST region AA not served
// (`LOCAL_STACK_TEST_REGION_SERVED=off`, as J-wallet-09 #1), and puts both back.
// Money: INTAFACED moves nothing and the ledger posts nothing in this journey; the key stays with the provider.
// The whole file runs with the stack's TEST venue door on (venue.mjs `venueForThisFile`, as J-wallet-09): svc-trade's
// user-venue door (`/api/v1/venue/*`, through Edge) on the TEST venue simulator (tooling/scripts/local-test-venue.mjs);
// trade restarts with LOCAL_STACK_USER_VENUE=on before #1 and back off after the file. #2, #4, #6 and #7 read the TEST
// venue's own record for the wallet on loopback (venue.mjs `venueRecord`), never our door: the agent keys it would accept
// for the wallet's account, its open orders and its deposits. #8 (one session-key approval per trading session, slice
// D-venue-09) trades there and reads the venue's agents and open orders the same way. The venue's TEST controls stand in for two outside
// events: `/test/expire-agent` for a key's expiry passing (the venue keeps it listed, expired), and `/test/lose-answers`
// for an approval whose answer is lost on the way back.
const J = 'J-wallet-22';
const run = journeyState(`${J}-${process.env.JOURNEY_RUN_ID ?? 'local'}`);
const PROVIDER = 'Passkey wallet provider';
const NO_VISIBLE_TEST = 'no visible TEST on customer screens, project-state decision PR #4936';
/** The TEST region AA's reason while it is not served (TEST_BUSINESS_BLOCK_REASON in packages/config jurisdiction.ts). */
const REGION_REASON = 'TEST region, not served at launch';

test.describe.configure({ mode: 'default' });
test.use({ baseURL: PASSKEY_ORIGIN });
venueForThisFile(test);

/**
 * The TEST venue's own record for the wallet's account, read on loopback (venue.mjs): the agent keys the venue would
 * accept to act for it, its open orders and its deposits. Empty is the venue saying nothing but the wallet's own key has
 * ever been given any power there, and nothing was signed or sent to it.
 */
async function onVenue(address) {
  const [agents, orders, deposits] = await Promise.all([
    venueRecord(address, '/agents'),
    venueRecord(address, '/open-orders'),
    venueRecord(address, '/deposits'),
  ]);
  return { agents: agents.value, orders: orders.value, deposits: deposits.value };
}
const NOTHING_ON_VENUE = { agents: [], orders: [], deposits: [] };

function state() {
  const s = run.read();
  if (!s.who) throw new Error(`${J} #1 made no account, so this step has no one to act as`);
  return s;
}
function walletState() {
  const s = state();
  if (!s.address || !s.credential) throw new Error(`${J} #2 made no wallet, so this step has no wallet to act on`);
  return s;
}

async function venueConnections(who) {
  const client = await api(who);
  const { status, body } = await client.get('/api/protocol/trpc/venueWallet.status');
  if (status !== 200) throw new Error(`venueWallet.status refused: ${status} ${JSON.stringify(body).slice(0, 300)}`);
  return body.result.data.connections;
}
async function disconnectVenue(who, address) {
  const client = await api(who);
  const { status } = await client.post('/api/protocol/trpc/venueWallet.disconnect', { address });
  expect(status).toBe(200);
}

const panel = (page) => page.locator('[data-panel="embedded-wallet"]');
/** Every wallet signature the provider is asked for: a message (`/client/sign`) or typed data (`/client/signtyped`). */
const WALLET_SIGN = /^\/__test-wallet-provider\/client\/sign(typed)?$/;
/** The device's passkey `credential` as the device holds it now (its signCount rises each time it answers). */
const passkeyOf = (held, credential) => held.find((c) => c.credentialId === credential.credentialId);
/** The device reports a credential id in base64; the page sends it to the provider in base64url. */
const boundId = (credential) => Buffer.from(credential.credentialId, 'base64').toString('base64url');

const card = (page) => page.getByRole('dialog', { name: 'Your wallet', exact: true });

/**
 * The beta host's send of its starter funds to one person, as the host makes it on the venue's test network
 * (tooling/beta/beta-testnet.mjs TESTNET_GRANT and `giftReports`, proven by beta-testnet.test.mjs and beta-invited.test.mjs):
 * the send's state reported to svc-protocol's own gift door, signed as the stack's tooling, and the venue's `usd_send` of the
 * grant to the wallet's address. A test stack has no testnet faucet, so a TEST venue trader, given the grant by the TEST
 * deposit control, is the funder. `dispatch` reports the send under way; `land` sends it on the venue and reports it taken.
 */
const BETA_GRANT = '25';
let giftCtx;
async function betaSend(who, address) {
  giftCtx ??= import('../../../../tooling/scripts/local-test-gates.mjs').then((gates) => gates.makeContext({ log: () => {} }));
  const ctx = await giftCtx;
  const { userId } = await api(who);
  const report = async (state) => {
    const raw = JSON.stringify({ userId, address: address.toLowerCase(), state, retrying: false, at: new Date().toISOString() });
    const res = await fetch(`${ctx.url('protocol')}/internal/test-gift`, {
      method: 'POST',
      redirect: 'error',
      headers: {
        'content-type': 'application/json',
        ...ctx.contracts.serviceAuthHeadersForBody('local-test-stack', ctx.secrets.internal, raw),
      },
      body: raw,
      signal: AbortSignal.timeout(30_000),
    });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, state });
  };
  const funderName = `${J} beta funder ${userId}`;
  const funder = otherTraderKey(funderName).address.toLowerCase();
  expect(await testDeposit(funder, 'USDC', BETA_GRANT, `84532:0x${randomBytes(32).toString('hex')}:0`)).toBe(true);
  return {
    dispatch: () => report('sent'),
    land: async () => {
      await otherTraderRun(funderName, {
        kind: 'usd_send',
        destination: address.toLowerCase(),
        asset: 'USDC',
        amount: BETA_GRANT,
        sendKey: `beta-testnet:${userId}:${address.toLowerCase()}`,
      });
      await report('accepted');
    },
  };
}

/** A new TEST person on "Your wallet", the sign-up sheet's last card, on a device of their own in `page`. */
async function newOnCard(page, prefix) {
  const phone = await device(page);
  const who = testPerson(prefix);
  await reachAboutYou(page, who);
  await aboutYou(page, who);
  await expect(card(page)).toBeVisible({ timeout: 20_000 });
  return { who, phone };
}

test(`${J} #1 reads the choice on "Your wallet" and presses Create with a passkey: the provider is named; a blank provider setting, or a blocked region, is refused and nothing is made`, async ({
  page,
  stepPicture,
}) => {
  // One restart of svc-protocol for the blank setting, two of svc-protocol and Edge for the blocked region, and back.
  test.setTimeout(480_000);
  const create = (on) => card(on).getByRole('button', { name: 'Create with a passkey', exact: true });

  // The provider setting blank: refused by its code, and no passkey or wallet is made.
  const blankPage = await (await page.context().browser().newContext({ baseURL: PASSKEY_ORIGIN })).newPage();
  try {
    await restartService('protocol', { LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET: 'off' });
    const { who, phone } = await newOnCard(blankPage, 'jw22b');
    await expect(card(blankPage).locator('[data-embedded-provider]')).toHaveCount(0);
    await create(blankPage).click();
    await expect(card(blankPage).getByText('No wallet provider is set', { exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(
      card(blankPage).getByText('No embedded-wallet provider is set, so no wallet can be made. Nothing was made.'),
    ).toBeVisible();
    await expect(card(blankPage).getByText('wallet.embedded_provider_unset')).toBeVisible();
    expect(await phone.held()).toEqual([]);
    expect(await recorded(who)).toEqual({
      provider: null,
      wallet: null,
      gasSponsor: { set: false, code: 'wallet.gas_sponsor_unset' },
    });
  } finally {
    await blankPage.context().close();
    await restartService('protocol', { LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET: undefined });
  }

  // A visitor from a blocked region is refused with its reason, before the provider is asked anything.
  const regionPage = await (await page.context().browser().newContext({ baseURL: PASSKEY_ORIGIN })).newPage();
  let fromRegion;
  try {
    await restartService('protocol', { LOCAL_STACK_TEST_REGION_SERVED: 'off' });
    await restartService('edge', { LOCAL_STACK_TEST_REGION_SERVED: 'off' });
    const on = await newOnCard(regionPage, 'jw22r');
    fromRegion = on.who;
    await create(regionPage).click();
    await expect(
      card(regionPage).getByText(`Your own wallet is not available where you are: ${REGION_REASON}. Nothing was made.`),
    ).toBeVisible({ timeout: 20_000 });
    await expect(card(regionPage).getByText('denied.region_blocked')).toBeVisible();
    expect(await on.phone.held()).toEqual([]);
  } finally {
    await regionPage.context().close();
    try {
      await restartService('edge', { LOCAL_STACK_TEST_REGION_SERVED: undefined });
    } finally {
      await restartService('protocol', { LOCAL_STACK_TEST_REGION_SERVED: undefined });
    }
  }
  expect((await recorded(fromRegion)).wallet).toBeNull();

  // Served, with the provider set: the choice in plain words, where the key is kept and that only the person can sign with it.
  const { who, phone } = await newOnCard(page, 'jwallet22');
  // Identity makes the handle; the stack's operators approve a person by it.
  who.handle = (await (await api(who)).get('/api/identity/trpc/me')).body.result.data.handle;
  run.reset({ who });
  await expect(card(page).getByText('Your money stays in a wallet only you control. We never hold it.', { exact: true })).toBeVisible();
  await expect(card(page).getByText('No seed phrase to lose', { exact: true })).toBeVisible();
  const own = card(page).getByRole('radio', { name: 'Connect the one I use', exact: true });
  await expect(own, 'the drawn choice, project-state decision PR #4820').toBeEnabled();
  // Each fact is read with its label: the provider as where the key is kept, and the person as the only one who can sign.
  const fact = (label) =>
    card(page)
      .locator('dl > div')
      .filter({ has: page.getByText(label, { exact: true }) });
  await expect(fact('Kept at')).toHaveText(`Kept at${PROVIDER}`);
  // No "TEST" badge beside the provider (the owner's rule: no visible TEST on customer screens; test isolation stays on the backend): the TEST provider is isolated on the backend, never badged on screen.
  await expect(fact('Kept at'), NO_VISIBLE_TEST).not.toContainText(/\btest\b/i);
  await expect(fact('Kept at').locator('[data-embedded-provider]')).toHaveText(PROVIDER);
  await expect(fact('Who can sign')).toHaveText('Who can signOnly you, after your passkey');
  await expect(fact('Who can sign')).toBeVisible();
  await expect(create(page)).toBeEnabled();
  await stepPicture();
  expect(await phone.held()).toEqual([]);
  expect((await recorded(who)).provider).toEqual({
    id: 'test',
    displayName: PROVIDER,
    test: true,
    capabilities: { export: true, recovery: true },
  });
  // Closed without one, the same choice is on Wallet.
  await sheet(page).getByRole('button', { name: 'Close', exact: true }).first().click();
  await page.goto('/wallet');
  await walletSection(page, 'My wallet');
  await expect(page.getByRole('main').getByRole('button', { name: 'Create with a passkey', exact: true })).toBeEnabled();
});

test(`${J} #2 creates it with a passkey: an address on the venue's network, with no visible TEST badge; no seed phrase; INTAFACED records the address and the provider's wallet id, never key material`, async ({
  page,
}) => {
  const { who } = state();
  const phone = await device(page);
  await openRoom(page, who);
  await page.getByRole('button', { name: 'Create with a passkey', exact: true }).click();
  const address = panel(page).locator('[data-embedded-address]');
  await expect(address).toHaveText(/^0x[0-9a-fA-F]{40}$/, { timeout: 20_000 });
  // Zero visible "TEST" badge on the customer's screen (the owner's rule: no visible TEST on customer screens; test isolation stays on the backend); the record below still carries test: true.
  await expect(panel(page).locator('[data-test-label]'), NO_VISIBLE_TEST).toHaveCount(0);
  await expect(panel(page).locator('dl').first(), NO_VISIBLE_TEST).not.toContainText(/\btest\b/i);
  await expect(page.getByText('There is no seed phrase. Your passkey on your device is what lets you sign.')).toBeVisible();
  // Nothing asks for or shows recovery words.
  await expect(panel(page).getByRole('textbox')).toHaveCount(0);
  await expect(panel(page)).not.toContainText(/recovery phrase|write down these words|secret phrase/i);

  // One passkey on the device, made for this wallet.
  const held = await phone.held();
  expect(held).toHaveLength(1);

  // INTAFACED's record: the address and the provider's wallet id under the business key, and nothing that can sign.
  const client = await api(who);
  const { wallet } = await recorded(who);
  expect(wallet).toEqual({
    address: await address.textContent(),
    providerWalletId: expect.stringMatching(/^testw_[0-9a-f]{24}$/),
    provider: 'test',
    idempotencyKey: `wallet:embedded:${client.userId}`,
    createdAt: expect.any(String),
    test: true,
    holdsKey: false,
  });
  expect(JSON.stringify(wallet)).not.toMatch(/0x[0-9a-fA-F]{64}/);
  await expect(panel(page).locator('[data-embedded-wallet-id]')).toHaveText(wallet.providerWalletId);
  // The venue's own record for the new address: an account on its network that no key but the wallet's own can act for
  // (no agent key given), with nothing signed or sent to it yet.
  expect(await onVenue(wallet.address), 'the venue knows no key but the wallet’s own for the new address').toEqual(NOTHING_ON_VENUE);
  run.write({ address: wallet.address, walletId: wallet.providerWalletId, credential: held[0] });
});

test(`${J} #3 presses Create with a passkey again, or the request is replayed: the same wallet, never a second, under the business key wallet:embedded:<personId>`, async ({
  page,
  browser,
}) => {
  const { who, address, walletId } = walletState();

  // Pressing it again, for real: one new TEST person on two devices, each signed in and showing the room before the
  // wallet exists, so both offer Create with a passkey. The first makes the wallet; the second's press gets that same wallet
  // back, with no passkey made on it.
  const twice = await signUp(page, 'jwallet22again');
  const first = page;
  const firstDevice = await device(first);
  const other = await browser.newContext({ baseURL: PASSKEY_ORIGIN });
  try {
    const second = await other.newPage();
    const secondDevice = await device(second);
    await openRoom(first, twice);
    await openRoom(second, twice);
    await expect(second.getByRole('button', { name: 'Create with a passkey', exact: true })).toBeEnabled();
    await expect(first.getByRole('button', { name: 'Create with a passkey', exact: true })).toBeEnabled();
    await first.getByRole('button', { name: 'Create with a passkey', exact: true }).click();
    const made = panel(first).locator('[data-embedded-address]');
    await expect(made).toHaveText(/^0x[0-9a-fA-F]{40}$/, { timeout: 20_000 });
    const madeId = await panel(first).locator('[data-embedded-wallet-id]').textContent();
    await second.getByRole('button', { name: 'Create with a passkey', exact: true }).click();
    await expect(panel(second).locator('[data-embedded-address]')).toHaveText(await made.textContent(), { timeout: 20_000 });
    await expect(panel(second).locator('[data-embedded-wallet-id]')).toHaveText(madeId);
    expect(await firstDevice.held()).toHaveLength(1);
    expect(await secondDevice.held(), 'the second press made no passkey').toEqual([]);
    const twiceClient = await api(twice);
    expect((await recorded(twice)).wallet).toMatchObject({
      address: await made.textContent(),
      providerWalletId: madeId,
      idempotencyKey: `wallet:embedded:${twiceClient.userId}`,
    });
  } finally {
    await other.close();
  }

  // A replayed create, twice at once, with another passkey, for the person of #2: the same wallet under the same business
  // key, created false, never a second.
  const client = await api(who);
  const key = `wallet:embedded:${client.userId}`;
  const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const passkey = {
    credentialId: 'cmVwbGF5ZWQ',
    publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64url'),
    algorithm: -7,
  };
  const replies = await Promise.all([
    client.post('/api/protocol/trpc/embeddedWallet.create', { passkey }),
    client.post('/api/protocol/trpc/embeddedWallet.create', { passkey }),
  ]);
  for (const { status, body } of replies) {
    expect(status).toBe(200);
    expect(body.result.data).toMatchObject({ created: false, wallet: { address, providerWalletId: walletId, idempotencyKey: key } });
  }
  expect((await recorded(who)).wallet).toMatchObject({ address, providerWalletId: walletId, idempotencyKey: key });
});

test(`${J} #4 on the sign-up card, one signature connects the new wallet and the sheet ends on "You're in.": the beta's test money on its way, or Add funds at launch, where an empty ticket's button reads "Add funds"`, async ({
  browser,
  stepPicture,
}) => {
  test.setTimeout(360_000);
  // The beta's card, then the launch card twice: once for each of its two buttons.
  for (const [beta, launchPress] of [
    [true, null],
    [false, 'Look around first'],
    [false, 'Add funds'],
  ]) {
    const context = await browser.newContext({ baseURL: PASSKEY_ORIGIN });
    if (beta) await asBeta(context);
    try {
      const page = await context.newPage();
      const signs = [];
      page.on(
        'request',
        (r) => WALLET_SIGN.test(new URL(r.url()).pathname) && signs.push({ path: new URL(r.url()).pathname, body: r.postDataJSON() }),
      );
      const { who, phone } = await newOnCard(page, beta ? 'jw22bt' : launchPress === 'Add funds' ? 'jw22la' : 'jw22ln');
      await card(page).getByRole('button', { name: 'Create with a passkey', exact: true }).click();
      const connect = card(page).getByRole('button', { name: 'Sign to connect', exact: true });
      await expect(connect).toBeVisible({ timeout: 30_000 });
      // The wallet step 2 made, as recorded before anything is signed: the connection below must be this same address.
      const made = (await recorded(who)).wallet;
      expect(made?.address).toMatch(/^0x[0-9a-fA-F]{40}$/);
      const [credential] = await phone.held();
      const passkeyUses = credential.signCount;
      await connect.click();
      const done = page.getByRole('dialog', { name: 'You’re in.', exact: true });
      await expect(done).toBeVisible({ timeout: 30_000 });
      const { wallet } = await recorded(who);
      expect(wallet, 'connecting kept the wallet step 2 made').toEqual(made);
      await expect(done.locator('[data-embedded-address]')).toHaveText(wallet.address);
      const expiresAt = await done.getByTestId('embedded-venue-expires').getAttribute('datetime');
      expect(Date.parse(expiresAt)).toBeGreaterThan(Date.now());
      expect(signs, 'one signature connects it').toHaveLength(1);
      // After the passkey: the device's passkey for this wallet answered, and the one signature carried its assertion.
      expect(passkeyOf(await phone.held(), credential).signCount, 'the passkey approved the signature').toBeGreaterThan(passkeyUses);
      expect(signs[0]).toMatchObject({
        path: '/__test-wallet-provider/client/sign',
        body: { walletId: wallet.providerWalletId, assertion: { credentialId: boundId(credential) } },
      });
      const { chainId } = await venueInfo();
      expect(await venueConnections(who)).toEqual([
        { address: wallet.address, chainId, connectedAt: expect.any(String), expiresAt, status: 'live', holdsKey: false },
      ]);
      // The venue's own record, as J-wallet-09 #2: the one signature gave no agent key for the new wallet, so only its own
      // key can act for its account there.
      expect((await onVenue(wallet.address)).agents, 'the venue knows no agent key for the wallet the card connected').toEqual([]);
      // The card's own lines: the trading account connected until the expiry the venue connection holds, and the trading
      // checks passed (About you cleared them), so the sheet ends here only once they have.
      const line = (label) => done.locator('dl > div').filter({ has: page.getByText(label, { exact: true }) });
      await expect(line('Trading account')).toContainText('Connected until');
      await expect(line('Trading account').getByTestId('embedded-venue-expires')).toBeVisible();
      await expect(line('Trading checks')).toHaveText(/^Trading checksPassed, \d{2}:\d{2}/);
      if (beta) {
        // Nothing is free on the venue for the new wallet yet: the starter funds come from the beta host's send below.
        expect(sameDecimal((await venueBalance(wallet.address, 'USDC')).total, '0')).toBe(true);
        await expect(done.getByText('25 USDC is on its way to your trading account', { exact: true })).toBeVisible();
        // The beta host sends them unasked, to this wallet's address once the wallet exists and the checks passed, and
        // tells svc-protocol where the send stands; the card reads that and moves on by itself.
        const send = await betaSend(who, wallet.address);
        await send.dispatch();
        const track = done.getByTestId('way-in-test-money');
        await expect(track.locator('[aria-current="step"]')).toHaveText('Confirming', { timeout: 30_000 });
        // Zero visible "TEST" text on the card (the owner's rule: no visible TEST on customer screens; test isolation stays on the backend).
        await expect(done, NO_VISIBLE_TEST).not.toContainText(/\btest\b/i);
        await stepPicture(page);
        await done.getByRole('button', { name: 'Open the desk', exact: true }).click();
        await expect(page).toHaveURL(/\/trade\/futures/);
        await expect(sheet(page)).toHaveCount(0);
        // Closed before the money lands: the ticket is open and says nothing is free, then shows the money by itself.
        const ticket = page.getByTestId('venue-ticket');
        const review = ticket.getByRole('button', { name: 'Review long', exact: true });
        await ticket.getByRole('textbox', { name: 'Size (BTC)', exact: true }).fill('0.001', { timeout: 30_000 });
        const free = ticket.getByTestId('perps-ticket-available');
        await expect(free).toHaveAttribute('data-value', '0');
        await expect(review).toBeEnabled();
        // Zero visible "TEST" on the desk's ticket either, before and after the money lands.
        await expect(ticket, NO_VISIBLE_TEST).not.toContainText(/\btest\b/i);
        await send.land();
        // The venue's own record, read on loopback: one send of 25 USDC into the wallet's account, which the venue credits
        // less its one-time fee to open the account; the ticket then shows the venue's figure.
        const arrivals = (await venueRecord(wallet.address, '/arrivals')).value;
        expect(arrivals).toHaveLength(1);
        expect(arrivals[0]).toMatchObject({ kind: 'transfer_in', asset: 'USDC' });
        const arrived = arrivals[0].amount;
        expect(toUnits(arrived) + toUnits(arrivals[0].accountFee ?? '0'), 'the venue took the 25 USDC sent').toBe(toUnits('25'));
        expect(sameDecimal((await venueBalance(wallet.address, 'USDC')).free, arrived)).toBe(true);
        await expect
          .poll(async () => sameDecimal((await free.getAttribute('data-value')) ?? 'none', arrived), { timeout: 30_000 })
          .toBe(true);
        await expect(review).toBeEnabled();
        // svc-protocol now holds the send as taken by the venue, the state the card reads.
        const status = await (await api(who)).get('/api/protocol/trpc/testGift.status');
        expect(status.status).toBe(200);
        expect(status.body.result.data.gift).toMatchObject({ state: 'accepted', retrying: false });
        await expect(ticket, NO_VISIBLE_TEST).not.toContainText(/\btest\b/i);
      } else {
        await expect(done.getByRole('button', { name: 'Add funds', exact: true })).toBeVisible();
        await expect(done).not.toContainText('on its way');
        await expect(done, NO_VISIBLE_TEST).not.toContainText(/\btest\b/i);
        await expect(done.getByRole('button', { name: 'Look around first', exact: true })).toBeVisible();
        if (launchPress === 'Add funds') {
          // The card's own Add funds opens the new wallet's deposit (J-wallet-24 #1).
          await done.getByRole('button', { name: 'Add funds', exact: true }).click();
          await expect(page).toHaveURL(/\/wallet\/embedded/);
          await expect(sheet(page)).toHaveCount(0);
          await expect(page.locator('[data-embedded-address]').first()).toHaveText(wallet.address, { timeout: 30_000 });
          continue;
        }
        await done.getByRole('button', { name: 'Look around first', exact: true }).click();
        await expect(page).toHaveURL(/\/trade\/futures/);
        await expect(page.getByTestId('venue-ticket-add-funds')).toHaveText('Add funds', { timeout: 30_000 });
        // Zero visible "TEST" on the desk's ticket either.
        await expect(page.getByTestId('venue-ticket'), NO_VISIBLE_TEST).not.toContainText(/\btest\b/i);
        await page.getByTestId('venue-ticket-add-funds').click();
        await expect(page).toHaveURL(/\/wallet\/embedded/);
      }
    } finally {
      await context.close();
    }
  }
});

test(`${J} #4 signs to connect it to the venue account: connected with its expiry, as J-wallet-09 #2, from the same address, after the passkey`, async ({
  page,
}) => {
  const { who, address, walletId, credential } = walletState();
  const phone = await device(page, [credential]);
  const signs = [];
  page.on(
    'request',
    (r) => WALLET_SIGN.test(new URL(r.url()).pathname) && signs.push({ path: new URL(r.url()).pathname, body: r.postDataJSON() }),
  );
  await openRoom(page, who);
  await expect(panel(page).locator('[data-embedded-address]')).toHaveText(address);
  // A connection left live from an earlier run of this step is ended first, so this step makes one.
  if ((await venueConnections(who)).length) {
    await disconnectVenue(who, address);
    await page.reload();
  }
  const passkeyUses = passkeyOf(await phone.held(), credential).signCount;
  await page.getByRole('button', { name: 'Connect to the venue', exact: true }).click();
  const expires = page.getByTestId('embedded-venue-expires');
  await expect(expires).toBeVisible({ timeout: 20_000 });
  const expiresAt = await expires.getAttribute('datetime');
  expect(Date.parse(expiresAt)).toBeGreaterThan(Date.now());
  expect(signs).toHaveLength(1);
  // After the passkey: the wallet's passkey on this device answered, and the one signature carried its assertion.
  expect(passkeyOf(await phone.held(), credential).signCount, 'the passkey approved the signature').toBeGreaterThan(passkeyUses);
  expect(signs[0]).toMatchObject({
    path: '/__test-wallet-provider/client/sign',
    body: { walletId, assertion: { credentialId: boundId(credential) } },
  });
  // svc-protocol's venue connection, J-wallet-09's record: this wallet's address, live, holding no key, on the chain the
  // venue's own signatures name.
  const { chainId } = await venueInfo();
  expect(await venueConnections(who)).toEqual([
    { address, chainId, connectedAt: expect.any(String), expiresAt, status: 'live', holdsKey: false },
  ]);
  // The venue's own record, as J-wallet-09 #2: connecting gave no agent key for the wallet, so only its own key can act.
  expect((await onVenue(address)).agents, 'the venue knows no agent key for the connected wallet').toEqual([]);
});

test(`${J} #5 exports the key, or adds a recovery method, with step-up: the provider's own flow after the passkey; INTAFACED never receives the key`, async ({
  page,
  stepPicture,
}) => {
  // One restart of svc-protocol for a provider that offers no export, and back.
  test.setTimeout(300_000);
  const { who, address, walletId, credential } = walletState();
  const phone = await device(page, [credential]);
  const toUs = [];
  const exports = [];
  page.on('request', (r) => {
    const path = new URL(r.url()).pathname;
    if (path.startsWith('/api/')) toUs.push(`${r.url()} ${r.postData() ?? ''}`);
    if (path === '/__test-wallet-provider/client/export') exports.push(r.postDataJSON());
  });
  // The step-up: the provider exports nothing without a passkey assertion for this wallet.
  const bare = await page.request.post(`${PASSKEY_ORIGIN}/__test-wallet-provider/client/export`, { data: { walletId } });
  expect(bare.status(), 'an export with no passkey assertion is refused').toBeGreaterThanOrEqual(400);
  expect(await bare.text()).not.toMatch(/0x[0-9a-f]{64}/i);
  await openRoom(page, who);
  await expect(page.getByText(`These run at ${PROVIDER}, after your passkey. INTAFACED never receives your key.`)).toBeVisible();

  const signCount = async () => (await phone.held()).find((c) => c.credentialId === credential.credentialId).signCount;
  const before = await signCount();
  await page.getByRole('button', { name: 'Export my key', exact: true }).click();
  const shown = page.locator('[data-exported-key]');
  await expect(shown).toHaveText(/^0x[0-9a-f]{64}$/, { timeout: 20_000 });
  const key = await shown.textContent();
  // Opened by the person after one passkey assertion: the device signed once, and the one export the page sent the
  // provider carried that assertion, from the wallet's bound passkey.
  expect(await signCount()).toBe(before + 1);
  expect(exports).toHaveLength(1);
  // The device reports its credential id in base64, the page sends it in base64url.
  const bound = Buffer.from(credential.credentialId, 'base64').toString('base64url');
  expect(exports[0]).toMatchObject({ walletId, assertion: { credentialId: bound } });
  // The key the provider handed the person is this wallet's own.
  expect(privateKeyToAccount(key).address).toBe(address);
  await expect(page.getByText(`Your key, from ${PROVIDER}`)).toBeVisible();
  await page.getByRole('button', { name: 'Hide my key', exact: true }).click();
  await expect(shown).toHaveCount(0);

  // A recovery passkey, approved with the passkey already bound, at the provider.
  await page.getByRole('button', { name: 'Add a recovery passkey', exact: true }).click();
  await expect(page.getByText(`Recovery passkey added at ${PROVIDER}. Your wallet now answers to 2 passkeys.`)).toBeVisible({
    timeout: 20_000,
  });
  // The step's screen: the provider's own flow done in the wallet room, before the page goes on to the no-export case.
  await stepPicture(page);
  const recovery = (await phone.held()).find((c) => c.credentialId !== credential.credentialId);
  expect(recovery).toBeTruthy();
  run.write({ recovery });

  // Nothing the page sent to INTAFACED carried the key.
  expect(toUs.length).toBeGreaterThan(0);
  for (const sent of toUs) expect(sent.toLowerCase()).not.toContain(key.slice(2).toLowerCase());
  expect(JSON.stringify(await recorded(who))).not.toContain(key.slice(2));

  // Where the provider offers no export (the TEST provider standing in for one whose plan has none,
  // `LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET=no-export`), the room says so and offers no button that would fail.
  const noExportPage = await page.context().newPage();
  try {
    await restartService('protocol', { LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET: 'no-export' });
    await device(noExportPage, [credential]);
    await openRoom(noExportPage, who);
    await expect(panel(noExportPage).locator('[data-embedded-address]')).toHaveText(address, { timeout: 20_000 });
    await expect(noExportPage.getByText(`${PROVIDER} offers no key export.`, { exact: true })).toBeVisible();
    await expect(noExportPage.getByRole('button', { name: 'Export my key', exact: true })).toHaveCount(0);
    await expect(noExportPage.getByRole('button', { name: 'Add a recovery passkey', exact: true })).toBeVisible();
    expect((await recorded(who)).provider.capabilities).toEqual({ export: false, recovery: true });
  } finally {
    await noExportPage.close();
    await restartService('protocol', { LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET: undefined });
  }
});

test(`${J} #6 signs in on a new device: the same wallet once the passkey or recovery check passes; a session that has not passed it cannot sign`, async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const { who, address, walletId, credential, recovery } = walletState();
  if (!recovery) throw new Error(`${J} #5 added no recovery passkey, so there is no new device to sign in on`);
  await disconnectVenue(who, address);

  // A new device that holds no passkey for the wallet: it sees the same wallet, and cannot sign anything with it.
  const bare = await browser.newContext({ baseURL: PASSKEY_ORIGIN });
  try {
    const page = await bare.newPage();
    await device(page);
    await openRoom(page, who);
    await expect(panel(page).locator('[data-embedded-address]')).toHaveText(address);
    await page.getByRole('button', { name: 'Connect to the venue' }).click();
    await expect(page.getByText('Your passkey check did not pass', { exact: true })).toBeVisible({ timeout: 90_000 });
    expect(await venueConnections(who)).toEqual([]);
    // Nothing from that session reached the venue: no key given, no order, no deposit.
    expect(await onVenue(address), 'a session that has not passed the passkey check signs nothing at the venue').toEqual(NOTHING_ON_VENUE);
  } finally {
    await bare.close();
  }

  // A new device with the wallet's own passkey, synced to it: the same wallet signs once its passkey check passes.
  const synced = await browser.newContext({ baseURL: PASSKEY_ORIGIN });
  try {
    const page = await synced.newPage();
    await device(page, [credential]);
    await openRoom(page, who);
    await expect(panel(page).locator('[data-embedded-address]')).toHaveText(address);
    await expect(panel(page).locator('[data-embedded-wallet-id]')).toHaveText(walletId);
    await page.getByRole('button', { name: 'Connect to the venue' }).click();
    await expect(page.getByTestId('embedded-venue-expires')).toBeVisible({ timeout: 20_000 });
    expect((await venueConnections(who)).map((c) => [c.address, c.status])).toEqual([[address, 'live']]);
    expect((await onVenue(address)).agents).toEqual([]);
  } finally {
    await synced.close();
  }
  await disconnectVenue(who, address);

  // A new device with the recovery passkey: the same wallet signs.
  const fresh = await browser.newContext({ baseURL: PASSKEY_ORIGIN });
  try {
    const page = await fresh.newPage();
    await device(page, [recovery]);
    await openRoom(page, who);
    await expect(panel(page).locator('[data-embedded-address]')).toHaveText(address);
    await expect(panel(page).locator('[data-embedded-wallet-id]')).toHaveText(walletId);
    await page.getByRole('button', { name: 'Connect to the venue' }).click();
    await expect(page.getByTestId('embedded-venue-expires')).toBeVisible({ timeout: 20_000 });
    expect((await venueConnections(who)).map((c) => [c.address, c.status])).toEqual([[address, 'live']]);
    // The same wallet at the venue: still no key but its own.
    expect((await onVenue(address)).agents).toEqual([]);
  } finally {
    await fresh.close();
  }
});

test(`${J} #7 asks for a signature while the provider is down: refused with the provider named, in words; nothing signed or sent`, async ({
  page,
}) => {
  const { who, address, credential } = walletState();
  await device(page, [credential]);
  await disconnectVenue(who, address);
  // Every call the page makes to the provider, and how the stack answered it.
  const tried = [];
  page.on('response', (r) => {
    const p = new URL(r.url()).pathname;
    // The wallet room's chain reads (`/client/rpc`, read-only: J-wallet-24's deposit panel) ask the provider for no
    // signature and no passkey, so they are not counted; every other provider call is.
    if (p.startsWith('/__test-wallet-provider/') && p !== '/__test-wallet-provider/client/rpc') tried.push([p, r.status()]);
  });
  await openRoom(page, who);
  await expect(panel(page).locator('[data-embedded-address]')).toHaveText(address);
  // The provider goes down on the stack: its process (local-test-stack.mjs `test-wallet-provider`) is stopped, so the
  // page's provider path finds nothing behind it. It is started again after, with its state file (the wallet) kept.
  await stopService('test-wallet-provider');
  try {
    await page.getByRole('button', { name: 'Connect to the venue' }).click();
    await expect(page.getByText('Your wallet provider is not answering', { exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(`${PROVIDER} is not answering. Nothing was made, signed or sent. Try again in a moment.`)).toBeVisible();
    await expect(page.getByText('wallet.embedded_provider_down')).toBeVisible();
  } finally {
    await startService('test-wallet-provider');
  }
  // It stopped at the provider's first call, which found the provider gone: nothing was signed, and no connection was
  // asked for.
  expect(tried).toEqual([['/__test-wallet-provider/client/challenge', 502]]);
  expect(await venueConnections(who)).toEqual([]);
  // The venue's own record: nothing was sent to it, no key given, no order, no deposit.
  expect(await onVenue(address), 'nothing signed or sent reaches the venue').toEqual(NOTHING_ON_VENUE);
});

/** The stack's TEST venue (local-test-stack.mjs PORTS['test-venue']). */
const TEST_VENUE = stackUrl('test-venue');
const VENUE_NAME = 'Venue simulator';

/** One call to the TEST venue: its JSON answer. Amounts travel as decimal strings. */
async function testVenue(path, body) {
  const res = await fetch(`${TEST_VENUE}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json();
  expect(res.status, JSON.stringify(json)).toBe(200);
  return json;
}
const venueAccount = async (owner) => ({ venueId: (await testVenue('/venue')).venue.id, owner: owner.toLowerCase(), subAccount: null });
/** The venue's own list of agents on the person's main account. */
const venueAgents = async (owner) => (await testVenue('/agents', { account: await venueAccount(owner) })).value;
/** The names svc-trade approves session keys under, one per sign-in (session-key.ts `SESSION_KEY_NAMES`): the venue
 * takes an expiry only on a named agent, and a new key under a name replaces the last one under it. */
const SESSION_KEY_NAMES = ['trading-session', 'trade-session2', 'trade-session3'];
/** The session keys the venue lists on the person's main account, in address order. */
const sessionAgents = async (owner) =>
  (await venueAgents(owner))
    .filter((a) => SESSION_KEY_NAMES.includes(a.name))
    .map((a) => a.address)
    .sort();
const sorted = (...keys) => [...keys].sort();

const sessionPanel = (page) => page.locator('[data-panel="trading-session"]');
/** Every wallet signature asked of the provider on this page: one passkey prompt each (the challenge is not one). */
function walletPrompts(page) {
  const asked = [];
  page.on('request', (r) => {
    const p = new URL(r.url()).pathname;
    // A chain read (`/client/rpc`, read-only) asks for no passkey, so it is no prompt.
    if (p.startsWith('/__test-wallet-provider/client/') && !p.endsWith('/challenge') && !p.endsWith('/rpc')) asked.push(p);
  });
  return asked;
}
/** Every 64-hex run in `text`, at every offset, that is the private key for `address`. */
function keysFor(address, text) {
  const found = [];
  for (const run of String(text)
    .toLowerCase()
    .match(/[0-9a-f]{64,}/g) ?? []) {
    for (let i = 0; i + 64 <= run.length; i += 1) {
      const candidate = `0x${run.slice(i, i + 64)}`;
      try {
        if (privateKeyToAccount(candidate).address.toLowerCase() === address.toLowerCase()) found.push(candidate);
      } catch {
        /* not a valid key */
      }
    }
  }
  return found;
}
/**
 * The session key for `address` wherever page script can read it back in this tab: its sessionStorage and localStorage.
 * The page keeps the key in its memory only, so this is always empty.
 */
const keyReadableInTab = async (page, address) =>
  keysFor(
    address,
    await page.evaluate(() =>
      [sessionStorage, localStorage]
        .flatMap((store) => Array.from({ length: store.length }, (_, i) => `${store.key(i)}=${store.getItem(store.key(i))}`))
        .join('\n'),
    ),
  );

async function startSession(page) {
  await sessionPanel(page)
    .getByRole('button', { name: /^Start (trading session|a new session)$/ })
    .click();
  await expect(sessionPanel(page)).toHaveAttribute('data-session-state', 'on', { timeout: 30_000 });
  return (await sessionPanel(page).locator('[data-session-key]').textContent()).trim();
}

test(`${J} #8 starts a trading session and places two orders: one approval after the passkey for a fresh session key that trades and never withdraws, with its expiry; both orders signed by it with no second prompt; signing out or the expiry ends it, and the next session approves a new key, never an old one again`, async ({
  page,
  browser,
  stepPicture,
}) => {
  test.setTimeout(600_000);
  const s0 = walletState();
  const { who, address, walletId, credential } = s0;
  // Trading on the venue needs a verified account (the trade jurisdiction's tier); the journey's person verifies once.
  if (!s0.verified) {
    // verify() acts as the signed-in person, so this fresh page signs in first (it signs out again after).
    await signIn(page, who);
    await verify(page, who);
    run.write({ verified: true });
  }
  const client = await api(who);
  // The person's venue account starts with TEST USDC, by the TEST venue's deposit control (a labelled stand-in for
  // the deposit journey).
  const runId = process.env.JOURNEY_RUN_ID ?? 'local';
  await testVenue('/test/deposit', {
    account: await venueAccount(address),
    asset: 'USDC',
    amount: '1000',
    depositRef: `j-wallet-22:${runId}:${client.userId}:usdc`,
  });

  const phone = await device(page, [credential]);
  // Each passkey request the page makes of the browser: one per prompt the person answers. The authenticator's own
  // count is not one per prompt: with the wallet's two bound passkeys (#5 added the recovery one) Chromium's virtual
  // authenticator signs twice for a single request, so the prompt is counted where the page asks.
  await page.addInitScript(() => {
    const get = navigator.credentials.get.bind(navigator.credentials);
    window.__passkeyRequests = [];
    navigator.credentials.get = (options) => {
      window.__passkeyRequests.push((options?.publicKey?.allowCredentials ?? []).length);
      return get(options);
    };
  });
  const passkeyRequests = () => page.evaluate(() => window.__passkeyRequests.length);
  const signCount = async () => (await phone.held()).find((c) => c.credentialId === credential.credentialId).signCount;
  // The provider signs nothing for this wallet without a passkey assertion.
  const bare = await page.request.post(`${PASSKEY_ORIGIN}/__test-wallet-provider/client/signtyped`, {
    data: { walletId, payload: { typedData: {} } },
  });
  expect(bare.status(), 'a typed-data signature with no passkey assertion is refused').toBeGreaterThanOrEqual(400);
  // The device reports its credential id in base64, the page sends it in base64url.
  const bound = Buffer.from(credential.credentialId, 'base64').toString('base64url');
  const signedTyped = [];
  page.on('request', (r) => {
    if (new URL(r.url()).pathname === '/__test-wallet-provider/client/signtyped') signedTyped.push(r.postDataJSON());
  });
  const prompts = walletPrompts(page);
  const prepares = [];
  const submits = [];
  const answers = [];
  page.on('request', (r) => {
    const p = new URL(r.url()).pathname;
    if (p === '/api/v1/venue/prepare') prepares.push(r.postDataJSON());
    if (p === '/api/v1/venue/submit') submits.push(r.postDataJSON());
  });
  page.on('response', async (r) => {
    if (new URL(r.url()).pathname === '/api/v1/venue/submit') answers.push(await r.json().catch(() => null));
  });
  await openRoom(page, who);
  const panel = sessionPanel(page);
  await expect(panel.getByText(`Venue: ${VENUE_NAME}`)).toBeVisible({ timeout: 20_000 });
  await expect(panel.getByText(/\btest(?:net| network)\b|sandbox/i), NO_VISIBLE_TEST).toHaveCount(0);
  // Our builder fee is approved once per account by the wallet (its own approval, before any order).
  const approveFee = panel.getByRole('button', { name: 'Approve the builder fee' });
  await expect(panel.locator('[data-builder-approved]').or(approveFee)).toBeVisible({ timeout: 20_000 });
  if (await approveFee.isVisible()) {
    await panel.getByRole('button', { name: 'Approve the builder fee' }).click();
    await expect(panel.locator('[data-builder-approved]')).toBeVisible({ timeout: 30_000 });
  }
  await expect(
    panel.getByText(
      `Start a session to trade on ${VENUE_NAME}. Your wallet signs one approval, after your passkey, for a new session key made on this device. The key can place and cancel orders and can never withdraw. It ends at its expiry, when you end the session, or when you sign out.`,
    ),
  ).toBeVisible();

  // ── One approval, after the passkey, for a fresh key with its expiry ────────────────────────────────────────────
  prompts.length = 0;
  signedTyped.length = 0;
  const passkeysBefore = await signCount();
  const requestsBefore = await passkeyRequests();
  const startedAt = Date.now();
  const first = await startSession(page);
  expect(prompts).toEqual(['/__test-wallet-provider/client/signtyped']);
  expect(first).toMatch(/^0x[0-9a-f]{40}$/);
  // After the passkey: the page asked for it once, the device answered, and the one approval the page sent the provider
  // carried that assertion, from the wallet's bound passkey, over typed data that approves this session key.
  expect(await passkeyRequests()).toBe(requestsBefore + 1);
  expect(await signCount()).toBeGreaterThan(passkeysBefore);
  expect(signedTyped).toHaveLength(1);
  expect(signedTyped[0]).toMatchObject({ walletId, assertion: { credentialId: bound } });
  expect(JSON.stringify(signedTyped[0].payload).toLowerCase()).toContain(first.slice(2));
  expect(first).not.toBe(address.toLowerCase());
  await expect(panel.getByText(`Session on. Your session key can trade on ${VENUE_NAME} and can never withdraw.`)).toBeVisible();
  const expiresAt = Date.parse(await panel.getByTestId('session-expires').getAttribute('datetime'));
  expect(expiresAt).toBeGreaterThan(startedAt);
  expect(expiresAt).toBeLessThanOrEqual(Date.now() + 8 * 60 * 60 * 1000);
  // The venue's own record: the key is approved on the person's account, under the session key's name, with that expiry.
  const listed = (await venueAgents(address)).find((a) => a.address === first);
  expect(listed).toEqual({ address: first, name: expect.any(String), validUntil: new Date(expiresAt).toISOString() });
  expect(SESSION_KEY_NAMES).toContain(listed.name);
  // The key is in the tab's memory only: no page script can read it back from the tab's storage.
  expect(await keyReadableInTab(page, first)).toEqual([]);
  // INTAFACED holds the address and the venue's answer, never the key: nothing in its record is the key for that address.
  const record = await client.get(`/api/v1/venue/session?owner=${address.toLowerCase()}`);
  expect(record.status).toBe(200);
  expect(keysFor(first, JSON.stringify(record.body))).toEqual([]);

  // ── Two orders, signed by the session key, with no second prompt ────────────────────────────────────────────────
  const ordersBefore = (await testVenue('/open-orders', { account: await venueAccount(address) })).value.length;
  // A resting TEST buy inside the TEST venue's published price band (95% around its BTC-USDC book's middle, 60000):
  // the venue refuses a limit price outside it (`price_outside_venue_band`), so the ticket names its market and price.
  await panel.getByLabel(/^Market\b/).selectOption('BTC-USDC');
  await panel.getByLabel('Limit price', { exact: true }).fill('59000');
  for (const n of [1, 2]) {
    await panel.getByRole('button', { name: 'Place order' }).click();
    await expect(panel.locator('[data-session-orders] li')).toHaveCount(n, { timeout: 20_000 });
  }
  await expect(panel.getByText(`Order on ${VENUE_NAME}: open. Signed by your session key, with no passkey.`)).toBeVisible();
  await stepPicture(page);
  expect(prompts).toHaveLength(1);
  expect(await passkeyRequests(), 'the two orders asked for no passkey').toBe(requestsBefore + 1);
  const orderPrepares = prepares.filter((b) => b.intent?.kind === 'place_order');
  expect(orderPrepares.map((b) => b.signer)).toEqual([
    { role: 'agent', address: first },
    { role: 'agent', address: first },
  ]);
  const orderKeys = orderPrepares.map((b) => b.intent.clientOrderKey);
  expect(new Set(orderKeys).size).toBe(2);
  for (const key of orderKeys) expect(submits.find((b) => b.actionKey === key)?.signature.signedBy).toBe(first);
  // The venue verified each signature against the session key and holds both orders.
  expect((await testVenue('/open-orders', { account: await venueAccount(address) })).value.length).toBe(ordersBefore + 2);

  // ── The session key can never withdraw ─────────────────────────────────────────────────────────────────────────
  const usdcBefore = (await testVenue('/balances', { account: await venueAccount(address) })).value.find((b) => b.asset === 'USDC');
  const withdraw = await client.post('/api/v1/venue/prepare', {
    owner: address.toLowerCase(),
    signer: { role: 'agent', address: first },
    intent: {
      kind: 'withdraw',
      asset: 'USDC',
      amount: '10',
      destination: address.toLowerCase(),
      withdrawalKey: `withdraw:${client.userId}:j-wallet-22-8`,
    },
  });
  expect(withdraw.status).toBe(422);
  expect(withdraw.body.intafacedCode).toBe('trade.venue.agent_not_permitted');
  expect((await testVenue('/balances', { account: await venueAccount(address) })).value.find((b) => b.asset === 'USDC')).toEqual(
    usdcBefore,
  );

  // ── The expiry ends it: an order signed by the expired key is refused, and a new session is offered ─────────────
  expect((await testVenue('/test/expire-agent', { account: await venueAccount(address), agentAddress: first })).expired).toBe(true);
  await panel.getByRole('button', { name: 'Place order' }).click();
  await expect(
    panel.getByText(
      'Your session key can no longer trade. Start a new session to keep trading. Reference · trade.venue.signer_not_authorised',
    ),
  ).toBeVisible({
    timeout: 20_000,
  });
  await expect(panel.getByText('Your trading session ended at its expiry. Start a new session to keep trading.')).toBeVisible();
  expect((await testVenue('/open-orders', { account: await venueAccount(address) })).value.length).toBe(ordersBefore + 2);
  expect(prompts).toHaveLength(1);

  // ── The next session approves a new key. Its answer is lost on the way back: read back from the venue's agents ──
  await testVenue('/test/lose-answers', { account: await venueAccount(address), count: 1 });
  answers.length = 0;
  const second = await startSession(page);
  expect(second).not.toBe(first);
  // The approval's answer came back not definite; the room read the session back from the venue's agents and shows
  // it on, with no second prompt.
  expect(answers.at(-1)?.outcome).toEqual({ definite: false, reason: 'timeout' });
  expect(prompts).toHaveLength(2);
  expect(await sessionAgents(address)).toEqual([second]);

  // ── A second device's session runs beside the first: each trades with its own key, with no new session ──
  const other = await browser.newContext({ baseURL: PASSKEY_ORIGIN });
  try {
    const b = await other.newPage();
    // The bearer of b's current sign-in, as its own requests send it: an order the test prepares "on b" is b's sign-in's.
    let bBearer = null;
    b.on('request', (r) => {
      const auth = r.headers().authorization;
      if (auth && new URL(r.url()).pathname.startsWith('/api/v1/venue/')) {
        bBearer = { url: new URL(r.url()).origin, origin: r.headers().origin ?? new URL(b.url()).origin, auth };
      }
    });
    const asB = async (route, body) => {
      const res = await b.request.post(`${bBearer.url}${route}`, {
        headers: { authorization: bBearer.auth, origin: bBearer.origin },
        data: body,
      });
      return { status: res.status(), body: await res.json().catch(() => null) };
    };
    await device(b, [credential]);
    const bPrompts = walletPrompts(b);
    await openRoom(b, who);
    await expect(sessionPanel(b).getByText(`Venue: ${VENUE_NAME}`)).toBeVisible({ timeout: 20_000 });
    const third = await startSession(b);
    expect(bPrompts).toEqual(['/__test-wallet-provider/client/signtyped']);
    expect([first, second]).not.toContain(third);
    // The venue lists both devices' keys, each under its own name: the second device's took nothing from the first.
    expect(await sessionAgents(address)).toEqual(sorted(second, third));
    const names = (await venueAgents(address)).filter((a) => [second, third].includes(a.address)).map((a) => a.name);
    expect(new Set(names).size).toBe(2);
    // Each device places an order with its own key, then the first again: no prompt on either, and no new session.
    const bothBefore = (await testVenue('/open-orders', { account: await venueAccount(address) })).value.length;
    const placedOn = async (p, n) => {
      await sessionPanel(p).getByRole('button', { name: 'Place order' }).click();
      await expect(sessionPanel(p).locator('[data-session-orders] li')).toHaveCount(n, { timeout: 20_000 });
      await expect(sessionPanel(p).getByText(`Order on ${VENUE_NAME}: open. Signed by your session key, with no passkey.`)).toBeVisible();
    };
    const aPlaced = await sessionPanel(page).locator('[data-session-orders] li').count();
    await placedOn(page, aPlaced + 1);
    await sessionPanel(b)
      .getByLabel(/^Market\b/)
      .selectOption('BTC-USDC');
    await sessionPanel(b).getByLabel('Limit price', { exact: true }).fill('59000');
    await placedOn(b, 1);
    await placedOn(page, aPlaced + 2);
    await expect(sessionPanel(page).locator('[data-session-key]')).toHaveText(second);
    await expect(sessionPanel(b).locator('[data-session-key]')).toHaveText(third);
    expect(prompts).toHaveLength(2);
    expect(bPrompts).toHaveLength(1);
    expect((await testVenue('/open-orders', { account: await venueAccount(address) })).value.length).toBe(bothBefore + 3);
    // The first device's session is still on, and the account has room left: a third sign-in's start would end neither.
    await expect(sessionPanel(page)).toHaveAttribute('data-session-state', 'on');
    const thirdSignIn = await client.get(`/api/v1/venue/session?owner=${address.toLowerCase()}`);
    expect(thirdSignIn.body.next).toEqual({ replaces: null });

    // ── Ending the session revokes the key on the venue; an order signed by it is refused ─────────────────────────
    await expect(sessionPanel(b).locator('[data-session-key]')).toHaveText(third);
    expect(await keyReadableInTab(b, third)).toEqual([]);
    await sessionPanel(b).getByRole('button', { name: 'End trading session' }).click();
    await expect(
      sessionPanel(b).getByText('You ended your trading session. Its key is revoked on the venue and is never approved again.'),
    ).toBeVisible({ timeout: 30_000 });
    expect(bPrompts).toHaveLength(2);
    // Only the second device's key is revoked: the first device's session trades on.
    expect(await sessionAgents(address)).toEqual([second]);
    await expect(sessionPanel(b)).not.toHaveAttribute('data-session-state', 'on');
    expect(await keyReadableInTab(b, third)).toEqual([]);
    // Prepared in the sign-in that started the session, so the venue itself refuses the revoked key.
    const after = await asB('/api/v1/venue/prepare', {
      owner: address.toLowerCase(),
      signer: { role: 'agent', address: third },
      intent: {
        kind: 'place_order',
        symbol: 'BTC-USDC',
        side: 'buy',
        type: 'limit',
        amount: '0.001',
        price: '59000',
        timeInForce: 'GTC',
        reduceOnly: false,
        clientOrderKey: `order:${client.userId}:j-wallet-22-8:revoked`,
        builderFee: null,
      },
    });
    expect(after.status).toBe(422);
    expect(after.body.intafacedCode).toBe('trade.venue.signer_not_authorised');

    // ── Signing out ends it for the device: the next sign-in has no session, and starts a new key ─────────────────
    const fourth = await startSession(b);
    expect(bPrompts).toHaveLength(3);
    const signedOutBearer = bBearer.auth;
    // Signed out the way the person does it: the account menu's Sign out, on the page holding the session.
    await b.getByRole('button', { name: 'Account menu', exact: true }).click();
    await b.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(b.getByRole('button', { name: 'Account menu', exact: true })).toHaveCount(0, { timeout: 20_000 });
    await openRoom(b, who);
    await expect(sessionPanel(b).getByRole('button', { name: 'Start trading session' })).toBeVisible({ timeout: 20_000 });
    await expect(sessionPanel(b).locator('[data-session-key]')).toHaveCount(0);
    // The key from before the sign-out is dropped, never used again, and was never readable from the tab's storage.
    expect(await keyReadableInTab(b, fourth)).toEqual([]);
    // The key from before the sign-out signs nothing now, before any new session and while the venue still lists it: an
    // order signed by it, prepared in the new sign-in, is refused.
    expect(await sessionAgents(address)).toEqual(sorted(second, fourth));
    await expect.poll(() => bBearer.auth !== signedOutBearer || null, { timeout: 20_000 }).toBe(true);
    const afterSignOut = await asB('/api/v1/venue/prepare', {
      owner: address.toLowerCase(),
      signer: { role: 'agent', address: fourth },
      intent: {
        kind: 'place_order',
        symbol: 'BTC-USDC',
        side: 'buy',
        type: 'limit',
        amount: '0.001',
        price: '59000',
        timeInForce: 'GTC',
        reduceOnly: false,
        clientOrderKey: `order:${client.userId}:j-wallet-22-8:signed-out`,
        builderFee: null,
      },
    });
    expect(afterSignOut.status, JSON.stringify(afterSignOut.body)).toBe(403);
    expect(afterSignOut.body.intafacedCode).toBe('trade.venue_session_signed_out');
    const fifth = await startSession(b);
    expect(bPrompts).toHaveLength(4);
    // The new session took the signed-out key's place: the venue no longer lists it, and the first device's key stays.
    expect(await sessionAgents(address)).toEqual(sorted(second, fifth));
    const used = [first, second, third, fourth, fifth];
    expect(new Set(used).size).toBe(5);

    // ── Never an old key again: each one is refused, and the venue's list never shows it again ────────────────────
    for (const old of [first, second, third, fourth]) {
      const again = await client.post('/api/v1/venue/session/start', { owner: address.toLowerCase(), agentAddress: old });
      expect(again.status, JSON.stringify(again.body)).toBe(409);
      expect(again.body.intafacedCode).toBe('trade.venue_session_key_reused');
    }
    expect(await sessionAgents(address)).toEqual(sorted(second, fifth));
    await sessionPanel(b).getByRole('button', { name: 'End trading session' }).click();
    await expect(
      sessionPanel(b).getByText('You ended your trading session. Its key is revoked on the venue and is never approved again.'),
    ).toBeVisible({
      timeout: 30_000,
    });
  } finally {
    await other.close();
  }
});

/** The name the page announces the person's TEST wallet under (EIP-6963), for every room that offers a browser wallet. */
const ANNOUNCED = 'INTAFACED wallet';

test(`${J} outside: the wallet is a browser wallet for the rest of the app: Money's wallet panel offers Connect ${ANNOUNCED} and connects it, and the futures desk places and cancels an order it signs after the passkey`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(300_000);
  const s0 = walletState();
  const { who, address, credential } = s0;
  if (!s0.verified) {
    await signIn(page, who);
    await verify(page, who);
    run.write({ verified: true });
  }
  const owner = address.toLowerCase();
  await device(page, [credential]);
  const prompts = walletPrompts(page);
  const submits = [];
  page.on('request', (r) => {
    if (new URL(r.url()).pathname === '/api/v1/venue/submit') submits.push(r.postDataJSON());
  });
  // Straight to Money: Home connects the person's own wallet by itself, and when it is quicker than the walk, Money has nothing left to connect.
  await signIn(page, who, '/money');

  // Money's wallet panel offers the person's own wallet by name, and connecting it asks no passkey.
  const wallet = page.getByTestId('venue-wallet').first();
  const connect = wallet.getByRole('button', { name: `Connect ${ANNOUNCED}`, exact: true });
  await expect(connect).toBeVisible({ timeout: 30_000 });
  await expect(wallet).not.toContainText('No wallet found in this browser');
  await connect.click();
  await expect(wallet.getByTestId('venue-wallet-address')).toHaveText(owner);
  await stepPicture(page);
  expect(prompts).toEqual([]);

  // The futures desk finds it connected, with no second Connect, and its order is signed by the wallet after the passkey.
  await page.goto('/trade/futures');
  await expect(page.getByTestId('venue-header')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('venue-wallet-address').first()).toHaveText(owner, { timeout: 20_000 });
  const before = (await testVenue('/open-orders', { account: await venueAccount(address) })).value.length;
  // The contract's leverage is a signed setting on the venue, before the first order: the wallet signs it, after the passkey.
  const margin = page.getByTestId('venue-margin');
  const sign = () =>
    page
      .getByRole('dialog', { name: 'Check before you sign', exact: true })
      .getByRole('button', { name: 'Continue in wallet', exact: true })
      .click();
  await page
    .getByRole('button', { name: /^BTC-PERP · / })
    .first()
    .click();
  const leverage = margin.getByTestId('venue-leverage-current');
  await expect(leverage).toHaveText(/^(None set on the venue|Set on the venue)/, { timeout: 20_000 });
  if ((await leverage.textContent()).startsWith('None set')) {
    await margin.locator('[data-mode="isolated"] input').check();
    await margin.getByRole('textbox', { name: 'Leverage (times)', exact: true }).fill('10');
    await margin.getByRole('button', { name: 'Sign this leverage setting', exact: true }).click();
    await sign();
    await expect(margin.getByTestId('venue-outcome')).toContainText('The venue accepted it.', { timeout: 20_000 });
    await expect(leverage).toHaveText('Set on the venue: 10x, Isolated', { timeout: 20_000 });
    expect(prompts).toEqual(['/__test-wallet-provider/client/signtyped']);
    expect(submits.at(-1)?.signature.signedBy).toBe(owner);
    prompts.length = 0;
  }
  const ticket = page.getByTestId('venue-ticket');
  await page
    .getByRole('button', { name: /^BTC-PERP · / })
    .first()
    .click();
  await ticket.getByRole('button', { name: 'Long', exact: true }).click();
  await ticket.getByRole('combobox', { name: 'Order type', exact: true }).click();
  await ticket.getByRole('option', { name: 'Limit', exact: true }).click();
  await ticket.getByRole('textbox', { name: 'Size (BTC)', exact: true }).fill('0.001');
  await ticket.getByRole('textbox', { name: 'Price', exact: true }).fill('59000');
  await moreOrderOptions(ticket);
  const asset = ticket.getByRole('combobox', { name: 'Margin asset', exact: true });
  if (await asset.isVisible()) await asset.selectOption('USDC');
  await ticket.getByRole('button', { name: 'Review long', exact: true }).click();
  const review = page.getByTestId('venue-review');
  // Our builder fee, when this account has not approved it yet: the wallet signs that approval too, after the passkey.
  const approve = review.getByRole('button', { name: 'Approve in wallet', exact: true });
  await expect(review.getByRole('button', { name: /^(Open|Place) long/ })).toBeVisible();
  if (await approve.isVisible()) {
    await approve.click();
    await sign();
    await expect(approve).toHaveCount(0, { timeout: 20_000 });
    expect(prompts).toEqual(['/__test-wallet-provider/client/signtyped']);
    expect(submits.at(-1)?.signature.signedBy).toBe(owner);
    prompts.length = 0;
  }
  await review.getByRole('button', { name: /^(Open|Place) long/ }).click();
  await sign();
  await expect(review.getByTestId('venue-outcome').last()).toContainText('Open on the venue.', { timeout: 30_000 });
  await review.getByRole('button', { name: 'Back', exact: true }).click();
  await page.getByTestId('venue-blotter').getByRole('button', { name: 'Open orders', exact: true }).click();
  // The person's only BTC-PERP order (#8's two rest on the spot market).
  const rows = page.getByTestId('venue-open-orders').locator('tbody tr').filter({ hasText: 'BTC-PERP' });
  await expect(rows).toHaveCount(1, { timeout: 30_000 });
  expect(prompts).toEqual(['/__test-wallet-provider/client/signtyped']);
  expect(submits.at(-1)?.signature.signedBy).toBe(owner);
  expect((await testVenue('/open-orders', { account: await venueAccount(address) })).value.length).toBe(before + 1);

  // Cancel: one more signature by the wallet, after the passkey, and the venue holds the order no more.
  await rows.first().getByRole('button', { name: 'Cancel', exact: true }).click();
  await sign();
  await expect(rows).toHaveCount(0, { timeout: 30_000 });
  expect(prompts).toEqual(['/__test-wallet-provider/client/signtyped', '/__test-wallet-provider/client/signtyped']);
  // The desk drops the row as soon as the venue confirms the cancel; a real venue's own list can lag one read behind it.
  await expect
    .poll(async () => (await testVenue('/open-orders', { account: await venueAccount(address) })).value.length, { timeout: 15_000 })
    .toBe(before);
});

/**
 * A trader who opened a position with their INTAFACED wallet comes back in a new tab: the desk shows it, with the account
 * value and the full ticket, and asks for no "Switch your wallet to the venue's network". Each new tab starts the
 * wallet on the app's network (its network is kept in the tab's own storage), so the desk puts it on its own. A TEST maker
 * (another TEST trader on the TEST venue, as J-derivatives-02 #6 seeds one) rests a BTC-PERP ask, the person's wallet
 * signs a long that fills it, and a new tab of the same browser reads the position with nothing pressed.
 */
test(`${J} outside: a position the wallet opened shows on the futures desk in a new tab, with no press to switch the wallet's network`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(300_000);
  const s0 = walletState();
  const { who, address, credential } = s0;
  if (!s0.verified) {
    await signIn(page, who);
    await verify(page, who);
    run.write({ verified: true });
  }
  const owner = address.toLowerCase();
  const runId = process.env.JOURNEY_RUN_ID ?? 'local';
  const client = await api(who);
  await testVenue('/test/deposit', {
    account: await venueAccount(address),
    asset: 'USDC',
    amount: '1000',
    depositRef: `j-wallet-22:${runId}:${client.userId}:usdc:new-tab`,
  });
  const SYMBOL = 'BTC-PERP';
  // The TEST venue's BTC-PERP book already holds the TEST market maker's quotes, so the maker's ask rests just above its
  // best bid (whole tens, so on the market's tick) and the long is priced at the best ask then on the book.
  const book = async () => (await testVenue('/book', { symbol: SYMBOL, depth: 1 })).value;
  const tens = (n) => String(Math.ceil(n / 10) * 10);
  const bestBid = Number((await book()).bids[0]?.price ?? 59_000);
  const ASK = tens(bestBid * 1.002);
  const makerName = `jw22-new-tab-maker-${randomBytes(4).toString('hex')}`;
  const maker = otherTraderKey(makerName).address.toLowerCase();
  expect(await testDeposit(maker, 'USDC', '50000', `84532:0x${randomBytes(32).toString('hex')}:0`)).toBe(true);
  expect(
    await otherTraderRun(makerName, { kind: 'update_leverage', symbol: SYMBOL, leverageBps: 100_000, marginMode: 'isolated' }),
  ).toMatchObject({ accepted: true });
  const askKey = `order:maker:ask:${randomBytes(4).toString('hex')}`;
  expect(
    await otherTraderRun(makerName, {
      kind: 'place_order',
      symbol: SYMBOL,
      side: 'sell',
      type: 'limit',
      amount: '0.001',
      price: ASK,
      timeInForce: 'GTC',
      reduceOnly: false,
      clientOrderKey: askKey,
      builderFee: null,
    }),
  ).toMatchObject({ accepted: true, order: { status: 'open' } });

  try {
    await device(page, [credential]);
    const prompts = walletPrompts(page);
    await signIn(page, who);
    await page.goto('/trade/futures');
    await expect(page.getByTestId('venue-header')).toBeVisible({ timeout: 30_000 });
    // The desk connects the person's own wallet and puts it on the venue's network itself: no Switch to press.
    await expect(page.getByTestId('venue-wallet-address').first()).toHaveText(owner, { timeout: 20_000 });
    await expect(page.getByTestId('venue-next-step-wallet')).toHaveCount(0);
    const sign = () =>
      page
        .getByRole('dialog', { name: 'Check before you sign', exact: true })
        .getByRole('button', { name: 'Continue in wallet', exact: true })
        .click();
    await page
      .getByRole('button', { name: /^BTC-PERP · / })
      .first()
      .click();
    const margin = page.getByTestId('venue-margin');
    const leverage = margin.getByTestId('venue-leverage-current');
    await expect(leverage).toHaveText(/^(None set on the venue|Set on the venue)/, { timeout: 20_000 });
    if ((await leverage.textContent()).startsWith('None set')) {
      await margin.locator('[data-mode="isolated"] input').check();
      await margin.getByRole('textbox', { name: 'Leverage (times)', exact: true }).fill('10');
      await margin.getByRole('button', { name: 'Sign this leverage setting', exact: true }).click();
      await sign();
      await expect(leverage).toHaveText('Set on the venue: 10x, Isolated', { timeout: 20_000 });
    }
    const ticket = page.getByTestId('venue-ticket');
    await ticket.getByRole('button', { name: 'Long', exact: true }).click();
    await ticket.getByRole('combobox', { name: 'Order type', exact: true }).click();
    await ticket.getByRole('option', { name: 'Limit', exact: true }).click();
    await ticket.getByRole('textbox', { name: 'Size (BTC)', exact: true }).fill('0.001');
    // A buy limit a little above the best ask fills at the best ask; the venue's band is far wider.
    const price = tens(Number((await book()).asks[0].price) * 1.005);
    await ticket.getByRole('textbox', { name: 'Price', exact: true }).fill(price);
    await moreOrderOptions(ticket);
    const asset = ticket.getByRole('combobox', { name: 'Margin asset', exact: true });
    if (await asset.isVisible()) await asset.selectOption('USDC');
    await ticket.getByRole('button', { name: 'Review long', exact: true }).click();
    const review = page.getByTestId('venue-review');
    const approve = review.getByRole('button', { name: 'Approve in wallet', exact: true });
    await expect(review.getByRole('button', { name: /^(Open|Place) long/ })).toBeVisible();
    if (await approve.isVisible()) {
      await approve.click();
      await sign();
      await expect(approve).toHaveCount(0, { timeout: 20_000 });
    }
    await review.getByRole('button', { name: /^(Open|Place) long/ }).click();
    await sign();
    await expect(review.getByTestId('venue-outcome').last()).toContainText('Filled on the venue.', { timeout: 30_000 });
    // The venue's own record: the person's wallet holds a BTC-PERP long.
    await expect
      .poll(async () => (await venueRecord(owner, '/positions')).value.find((p) => p.symbol === SYMBOL)?.size ?? null, {
        timeout: 20_000,
      })
      .not.toBeNull();
    const size = (await venueRecord(owner, '/positions')).value.find((p) => p.symbol === SYMBOL).size;
    expect(prompts.length, 'every signature was the wallet’s, after the passkey').toBeGreaterThan(0);

    // A new tab of the same browser: its own tab storage is empty. The position shows there with nothing pressed.
    const tab = await page.context().newPage();
    const tabPrompts = walletPrompts(tab);
    await tab.goto('/trade/futures');
    await expect(tab.getByTestId('venue-header')).toBeVisible({ timeout: 30_000 });
    await tab
      .getByRole('button', { name: /^BTC-PERP · / })
      .first()
      .click();
    const row = tab.getByTestId('venue-positions').locator(`tr[data-symbol="${SYMBOL}"]`);
    await expect(row).toBeVisible({ timeout: 12_000 });
    await expect(row.locator('[data-cell="size"]')).toHaveText(size);
    await expect(tab.getByTestId('venue-account')).toBeVisible();
    await expect(tab.getByTestId('venue-ticket')).toBeVisible();
    await expect(tab.getByTestId('venue-next-step-wallet')).toHaveCount(0);
    await expect(tab.getByText('Your open positions show here.', { exact: true })).toHaveCount(0);
    expect(tabPrompts, 'reading the position asks the wallet nothing').toEqual([]);
    await stepPicture(tab);
  } finally {
    await otherTraderRun(makerName, { kind: 'cancel_order', symbol: SYMBOL, clientOrderKey: askKey }).catch(() => undefined);
  }
});
