// World: book, restart
import { keccak256, toHex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { test, expect } from './journey.mjs';
import { signIn, signUp, verify } from './desk.mjs';
import { journeyState, mailedCodes, nextMailedCode, stackUrl } from './stack.mjs';
import { PASSKEY_ORIGIN, virtualAuthenticator } from './identity-factors.mjs';
import { openRoom, recorded } from './embedded-wallet.mjs';
import { ledgerView } from './venue-door.mjs';
import { sameDecimal, testDeposit, testVenue, venueBalance, venueForThisFile, venueRecord } from './venue.mjs';
import { chainRpc } from './chain-node.mjs';
import { shownStamp } from './clock.mjs';

// J-wallet-27, in the running app: the person's post-quantum account. One test per step, titled "J-wallet-27 #<n>", run in
// order by one signed-up, verified TEST person whose embedded wallet #1 makes as J-wallet-22 does. The post-quantum keys are
// made on the separate signing page, on the app's `sign.` host, from passkeys that return the WebAuthn PRF extension
// (Chromium's virtual authenticator). The account is a contract on the stack's TEST chain, read here from the node itself.
// The whole file runs with the TEST venue door on (venue.mjs `venueForThisFile`): the post-quantum account's money is a
// venue account of its own, at the contract's address, and every figure of it is the TEST venue's, read from the venue
// itself. The TEST venue takes a one-time fee of TEST 1 USDC to open an account that has never held anything, as
// Hyperliquid does (packages/venue-sim TEST_VENUE_ACCOUNT_FEE).
// The person's own device is one tab kept open from #2 on (`ownDevice`): the post-quantum passkeys are made there, in its
// virtual authenticator, and a passkey copied out of an authenticator keeps no PRF secret, so every later approval is made
// on that same tab, as a person uses the one phone that holds their passkey.
// #5's waiting period runs on the TEST chain's own clock: the stack's factory gives new withdrawal addresses one minute
// (services/svc-protocol/scripts/seed-test-chain.ts TEST_PQ_ADDRESS_DELAY_SECONDS), where any network a person uses gives
// 48 hours, and the room labels it TEST.
// #6's withdrawal is the account's own spot send on the TEST venue (CoreWriter action 6), within the day's limit the stack's
// factory gives every account, TEST 50 USDC (seed-test-chain.ts TEST_PQ_DAY_LIMIT_WEI). The waited address has never held
// anything, so the TEST venue takes its one-time account fee of TEST 1 USDC from the account, on top of the 20.
// #7's wrong post-quantum signature is the TEST switch the step names, thrown here: the person's own passkey signs the
// withdrawal on the signing page, and one hex digit of that signature is changed in the link back to the app, so the
// account itself is handed a signature that is not theirs over this withdrawal.
// #8's other device is the one #2 made the backup passkey on: the first passkey's authenticator was removed there, and a
// passkey copied out of an authenticator keeps no PRF secret, so the device holding only the backup is this same tab, signed
// out and signed in afresh. The withdrawal goes to #5's address, whose venue account #6 opened, so no fee is taken.
// #9's HyperEVM side is the account's own address on the TEST chain, which stands in for the HyperEVM: a move there is the
// account's spot send to the USDC system address, which the TEST venue pays on the chain in TEST USD, the TEST chain's
// USDC (packages/venue-sim src/core-writer.ts), from the system address as HyperCore does. The withdrawal from there is the
// account's own token transfer to #5's address, within the same day's limit.
// Built: #1 to #9.
const J = 'J-wallet-27';
const run = journeyState(`${J}-${process.env.JOURNEY_RUN_ID ?? 'local'}`);
const SIGNING_ORIGIN = stackUrl('customer', 'sign.localhost');
const PUBLIC_KEY = /^0x[0-9a-f]{64}$/;
// PqAccount's getters (services/svc-protocol/contracts/pq/PqAccount.sol): owner(), mainKey(), backupKey().
const OWNER = '0x8da5cb5b';
const MAIN_KEY = '0xbb62e0d7';
const BACKUP_KEY = '0x7d729478';
// usableAt(address) and addressDelay(): when a withdrawal address becomes usable (chain seconds; 0 when not listed).
const USABLE_AT = '0x8dae937d';
const ADDRESS_DELAY = '0xed4c148d';
// leftToday(): what may still leave the account today, in the venue's 8-decimal wei; and the account's Withdrawn event.
const LEFT_TODAY = '0x3c594844';
const WITHDRAWN = '0x3d93fa88fa4229bb2750a42bff8333e85de87e880cb5c78828ab3374455b51b4';
const USDC_WEI = 10n ** 8n;
// The HyperEVM side (#9): the account's evmUsdc() and evmBalance() (8-decimal wei), the token's balanceOf(address) and
// Transfer, and the account's MovedToEvm and WithdrawnFromEvm events. HyperCore's system address for USDC.
const EVM_USDC = '0x1f8f76e4';
const EVM_BALANCE = '0xd70b7f92';
const BALANCE_OF = '0x70a08231';
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const MOVED_TO_EVM = '0x0b739c606b7a44635d604245acd608bb122a6d377ffeb4d80953615d231f88f4';
const WITHDRAWN_FROM_EVM = '0x9ec38a265806b1d326b663ffa3a34c2cce644d68255452292d4bb4aedd22427d';
const USDC_SYSTEM_ADDRESS = '0x2000000000000000000000000000000000000000';
/** A 32-byte word for an address, as a topic or a call's argument. */
const word = (address) => address.toLowerCase().slice(2).padStart(64, '0');
/** TEST USD, the TEST chain's USDC: 6 decimals. */
const TEST_USD = 10n ** 6n;

test.describe.configure({ mode: 'default' });
test.use({ baseURL: PASSKEY_ORIGIN });
venueForThisFile(test, 'on', { strict: false });

/** The person's own device from #2 on: its tab, and the authenticator that holds their backup post-quantum passkey. */
let device = null;
async function ownDevice(browser) {
  device ??= { page: await browser.newPage({ baseURL: PASSKEY_ORIGIN }), authenticator: null };
  return device.page;
}
test.afterAll(async () => {
  await device?.page.context().close();
});

const account = (page) => page.locator('[data-panel="post-quantum"]');
const passkey = (page, which) => page.locator(`[data-pq-passkey="${which}"]`);
const read = (address, data) => chainRpc('eth_call', [{ to: address, data }, 'latest']);
const DAY_SECONDS = 86_400n;
const LIMIT_STEPS_SECONDS = 900n;
async function startLimitStepsClearOfUtcMidnight() {
  const block = await chainRpc('eth_getBlockByNumber', ['latest', false]);
  const toMidnight = DAY_SECONDS - (BigInt(block.timestamp) % DAY_SECONDS);
  if (toMidnight >= LIMIT_STEPS_SECONDS) return;
  await chainRpc('evm_increaseTime', [`0x${(toMidnight + 1n).toString(16)}`]);
  await chainRpc('evm_mine');
}

/** From Security, as the person goes. */
async function openPostQuantum(page) {
  await page.goto('/uc/safe');
  const entry = page.getByRole('region', { name: 'Post-quantum account', exact: true });
  await entry.getByRole('link', { name: 'Post-quantum account', exact: true }).click();
  await expect(page).toHaveURL(/\/uc\/safe\/post-quantum$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Post-quantum account', exact: true })).toBeVisible();
}

async function openSheet(page, key) {
  await account(page).getByRole('button', { name: key, exact: true }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
}

test(`${J} #1 opens Security, then Post-quantum account: what it does in plain words, off until they turn it on, and no message ever asks them to move funds`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(240_000);
  // The person and their wallet, made as in J-wallet-22.
  const device = await virtualAuthenticator(page);
  const who = await signUp(page, 'jwallet27');
  await openRoom(page, who);
  await page.getByRole('button', { name: 'Create with a passkey', exact: true }).click();
  await expect(page.locator('[data-embedded-address]')).toHaveText(/^0x[0-9a-fA-F]{40}$/, { timeout: 20_000 });
  const { wallet } = await recorded(who);
  const { credentials } = await device.cdp.send('WebAuthn.getCredentials', { authenticatorId: device.authenticatorId });
  await verify(page, who);
  await signIn(page, who);
  run.reset({ who, owner: wallet.address, credential: credentials[0] });

  await openPostQuantum(page);
  await expect(account(page).locator('[data-pq-about] li')).toHaveText([
    'Your trading keeps its speed: orders are signed as they are today.',
    'Moving money out needs a post-quantum signature from your passkey.',
    'It is off until you turn it on.',
    'No banner, message or email ever asks you to move funds. If one does, it is not from us.',
  ]);
  await expect(account(page).locator('[data-pq-status="off"]')).toHaveText('Status: Off');
  await expect(account(page).locator('[data-pq-address]')).toHaveCount(0);
  await stepPicture(page);
});

test(`${J} #2 turns it on with their passkey, then adds their second passkey as the backup: the account's address and both passkeys able to approve; no backup passkey, or one that gives no PRF, is refused naming why`, async ({
  browser,
  stepPicture,
}) => {
  test.setTimeout(240_000);
  const { who, owner, credential } = run.read();
  if (!who) throw new Error(`${J} #1 made no person, so this step has no one to act as`);
  const page = await ownDevice(browser);
  const ledger = await ledgerView(who);
  await signIn(page, who);
  await openPostQuantum(page);

  // A device whose passkeys give no PRF: refused by name, and no passkey is added.
  const plain = await virtualAuthenticator(page);
  await page.getByRole('button', { name: 'Turn it on with my passkey', exact: true }).click();
  await expect(page).toHaveURL((url) => url.origin === SIGNING_ORIGIN);
  await page.getByRole('button', { name: 'Make my passkey', exact: true }).click();
  await expect(page.getByText('This passkey can’t make a post-quantum key', { exact: true })).toBeVisible();
  await expect(page.getByText('no_prf', { exact: true })).toBeVisible();
  await expect(passkey(page, 'main')).toHaveText('Not added');
  await plain.cdp.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId: plain.authenticatorId });

  // Their own device's passkey, and Turn it on with no backup: refused naming why, still on the signing page.
  const phone = await virtualAuthenticator(page, 'internal', { prf: true });
  await page.getByRole('button', { name: 'Make my passkey', exact: true }).click();
  await expect(passkey(page, 'main')).toHaveText('Added', { timeout: 60_000 });
  await page.getByRole('button', { name: 'Turn it on', exact: true }).click();
  await expect(page.getByText('Add a backup passkey first', { exact: true })).toBeVisible();
  await expect(page).toHaveURL((url) => url.origin === SIGNING_ORIGIN);

  // Their second passkey, on another device, is the backup.
  await phone.cdp.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId: phone.authenticatorId });
  const second = await virtualAuthenticator(page, 'internal', { prf: true });
  device.authenticator = second;
  await page.getByRole('button', { name: 'Add my backup passkey', exact: true }).click();
  await expect(passkey(page, 'backup')).toHaveText('Added', { timeout: 60_000 });
  await page.getByRole('link', { name: 'Turn it on', exact: true }).click();

  // Back in the app: their wallet, with its own passkey, approves the two keys.
  await expect(page).toHaveURL((url) => url.origin === PASSKEY_ORIGIN && url.pathname === '/uc/safe/post-quantum');
  await second.cdp.send('WebAuthn.addCredential', { authenticatorId: second.authenticatorId, credential });
  await page.getByRole('button', { name: 'Approve with my wallet', exact: true }).click();
  await expect(account(page).locator('[data-pq-status="on"]')).toHaveText('Status: On', { timeout: 60_000 });

  // The address shown is the person's own contract on the chain, holding exactly the two keys shown as able to approve.
  const address = await account(page).locator('[data-pq-address]').getAttribute('data-pq-address');
  expect(address).toMatch(/^0x[0-9a-fA-F]{40}$/);
  await expect(account(page).locator('[data-pq-address]')).toHaveText(`${address.slice(0, 6)}…${address.slice(-4)}`);
  await expect(account(page).locator('[data-pq-address]')).toHaveAttribute('title', address);
  const approvers = account(page).locator('[data-pq-approver]');
  await expect(approvers).toHaveText(['Can approve', 'Can approve']);
  await expect(account(page).getByText('Your passkey', { exact: true })).toBeVisible();
  await expect(account(page).getByText('Your backup passkey', { exact: true })).toBeVisible();
  const keys = await approvers.evaluateAll((all) => all.map((el) => el.getAttribute('data-pq-approver')));
  for (const key of keys) expect(key).toMatch(PUBLIC_KEY);
  expect(keys[0]).not.toBe(keys[1]);
  expect(await read(address, OWNER)).toBe(`0x${owner.slice(2).toLowerCase().padStart(64, '0')}`);
  expect([await read(address, MAIN_KEY), await read(address, BACKUP_KEY)]).toEqual(keys);
  // It is the same account when they come back, and the ledger posted nothing.
  await openPostQuantum(page);
  await expect(account(page).locator('[data-pq-address]')).toHaveAttribute('data-pq-address', address);
  await expect(account(page).locator('[data-pq-address]')).toHaveText(`${address.slice(0, 6)}…${address.slice(-4)}`);
  await expect(approvers).toHaveText(['Can approve', 'Can approve']);
  expect(await ledgerView(who)).toEqual(ledger);
  run.write({ address });
  await stepPicture(page);
});

test(`${J} #3 moves TEST 100 USDC into it: the account's balance as the venue reports it, less the venue's one-time account fee, named`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(240_000);
  const { who, owner, credential, address } = run.read();
  if (!who || !address) throw new Error(`${J} #2 turned on no account, so this step has nothing to move money into`);
  const ledger = await ledgerView(who);
  // Where it starts: the person's own wallet's venue account holds TEST 100 USDC (the TEST venue's deposit control,
  // keyed by this run), and the post-quantum account's venue account has never held anything.
  await testDeposit(owner, 'USDC', '100', `998:${keccak256(toHex(`${J} starts ${owner}`))}:0`);
  expect(sameDecimal((await venueBalance(owner, 'USDC')).free, '100')).toBe(true);
  expect(sameDecimal((await venueBalance(address, 'USDC')).total, '0')).toBe(true);

  // Their wallet signs with its own passkey, on this device.
  const device = await virtualAuthenticator(page);
  await device.cdp.send('WebAuthn.addCredential', { authenticatorId: device.authenticatorId, credential });
  await signIn(page, who);
  await openPostQuantum(page);
  const money = account(page).locator('[data-pq-money]');
  await expect(money.locator('[data-pq-balance]')).toHaveText('0 USDC', { timeout: 30_000 });
  await openSheet(page, 'Move into it');
  const moveIn = page.getByRole('dialog', { name: 'Move into it', exact: true });
  await moveIn.getByLabel('Amount to move in (USDC)', { exact: true }).fill('100');
  await moveIn.getByRole('button', { name: 'Move into it', exact: true }).click();

  // What arrived, as the venue records it, in the room's Activity: TEST 99 USDC, the venue's one-time fee of TEST 1 USDC to
  // open the account named on its own line; the balance shown is the venue's own, and the wallet's venue account gave all 100.
  const activity = account(page).locator('[data-pq-activity]');
  const arrival = activity.locator('[data-pq-arrival="transfer_in"]');
  await expect(arrival).toHaveCount(1, { timeout: 60_000 });
  await expect(arrival.locator('[data-pq-arrived]')).toHaveText('99 USDC');
  const fee = activity.locator('[data-pq-arrival-fee]');
  await expect(fee.getByText('The venue’s one-time fee to open the account, taken out of it', { exact: true })).toBeVisible();
  await expect(fee.locator('[data-pq-account-fee]')).toHaveText('1 USDC');
  await expect(money.locator('[data-pq-balance]')).toHaveText('99 USDC');

  // The venue's own record says the same, read from the TEST venue itself.
  const credits = (await venueRecord(address, '/arrivals')).value;
  expect(credits).toHaveLength(1);
  expect(credits[0]).toMatchObject({ kind: 'transfer_in', asset: 'USDC' });
  expect(sameDecimal(credits[0].amount, '99')).toBe(true);
  expect(sameDecimal(credits[0].accountFee, '1')).toBe(true);
  expect(sameDecimal((await venueBalance(address, 'USDC')).total, '99')).toBe(true);
  expect(sameDecimal((await venueBalance(owner, 'USDC')).total, '0')).toBe(true);
  // INTAFACED moved nothing: the ledger posted nothing.
  expect(await ledgerView(who)).toEqual(ledger);
  await stepPicture(page);
});

test(`${J} #4 starts trading, approving the trading key with one passkey prompt, then places and cancels a TEST order: the order rests and cancels as on their old account; the trading key's expiry; the old trading key, after a new one is approved, is refused`, async ({
  stepPicture,
}) => {
  test.setTimeout(300_000);
  const { who, address } = run.read();
  if (!who || !address) throw new Error(`${J} #2 turned on no account, so this step has no account to trade from`);
  if (!device?.authenticator) throw new Error(`${J} #2 left no device holding the passkey, so nothing can approve here`);
  const { page, authenticator } = device;
  const ledger = await ledgerView(who);
  // Every passkey prompt answered on this device, wherever it was asked: the app, or the signing page.
  let prompts = 0;
  const prompted = () => (prompts += 1);
  authenticator.cdp.on('WebAuthn.credentialAsserted', prompted);
  const trading = account(page).locator('[data-pq-trading]');
  const agents = async () => (await venueRecord(address, '/agents')).value;
  const openOrders = async () => (await venueRecord(address, '/open-orders')).value;

  /** Start trading: the signing page shows what is approved, one passkey signs it, and the venue lists the key. */
  async function startTrading(button) {
    await trading.getByRole('button', { name: button, exact: true }).click();
    await expect(page).toHaveURL((url) => url.origin === SIGNING_ORIGIN);
    const approve = page.locator('[data-panel="pq-approve"]');
    await expect(approve.locator('[data-pq-approve="account"]')).toHaveText(address);
    const key = (await approve.locator('[data-pq-approve="key"]').textContent()).toLowerCase();
    expect(key).toMatch(/^0x[0-9a-f]{40}$/);
    await expect(approve.locator('[data-pq-approve="until"]')).not.toBeEmpty();
    await page.getByRole('button', { name: 'Approve with my passkey', exact: true }).click();
    // The passkey on this device is the backup one: either of the two may approve.
    await expect(approve.locator('[data-pq-signed-by="backup"]')).toHaveText('Signed by Your backup passkey.', { timeout: 120_000 });
    await page.getByRole('link', { name: 'Back to the app', exact: true }).click();
    await expect(page).toHaveURL((url) => url.origin === PASSKEY_ORIGIN && url.pathname === '/uc/safe/post-quantum');
    await expect(trading.locator(`[data-pq-trading-key="${key}"] [data-pq-key-status]`)).toHaveText('Approved', { timeout: 60_000 });
    return key;
  }

  await openPostQuantum(page);
  await openSheet(page, 'Withdraw');
  await openSheet(page, 'Trading');
  const startedAt = Date.now();
  const first = await startTrading('Start trading');
  expect(prompts, 'starting trading asked for one passkey prompt').toBe(1);

  // The trading key's expiry, as the venue lists it: about a working day ahead, the same instant the room shows.
  const listed = await agents();
  expect(listed).toEqual([{ address: first, name: 'pq-trading', validUntil: expect.any(String) }]);
  const until = Date.parse(listed[0].validUntil);
  expect(until - startedAt).toBeGreaterThan(7 * 3_600_000);
  expect(until - startedAt).toBeLessThan(9 * 3_600_000);
  await expect(trading.locator(`[data-pq-trading-key="${first}"] [data-pq-key-until]`)).toHaveAttribute(
    'data-pq-key-until',
    new Date(until).toISOString(),
  );

  // A TEST order from the account, signed by the trading key with no prompt: it rests, as on their old account. A buy
  // inside the TEST venue's price band around its BTC-USDC book (60000), so it rests and is not refused.
  const order = trading.locator('[data-pq-order]');
  await order.getByLabel('Price (USDC)', { exact: true }).fill('59000');
  await order.getByLabel('Amount', { exact: true }).fill('0.001');
  await order.getByRole('button', { name: 'Place order', exact: true }).click();
  await expect(order.locator('[data-pq-order-status="resting"]')).toHaveCount(1, { timeout: 30_000 });
  const resting = await openOrders();
  expect(resting).toHaveLength(1);
  expect(resting[0]).toMatchObject({ symbol: 'BTC-USDC', side: 'buy' });
  await stepPicture(page);

  // Cancelled, with no prompt: the venue holds no open order for the account.
  await order.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(order.locator('[data-pq-order-status="cancelled"]')).toHaveCount(1, { timeout: 30_000 });
  expect(await openOrders()).toEqual([]);
  expect(prompts, 'the order and its cancel asked for no passkey').toBe(1);

  // A new trading key: approved the same way, and the old one is refused from then on.
  const second = await startTrading('Start trading with a new key');
  expect(second).not.toBe(first);
  expect(prompts).toBe(2);
  expect((await agents()).map((a) => a.address)).toEqual([second]);
  await expect(trading.locator(`[data-pq-old-key="${first}"]`)).toHaveText('Replaced: the venue refuses it now');
  const old = await testVenue('/prepare', {
    account: { venueId: (await testVenue('/venue')).body.venue.id, owner: address.toLowerCase(), subAccount: null },
    signer: { role: 'agent', address: first },
    intent: {
      kind: 'place_order',
      symbol: 'BTC-USDC',
      side: 'buy',
      type: 'limit',
      amount: '0.001',
      price: '59000',
      timeInForce: 'GTC',
      reduceOnly: false,
      clientOrderKey: `${J}-old-key`,
      builderFee: null,
    },
  });
  expect(old.status).not.toBe(200);
  expect(JSON.stringify(old.body)).toMatch(/signer_not_authorised/);

  // INTAFACED signed nothing for the account and moved nothing: the ledger posted nothing.
  expect(await ledgerView(who)).toEqual(ledger);
  authenticator.cdp.off('WebAuthn.credentialAsserted', prompted);
});

test(`${J} #5 adds their second TEST address as a withdrawal address: usable only after its waiting period (TEST clock), with the time shown; they can cancel it before then`, async ({
  stepPicture,
}) => {
  test.setTimeout(420_000);
  const { who, address } = run.read();
  if (!who || !address) throw new Error(`${J} #2 turned on no account, so this step has no account to add an address to`);
  if (!device?.authenticator) throw new Error(`${J} #2 left no device holding the passkey, so nothing can approve here`);
  const { page, authenticator } = device;
  const ledger = await ledgerView(who);
  let prompts = 0;
  const prompted = () => (prompts += 1);
  authenticator.cdp.on('WebAuthn.credentialAsserted', prompted);
  // The person's second TEST address of their own.
  const second = privateKeyToAccount(generatePrivateKey()).address.toLowerCase();
  const addresses = account(page).locator('[data-pq-addresses]');
  const entry = addresses.locator(`[data-pq-withdrawal-address="${second}"]`);
  const usableAt = async () => BigInt(await read(address, `${USABLE_AT}${second.slice(2).padStart(64, '0')}`));

  /** The signing page shows the action, one passkey signs it, and the room shows the chain's list again. */
  async function approveOnSigningPage(title, to) {
    await expect(page).toHaveURL((url) => url.origin === SIGNING_ORIGIN);
    const approve = page.locator('[data-panel="pq-address-approve"]');
    await expect(approve.getByRole('heading', { name: title, exact: true })).toBeVisible();
    await expect(approve.locator('[data-pq-approve="to"]')).toHaveText(new RegExp(`^${to}$`, 'i'));
    await expect(approve.locator('[data-pq-approve="account"]')).toHaveText(address);
    await page.getByRole('button', { name: 'Approve with my passkey', exact: true }).click();
    await expect(approve.locator('[data-pq-signed-by="backup"]')).toHaveText('Signed by Your backup passkey.', { timeout: 120_000 });
    await page.getByRole('link', { name: 'Back to the app', exact: true }).click();
    await expect(page).toHaveURL((url) => url.origin === PASSKEY_ORIGIN && url.pathname === '/uc/safe/post-quantum');
  }

  /** The time it becomes usable, shown in words on the person's own clock ("Usable from Today, 14:32"), the instant the account holds. */
  async function expectUsableShown(at, { waiting = false } = {}) {
    const iso = new Date(Number(at) * 1000).toISOString();
    const time = entry.locator('[data-pq-usable-at]');
    await expect(time).toHaveAttribute('data-pq-usable-at', iso);
    await expect(time).toHaveText(await shownStamp(page, iso));
    if (waiting) await expect(entry).toContainText(`Waiting · Usable from ${await shownStamp(page, iso)}`);
  }

  async function add() {
    await openSheet(page, 'Add an address');
    await addresses.getByLabel('Address to add', { exact: true }).fill(second);
    await addresses.getByRole('button', { name: 'Add with my passkey', exact: true }).click();
    await approveOnSigningPage('Add a withdrawal address', second);
    await expect(entry.locator('[data-pq-address-status]')).toHaveText('Waiting', { timeout: 60_000 });
  }

  await openPostQuantum(page);
  // The wait, as the account itself holds it: the TEST chain's minute, labelled TEST, where money is real it is 48 hours.
  expect(BigInt(await read(address, ADDRESS_DELAY))).toBe(60n);
  await expect(addresses.locator('[data-pq-test-wait]')).toHaveText(
    'On this network the wait is 1 minute. Where money is real it is 48 hours.',
  );

  // Added: waiting, with the time it becomes usable shown, the same instant the account holds.
  await add();
  expect(prompts, 'adding the address asked for one passkey prompt').toBe(1);
  const first = await usableAt();
  expect(first).toBeGreaterThan(0n);
  await expectUsableShown(first, { waiting: true });
  await stepPicture(page);

  // Usable only after its wait: a withdrawal to it now is refused by the account, naming why, before anything is signed.
  const moved = async () => ({
    balance: (await venueBalance(address, 'USDC')).total,
    to: (await venueBalance(second, 'USDC')).total,
    sends: (await venueRecord(address, '/departures')).value.length,
  });
  const before = await moved();
  await openSheet(page, 'Withdraw');
  const withdraw = account(page).locator('[data-pq-withdraw]');
  await expect(withdraw.locator(`[data-pq-withdraw-to="${second}"]`)).toHaveCount(0);
  await expect(withdraw.getByText('No withdrawal address has finished its wait yet.', { exact: true })).toBeVisible({ timeout: 30_000 });
  await withdraw.getByLabel('Amount to withdraw (USDC)', { exact: true }).fill('5');
  await withdraw.getByLabel('Another address', { exact: true }).fill(second);
  await withdraw.getByRole('button', { name: 'Withdraw to another address', exact: true }).click();
  const refusal = page.locator('[data-refusal="refused"]');
  await expect(refusal.getByText('protocol.pq_address_waiting', { exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(refusal.getByText('Nothing was withdrawn', { exact: true })).toBeVisible();
  await expect(
    refusal.getByText('That address is still waiting out its delay. It can receive money once its wait is over. Nothing moved.', {
      exact: true,
    }),
  ).toBeVisible();
  await expect(page).toHaveURL((url) => url.origin === PASSKEY_ORIGIN && url.pathname === '/uc/safe/post-quantum');
  expect(await moved()).toEqual(before);
  expect(prompts, 'the refused withdrawal reached no passkey').toBe(1);
  await withdraw.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
  await expect(entry.locator('[data-pq-address-status]')).toHaveText('Waiting');

  // Cancelled before its wait is over: gone from the room and from the account.
  await entry.getByRole('button', { name: 'Cancel', exact: true }).click();
  await approveOnSigningPage('Cancel a withdrawal address', second);
  // The room's list read again after the account's cancel (an empty list says so; a list still loading shows nothing).
  await expect(addresses.getByText('No withdrawal addresses yet.', { exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(entry).toHaveCount(0);
  expect(await usableAt()).toBe(0n);
  expect(prompts).toBe(2);

  // Added again: the wait starts over, and once the TEST chain's minute has passed it is usable, with no cancel left.
  await add();
  const again = await usableAt();
  expect(again).toBeGreaterThanOrEqual(first);
  await expectUsableShown(again);
  // Read in one look, so the minute ending between two reads can't split them: Cancel is there exactly while it waits.
  const shown = await entry.evaluate((el) => ({
    status: el.querySelector('[data-pq-address-status]')?.textContent,
    cancel: [...el.querySelectorAll('button')].some((b) => b.textContent === 'Cancel'),
  }));
  expect(shown.cancel).toBe(shown.status === 'Waiting');
  await expect(entry.locator('[data-pq-address-status]')).toHaveText('Ready', { timeout: 120_000 });
  await expect(entry.getByRole('button', { name: 'Cancel', exact: true })).toHaveCount(0);
  // The room goes by the clock, the account by the TEST chain's last block, which comes every five seconds: #6 withdraws once the
  // chain too has passed that moment.
  await expect
    .poll(async () => BigInt((await chainRpc('eth_getBlockByNumber', ['latest', false])).timestamp) >= again, { timeout: 60_000 })
    .toBe(true);

  // INTAFACED signed nothing and moved nothing: the ledger posted nothing.
  expect(await ledgerView(who)).toEqual(ledger);
  run.write({ withdrawalAddress: second });
  authenticator.cdp.off('WebAuthn.credentialAsserted', prompted);
});

test(`${J} #6 withdraws TEST 20 USDC to that address after the wait, with one passkey prompt: pending, then done as the venue and the chain report it; the account's balance falls by 20 and the fee, named`, async ({
  stepPicture,
}) => {
  test.setTimeout(300_000);
  const { who, address, withdrawalAddress } = run.read();
  if (!who || !address) throw new Error(`${J} #2 turned on no account, so this step has nothing to withdraw from`);
  if (!withdrawalAddress) throw new Error(`${J} #5 left no waited withdrawal address, so this step has nowhere to withdraw to`);
  if (!device?.authenticator) throw new Error(`${J} #2 left no device holding the passkey, so nothing can approve here`);
  const { page, authenticator } = device;
  await startLimitStepsClearOfUtcMidnight();
  const ledger = await ledgerView(who);
  let prompts = 0;
  const prompted = () => (prompts += 1);
  authenticator.cdp.on('WebAuthn.credentialAsserted', prompted);
  // Where it starts: the account holds TEST 99 USDC (#3), and the waited address holds nothing at the venue.
  expect(sameDecimal((await venueBalance(address, 'USDC')).total, '99')).toBe(true);
  expect(sameDecimal((await venueBalance(withdrawalAddress, 'USDC')).total, '0')).toBe(true);
  expect((await venueRecord(address, '/departures')).value).toEqual([]);
  expect(BigInt(await read(address, LEFT_TODAY))).toBe(50n * USDC_WEI);

  // Every state the room shows the withdrawal in, in order, kept by the page itself as it changes: pending and done may be
  // a moment apart, so this records them rather than racing to see each.
  await page.addInitScript(() => {
    const seen = [];
    window.__pqWithdrawalSeen = seen;
    new MutationObserver(() => {
      const state = document.querySelector('[data-pq-withdrawal]')?.getAttribute('data-pq-withdrawal');
      if (state && seen.at(-1) !== state) seen.push(state);
    }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-pq-withdrawal'] });
  });

  await openPostQuantum(page);
  await openSheet(page, 'Withdraw');
  const withdraw = account(page).locator('[data-pq-withdraw]');
  await expect(withdraw.locator('[data-pq-day-limit]')).toHaveText('50 USDC', { timeout: 30_000 });
  await expect(withdraw.locator('[data-pq-left-today]')).toHaveText('50 USDC');
  await withdraw.getByLabel('Amount to withdraw (USDC)', { exact: true }).fill('20');
  await withdraw
    .locator(`[data-pq-withdraw-to="${withdrawalAddress}"]`)
    .getByRole('button', { name: 'Withdraw to this address', exact: true })
    .click();

  // The signing page shows what is sent, how much and to where, and one passkey signs it.
  await expect(page).toHaveURL((url) => url.origin === SIGNING_ORIGIN);
  const approve = page.locator('[data-panel="pq-withdraw-approve"]');
  await expect(approve.getByRole('heading', { name: 'Withdraw', exact: true })).toBeVisible();
  await expect(approve.locator('[data-pq-approve="amount"]')).toHaveText('20 USDC');
  await expect(approve.locator('[data-pq-approve="to"]')).toHaveText(new RegExp(`^${withdrawalAddress}$`, 'i'));
  await expect(approve.locator('[data-pq-approve="account"]')).toHaveText(address);
  await page.getByRole('button', { name: 'Approve with my passkey', exact: true }).click();
  await expect(approve.locator('[data-pq-signed-by="backup"]')).toHaveText('Signed by Your backup passkey.', { timeout: 120_000 });
  await page.getByRole('link', { name: 'Back to the app', exact: true }).click();
  await expect(page).toHaveURL((url) => url.origin === PASSKEY_ORIGIN && url.pathname === '/uc/safe/post-quantum');

  // Pending, then done: the venue lists the send, 20 to the address, and the one-time fee it took for opening that account.
  const shown = withdraw.locator('[data-pq-withdrawal]');
  await expect(shown).toHaveAttribute('data-pq-withdrawal', 'done', { timeout: 90_000 });
  expect(await page.evaluate(() => window.__pqWithdrawalSeen)).toEqual(['pending', 'done']);
  expect(prompts, 'the withdrawal asked for one passkey prompt').toBe(1);
  await expect(shown.locator('[data-pq-withdrawal-amount]')).toHaveText('20 USDC');
  await expect(
    shown.getByText('The venue’s one-time fee to open the receiving account, taken from this account', { exact: true }),
  ).toBeVisible();
  await expect(shown.locator('[data-pq-withdrawal-fee]')).toHaveText('1 USDC');
  // The account's balance as the venue reports it: 99, less the 20 and the fee.
  await expect(account(page).locator('[data-pq-money] [data-pq-balance]')).toHaveText('78 USDC', { timeout: 30_000 });
  await expect(withdraw.locator('[data-pq-left-today]')).toHaveText('30 USDC');
  await stepPicture(page);

  // As the chain reports it: the transaction shown is the account's own Withdrawn of 20 to that address, and the day's
  // limit the account itself keeps fell by 20.
  const txHash = (await shown.locator('[data-pq-withdrawal-tx]').textContent()).trim();
  const receipt = await chainRpc('eth_getTransactionReceipt', [txHash]);
  expect(receipt.status).toBe('0x1');
  const withdrawn = receipt.logs.filter((l) => l.address.toLowerCase() === address.toLowerCase() && l.topics[0] === WITHDRAWN);
  expect(withdrawn).toHaveLength(1);
  expect(withdrawn[0].topics[1]).toBe(`0x${withdrawalAddress.slice(2).padStart(64, '0')}`);
  expect(BigInt(`0x${withdrawn[0].data.slice(2, 66)}`)).toBe(20n * USDC_WEI);
  expect(BigInt(await read(address, LEFT_TODAY))).toBe(30n * USDC_WEI);

  // As the venue reports it, read from the TEST venue itself: one send out of 20 with the fee of 1; the account holds 78
  // and the address 20.
  const sends = (await venueRecord(address, '/departures')).value;
  expect(sends).toHaveLength(1);
  expect(sends[0]).toMatchObject({ kind: 'transfer_out', asset: 'USDC', destination: withdrawalAddress });
  expect(sameDecimal(sends[0].amount, '20')).toBe(true);
  expect(sameDecimal(sends[0].accountFee, '1')).toBe(true);
  expect(sameDecimal((await venueBalance(address, 'USDC')).total, '78')).toBe(true);
  expect(sameDecimal((await venueBalance(withdrawalAddress, 'USDC')).total, '20')).toBe(true);

  // INTAFACED signed nothing and moved nothing: the ledger posted nothing.
  expect(await ledgerView(who)).toEqual(ledger);
  authenticator.cdp.off('WebAuthn.credentialAsserted', prompted);
});

test(`${J} #7 tries to withdraw to an address not on the list, then more than the day's limit, then with a wrong post-quantum signature (TEST switch): each refused naming why; nothing moves`, async ({
  stepPicture,
}) => {
  test.setTimeout(300_000);
  const { who, address, withdrawalAddress } = run.read();
  if (!who || !address) throw new Error(`${J} #2 turned on no account, so this step has nothing to withdraw from`);
  if (!withdrawalAddress) throw new Error(`${J} #5 left no waited withdrawal address, so this step has nowhere to withdraw to`);
  if (!device?.authenticator) throw new Error(`${J} #2 left no device holding the passkey, so nothing can approve here`);
  const { page, authenticator } = device;
  const ledger = await ledgerView(who);
  let prompts = 0;
  const prompted = () => (prompts += 1);
  authenticator.cdp.on('WebAuthn.credentialAsserted', prompted);
  const NONCE = keccak256(toHex('nonce()')).slice(0, 10);

  // Where it starts, after #6: the account holds TEST 78 USDC, one send out, TEST 30 USDC left of today's limit.
  /** Everything that would show money moving: the venue's balances and sends, and the account's own limit and nonce. */
  const moved = async () => ({
    balance: (await venueBalance(address, 'USDC')).total,
    to: (await venueBalance(withdrawalAddress, 'USDC')).total,
    sends: (await venueRecord(address, '/departures')).value.length,
    left: BigInt(await read(address, LEFT_TODAY)),
    nonce: BigInt(await read(address, NONCE)),
  });
  const before = await moved();
  expect(sameDecimal(before.balance, '78')).toBe(true);
  expect(before.sends).toBe(1);
  expect(before.left).toBe(30n * USDC_WEI);

  await openPostQuantum(page);
  await openSheet(page, 'Withdraw');
  const withdraw = account(page).locator('[data-pq-withdraw]');
  const refusal = page.locator('[data-refusal="refused"]');
  /** The room names why, and nothing left the app: no signing page was opened. */
  async function refusedFor(reference, body) {
    await expect(refusal.getByText(reference, { exact: true })).toBeVisible({ timeout: 60_000 });
    await expect(refusal.getByText('Nothing was withdrawn', { exact: true })).toBeVisible();
    await expect(refusal.getByText(body, { exact: true })).toBeVisible();
    await expect(page).toHaveURL((url) => url.origin === PASSKEY_ORIGIN && url.pathname === '/uc/safe/post-quantum');
    expect(await moved()).toEqual(before);
  }
  await expect(withdraw.locator('[data-pq-left-today]')).toHaveText('30 USDC', { timeout: 30_000 });
  const amount = withdraw.getByLabel('Amount to withdraw (USDC)', { exact: true });
  const toListed = () =>
    withdraw
      .locator(`[data-pq-withdraw-to="${withdrawalAddress}"]`)
      .getByRole('button', { name: 'Withdraw to this address', exact: true })
      .click();

  // An address not on the list: refused before anything is signed.
  const stranger = privateKeyToAccount(generatePrivateKey()).address.toLowerCase();
  expect(BigInt(await read(address, `${USABLE_AT}${stranger.slice(2).padStart(64, '0')}`))).toBe(0n);
  await amount.fill('5');
  await withdraw.getByLabel('Another address', { exact: true }).fill(stranger);
  await withdraw.getByRole('button', { name: 'Withdraw to another address', exact: true }).click();
  await refusedFor(
    'protocol.pq_address_not_listed',
    'That address is not on your withdrawal list. Money leaves this account only to an address on it, once its wait is over. Nothing moved.',
  );
  await stepPicture(page);

  // More than the day's limit to the waited address: refused, naming what is left.
  await amount.fill('31');
  await toListed();
  await refusedFor('protocol.pq_withdraw_over_limit', 'That is more than is left of today’s limit (30 USDC left). Nothing moved.');
  expect(prompts, 'nothing was put to a passkey yet').toBe(0);

  // Within the limit, signed by their own passkey; the TEST switch changes the signature on its way back to the app.
  await amount.fill('5');
  await toListed();
  await expect(page).toHaveURL((url) => url.origin === SIGNING_ORIGIN);
  const approve = page.locator('[data-panel="pq-withdraw-approve"]');
  await expect(approve.locator('[data-pq-approve="amount"]')).toHaveText('5 USDC');
  await page.getByRole('button', { name: 'Approve with my passkey', exact: true }).click();
  await expect(approve.locator('[data-pq-signed-by="backup"]')).toHaveText('Signed by Your backup passkey.', { timeout: 120_000 });
  const back = new URL(await page.getByRole('link', { name: 'Back to the app', exact: true }).getAttribute('href'));
  const [visit, mode, by, signature] = back.hash.slice(1).split('.');
  expect(signature).toMatch(/^[0-9a-f]{15712}$/);
  const wrong = `${signature.slice(0, 100)}${signature[100] === '0' ? '1' : '0'}${signature.slice(101)}`;
  back.hash = [visit, mode, by, wrong].join('.');
  await page.goto(back.href);
  await refusedFor(
    'protocol.pq_signature',
    'The post-quantum signature is not one of your passkeys’ over this withdrawal, so your account refused it. Nothing moved.',
  );
  expect(prompts, 'the one withdrawal that reached a passkey asked for one prompt').toBe(1);
  await expect(withdraw.locator('[data-pq-left-today]')).toHaveText('30 USDC');
  await expect(account(page).locator('[data-pq-money] [data-pq-balance]')).toHaveText('78 USDC', { timeout: 30_000 });

  // INTAFACED signed nothing and moved nothing: the ledger posted nothing.
  expect(await ledgerView(who)).toEqual(ledger);
  authenticator.cdp.off('WebAuthn.credentialAsserted', prompted);
});

test(`${J} #8 signs in on another device with only the backup passkey and withdraws TEST 5 USDC to the waited address: it works; the first passkey can be removed with the backup's signature`, async ({
  stepPicture,
}) => {
  test.setTimeout(360_000);
  const { who, address, withdrawalAddress } = run.read();
  if (!who || !address) throw new Error(`${J} #2 turned on no account, so this step has nothing to withdraw from`);
  if (!withdrawalAddress) throw new Error(`${J} #5 left no waited withdrawal address, so this step has nowhere to withdraw to`);
  if (!device?.authenticator) throw new Error(`${J} #2 left no device holding the passkey, so nothing can approve here`);
  const { page, authenticator } = device;
  const ledger = await ledgerView(who);
  let prompts = 0;
  const prompted = () => (prompts += 1);
  authenticator.cdp.on('WebAuthn.credentialAsserted', prompted);
  const signingHost = new URL(SIGNING_ORIGIN).hostname;

  // The other device: the one #2 made the backup passkey on. The first passkey's device is gone (#2 removed its
  // authenticator), and this one holds exactly one passkey of the signing page: the backup.
  const { credentials } = await authenticator.cdp.send('WebAuthn.getCredentials', { authenticatorId: authenticator.authenticatorId });
  expect(credentials.filter((c) => c.rpId === signingHost)).toHaveLength(1);
  const [mainKey, backupKey] = [await read(address, MAIN_KEY), await read(address, BACKUP_KEY)];
  expect(mainKey).not.toBe(`0x${'0'.repeat(64)}`);

  // Signed out on this device, then signed in afresh.
  await page.context().clearCookies();
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  await page.goto('/uc/safe/post-quantum');
  // Signed out: the room asks them to sign in and shows no account.
  await expect(page.getByRole('heading', { name: 'Sign in to continue', exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(account(page).locator('[data-pq-address]')).toHaveCount(0);
  // The sign-in is this device's own: with the owner's new-device check on, the device is authorised by the mailed code;
  // with it off, identity trusts the browser as it signs in.
  const seen = mailedCodes(who.email, 'new-device-code').length;
  await page.goto('/login');
  await page.fill('input[name=identifier]', who.email);
  await page.fill('input[name=password]', who.password);
  await page.getByRole('button', { name: /^sign in$/i }).click();
  const authorise = page.getByRole('heading', { name: 'Authorise this device', exact: true });
  await Promise.race([
    page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 15_000 }),
    authorise.waitFor({ timeout: 15_000 }),
  ]);
  if (await authorise.isVisible()) {
    await page
      .getByLabel('Device code from the email', { exact: true })
      .fill(await nextMailedCode(who.email, seen, 20_000, 'new-device-code'));
    await page.getByRole('button', { name: 'Approve this device', exact: true }).click();
  }
  await expect(page).not.toHaveURL(/\/login/, { timeout: 15_000 });
  await openPostQuantum(page);
  await expect(account(page).locator('[data-pq-address]')).toHaveAttribute('data-pq-address', address);
  await expect(account(page).locator('[data-pq-address]')).toHaveText(`${address.slice(0, 6)}…${address.slice(-4)}`);

  // Where it starts, after #6 and #7: the account holds TEST 78 USDC, and the waited address TEST 20, its venue account
  // already open, so no fee this time.
  const startBalance = (await venueBalance(address, 'USDC')).total;
  expect(sameDecimal(startBalance, '78')).toBe(true);
  expect(sameDecimal((await venueBalance(withdrawalAddress, 'USDC')).total, '20')).toBe(true);
  const sendsBefore = (await venueRecord(address, '/departures')).value.length;
  const leftBefore = BigInt(await read(address, LEFT_TODAY));

  // TEST 5 USDC to the waited address, approved by the backup passkey with one prompt.
  await openSheet(page, 'Withdraw');
  const withdraw = account(page).locator('[data-pq-withdraw]');
  await expect(withdraw.locator('[data-pq-left-today]')).not.toBeEmpty({ timeout: 30_000 });
  await withdraw.getByLabel('Amount to withdraw (USDC)', { exact: true }).fill('5');
  await withdraw
    .locator(`[data-pq-withdraw-to="${withdrawalAddress}"]`)
    .getByRole('button', { name: 'Withdraw to this address', exact: true })
    .click();
  await expect(page).toHaveURL((url) => url.origin === SIGNING_ORIGIN);
  const approveWithdraw = page.locator('[data-panel="pq-withdraw-approve"]');
  await expect(approveWithdraw.locator('[data-pq-approve="amount"]')).toHaveText('5 USDC');
  await expect(approveWithdraw.locator('[data-pq-approve="to"]')).toHaveText(new RegExp(`^${withdrawalAddress}$`, 'i'));
  await page.getByRole('button', { name: 'Approve with my passkey', exact: true }).click();
  await expect(approveWithdraw.locator('[data-pq-signed-by="backup"]')).toHaveText('Signed by Your backup passkey.', {
    timeout: 120_000,
  });
  await page.getByRole('link', { name: 'Back to the app', exact: true }).click();
  await expect(page).toHaveURL((url) => url.origin === PASSKEY_ORIGIN && url.pathname === '/uc/safe/post-quantum');

  // It works: done as the venue reports it, the account down by 5 with no fee, and the chain's own Withdrawn.
  const shown = withdraw.locator('[data-pq-withdrawal]');
  await expect(shown).toHaveAttribute('data-pq-withdrawal', 'done', { timeout: 90_000 });
  await expect(shown.locator('[data-pq-withdrawal-amount]')).toHaveText('5 USDC');
  await expect(account(page).locator('[data-pq-money] [data-pq-balance]')).toHaveText('73 USDC', { timeout: 30_000 });
  expect(prompts, 'the withdrawal asked for one passkey prompt').toBe(1);
  const txHash = (await shown.locator('[data-pq-withdrawal-tx]').textContent()).trim();
  const receipt = await chainRpc('eth_getTransactionReceipt', [txHash]);
  expect(receipt.status).toBe('0x1');
  const withdrawn = receipt.logs.filter((l) => l.address.toLowerCase() === address.toLowerCase() && l.topics[0] === WITHDRAWN);
  expect(withdrawn).toHaveLength(1);
  expect(withdrawn[0].topics[1]).toBe(`0x${withdrawalAddress.slice(2).padStart(64, '0')}`);
  expect(BigInt(`0x${withdrawn[0].data.slice(2, 66)}`)).toBe(5n * USDC_WEI);
  // The account's own byBackup flag: the backup passkey signed it.
  expect(BigInt(`0x${withdrawn[0].data.slice(130, 194)}`)).toBe(1n);
  expect(BigInt(await read(address, LEFT_TODAY))).toBe(leftBefore - 5n * USDC_WEI);
  const sends = (await venueRecord(address, '/departures')).value;
  expect(sends).toHaveLength(sendsBefore + 1);
  expect(sends.at(-1)).toMatchObject({ kind: 'transfer_out', asset: 'USDC', destination: withdrawalAddress });
  expect(sameDecimal(sends.at(-1).amount, '5')).toBe(true);
  expect(sameDecimal((await venueBalance(address, 'USDC')).total, '73')).toBe(true);
  expect(sameDecimal((await venueBalance(withdrawalAddress, 'USDC')).total, '25')).toBe(true);
  await stepPicture(page);

  // The first passkey removed with the backup's signature: the signing page names which passkey goes and its key.
  await withdraw.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const passkeys = account(page).locator('[data-pq-passkeys]');
  await passkeys.locator('[data-pq-passkey-row="main"]').getByRole('button', { name: 'Your passkey', exact: true }).click();
  await passkeys.getByRole('dialog').getByRole('button', { name: 'Remove this passkey', exact: true }).click();
  await expect(page).toHaveURL((url) => url.origin === SIGNING_ORIGIN);
  const approveRemove = page.locator('[data-panel="pq-passkey-approve"]');
  await expect(approveRemove.getByRole('heading', { name: 'Remove a passkey', exact: true })).toBeVisible();
  await expect(approveRemove.locator('[data-pq-approve="remove"]')).toHaveText('Your passkey');
  await expect(approveRemove.locator('[data-pq-approve="key"]')).toHaveText(mainKey);
  await expect(approveRemove.locator('[data-pq-approve="account"]')).toHaveText(address);
  await page.getByRole('button', { name: 'Approve with my passkey', exact: true }).click();
  await expect(approveRemove.locator('[data-pq-signed-by="backup"]')).toHaveText('Signed by Your backup passkey.', {
    timeout: 120_000,
  });
  await page.getByRole('link', { name: 'Back to the app', exact: true }).click();
  await expect(page).toHaveURL((url) => url.origin === PASSKEY_ORIGIN && url.pathname === '/uc/safe/post-quantum');

  // Removed, as the account on the chain holds it: the first key is gone, the backup's stays, and the room says so.
  await expect(passkeys.locator('[data-pq-removed="main"]')).toHaveText('Removed: it approves nothing now', { timeout: 60_000 });
  await expect(passkeys.locator('[data-pq-approver]')).toHaveText(['Can approve']);
  await expect(passkeys.locator(`[data-pq-approver="${backupKey}"]`)).toHaveCount(1);
  // The one passkey left can't be removed: its own sheet offers no removal.
  await passkeys.locator('[data-pq-passkey-row="backup"]').getByRole('button', { name: 'Your backup passkey', exact: true }).click();
  const kept = passkeys.getByRole('dialog', { name: 'Your backup passkey', exact: true });
  await expect(kept).toBeVisible();
  await expect(kept.getByRole('button', { name: 'Remove this passkey', exact: true })).toHaveCount(0);
  await kept.getByRole('button', { name: 'Close', exact: true }).click();
  expect(await read(address, MAIN_KEY)).toBe(`0x${'0'.repeat(64)}`);
  expect(await read(address, BACKUP_KEY)).toBe(backupKey);
  expect(prompts, 'the removal asked for one more passkey prompt').toBe(2);
  // Coming back reads the same from the chain.
  await openPostQuantum(page);
  await expect(passkeys.locator('[data-pq-removed="main"]')).toHaveText('Removed: it approves nothing now', { timeout: 30_000 });
  await stepPicture(page);

  // INTAFACED signed nothing and moved nothing: the ledger posted nothing.
  expect(await ledgerView(who)).toEqual(ledger);
  authenticator.cdp.off('WebAuthn.credentialAsserted', prompted);
});

test(`${J} #9 sends TEST USDC from the account to its HyperEVM side, then withdraws it from there to the waited address: both moves shown as the venue and the chain report them; money on the HyperEVM side is never stuck`, async ({
  stepPicture,
}) => {
  test.setTimeout(300_000);
  const { who, address, withdrawalAddress } = run.read();
  if (!who || !address) throw new Error(`${J} #2 turned on no account, so this step has nothing to move`);
  if (!withdrawalAddress) throw new Error(`${J} #5 left no waited withdrawal address, so this step has nowhere to withdraw to`);
  if (!device?.authenticator) throw new Error(`${J} #2 left no device holding the passkey, so nothing can approve here`);
  const { page, authenticator } = device;
  const ledger = await ledgerView(who);
  let prompts = 0;
  const prompted = () => (prompts += 1);
  authenticator.cdp.on('WebAuthn.credentialAsserted', prompted);
  const token = `0x${(await read(address, EVM_USDC)).slice(-40)}`;
  const tokenHeld = async (who_) => BigInt(await read(token, `${BALANCE_OF}${word(who_)}`));

  // Where it starts, after #8: the account holds TEST 73 USDC at the venue and nothing on its HyperEVM side; the waited
  // address holds nothing of TEST USD on the chain.
  expect(sameDecimal((await venueBalance(address, 'USDC')).total, '73')).toBe(true);
  expect(BigInt(await read(address, EVM_BALANCE))).toBe(0n);
  expect(await tokenHeld(address)).toBe(0n);
  const addressHeld = await tokenHeld(withdrawalAddress);
  const sendsBefore = (await venueRecord(address, '/departures')).value.length;
  const leftBefore = BigInt(await read(address, LEFT_TODAY));

  // Every state the room shows the move in, in order, kept by the page itself as it changes.
  await page.addInitScript(() => {
    const seen = [];
    window.__pqEvmMoveSeen = seen;
    new MutationObserver(() => {
      const state = document.querySelector('[data-pq-evm-move-state]')?.getAttribute('data-pq-evm-move-state');
      if (state && seen.at(-1) !== state) seen.push(state);
    }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-pq-evm-move-state'] });
  });
  await openPostQuantum(page);
  await openSheet(page, 'Withdraw');
  await openSheet(page, 'HyperEVM side');
  const evm = account(page).locator('[data-pq-evm]');
  await expect(evm.getByRole('heading', { name: 'HyperEVM side', exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(evm.locator('[data-pq-evm-balance]')).toHaveText('0 USDC', { timeout: 30_000 });

  // TEST 10 USDC to the HyperEVM side, approved by the backup passkey with one prompt.
  await evm.getByLabel('Amount to move to the HyperEVM side (USDC)', { exact: true }).fill('10');
  await evm.getByRole('button', { name: 'Move to the HyperEVM side', exact: true }).click();
  await expect(page).toHaveURL((url) => url.origin === SIGNING_ORIGIN);
  const approveMove = page.locator('[data-panel="pq-evm-move-approve"]');
  await expect(approveMove.getByRole('heading', { name: 'Move to the HyperEVM side', exact: true })).toBeVisible();
  await expect(approveMove.locator('[data-pq-approve="amount"]')).toHaveText('10 USDC');
  await expect(approveMove.locator('[data-pq-approve="to"]')).toHaveText(address);
  await page.getByRole('button', { name: 'Approve with my passkey', exact: true }).click();
  await expect(approveMove.locator('[data-pq-signed-by="backup"]')).toHaveText('Signed by Your backup passkey.', { timeout: 120_000 });
  await page.getByRole('link', { name: 'Back to the app', exact: true }).click();
  await expect(page).toHaveURL((url) => url.origin === PASSKEY_ORIGIN && url.pathname === '/uc/safe/post-quantum');

  // Pending, then done once the venue lists the send and the HyperEVM side holds it.
  const moved = evm.locator('[data-pq-evm-move-state]');
  await expect(moved).toHaveAttribute('data-pq-evm-move-state', 'done', { timeout: 90_000 });
  expect(await page.evaluate(() => window.__pqEvmMoveSeen)).toEqual(['pending', 'done']);
  expect(prompts, 'the move asked for one passkey prompt').toBe(1);
  await expect(moved.locator('[data-pq-evm-move-amount]')).toHaveText('10 USDC');
  await expect(moved.locator('[data-pq-evm-move-held]')).toHaveText('10 USDC');
  await expect(evm.locator('[data-pq-evm-balance]')).toHaveText('10 USDC', { timeout: 30_000 });
  await expect(account(page).locator('[data-pq-money] [data-pq-balance]')).toHaveText('63 USDC', { timeout: 30_000 });
  // The move keeps the money the person's: the day's limit is untouched.
  await expect(evm.locator('[data-pq-evm-left-today]')).toHaveText(`${leftBefore / USDC_WEI} USDC`);
  await stepPicture(page);

  // As the chain reports it: the transaction shown is the account's own MovedToEvm of 10, signed by the backup.
  const moveTx = (await moved.locator('[data-pq-evm-move-tx]').textContent()).trim();
  const moveReceipt = await chainRpc('eth_getTransactionReceipt', [moveTx]);
  expect(moveReceipt.status).toBe('0x1');
  const movedLogs = moveReceipt.logs.filter((l) => l.address.toLowerCase() === address.toLowerCase() && l.topics[0] === MOVED_TO_EVM);
  expect(movedLogs).toHaveLength(1);
  expect(BigInt(`0x${movedLogs[0].data.slice(2, 66)}`)).toBe(10n * USDC_WEI);
  expect(BigInt(`0x${movedLogs[0].data.slice(130, 194)}`)).toBe(1n);
  // ...and the HyperEVM side was paid by the system address, as HyperCore pays it: one TEST USD transfer of 10 to the account.
  const credits = await chainRpc('eth_getLogs', [
    {
      address: token,
      fromBlock: moveReceipt.blockNumber,
      toBlock: 'latest',
      topics: [TRANSFER, `0x${word(USDC_SYSTEM_ADDRESS)}`, `0x${word(address)}`],
    },
  ]);
  expect(credits).toHaveLength(1);
  expect(BigInt(credits[0].data)).toBe(10n * TEST_USD);
  expect(await tokenHeld(address)).toBe(10n * TEST_USD);
  expect(BigInt(await read(address, EVM_BALANCE))).toBe(10n * USDC_WEI);
  // As the venue reports it: one send of 10 to the system address, no fee; the account holds 63.
  const sends = (await venueRecord(address, '/departures')).value;
  expect(sends).toHaveLength(sendsBefore + 1);
  expect(sends.at(-1)).toMatchObject({ kind: 'transfer_out', asset: 'USDC', destination: USDC_SYSTEM_ADDRESS });
  expect(sameDecimal(sends.at(-1).amount, '10')).toBe(true);
  expect(sends.at(-1).accountFee).toBeUndefined();
  expect(sameDecimal((await venueBalance(address, 'USDC')).total, '63')).toBe(true);

  // Then all 10 out of the HyperEVM side to the waited address, with one more prompt.
  await evm.getByLabel('Amount to withdraw from the HyperEVM side (USDC)', { exact: true }).fill('10');
  await evm
    .locator(`[data-pq-evm-withdraw-to="${withdrawalAddress}"]`)
    .getByRole('button', { name: 'Withdraw from the HyperEVM side to this address', exact: true })
    .click();
  await expect(page).toHaveURL((url) => url.origin === SIGNING_ORIGIN);
  const approveOut = page.locator('[data-panel="pq-withdraw-approve"]');
  await expect(approveOut.getByRole('heading', { name: 'Withdraw from the HyperEVM side', exact: true })).toBeVisible();
  await expect(approveOut.locator('[data-pq-approve="amount"]')).toHaveText('10 USDC');
  await expect(approveOut.locator('[data-pq-approve="from"]')).toHaveText('Your account’s HyperEVM side');
  await expect(approveOut.locator('[data-pq-approve="to"]')).toHaveText(new RegExp(`^${withdrawalAddress}$`, 'i'));
  await page.getByRole('button', { name: 'Approve with my passkey', exact: true }).click();
  await expect(approveOut.locator('[data-pq-signed-by="backup"]')).toHaveText('Signed by Your backup passkey.', { timeout: 120_000 });
  await page.getByRole('link', { name: 'Back to the app', exact: true }).click();
  await expect(page).toHaveURL((url) => url.origin === PASSKEY_ORIGIN && url.pathname === '/uc/safe/post-quantum');

  // Done as the chain reports it, in the one transaction shown; the side is empty again and the day's limit fell by 10.
  const out = evm.locator('[data-pq-evm-withdrawal]');
  await expect(out).toHaveAttribute('data-pq-evm-withdrawal', 'done', { timeout: 60_000 });
  expect(prompts, 'the withdrawal from the HyperEVM side asked for one more passkey prompt').toBe(2);
  await expect(out.locator('[data-pq-evm-withdrawal-amount]')).toHaveText('10 USDC');
  await expect(evm.locator('[data-pq-evm-balance]')).toHaveText('0 USDC', { timeout: 30_000 });
  await expect(evm.locator('[data-pq-evm-left-today]')).toHaveText(`${leftBefore / USDC_WEI - 10n} USDC`);
  const outTx = (await out.locator('[data-pq-evm-withdrawal-tx]').textContent()).trim();
  const outReceipt = await chainRpc('eth_getTransactionReceipt', [outTx]);
  expect(outReceipt.status).toBe('0x1');
  const outLogs = outReceipt.logs.filter((l) => l.address.toLowerCase() === address.toLowerCase() && l.topics[0] === WITHDRAWN_FROM_EVM);
  expect(outLogs).toHaveLength(1);
  expect(outLogs[0].topics[1]).toBe(`0x${word(withdrawalAddress)}`);
  expect(BigInt(`0x${outLogs[0].data.slice(2, 66)}`)).toBe(10n * USDC_WEI);
  // The token itself moved in that same transaction: 10 TEST USD from the account to the waited address.
  const moves = outReceipt.logs.filter((l) => l.address.toLowerCase() === token.toLowerCase() && l.topics[0] === TRANSFER);
  expect(moves).toHaveLength(1);
  expect(moves[0].topics[1]).toBe(`0x${word(address)}`);
  expect(moves[0].topics[2]).toBe(`0x${word(withdrawalAddress)}`);
  expect(BigInt(moves[0].data)).toBe(10n * TEST_USD);
  // Nothing is left stuck on the HyperEVM side, and the address holds the 10.
  expect(await tokenHeld(address)).toBe(0n);
  expect(BigInt(await read(address, EVM_BALANCE))).toBe(0n);
  expect(await tokenHeld(withdrawalAddress)).toBe(addressHeld + 10n * TEST_USD);
  expect(BigInt(await read(address, LEFT_TODAY))).toBe(leftBefore - 10n * USDC_WEI);
  // The venue account was not touched by the send from the HyperEVM side.
  expect((await venueRecord(address, '/departures')).value).toHaveLength(sendsBefore + 1);
  expect(sameDecimal((await venueBalance(address, 'USDC')).total, '63')).toBe(true);
  await stepPicture(page);

  // INTAFACED signed nothing and moved nothing: the ledger posted nothing.
  expect(await ledgerView(who)).toEqual(ledger);
  authenticator.cdp.off('WebAuthn.credentialAsserted', prompted);
});
