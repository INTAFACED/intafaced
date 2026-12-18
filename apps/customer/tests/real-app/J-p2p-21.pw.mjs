// World: freeze, gates
import { createPublicClient, erc20Abi, http, parseAbi, toHex } from 'viem';
import { mnemonicToAccount, privateKeyToAccount } from 'viem/accounts';
import { test, expect } from './journey.mjs';
import { randomUUID } from 'node:crypto';
import { ADMIN, founderPagesOf } from './admin.mjs';
import { api, ORIGIN, tool } from './stack.mjs';
import { signIn, signUp, verify } from './desk.mjs';
import { PASSKEY_ORIGIN } from './identity-factors.mjs';
import { acceptRepresentation, dexRun, testChain, TOKEN_USD } from './dex.mjs';
import { installTestWallet, TEST_WALLET } from './test-wallet.mjs';
import { METHOD, browserHoldsPasskey, confirmEmail, p2p, refusalCode, testInstrument, testPasskey } from './p2p.mjs';

// J-p2p-21, in the running app (docs/roadmap/journeys.json): a P2P order whose escrow is a contract on the TEST chain
// instead of the ledger. One test per step, titled "J-p2p-21 #<n>", run in order. A verified TEST seller posts a TEST
// USDT sell ad; a verified TEST buyer takes it and chooses the contract escrow. On the stack's LOCAL TEST chain (anvil,
// chain id 84532) the seller's TEST wallet opens and funds a SovereignEscrow deal in TEST USD, which carries the ad's
// USDT there (tooling/scripts/local-stack-services/p2p.mjs). The coins sit in the contract; svc-p2p posts nothing to
// the ledger for this order and reads the deal from the chain. Fiat never moves.
// It runs custody off, as launch does (tooling/scripts/launch-custody.mjs): INTAFACED holds none of the seller's coins, so
// the seller holds nothing in our ledger, and the ledger escrow is offered nowhere and refused by name
// (`p2p.ledger_escrow_off`): the contract is the escrow.
const J = 'J-p2p-21';
const buyerRun = dexRun(J);
const sellerRun = dexRun(`${J}-seller`);
const run = buyerRun.run;
// 10 USDT at 0.92 EUR; on the chain 10 TEST USD, 6 decimals.
const AD = { price: '0.92', min: '10', max: '20', total: '100' };
const UNITS = 10_000_000n;
const PAID = 'Marked paid by the buyer; still locked';

test.describe.configure({ mode: 'default' });

test.beforeAll(() => {
  tool('local-test-gates.mjs', 'p2p');
});

function journey() {
  const state = run.read();
  if (!state.buyer || !state.offerId) throw new Error(`${J} #1 made no ad or buyer, so this step has no one to act as`);
  return state;
}

/**
 * The seller's ledger escrow pot for one order as svc-ledger itself books it (`user:<seller>`, kind `escrow`, purpose
 * `trade:<tradeId>`), read by the stack's founder A as a treasury operator, as J-p2p-01 reads it. Null when the ledger
 * has no such account: a contract order must leave none.
 */
let ledgerOperators;
async function ledgerTradeEscrow(sellerId, tradeId) {
  if (!ledgerOperators) {
    const gates = await import('../../../../tooling/scripts/local-test-gates.mjs');
    const ctx = await gates.makeContext({ log: () => {} });
    ledgerOperators = { ctx, pair: await gates.approverSessions(ctx) };
  }
  const { ctx, pair } = ledgerOperators;
  const prefix = `user:${sellerId}`;
  const res = await fetch(`${ctx.url('ledger')}/operator/accounts?prefix=${encodeURIComponent(prefix)}`, {
    headers: { authorization: `Bearer ${await pair.a.treasuryToken()}` },
  });
  const text = await res.text();
  if (res.status !== 200) throw new Error(`ledger accounts under ${prefix} refused (${res.status}): ${text.slice(0, 300)}`);
  const page = JSON.parse(text);
  if (page.nextCursor !== null) throw new Error(`more than one page of ledger accounts under ${prefix}`);
  return page.accounts.find((row) => row.kind === 'escrow' && row.purpose === `trade:${tradeId}`) ?? null;
}

/** The TEST chain as svc-protocol reads it, through the stack's chain gate. */
function chain() {
  const status = testChain();
  if (status.chain !== 'running') throw new Error(`${J} needs the stack's LOCAL TEST chain (anvil), and it is ${status.chain}`);
  return createPublicClient({ transport: http(status.gateUrl) });
}
const usdOf = (address) => chain().readContract({ address: TOKEN_USD.address, abi: erc20Abi, functionName: 'balanceOf', args: [address] });

/** One person's browser on the app, signed in, holding their TEST wallet (and, for the buyer, their TEST passkey). */
async function personPage(browser, who, walletKey, { passkey = null } = {}) {
  const context = await browser.newContext({ baseURL: passkey ? PASSKEY_ORIGIN : ORIGIN });
  const page = await context.newPage();
  if (passkey) await browserHoldsPasskey(page, passkey);
  const wallet = await installTestWallet(page, { chainId: 84532, privateKey: walletKey, rpcUrl: testChain().gateUrl });
  await signIn(page, who);
  return { context, page, wallet };
}

/** Continues one wallet sequence as the person does: the representation once for a fresh wallet, then the sheet. */
async function continueInWallet(page) {
  const representation = page.locator('[data-panel="representation"]');
  const sheet = page
    .getByRole('dialog', { name: 'Check before you sign', exact: true })
    .filter({ has: page.locator('[data-sheet="sequence"]') });
  await expect(representation.or(sheet)).toBeVisible({ timeout: 30_000 });
  if (await representation.isVisible()) await acceptRepresentation(page);
  await sheet.getByRole('button', { name: 'Continue in wallet', exact: true }).click();
  await expect(sheet).toHaveCount(0, { timeout: 30_000 });
}

/**
 * The TEST wallet connected inside one part of the page, until `connected` shows: Connect is pressed once when the part
 * asks for it (the wallet announces itself a moment after the page loads), and not at all when the wallet is restored.
 */
async function connectIn(part, connected) {
  const connect = part.getByRole('button', { name: `Connect ${TEST_WALLET.name}`, exact: true });
  await expect(connect.or(connected).first()).toBeVisible({ timeout: 30_000 });
  if (!(await connected.isVisible())) await connect.click();
  await expect(connected).toBeVisible({ timeout: 30_000 });
}

/** The order's escrow choice, one tap behind the offer's Escrow line. */
async function escrowChoice(take) {
  await take.getByTestId('take-escrow-open').click();
  return take.getByTestId('take-escrow-type');
}

/** The buyer takes the ad for 10 USDT with the contract escrow, confirmed with their passkey; returns the order id. */
async function takeWithContract(page) {
  await page.goto(`/p2p?offerId=${journey().offerId}`);
  const take = page.getByTestId('take-offer');
  await take.getByTestId('take-fiat-amount').fill('9.2');
  await take.locator('select').selectOption(METHOD);
  await expect(take.getByLabel('Quantity in USDT', { exact: true })).toHaveValue('10');
  const escrow = await escrowChoice(take);
  await escrow.getByRole('radio', { name: /Contract escrow/ }).check({ timeout: 30_000 });
  await connectIn(escrow, escrow.getByTestId('take-escrow-wallet'));
  const wallet = privateKeyToAccount(buyerRun.key()).address;
  await expect(escrow.getByTestId('take-escrow-wallet')).toContainText(wallet, { ignoreCase: true });
  await take.getByTestId('take-review').click();
  const dialog = page.getByTestId('take-review-dialog');
  await expect(dialog.getByTestId('take-review-escrow')).toContainText('Escrow type: Contract escrow');
  const passkey = dialog.getByRole('button', { name: 'Use a passkey', exact: true });
  const confirm = dialog.getByTestId('take-confirm');
  await expect(passkey.or(confirm).first()).toBeVisible();
  await ((await passkey.isVisible()) ? passkey : confirm).click();
  await expect(page).toHaveURL(/\/uc\/order\?tradeId=/, { timeout: 30_000 });
  return new URL(page.url()).searchParams.get('tradeId');
}

/** The seller opens and funds the order's deal from their TEST wallet on the order page; returns the deal id shown. */
async function sellerFunds(page, tradeId) {
  await page.goto(`/uc/order?tradeId=${tradeId}`);
  const panel = page.getByTestId('order-contract-escrow');
  const fund = panel.getByRole('button', { name: 'Open and fund the deal in your wallet', exact: true });
  await connectIn(panel, fund);
  await fund.click();
  await continueInWallet(page); // approve + open
  await continueInWallet(page); // lock
  await expect(panel.getByTestId('order-deal-id')).toHaveText(/^#\d+$/, { timeout: 60_000 });
  return (await panel.getByTestId('order-deal-id').textContent()).slice(1);
}

/** The buyer ticks the checklist, as in J-p2p-01 #7, and marks the payment sent on the contract from their own wallet. */
async function markPaid(page, tradeId) {
  await page.goto(`/uc/order?tradeId=${tradeId}`);
  const order = page.getByRole('main');
  const panel = page.getByTestId('order-contract-escrow');
  const mark = panel.getByRole('button', { name: 'Mark payment sent', exact: true });
  await connectIn(panel, mark);
  await expect(panel.getByTestId('order-contract-pay-by')).toBeVisible();
  await mark.click();
  const review = page.getByRole('dialog');
  for (const box of await review.getByTestId('order-paid-checklist').getByRole('checkbox').all()) await box.check();
  await review.getByRole('button', { name: 'Mark payment sent', exact: true }).click();
  await expect(review.getByTestId('order-paid-checklist')).toHaveCount(0);
  await continueInWallet(page);
  await expect(panel.getByTestId('order-deal-state')).toHaveText(PAID, { timeout: 60_000 });
  await expect(order).toContainText('Payment marked sent');
}

test('J-p2p-21 #1 an ad that offers a contract escrow: the escrow type is chosen at order time and labelled', async ({ page, browser }) => {
  test.setTimeout(300_000);
  // The seller: verified, a TEST bank account, a sell ad, and a TEST wallet with TEST ETH and TEST USD on the TEST chain.
  // Nothing in our ledger: custody off, INTAFACED holds none of their coins, and the ad is posted all the same.
  const seller = await signUp(page, 'p2p21s');
  await verify(page, seller);
  const s = p2p(await api(seller));
  await testInstrument(s, seller);
  const offer = await s.mutate('offers.create', {
    side: 'sell',
    asset: 'USDT',
    fiatCurrency: 'EUR',
    priceType: 'fixed',
    price: AD.price,
    minAmount: AD.min,
    maxAmount: AD.max,
    totalAmount: AD.total,
    methods: [METHOD],
    terms: 'TEST terms: pay from an account in your own name.',
    idempotencyKey: `${J}:offer:${seller.handle}`,
  });
  const buyer = await signUp(page, 'p2p21b');
  await verify(page, buyer);
  const buyerSession = await api(buyer);
  await confirmEmail(buyerSession, buyer);
  const passkey = await testPasskey(buyerSession);
  const b = p2p(buyerSession, passkey);
  const sellerWallet = sellerRun.start({}, { funding: 'venue' }).walletKey;
  const sellerId = (await s.query('offers.get', { offerId: offer.id })).makerId;
  run.reset({ ...buyerRun.start(), seller, sellerId, buyer, offerId: offer.id, sellerWallet, passkey: passkey.saved() });

  // What the contract escrow is, for this ad's coin, as the buyer is offered it.
  const offered = await b.query('trades.contractEscrow', { asset: 'USDT' });
  expect(offered).toMatchObject({
    available: true,
    network: { chainId: 84532, label: 'Base Sepolia testnet, not INTACHAIN', judge: expect.stringMatching(/^0x[0-9a-fA-F]{40}$/) },
    token: { address: TOKEN_USD.address, decimals: 6 },
    mainnet: { available: false, blocker: 'audit.external' },
    audited: false,
    ledgerEscrow: { available: false, blocker: 'p2p.ledger_escrow_off' },
  });
  // The ledger escrow, asked for directly, is refused by name before anything is confirmed or locked: no order is made.
  const ledgerTake = await b.bare.mutate('trades.take', { offerId: offer.id, tradeId: randomUUID(), amount: AD.min, method: METHOD });
  expect(ledgerTake.status, JSON.stringify(ledgerTake.body).slice(0, 300)).toBe(412);
  expect(refusalCode(ledgerTake)).toBe('p2p.ledger_escrow_off');
  expect(await b.query('trades.list', { limit: 50 })).toEqual([]);

  const { context, page: buyerPage } = await personPage(browser, buyer, buyerRun.key());
  await buyerPage.goto(`/p2p?offerId=${offer.id}`);
  const escrow = await escrowChoice(buyerPage.getByTestId('take-offer'));
  await expect(escrow).toContainText('Escrow type');
  await expect(escrow).toContainText('Chosen when you place the order, and fixed after.');
  // The ledger escrow is shown, switched off with its reason; the contract is the escrow chosen.
  const ledger = escrow.getByRole('radio', { name: /Ledger escrow/ });
  await expect(ledger).toBeDisabled({ timeout: 30_000 });
  await expect(ledger).not.toBeChecked();
  await expect(escrow.getByTestId('take-escrow-ledger-blocker')).toHaveText(
    'Not offered: INTAFACED holds no one’s coins in this build, so a contract holds the seller’s.',
  );
  const contract = escrow.getByRole('radio', { name: /Contract escrow/ });
  await expect(contract).toBeEnabled({ timeout: 30_000 });
  await expect(contract).toBeChecked();
  await expect(escrow).toContainText('A contract on Base Sepolia testnet, not INTACHAIN holds the seller’s coins');
  // Said before the order is placed: who can move the coins after the mark, and which judge contract decides a dispute.
  await expect(escrow.getByTestId('take-escrow-contract-rules')).toContainText('INTAFACED’s support decides: two support judges must sign');
  await expect(escrow.getByTestId('escrow-judge')).toHaveText(offered.network.judge);
  await expect(escrow.getByTestId('take-escrow-networks')).toContainText('Base Sepolia testnet, not INTACHAIN');
  await expect(escrow.getByTestId('take-escrow-mainnet')).toContainText('audit.external');
  await contract.check();
  await connectIn(escrow, escrow.getByTestId('take-escrow-wallet'));
  await expect(escrow.getByTestId('take-escrow-wallet')).toContainText(privateKeyToAccount(buyerRun.key()).address, {
    ignoreCase: true,
  });
  await context.close();
});

test('J-p2p-21 #2 the buyer places the order; the contract deal opens with an id the order shows', async ({ browser }) => {
  test.setTimeout(300_000);
  const state = journey();
  // The seller's browser is signed in first, so the deal is funded inside the order's escrow window.
  const sellerSide = await personPage(browser, state.seller, state.sellerWallet);
  const buyerSide = await personPage(browser, state.buyer, buyerRun.key(), { passkey: state.passkey });
  const tradeId = await takeWithContract(buyerSide.page);
  const b = p2p(await api(state.buyer));
  const placed = await b.query('trades.get', { tradeId });
  expect(placed).toMatchObject({ escrowKind: 'contract', status: 'created', amount: '10', escrowHeld: '0' });
  expect(placed.contract).toMatchObject({
    chainId: 84532,
    units: UNITS.toString(),
    dealId: null,
    paymentWindowSeconds: expect.any(Number),
    escrow: expect.stringMatching(/^0x[0-9a-fA-F]{40}$/),
  });
  expect(placed.contract.buyerWallet.toLowerCase()).toBe(privateKeyToAccount(buyerRun.key()).address.toLowerCase());
  const order = buyerSide.page.getByTestId('order-contract-escrow');
  await expect(order.getByTestId('order-escrow-kind')).toContainText('Contract escrow on Base Sepolia testnet, not INTACHAIN');
  await expect(order.getByTestId('order-escrow-kind')).toContainText('Contract not audited');
  await expect(order.getByTestId('order-deal-id')).toContainText('Waiting for the seller to open and fund the deal');

  // The seller opens and funds the deal from their own wallet; the contract now holds the coins.
  const sellerAddress = privateKeyToAccount(state.sellerWallet).address;
  const sellerBefore = await usdOf(sellerAddress);
  const dealId = await sellerFunds(sellerSide.page, tradeId);
  expect(sellerBefore - (await usdOf(sellerAddress))).toBe(UNITS);

  // The buyer's order shows the same deal id, the deal locked on the chain, and nothing in the ledger.
  await buyerSide.page.reload();
  await expect(order.getByTestId('order-deal-id')).toHaveText(`#${dealId}`);
  await expect(order.getByTestId('order-deal-state')).toHaveText('Funded and locked');
  await expect(order.getByTestId('order-deal-held')).toHaveText('10 USDT');
  await expect(order.getByTestId('order-ledger-held')).toHaveText('Nothing: the contract holds these coins');
  const escrowed = await b.query('trades.get', { tradeId });
  expect(escrowed).toMatchObject({ status: 'escrowed', escrowHeld: '0' });
  expect(escrowed.contract).toMatchObject({ dealId });
  run.write({ tradeId, dealId });
  await buyerSide.context.close();
  await sellerSide.context.close();
});

test('J-p2p-21 #3 the buyer marks paid and the seller releases: the contract release matches the order and the coins were never also in the ledger', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const state = journey();
  const s = p2p(await api(state.seller));
  const b = p2p(await api(state.buyer));
  const sellerLedger = async () => (await s.query('trades.get', { tradeId: state.tradeId })).escrowHeld;
  const buyerSide = await personPage(browser, state.buyer, buyerRun.key());
  await markPaid(buyerSide.page, state.tradeId);

  const buyerAddress = privateKeyToAccount(buyerRun.key()).address;
  const buyerBefore = await usdOf(buyerAddress);
  const sellerSide = await personPage(browser, state.seller, state.sellerWallet);
  await sellerSide.page.goto(`/uc/order?tradeId=${state.tradeId}`);
  const panel = sellerSide.page.getByTestId('order-contract-escrow');
  await connectIn(panel, panel.getByTestId('order-contract-actions'));
  await panel.getByRole('button', { name: 'Release from the contract in your wallet', exact: true }).click();
  await continueInWallet(sellerSide.page);
  await expect(panel.getByTestId('order-deal-state')).toHaveText('Released to the buyer', { timeout: 60_000 });

  // The chain paid the buyer's own wallet exactly the order's amount; the order reads released from that deal.
  expect((await usdOf(buyerAddress)) - buyerBefore).toBe(UNITS);
  const released = await b.query('trades.get', { tradeId: state.tradeId });
  expect(released).toMatchObject({ status: 'released', escrowKind: 'contract', escrowHeld: '0' });
  expect(released.contract).toMatchObject({ dealId: state.dealId });
  expect(await sellerLedger()).toBe('0');
  // svc-ledger itself has no escrow pot for this order: the same coins were never also held there.
  expect(await ledgerTradeEscrow(state.sellerId, state.tradeId)).toBeNull();
  await buyerSide.page.reload();
  const order = buyerSide.page.getByTestId('order-contract-escrow');
  await expect(order.getByTestId('order-deal-state')).toHaveText('Released to the buyer');
  await expect(order.getByTestId('order-deal-held')).toHaveText('0 USDT');
  await expect(order.getByTestId('order-ledger-held')).toHaveText('Nothing: the contract holds these coins');
  await buyerSide.context.close();
  await sellerSide.context.close();
});

const MAINNET_OFF = 'audit.external: the escrow contract has no external audit, so a mainnet deal is switched off in this build.';
/** Base mainnet, the network a person's wallet is on when they open the deal on mainnet. */
const BASE_MAINNET = 8453;

test('J-p2p-21 #4 the seller opens the deal on mainnet: the audit.external notice, switched off in this build', async ({ browser }) => {
  test.setTimeout(300_000);
  const state = journey();
  // A fresh contract order still waiting for its deal: the same TEST passkey as #2, its counter moved past #2's answer.
  const passkey = { ...state.passkey, signCount: state.passkey.signCount + 10 };
  const sellerSide = await personPage(browser, state.seller, state.sellerWallet);
  const buyerSide = await personPage(browser, state.buyer, buyerRun.key(), { passkey });
  const tradeId = await takeWithContract(buyerSide.page);
  const s = p2p(await api(state.seller));

  // What svc-p2p offers: mainnet is off, blocked by audit.external, and nothing claims an audit.
  expect(await s.query('trades.contractEscrow', { asset: 'USDT' })).toMatchObject({
    mainnet: { available: false, blocker: 'audit.external' },
    audited: false,
  });

  // The seller opens the order with their wallet connected, then moves the wallet to Base mainnet to open the deal there.
  await sellerSide.page.goto(`/uc/order?tradeId=${tradeId}`);
  const panel = sellerSide.page.getByTestId('order-contract-escrow');
  const fundButton = panel.getByRole('button', { name: 'Open and fund the deal in your wallet', exact: true });
  await connectIn(panel, fundButton);
  await expect(panel.getByTestId('order-escrow-mainnet')).toHaveText(MAINNET_OFF);
  const sellerAddress = privateKeyToAccount(state.sellerWallet).address;
  const sellerBefore = await usdOf(sellerAddress);
  await sellerSide.wallet.setChain(BASE_MAINNET);

  // The deal on mainnet is switched off: the notice names audit.external, and no deal can be opened or funded.
  const notice = panel.getByTestId('order-contract-network');
  await expect(notice.getByRole('alert')).toHaveText(
    `Your wallet is on another network, so nothing was sent: this deal opens only on Base Sepolia testnet, not INTACHAIN. ${MAINNET_OFF}`,
  );
  await expect(fundButton).toHaveCount(0);
  await expect(panel.getByTestId('order-contract-actions')).toHaveCount(0);
  await expect(panel.getByTestId('order-deal-id')).toHaveText('Waiting for the seller to open and fund the deal');

  // Nothing moved: the seller's TEST coins are where they were, the order has no deal, and the ledger holds nothing.
  expect(await usdOf(sellerAddress)).toBe(sellerBefore);
  expect(await s.query('trades.get', { tradeId })).toMatchObject({
    status: 'created',
    escrowKind: 'contract',
    escrowHeld: '0',
    contract: { dealId: null },
  });
  expect(await ledgerTradeEscrow(state.sellerId, tradeId)).toBeNull();

  // Back on the TEST network the deal can be opened again: it is the mainnet that is off, not the order.
  await notice.getByRole('button', { name: 'Switch network', exact: true }).click();
  await expect(fundButton).toBeVisible({ timeout: 30_000 });
  await expect(notice).toHaveCount(0);

  // This unfunded order is left to its escrow window: a contract order is not cancelled in svc-p2p, and #5 takes its own.
  await buyerSide.context.close();
  await sellerSide.context.close();
});

test('J-p2p-21 #5 after the buyer marked paid, the seller finds no Cancel: release or a dispute only, and the coins stay in the contract', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const state = journey();
  // The same TEST passkey as #2 and #4, its counter moved past the answer #4's browser gave (identity needs it to rise;
  // a second passkey would need the account's second factor).
  const passkey = { ...state.passkey, signCount: state.passkey.signCount + 20 };
  const sellerSide = await personPage(browser, state.seller, state.sellerWallet);
  const buyerSide = await personPage(browser, state.buyer, buyerRun.key(), { passkey });
  const tradeId = await takeWithContract(buyerSide.page);
  const dealId = await sellerFunds(sellerSide.page, tradeId);
  await markPaid(buyerSide.page, tradeId);

  await sellerSide.page.goto(`/uc/order?tradeId=${tradeId}`);
  const main = sellerSide.page.getByRole('main');
  const panel = sellerSide.page.getByTestId('order-contract-escrow');
  await connectIn(panel, panel.getByTestId('order-contract-actions'));
  await expect(panel.getByTestId('order-contract-seller-paid')).toContainText('The order cannot be cancelled now.');
  const actions = panel.getByTestId('order-contract-actions');
  await expect(actions.getByRole('button', { name: 'Release from the contract in your wallet', exact: true })).toBeVisible();
  await expect(actions.getByRole('button', { name: 'Open a dispute on the contract', exact: true })).toBeVisible();
  await expect(main.getByRole('button', { name: /cancel/i })).toHaveCount(0);
  await expect(actions.getByRole('button', { name: 'Refund to me from the contract', exact: true })).toHaveCount(0);
  await expect(panel.getByTestId('order-deal-state')).toHaveText(PAID);
  await expect(panel.getByTestId('order-deal-held')).toHaveText('10 USDT');
  // A cancel asked of svc-p2p directly is refused too: the coins are the contract's.
  const s = p2p(await api(state.seller));
  const { escrow } = (await s.query('trades.contractEscrow', { asset: 'USDT' })).network;
  const refused = await s.bare.mutate('trades.cancel', { tradeId });
  expect(refused.status).not.toBe(200);
  expect(await s.query('trades.get', { tradeId })).toMatchObject({ status: 'fiat_sent', escrowHeld: '0', contract: { dealId } });
  expect(await ledgerTradeEscrow(state.sellerId, tradeId)).toBeNull();
  expect(await usdOf(escrow)).toBeGreaterThanOrEqual(UNITS);
  // Nor does the contract itself pay the seller, asked from their own wallet without our app; a release it would take.
  const asSeller = (functionName) =>
    chain().simulateContract({
      address: escrow,
      abi: parseAbi([
        'function refund(uint256)',
        'function returnToSeller(uint256)',
        'function release(uint256)',
        'error BadStatus()',
        'error NotBuyer()',
      ]),
      functionName,
      args: [BigInt(dealId)],
      account: privateKeyToAccount(state.sellerWallet).address,
    });
  await expect(asSeller('refund')).rejects.toThrow(/BadStatus/);
  await expect(asSeller('returnToSeller')).rejects.toThrow(/NotBuyer/);
  await asSeller('release');
  await buyerSide.context.close();
  await sellerSide.context.close();
});

/** The stack's two TEST support judges (seed-test-chain.ts): anvil's public dev accounts 1 and 2, one per founder's browser. */
const judgeKey = (addressIndex) =>
  toHex(mnemonicToAccount('test test test test test test test test test test test junk', { addressIndex }).getHdKey().privateKey);
const founders = {};
const founderPages = founderPagesOf(founders);

/** Opens one dispute on the founder console's P2P desk, in the list named by its read id. */
async function openDisputeCase(page, list, tradeId) {
  await page.goto(`${ADMIN}/p2p-ops`, { waitUntil: 'load' });
  const row = page.getByTestId(`read-${list}`).locator('tr').filter({ hasText: tradeId }).first();
  await row.getByRole('button', { name: 'Open', exact: true }).click({ timeout: 60_000 });
  const desk = page.getByTestId('dispute-ruling');
  await expect(desk).toBeVisible({ timeout: 60_000 });
  return desk;
}

const holdsWallet = new WeakSet();
async function judgeSigns(page, key, tradeId) {
  if (!holdsWallet.has(page)) await installTestWallet(page, { chainId: 84532, privateKey: key, rpcUrl: testChain().gateUrl });
  holdsWallet.add(page);
  const desk = await openDisputeCase(page, 'p2p.disputes-unsigned', tradeId);
  await desk.getByRole('button', { name: `Sign with ${TEST_WALLET.name}`, exact: true }).click();
  return desk;
}

// Catches: a disputed contract deal nobody can decide, or one that one person alone can (project-state#4984); the ruling, its
// approval, the two signatures and the coins' move cross the console, two services and the chain, so no lower layer holds it.
for (const { resolution, ruleAs, phrase, opener, moved } of [
  { resolution: 'release', ruleAs: 'Pay the buyer', phrase: 'PAY BUYER', opener: 'buyer', moved: 'Released to the buyer' },
  { resolution: 'refund', ruleAs: 'Return to the seller', phrase: 'RETURN TO SELLER', opener: 'seller', moved: 'Refunded to the seller' },
]) {
  test(`J-p2p-21 #5 support decides a disputed deal from the ops desk (${resolution}): two people rule, two judges sign, the contract pays`, async ({
    browser,
  }) => {
    test.setTimeout(420_000);
    const state = journey();
    const passkey = { ...state.passkey, signCount: state.passkey.signCount + (resolution === 'release' ? 30 : 40) };
    const sellerSide = await personPage(browser, state.seller, state.sellerWallet);
    const buyerSide = await personPage(browser, state.buyer, buyerRun.key(), { passkey });
    const tradeId = await takeWithContract(buyerSide.page);
    await sellerFunds(sellerSide.page, tradeId);
    await markPaid(buyerSide.page, tradeId);

    // One of them opens the dispute on the contract and adds evidence on the order.
    const side = opener === 'buyer' ? buyerSide.page : sellerSide.page;
    await side.goto(`/uc/order?tradeId=${tradeId}`);
    const panel = side.getByTestId('order-contract-escrow');
    await connectIn(panel, panel.getByTestId('order-contract-actions'));
    await panel.getByRole('button', { name: 'Open a dispute on the contract', exact: true }).click();
    await continueInWallet(side);
    await expect(panel.getByTestId('order-deal-state')).toContainText('In dispute', { timeout: 60_000 });
    const evidence = `TEST evidence for ${tradeId}`;
    await side.getByLabel('Add evidence', { exact: true }).fill(evidence);
    await side.getByRole('button', { name: 'Append evidence', exact: true }).click();
    const review = side.getByRole('dialog');
    await review.getByRole('button', { name: 'Append evidence', exact: true }).click();
    await expect(side.getByText(evidence).first()).toBeVisible({ timeout: 30_000 });

    // Founder A reads the evidence and asks for the ruling; founder B approves that exact ruling; A records it.
    const { a, b } = await founderPages(browser);
    const desk = await openDisputeCase(a, 'p2p.disputes', tradeId);
    await expect(desk.getByTestId('dispute-evidence')).toContainText(evidence);
    await desk.getByRole('button', { name: ruleAs, exact: true }).click();
    await desk.getByLabel(/^Why/).fill('LOCAL TEST the evidence was read');
    const typed = `${phrase} ${tradeId.slice(0, 8)}`;
    await desk.getByLabel(/to confirm$/).fill(typed);
    await desk.getByRole('button', { name: /^Ask a second person to approve/ }).click();
    await expect(desk.getByTestId('packet-made')).toBeVisible({ timeout: 60_000 });
    const packet = (await desk.getByLabel('Request packet').inputValue()).trim();
    const deskB = await openDisputeCase(b, 'p2p.disputes', tradeId);
    await deskB.getByLabel('Request packet').fill(packet);
    await deskB.getByLabel(/to approve or run it$/).fill(typed);
    await deskB.getByRole('button', { name: 'Approve this request' }).click();
    await expect(deskB.getByTestId('step-reply')).toContainText('Approved.');
    await desk.getByLabel(/to approve or run it$/).fill(typed);
    await desk.getByRole('button', { name: 'Run the approved request' }).click();
    await expect(desk.getByTestId('dispute-sign')).toBeVisible({ timeout: 60_000 });

    // The ruling alone moves nothing, nor does the first judge's signature; the second one's pays the person ruled for.
    const winner = privateKeyToAccount(resolution === 'release' ? buyerRun.key() : state.sellerWallet).address;
    const before = await usdOf(winner);
    const first = await judgeSigns(a, judgeKey(1), tradeId);
    await expect(first.getByTestId('dispute-signed-by')).toContainText('One more judge must sign', { timeout: 60_000 });
    expect(await usdOf(winner)).toBe(before);
    const second = await judgeSigns(b, judgeKey(2), tradeId);
    await expect(second.getByTestId('dispute-paid')).toBeVisible({ timeout: 60_000 });
    expect((await usdOf(winner)) - before).toBe(UNITS);

    await buyerSide.page.goto(`/uc/order?tradeId=${tradeId}`);
    await expect(buyerSide.page.getByTestId('order-deal-state')).toHaveText(moved, { timeout: 30_000 });
    expect(await p2p(await api(state.buyer)).query('trades.get', { tradeId })).toMatchObject(
      resolution === 'release' ? { status: 'released', resolution: 'released' } : { status: 'cancelled', resolution: 'refunded' },
    );
    expect(await ledgerTradeEscrow(state.sellerId, tradeId)).toBeNull();
    await buyerSide.context.close();
    await sellerSide.context.close();
  });
}
