// World: restart, stack, book
import { randomBytes } from 'node:crypto';
import { privateKeyToAccount } from 'viem/accounts';
import { test, expect } from './journey.mjs';
import { walletSection } from './wallet-page.mjs';
import { signIn } from './desk.mjs';
import { api, journeyState, restartService, testPerson } from './stack.mjs';
import { PASSKEY_ORIGIN } from './identity-factors.mjs';
import { continueInWallet, doorOk, testDeposit, testVenue, venueForThisFile, venueRecord, walletDoorAct } from './venue.mjs';
import { device } from './embedded-wallet.mjs';
import { aboutYou, reachAboutYou } from './way-in.mjs';
import { answersOf, asksOf } from './gathered.mjs';

// J-wallet-22 #8 and #5 on the trading desk: a new person's first Buy, from the sign-up sheet on (#8), then Home's reminder
// to back up the wallet, which comes only after that first trade (#5), run in order by the person #8 made. For this file the TEST
// venue declares that a trading session's key signs its trades, as Hyperliquid's does (J-derivatives-33's switch).
// TEST setup, not a step: TEST USDC in the venue account, and 5x isolated on the contract, which the TEST venue asks for
// before any order; it is signed with the key the person exports from their own wallet. Every figure is TEST.
const J = 'J-wallet-22';
const SYMBOL = 'BTC-PERP';
const PROVIDER = 'Passkey wallet provider';
const run = journeyState(`${J}-first-order-${process.env.JOURNEY_RUN_ID ?? 'local'}`);

/** A new TEST person through the sign-up sheet to the desk, with a wallet made and connected there; nothing traded yet. */
async function newWithWallet(page, prefix) {
  const who = testPerson(prefix);
  const phone = await device(page);
  await reachAboutYou(page, who);
  await aboutYou(page, who);
  const card = page.getByRole('dialog', { name: 'Your wallet', exact: true });
  await card.getByRole('button', { name: 'Create with a passkey', exact: true }).click({ timeout: 30_000 });
  await card.getByRole('button', { name: 'Sign to connect', exact: true }).click({ timeout: 30_000 });
  await page
    .getByRole('dialog', { name: 'You’re in.', exact: true })
    .getByRole('button', { name: 'Look around first', exact: true })
    .click({ timeout: 30_000 });
  return { who, phone };
}

/**
 * TEST setup, not a step: the key exported from the person's own wallet, TEST USDC in the venue account, and 5x isolated
 * on the contract, which the TEST venue asks for before any order, signed with that key.
 */
async function readyToTrade(page, who) {
  await page.goto('/wallet');
  await walletSection(page, 'My wallet');
  await page.getByRole('button', { name: 'Export my key', exact: true }).click();
  const shown = page.locator('[data-exported-key]');
  await expect(shown).toHaveText(/^0x[0-9a-f]{64}$/, { timeout: 20_000 });
  const key = privateKeyToAccount(await shown.textContent());
  const owner = key.address.toLowerCase();
  expect(await testDeposit(owner, 'USDC', '1000', `84532:0x${randomBytes(32).toString('hex')}:0`)).toBe(true);
  const session = await api(who);
  expect(doorOk(await session.get('/api/v1/venue/status'))).toMatchObject({ tradesSignedBy: 'session_key' });
  await walletDoorAct(session, key, {
    intent: { kind: 'update_leverage', symbol: SYMBOL, leverageBps: 50_000, marginMode: 'isolated' },
    actionKey: `leverage:${owner}:${SYMBOL.toLowerCase()}:5x`,
  });
  return { owner, session };
}

test.describe.configure({ mode: 'default' });

test.use({ baseURL: PASSKEY_ORIGIN });
venueForThisFile(test);
test.beforeAll(async () => {
  test.setTimeout(240_000);
  expect((await testVenue('/test/switches', { tradesSignedBy: 'session_key' })).body).toMatchObject({ tradesSignedBy: 'session_key' });
  await restartService('trade', { LOCAL_STACK_USER_VENUE: 'on' });
});
test.afterAll(async () => {
  await testVenue('/test/switches', { tradesSignedBy: null });
});

test(`${J} #8 the first Buy asks "Let the desk place your orders", then shows the review with the full cost, then "Approve our fee", then "Order placed."; the second order asks nothing`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(300_000);
  const { who, phone } = await newWithWallet(page, 'jw22fo');

  const { owner, session } = await readyToTrade(page, who);

  const reminder = page.getByTestId('home-backup');
  await page.goto('/home');
  await expect(page.getByRole('main')).toBeVisible();
  await page.waitForLoadState('networkidle').catch(() => {});
  await expect(reminder, 'no reminder before the first trade').toHaveCount(0);

  const prompts = [];
  const signedTyped = [];
  const prepares = [];
  const submits = [];
  page.on('request', (r) => {
    const at = new URL(r.url()).pathname;
    if (at.startsWith('/__test-wallet-provider/client/sign')) prompts.push(at);
    if (at === '/__test-wallet-provider/client/signtyped') signedTyped.push(r.postDataJSON());
    if (at === '/api/v1/venue/prepare') prepares.push(r.postDataJSON());
    if (at === '/api/v1/venue/submit') submits.push(r.postDataJSON());
  });
  const sessionReads = [];
  page.on('response', async (r) => {
    if (!asksOf(r.url()).some((url) => url.pathname === '/api/v1/venue/session')) return;
    for (const { url, body } of await answersOf(r)) if (url.pathname === '/api/v1/venue/session') sessionReads.push(body);
  });
  const [credential] = await phone.held();
  // The device reports its credential id in base64, the page sends it in base64url.
  const bound = Buffer.from(credential.credentialId, 'base64').toString('base64url');
  const signCount = async () => (await phone.held()).find((c) => c.credentialId === credential.credentialId).signCount;
  await page.goto('/trade/futures');
  await page
    .getByRole('button', { name: /^BTC-PERP · / })
    .first()
    .click({ timeout: 30_000 });
  const ticket = page.getByTestId('venue-ticket');
  const ask = page.getByRole('dialog', { name: 'Let the desk place your orders', exact: true });
  const review = page.getByTestId('venue-review');
  await expect(ticket).toBeVisible({ timeout: 30_000 });
  await expect(ask, 'never asked before the first order').toHaveCount(0);
  const buy = async () => {
    await ticket.getByRole('button', { name: 'Long', exact: true }).click();
    await ticket.getByRole('textbox', { name: 'Size (BTC)', exact: true }).fill('0.001');
    await ticket.getByRole('button', { name: 'Review long', exact: true }).click();
  };
  const held = async () => (await venueRecord(owner, '/positions')).value.find((p) => p.symbol === SYMBOL)?.size ?? '0';

  await buy();
  await expect(ask).toBeVisible({ timeout: 20_000 });
  await expect(review).toHaveCount(0);
  const passkeysBefore = await signCount();
  const startedAt = Date.now();
  await ask.getByTestId('venue-session-start').click();
  await continueInWallet(page);
  await expect(review).toBeVisible({ timeout: 30_000 });
  await expect(ask).toHaveCount(0);
  expect(prompts, 'one approval for the session key').toEqual(['/__test-wallet-provider/client/signtyped']);
  // After the passkey: the device's passkey answered, and the one approval carried its assertion over typed data
  // naming a fresh session key, never the wallet's own address.
  // The desk's own read of this sign-in's session, as the page received it.
  await expect
    .poll(() => sessionReads.findLast((b) => b?.current?.state === 'live')?.current.agentAddress ?? null, { timeout: 30_000 })
    .toMatch(/^0x[0-9a-fA-F]{40}$/);
  const sessionNow = sessionReads.findLast((b) => b?.current?.state === 'live');
  const key = sessionNow.current.agentAddress.toLowerCase();
  expect(key).toMatch(/^0x[0-9a-f]{40}$/);
  expect(key).not.toBe(owner);
  expect(await signCount(), 'the passkey approved the session key').toBeGreaterThan(passkeysBefore);
  expect(signedTyped).toHaveLength(1);
  expect(signedTyped[0]).toMatchObject({ assertion: { credentialId: bound } });
  expect(JSON.stringify(signedTyped[0].payload).toLowerCase()).toContain(key.slice(2));
  // Its expiry, and the venue's own record of the key on the person's account with that expiry.
  const expiresAt = Date.parse(sessionNow.current.validUntil);
  expect(expiresAt).toBeGreaterThan(startedAt);
  expect(expiresAt).toBeLessThanOrEqual(Date.now() + 8 * 60 * 60 * 1000);
  const listed = (await venueRecord(owner, '/agents')).value.find((a) => a.address.toLowerCase() === key);
  expect(listed).toMatchObject({ validUntil: new Date(expiresAt).toISOString() });
  // The full cost before anything is sent: what the venue locks, the venue's fee and ours, each a figure in USDC.
  const figure = /^\d[\d,]*(\.\d+)? USDC$/;
  await expect(review.locator('[data-line="lock"]')).toHaveText(figure);
  await expect(review.locator('[data-line="venue-fee"]')).toHaveText(figure);
  await expect(review.locator('[data-line="builder-fee"]')).toHaveText(figure);
  const builderFee = Number((await review.locator('[data-line="builder-fee"]').textContent()).replace(/[^\d.]/g, ''));
  expect(builderFee, 'the order carries our fee').toBeGreaterThan(0);
  const confirm = review.getByRole('button', { name: /^(Open|Place|Add to) long/ });
  await confirm.click();
  await expect(page.getByRole('heading', { name: 'Approve our fee', exact: true })).toBeVisible({ timeout: 20_000 });
  expect(Number(await held()), 'nothing is sent before the fee is approved').toBe(0);
  await continueInWallet(page);
  await expect(review.getByText('Order placed.', { exact: true })).toBeVisible({ timeout: 30_000 });
  expect(prompts, 'the session key, then the fee').toHaveLength(2);
  await expect.poll(async () => Number(await held()), { timeout: 20_000 }).toBe(0.001);

  await review.getByRole('button', { name: 'Back', exact: true }).click();
  await buy();
  await expect(review).toBeVisible({ timeout: 20_000 });
  await confirm.click();
  await expect(review.getByText('Order placed.', { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => Number(await held()), { timeout: 20_000 }).toBe(0.002);
  expect(prompts, 'the second order asks nothing').toHaveLength(2);
  await stepPicture(page);

  // Both Buys were signed by the session key, and the venue took them.
  const orderKeys = prepares.filter((b) => b.intent?.kind === 'place_order').map((b) => b.intent.clientOrderKey);
  expect(new Set(orderKeys).size, 'two orders').toBe(2);
  for (const b of prepares.filter((p) => p.intent?.kind === 'place_order')) expect(b.signer).toEqual({ role: 'agent', address: key });
  for (const k of orderKeys) expect(submits.find((b) => b.actionKey === k)?.signature.signedBy?.toLowerCase()).toBe(key);

  // The session key can never withdraw: refused by its code, and the venue's USDC is unchanged.
  const usdc = async () => (await venueRecord(owner, '/balances')).value.find((b) => b.asset === 'USDC');
  const usdcBefore = await usdc();
  const withdraw = await session.post('/api/v1/venue/prepare', {
    owner,
    signer: { role: 'agent', address: key },
    intent: {
      kind: 'withdraw',
      asset: 'USDC',
      amount: '10',
      destination: owner,
      withdrawalKey: `withdraw:${owner}:j-wallet-22-8-first-order`,
    },
  });
  expect(withdraw.status).toBe(422);
  expect(withdraw.body.intafacedCode).toBe('trade.venue.agent_not_permitted');
  expect(await usdc()).toEqual(usdcBefore);
  run.reset({ who, credential: (await phone.held())[0] });
});

test(`${J} #5 Home reminds the person to back up the wallet only after the first trade; it opens the provider's own recovery flow, opened by the person after their passkey`, async ({
  page,
  browser,
  stepPicture,
}) => {
  test.setTimeout(240_000);
  const { who, credential } = run.read();
  if (!who || !credential) throw new Error(`${J} #8 traded nothing, so no one here has made a first trade`);

  // Before a first trade: a new person whose wallet is made and connected, and who has traded nothing, has no reminder.
  const before = await browser.newContext({ baseURL: PASSKEY_ORIGIN });
  try {
    const fresh = await before.newPage();
    const { who: untraded } = await newWithWallet(fresh, 'jw22nt');
    // The same TEST setup as #8's person before its first order (key exported, funded, a leverage action signed), so
    // only the trade tells them apart.
    await readyToTrade(fresh, untraded);
    await fresh.goto('/home');
    await expect(fresh.getByRole('main')).toBeVisible({ timeout: 30_000 });
    await fresh.waitForLoadState('networkidle').catch(() => {});
    await expect(fresh.getByTestId('home-backup'), 'no reminder before the first trade').toHaveCount(0);
  } finally {
    await before.close();
  }

  // After #8's two orders, the same person's Home reminds them, and the reminder opens the wallet room.
  const phone = await device(page, [credential]);
  const toUs = [];
  page.on('request', (r) => {
    if (new URL(r.url()).pathname.startsWith('/api/')) toUs.push(`${r.url()} ${r.postData() ?? ''}`);
  });
  await signIn(page, who);
  await page.goto('/home');
  const reminder = page.getByTestId('home-backup');
  await expect(reminder).toBeVisible({ timeout: 30_000 });
  await expect(reminder.getByRole('heading', { name: 'Back up your wallet', exact: true })).toBeVisible();
  await reminder.getByRole('link', { name: 'Back up', exact: true }).click();
  await expect(page).toHaveURL(/\/wallet\/embedded$/);
  await expect(
    page.getByText(`These run at ${PROVIDER}, after your passkey. INTAFACED never receives your key.`, { exact: true }),
  ).toBeVisible({
    timeout: 20_000,
  });

  // The provider's own recovery flow, opened by the person, approved with their passkey (the step-up).
  const signCount = async () => (await phone.held()).find((c) => c.credentialId === credential.credentialId).signCount;
  const passkeysBefore = await signCount();
  await page.getByRole('button', { name: 'Add a recovery passkey', exact: true }).click();
  await expect(
    page.getByText(`Recovery passkey added at ${PROVIDER}. Your wallet now answers to 2 passkeys.`, { exact: true }),
  ).toBeVisible({
    timeout: 20_000,
  });
  await stepPicture(page);
  expect(await signCount(), 'the passkey approved it').toBeGreaterThan(passkeysBefore);
  const recovery = (await phone.held()).find((c) => c.credentialId !== credential.credentialId);
  expect(recovery, 'the recovery passkey is on the person’s device').toBeTruthy();
  // Nothing the page sent to INTAFACED carried the recovery passkey's private part: the recovery is the provider's.
  expect(toUs.length).toBeGreaterThan(0);
  for (const sent of toUs) expect(sent).not.toContain(recovery.privateKey);
});
