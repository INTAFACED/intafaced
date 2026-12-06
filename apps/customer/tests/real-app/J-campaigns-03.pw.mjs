// World: book, restart, freeze
// Stack: fresh
import { randomBytes } from 'node:crypto';
import { test, expect } from './journey.mjs';
import { founderPagesOf } from './admin.mjs';
import { signIn, signUp, verify } from './desk.mjs';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { EDGE, ORIGIN, api, bestPrices, fund, journeyState, signOutBrowser, signUpInBrowser, stepState, toUnits, tool } from './stack.mjs';
import { agePast } from './test-age.mjs';
import { installTestWallet, TEST_WALLET } from './test-wallet.mjs';
import { CHAIN_ID, TOKEN_USD, fundOnTestChain, testChain } from './dex.mjs';
import { GATE_URL } from '../../../../tooling/scripts/local-test-facts.mjs';
import { TEST_VENUE_DEPOSIT_ADDRESS } from '../../../../tooling/scripts/local-test-venue.mjs';
import { otherTraderKey, otherTraderRun, testDeposit, testVenue, venueBalance, venueForThisFile, venueRecord } from './venue.mjs';
import { call, data, openHub, operatorPair, potFunding } from './campaign-desk.mjs';
import { chainUsd, mineBlocks } from './chain-node.mjs';
import { sumDecimal } from './reward-funds.mjs';
import { ownerDoor } from './venue-room.mjs';
import { testPasskey } from './p2p.mjs';
import { REQUOTE_WAIT_MS } from './book-wait.mjs';

// J-campaigns-03, in the running app (docs/roadmap/journeys.json): see what I have earned, what is on hold, and why.
// One test per step, titled "J-campaigns-03 #<n>", run in order. The launch money model (OWNER 226, OWNER 288): a reward
// is owed by INTAFACED and paid in USDC to the customer's own connected wallet; it is never credited to a balance. The
// customer's rewards come from this run's TEST task campaigns, made by the stack's two LOCAL TEST founders through
// svc-campaigns' operator doors (A creates and asks, B approves, A activates). Each campaign's one step completes only from
// svc-trade's settled fill on the bus: the customer buys BTC/USDT against the stack's market maker. The USDC reward pot is
// funded by the founders from builder fees the TEST venue credited us on this file's own routed sells (the venue door is
// on for this file). The payment to the wallet is INTAFACED's own TEST money on the stack's TEST chain: the TEST venue
// records a claim of those builder fees (its TEST claim control), svc-trade books it collected and sweeps what is above the
// TEST float to INTAFACED's TEST rewards wallet, and svc-campaigns pays each due reward from that wallet to the connected
// wallet. The TEST venue pays a withdrawal only from TEST USD that reached its deposit address on the chain, so #2 sends
// some there first, as any depositor would. The hold times, the lock and the TEST reward ceiling are this run's TEST values
// (tooling/profiles/test-owner-values/campaigns.json). #5's Later clause and #6 (OWNER 226: a bonus we hold) are the
// custodial layer's, with TEST USDT from the trade-fee pot, and run while the stack has custody on.
const J = 'J-campaigns-03';
const run = journeyState(`${J}-${process.env.JOURNEY_RUN_ID ?? 'local'}`);
const state = stepState(run, J);
const tag = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const SYMBOL = 'BTC/USDT';
const TRADE = '0.001';
const ASSET = 'USDC';
const REWARD = '0.01';
// Past the stack's TEST per-campaign ceiling (100 USDC): INTAFACED may not owe it, so it stays still open, retried.
const OVER_CEILING = '101';
const DAY = 86_400_000;
const RUN = process.env.JOURNEY_RUN_ID ?? 'local';

test.describe.configure({ mode: 'default' });

const operators = operatorPair();
const { fundPotFromFees } = potFunding(operators, ASSET);

/** A TEST task campaign with one step (buy BTC/USDT once) and every field the activation gate needs. */
async function liveCampaign(name, { holdSeconds, asset = ASSET, amount = REWARD, budget = '0.05', lock = null }) {
  const { ctx, pair } = await operators();
  const a = await pair.a.campaignsOpsToken();
  const b = await pair.b.campaignsOpsToken();
  const definition = {
    name,
    type: 'task',
    rules: `TEST rules for ${name}: buy BTC/USDT once, then claim. The reward is TEST ${asset}.`,
    startsAt: new Date(Date.now() - 60_000).toISOString(),
    endsAt: new Date(Date.now() + 14 * DAY).toISOString(),
    participation: { exclusions: [], regionScope: 'platform' },
    budget: { asset, limit: budget },
    // TEST limits (CM-eligibility-rules-03), wide enough that only a step about limits meets them.
    limits: { perCustomer: { count: 100, periodSeconds: 86_400 }, totalRedemptions: null },
    reward: { asset, amount },
    tasks: {
      steps: [{ title: 'TEST buy BTC', event: 'trade.fill', market: SYMBOL, side: 'buy', count: 1 }],
      claimWindowSeconds: 3600,
      holdSeconds,
      lock,
      kycGate: 'basic',
    },
  };
  const made = data(await ctx.edge.mutate('campaigns', 'ops.campaigns.create', definition, a), 'ops.campaigns.create');
  data(await ctx.edge.mutate('campaigns', 'ops.campaigns.transition', { id: made.id, action: 'submit', revision: 1 }, a), 'submit');
  data(await ctx.edge.mutate('campaigns', 'ops.campaigns.transition', { id: made.id, action: 'approve', revision: 1 }, b), 'approve');
  const live = data(
    await ctx.edge.mutate('campaigns', 'ops.campaigns.transition', { id: made.id, action: 'activate', revision: 1 }, a),
    'activate',
  );
  expect(live.state).toBe('active');
  return live;
}

const person = (handle) => ({
  handle,
  email: `${handle}@local-test.invalid`,
  password: `TEST-${randomBytes(9).toString('base64url')}-9a`,
});

/** Asks for a verification level on /verification; the two TEST operators approve it (local-test-gates.mjs verify). */
async function verifyAs(page, who, level) {
  await signIn(page, who);
  await page.goto('/verification');
  await page.getByLabel('Level to request').selectOption({ label: level });
  await page.getByLabel('Country code').fill('DE');
  await page.getByRole('button', { name: 'Review request' }).click();
  await page.getByRole('button', { name: 'Submit this request' }).click();
  await expect(page.getByText('Your reviewed request')).toBeVisible();
  tool('local-test-gates.mjs', 'verify');
  await signOutBrowser(page.context());
}

const mine = (who) => call(who, 'GET', 'rewards.mine', {});
const progressOf = (who, campaignId) => call(who, 'GET', 'tasks.progress', { campaignId });

/**
 * One TEST market buy on the real book, through the customer's own API: it fills against the market maker. #3's posting
 * freeze leaves BTC/USDT with no ask until the maker's next turn on it, so the buy waits for an ask first.
 */
async function buy(who) {
  await bestPrices(SYMBOL, 1, REQUOTE_WAIT_MS);
  const res = await (
    await api(who)
  ).post('/api/v1/orders', {
    symbol: SYMBOL,
    type: 'market',
    side: 'buy',
    amount: TRADE,
    clientOrderId: `${J}-buy-${Date.now()}`,
  });
  expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBeLessThan(300);
}

/** Joins every campaign, buys once, and waits until the bus has carried the fill to each: steps count from events only. */
async function completeAll(who, ids) {
  for (const campaignId of ids) await call(who, 'POST', 'participation.join', { campaignId });
  await buy(who);
  for (const campaignId of ids) {
    await expect.poll(async () => (await progressOf(who, campaignId)).completed, { timeout: 45_000 }).toBe(1);
  }
}

const row = (hub, campaignId) => hub.locator(`[data-testid="reward-row"][data-campaign="${campaignId}"]`);
const total = (hub, status) => hub.locator(`[data-testid="rewards-total"][data-status="${status}"][data-asset="${ASSET}"]`);

// ── Builder fees to fund the pot: a TEST trader of this file sells through our venue door into a TEST bid ─────────────

venueForThisFile(test);
const traderKey = privateKeyToAccount(keccak256(toHex(`intafaced TEST venue journey trader ${J} ${RUN}`)));
const traderOwner = traderKey.address.toLowerCase();
const door = ownerDoor(traderKey);

/**
 * Builder fees the TEST venue credits us on this file's own sells: `who` approves our builder fee, sells SELL_SIZE BTC
 * into a TEST bid `sells` times, and the venue's own fills say what each earned us. Returns their sum, the amount the pot
 * may be funded with once svc-trade has posted them. At the stack's TEST 0.5 bps, three sells of 0.5 BTC earn about 4.5
 * TEST USDC: above the TEST float (2) and the TEST venue's withdrawal fee (1), so a sweep has something to move.
 */
const SELL_SIZE = 0.5;
let orders = 0;
async function earnBuilderFees(who, sells) {
  const since = new Date(Date.now() - 1000);
  const account = { venueId: (await testVenue('/venue')).body.venue.id, owner: traderOwner, subAccount: null };
  for (const [asset, amount] of [
    ['USDC', '10000'],
    ['BTC', String(SELL_SIZE * sells + 0.5)],
  ]) {
    const ref = `84532:${keccak256(toHex(`${J} ${RUN} ${traderOwner} ${asset}`))}:0`;
    const funded = await testVenue('/test/deposit', { account, asset, amount, depositRef: ref });
    expect(funded.status, JSON.stringify(funded.body)).toBe(200);
  }
  const status = (await (await api(who)).get('/api/v1/venue/status')).body;
  expect(status, JSON.stringify(status).slice(0, 300)).toMatchObject({ enabled: true, test: true });
  run.write({ builder: status.builder.address });
  const markets = await testVenue('/markets', { account: null });
  const cap = markets.body.value.find((m) => m.symbol === 'BTC-USDC').builderFeeCapBps.value;
  await door(who, { kind: 'approve_builder_fee', builder: status.builder.address, maxFeeBps: cap }, `approve-builder:${traderOwner}:${J}`);
  const buyer = `${J}-buyer-${RUN}`;
  await testDeposit(otherTraderKey(buyer).address, 'USDC', '200000', `seed:${buyer}:USDC`);
  const bid = await otherTraderRun(buyer, {
    kind: 'place_order',
    symbol: 'BTC-USDC',
    side: 'buy',
    type: 'limit',
    amount: String(SELL_SIZE * sells),
    price: '59990',
    timeInForce: 'GTC',
    reduceOnly: false,
    clientOrderKey: `order:${buyer}:bid:${Date.now()}`,
    builderFee: null,
  });
  expect(bid, JSON.stringify(bid).slice(0, 300)).toMatchObject({ definite: true, accepted: true });
  for (let i = 0; i < sells; i += 1) {
    await door(who, {
      kind: 'place_order',
      symbol: 'BTC-USDC',
      side: 'sell',
      type: 'limit',
      amount: String(SELL_SIZE),
      price: '59990',
      timeInForce: 'GTC',
      reduceOnly: false,
      clientOrderKey: `order:${J}:${RUN}:${(orders += 1)}`,
      builderFee: null,
    });
  }
  let fees = [];
  await expect
    .poll(
      async () => {
        const body = await venueRecord(traderOwner, '/fills', { since: since.toISOString() });
        fees = body.value.filter((f) => f.feeAsset === ASSET && !/^0(\.0+)?$/.test(f.builderFee)).map((f) => f.builderFee);
        return fees.length;
      },
      { timeout: 30_000 },
    )
    .toBeGreaterThanOrEqual(sells);
  return sumDecimal(fees);
}

const TRANSFER_FN = 'function transfer(address to, uint256 value) returns (bool)';

/**
 * Pays INTAFACED's TEST rewards wallet from our own TEST builder fees, as the launch money model moves them: this file's
 * TEST trader sends 10 TEST USD to the TEST venue's deposit address on the chain (so the venue holds tokens to pay a
 * withdrawal from), then the TEST venue records a claim of our unclaimed builder fees (its TEST claim control). svc-trade
 * books the claim collected and sweeps what our builder account holds above the TEST float to the rewards wallet; nothing
 * here moves our money itself.
 */
async function claimOurBuilderFees() {
  expect(testChain().chain, 'this journey needs the stack TEST chain').toBe('running');
  const { builder } = state('builder');
  fundOnTestChain(traderOwner, 'venue');
  const { createWalletClient, encodeFunctionData, http, parseAbiItem } = await import('viem');
  const chain = {
    id: CHAIN_ID,
    name: 'TEST chain',
    nativeCurrency: { name: 'TEST ETH', symbol: 'ETH', decimals: 18 },
    rpcUrls: { default: { http: [GATE_URL] } },
  };
  const before = await chainUsd(TEST_VENUE_DEPOSIT_ADDRESS);
  const wallet = createWalletClient({ account: traderKey, chain, transport: http(GATE_URL) });
  await wallet.sendTransaction({
    to: TOKEN_USD.address,
    data: encodeFunctionData({
      abi: [parseAbiItem(TRANSFER_FN)],
      functionName: 'transfer',
      args: [TEST_VENUE_DEPOSIT_ADDRESS, 10_000_000n],
    }),
  });
  await mineBlocks(4);
  expect(await chainUsd(TEST_VENUE_DEPOSIT_ADDRESS)).toBe(before + 10_000_000n);
  const claimed = await testVenue('/test/builder-claim', { builder });
  expect(claimed.status, JSON.stringify(claimed.body)).toBe(200);
}

/** Connects the person's own TEST wallet to their account (svc-protocol's record, as J-wallet-09 #2 does it). */
async function connectOwnWallet(page, who, privateKey) {
  await installTestWallet(page, { chainId: CHAIN_ID, privateKey });
  await signIn(page, who);
  await page.goto('/wallet');
  await page.getByRole('button', { name: 'Venue account', exact: true }).click();
  await page.getByRole('button', { name: `Connect ${TEST_WALLET.name}` }).click();
  await page.getByRole('button', { name: 'Connect to my account' }).click();
  await page.locator('[data-sheet="sign"]').getByRole('button', { name: 'Continue in wallet' }).click();
  await expect(page.getByRole('heading', { name: 'Connected' })).toBeVisible();
}

const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
/** The TEST chain's own receipt of `txHash`: the token transfers it made, as { to, value } (read from the chain, not from us). */
async function chainTransfers(txHash) {
  const res = await fetch(GATE_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getTransactionReceipt', params: [txHash] }),
  });
  const receipt = (await res.json()).result;
  expect(receipt, `the TEST chain has a receipt for ${txHash}`).toBeTruthy();
  expect(receipt.status).toBe('0x1');
  return receipt.logs.filter((l) => l.topics[0] === TRANSFER).map((l) => ({ to: `0x${l.topics[2].slice(26)}`, value: BigInt(l.data) }));
}

/** The person's ledger balance of one asset (free and held), as the account API reads it: an owed reward is never in it. */
async function ledgerBalance(who, asset) {
  const b = (await (await api(who)).balances())[asset];
  return { free: b?.free ?? '0', used: b?.used ?? '0' };
}

/** Founder A asks to sweep earned trade fees into the USDT reward pot (the custodial layer's bonus); B approves. */
const BONUS_COVER = '0.1';
async function fundTradePot(reference, amount) {
  const { ctx, pair } = await operators();
  const a = await pair.a.campaignsOpsToken();
  const b = await pair.b.campaignsOpsToken();
  data(
    await ctx.edge.mutate('campaigns', 'ops.pot.request', { reference, sourceModule: 'trade', asset: 'USDT', amount }, a),
    'ops.pot.request',
  );
  const funded = data(await ctx.edge.mutate('campaigns', 'ops.pot.approve', { reference }, b), 'ops.pot.approve');
  expect(funded.state, JSON.stringify(funded)).toBe('posted');
}

/** A person's own USDT deposit address on TEST Ethereum, asked of the bank through their own API (as J-wallet-07 does). */
async function depositAddress(client) {
  const res = await client.post('/api/bank/trpc/deposits.address', { assetId: 'USDT', networkId: 'ethereum' });
  const address = res.body?.result?.data?.address;
  expect(address, `deposits.address: ${res.status} ${JSON.stringify(res.body).slice(0, 300)}`).toBeTruthy();
  return address;
}

/**
 * The short `trade:withdraw` token a "Confirm it's you" buys, answered with a TEST passkey saved on the person's account
 * through identity's own doors (p2p.mjs testPasskey; a passkey leaves password sign-in as it was, so later steps' api()
 * sessions keep working).
 */
async function withdrawStepUp(who) {
  const session = await api(who);
  const passkey = await testPasskey(session);
  const options = await session.post('/api/identity/trpc/auth.stepUpOptions', {});
  const challenge = options.body?.result?.data?.challenge;
  expect(challenge, JSON.stringify(options.body).slice(0, 300)).toBeTruthy();
  const stepped = await session.post('/api/identity/trpc/auth.stepUp', { webauthn: await passkey.assertion(challenge) });
  const data = stepped.body?.result?.data;
  expect(data?.scopes, JSON.stringify(stepped.body).slice(0, 300)).toContain('trade:withdraw');
  return data.accessToken;
}

/** svc-pay's `withdrawal.create`, sent with the step-up token as its own bearer, as the withdraw form sends it. */
async function withdrawWith(token, input) {
  const res = await fetch(`${EDGE}/api/pay/trpc/withdrawal.create`, {
    method: 'POST',
    headers: { origin: ORIGIN, authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

/** Adds two decimal strings exactly (no float). */
const addDecimal = (a, b) => sumDecimal([a, b]);

// ── The platform posting freeze, as the founders' freeze desk does it (A asks, B approves, A runs) ─────────────────────

const founders = { a: null, b: null };
const founderPages = founderPagesOf(founders);

const freezeStep = (page, body) =>
  page.evaluate(async (payload) => {
    const session = await (await fetch('/api/session', { cache: 'no-store' })).json();
    const res = await fetch('/api/ledger-freeze', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-intafaced-csrf': session.csrf },
      body: JSON.stringify(payload),
    });
    return { status: res.status, body: await res.json() };
  }, body);

const decode = (text) => JSON.parse(Buffer.from(text.slice('ifa1.'.length), 'base64url').toString('utf8'));
const readFreeze = (page) => page.evaluate(async () => (await fetch('/api/ledger-freeze', { cache: 'no-store' })).json());

async function setPostingFreeze(browser, frozen) {
  const { a, b } = await founderPages(browser);
  const record = await readFreeze(a);
  expect(record.ok, JSON.stringify(record)).toBe(true);
  if (record.state.frozen === frozen) return;
  const version = record.state.version;
  const request = frozen
    ? { kind: 'ledger.freeze', reason: `LOCAL TEST ${J} #3 hold release ${tag}`, version }
    : { kind: 'ledger.unfreeze', version };
  const confirm = frozen ? 'FREEZE LEDGER' : 'UNFREEZE LEDGER';
  const proposed = await freezeStep(a, { step: 'propose', request, confirm });
  expect(proposed.body.ok, JSON.stringify(proposed.body)).toBe(true);
  const packet = decode(proposed.body.packet);
  const approved = await freezeStep(b, { step: 'approve', request, confirm, approvalId: packet.approvalId });
  expect(approved.body.ok, JSON.stringify(approved.body)).toBe(true);
  const ran = await freezeStep(a, { step: 'execute', request, confirm, approvalId: packet.approvalId, operationId: packet.operationId });
  expect(ran.body.ok, JSON.stringify(ran.body)).toBe(true);
  expect((await readFreeze(a)).state.frozen).toBe(frozen);
}

// ── Steps ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

test(`${J} #1 opens /uc/promotion with no activity: an honest empty state, no invented rows or totals`, async ({ page, stepPicture }) => {
  test.setTimeout(180_000);
  run.reset({});
  const me = person(`jc03me${tag}`.slice(0, 20));
  await signUpInBrowser(page, me);
  await signOutBrowser(page.context());
  // Full is what the withdraw form #5 opens needs; trading and the claims need less.
  await verifyAs(page, me, 'Full');
  expect(fund(me.email, 'USDT', '500').tx).toBeTruthy();
  // Starts: a wallet connected. The person's own TEST wallet (a key kept in this run's state, holding nothing real).
  const walletKey = keccak256(toHex(`intafaced TEST rewards wallet ${J} ${RUN} ${tag}`));
  await connectOwnWallet(page, me, walletKey);
  await signOutBrowser(page.context());
  run.write({ me, wallet: privateKeyToAccount(walletKey).address.toLowerCase() });

  expect(await mine(me)).toEqual({ rewards: [], totals: [], more: false });
  await signIn(page, me);
  const hub = await openHub(page);
  await expect(hub).toHaveAttribute('data-state', 'ready');
  await expect(hub.getByTestId('rewards-empty')).toContainText('No rewards so far');
  await expect(hub.getByTestId('rewards-totals')).toHaveCount(0);
  await expect(hub.getByTestId('reward-row')).toHaveCount(0);
  await expect(hub.getByRole('link', { name: 'Find a campaign' })).toHaveAttribute('href', '/campaigns');
  await stepPicture(page);
});

test(`${J} #2 opens it with rewards in each state: owed, on hold and still open, each with its reason, never spendable; paid rows carry the chain transaction`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(420_000);
  const { me } = state('me');
  // The pot's USDC comes from builder fees this file earns on the TEST venue: enough for #2 to #5's rewards.
  const fees = await earnBuilderFees(me, 3);
  await fundPotFromFees(`TEST-${J}-2-${tag}`, fees);
  run.write({ fees });

  const before = await ledgerBalance(me, ASSET);
  const owed = await liveCampaign(`TEST owed at once ${tag}`, { holdSeconds: 0 });
  const held = await liveCampaign(`TEST held for review ${tag}`, { holdSeconds: 3600 });
  // Past the TEST ceiling: INTAFACED may not owe it, so it is still open and tried again on each pass.
  const open = await liveCampaign(`TEST over the ceiling ${tag}`, { holdSeconds: 0, amount: OVER_CEILING, budget: '200' });
  await completeAll(me, [owed.id, held.id, open.id]);
  for (const c of [owed, held, open]) await call(me, 'POST', 'tasks.claim', { campaignId: c.id });
  await expect.poll(async () => (await progressOf(me, owed.id)).reward.state, { timeout: 60_000 }).toBe('owed');
  await expect.poll(async () => (await progressOf(me, held.id)).reward.state, { timeout: 60_000 }).toBe('owed');
  // Due now, and INTAFACED's TEST rewards wallet holds nothing yet: the payer sends nothing and says why.
  await expect.poll(async () => (await progressOf(me, owed.id)).reward.reason, { timeout: 30_000 }).toBe('campaigns.reward_wallet_short');
  expect((await progressOf(me, open.id)).reward).toMatchObject({ state: 'pending_retry', reason: 'ledger.reward_ceiling_exceeded' });
  run.write({ owedId: owed.id, heldId: held.id, openId: open.id });

  await signIn(page, me);
  const hub = await openHub(page);
  // Owed: INTAFACED owes it, and it is not in the wallet or any balance.
  const due = row(hub, owed.id);
  await expect(due).toHaveAttribute('data-status', 'owed');
  await expect(due.getByTestId('reward-status')).toHaveText('Owed');
  await expect(due.getByTestId('reward-amount')).toHaveText(`${REWARD} ${ASSET}`);
  await expect(due.getByTestId('reward-why')).toHaveAttribute('data-reason', 'campaigns.reward_wallet_short');
  await expect(due.getByTestId('reward-why')).toContainText('Owed to you by INTAFACED.');
  await expect(due.getByTestId('reward-why')).toContainText(
    'INTAFACED’s rewards wallet cannot cover it at the moment, so nothing was sent',
  );
  await expect(due.getByTestId('reward-tx')).toHaveCount(0);

  // On hold: owed, with the time left on its hold.
  const waiting = row(hub, held.id);
  await expect(waiting).toHaveAttribute('data-status', 'on_hold');
  await expect(waiting.getByTestId('reward-status')).toHaveText('On hold');
  await expect(waiting.getByTestId('reward-why')).toContainText('Owed to you by INTAFACED. The campaign’s review hold ends in');
  await expect(waiting.getByTestId('reward-why')).toContainText(
    /ends in (59 minutes|1 hour), on .*; it is paid to your connected wallet after that/,
  );
  await expect(waiting.getByTestId('reward-tx')).toHaveCount(0);

  // Still open: retried under the same reference, with the real reason.
  const still = row(hub, open.id);
  await expect(still).toHaveAttribute('data-status', 'still_open');
  await expect(still.getByTestId('reward-status')).toHaveText('Still open');
  await expect(still.getByTestId('reward-why')).toHaveAttribute('data-reason', 'ledger.reward_ceiling_exceeded');
  await expect(still.getByTestId('reward-why')).toContainText('Waiting: INTAFACED’s limit on rewards it may owe');

  // The history: one table holds every reward, each once.
  const history = hub.getByRole('region', { name: 'Rewards and history' });
  await expect(history).toBeVisible();
  await expect(history.getByTestId('reward-row')).toHaveCount(3);
  for (const c of [owed, held, open]) await expect(row(history, c.id)).toHaveCount(1);

  // Totals are summed from the rows, and an owed total is named as owed, never as a balance or spendable.
  await expect(total(hub, 'owed').getByTestId('rewards-total-amount')).toHaveText(`${REWARD} ${ASSET}`);
  await expect(total(hub, 'owed')).toContainText('Owed by INTAFACED, not in your wallet');
  await expect(total(hub, 'on_hold').getByTestId('rewards-total-amount')).toHaveText(`${REWARD} ${ASSET}`);
  await expect(total(hub, 'still_open').getByTestId('rewards-total-amount')).toHaveText(`${OVER_CEILING} ${ASSET}`);
  await expect(hub.getByTestId('rewards-total')).toHaveCount(3);
  await expect(hub.getByTestId('rewards-totals')).not.toContainText(/balance|available|spendable/i);
  // Never added into a balance: the person's ledger balance of the reward asset is what it was before any claim.
  expect(await ledgerBalance(me, ASSET)).toEqual(before);

  // Paid: once our builder fees are claimed and moved to our TEST rewards wallet, a reward with no hold is paid to the
  // connected wallet, and its row carries that payment's chain transaction, the same one its record names.
  await claimOurBuilderFees();
  await expect.poll(async () => (await progressOf(me, owed.id)).reward.state, { timeout: 120_000 }).toBe('paid');
  const payout = (await progressOf(me, owed.id)).reward.payout;
  expect(payout?.chainTx, JSON.stringify(payout)).toMatch(/^0x[0-9a-f]{64}$/);
  const all = await openHub(page);
  const paid = row(all, owed.id);
  await expect(paid).toHaveAttribute('data-status', 'paid');
  await expect(paid.getByTestId('reward-chain-tx')).toHaveAttribute('data-tx', payout.chainTx);
  await expect(paid.getByTestId('reward-chain-tx')).toHaveAttribute('href', new RegExp(`/tx/${payout.chainTx}$`));
  // The earned total counts it, and it went to the connected wallet on the chain, never into a balance of ours.
  await expect(total(all, 'paid').getByTestId('rewards-total-amount')).toHaveText(`${REWARD} ${ASSET}`);
  // The picture: every state at once, the paid row with its chain transaction, the held row with its time left and the
  // still-open row with its reason.
  await expect(row(all, held.id)).toHaveAttribute('data-status', 'on_hold');
  await expect(row(all, open.id)).toHaveAttribute('data-status', 'still_open');
  await stepPicture(page);
  const { wallet } = state('wallet');
  expect(payout.toWallet).toBe(wallet);
  expect((await chainTransfers(payout.chainTx)).filter((t) => t.to === wallet)).toHaveLength(1);
  expect(await ledgerBalance(me, ASSET)).toEqual(before);
});

/** Paid exactly once: owed once, paid once, one row, and the row's chain transaction is the record's. */
async function paidOnce(me, campaignId) {
  const reward = (await progressOf(me, campaignId)).reward;
  expect(reward.attempts.filter((a) => a.outcome === 'owed')).toHaveLength(1);
  expect(reward.attempts.filter((a) => a.outcome === 'paid')).toHaveLength(1);
  const rows = (await mine(me)).rewards.filter((r) => r.campaignId === campaignId);
  expect(rows).toHaveLength(1);
  expect(rows[0].payout?.chainTx).toBe(reward.payout?.chainTx);
  expect(reward.payout?.chainTx).toMatch(/^0x[0-9a-f]{64}$/);
  // To the connected wallet, once, as the TEST chain itself records it.
  const { wallet } = state('wallet');
  expect(reward.payout.toWallet).toBe(wallet);
  expect((await chainTransfers(reward.payout.chainTx)).filter((t) => t.to === wallet)).toHaveLength(1);
  return reward;
}

test(`${J} #3 watches a held reward when its release time passes: paid once to the connected wallet; under a posting freeze it stays owed and is paid once after it lifts`, async ({
  page,
  browser,
  stepPicture,
}) => {
  test.setTimeout(300_000);
  const { me } = state('me', 'fees', 'wallet');
  const hold = await liveCampaign(`TEST short hold ${tag}`, { holdSeconds: 45 });
  await completeAll(me, [hold.id]);
  const claimed = await call(me, 'POST', 'tasks.claim', { campaignId: hold.id });
  await expect.poll(async () => (await progressOf(me, hold.id)).reward.state, { timeout: 60_000 }).toBe('owed');
  // The hold ends: the TEST reward is made a hold's length earlier (the TEST age door), not waited out.
  await agePast('campaigns', 'reward', claimed.reward.rewardKey, claimed.reward.holdUntil);
  // Paid once to the connected wallet, with its chain transaction.
  await expect.poll(async () => (await progressOf(me, hold.id)).reward.state, { timeout: 30_000 }).toBe('paid');
  await page.waitForTimeout(12_000);
  await paidOnce(me, hold.id);

  // With the platform posting freeze on when a hold ends, the reward stays owed, and is paid once after it lifts.
  const frozenHold = await liveCampaign(`TEST hold under freeze ${tag}`, { holdSeconds: 75 });
  await completeAll(me, [frozenHold.id]);
  const second = await call(me, 'POST', 'tasks.claim', { campaignId: frozenHold.id });
  // Owed at its claim, as the first is: the freeze is about its payment when the hold ends, not the debt.
  await expect.poll(async () => (await progressOf(me, frozenHold.id)).reward.state, { timeout: 60_000 }).toBe('owed');
  try {
    await setPostingFreeze(browser, true);
    const frozenUntil = new Date(second.reward.holdUntil).getTime();
    expect(Date.now(), 'the freeze must be on before the hold ends').toBeLessThan(frozenUntil);
    await agePast('campaigns', 'reward', second.reward.rewardKey, second.reward.holdUntil);
    // The hold ended with posting frozen: the payment is refused by the freeze before anything is sent, so it stays owed
    // and nothing is paid, with the freeze's own reason, once a pay pass after the hold has run.
    await expect.poll(async () => (await progressOf(me, frozenHold.id)).reward.reason, { timeout: 60_000 }).toBe('ledger.frozen');
    const heldBack = (await progressOf(me, frozenHold.id)).reward;
    expect(heldBack).toMatchObject({ state: 'owed', reason: 'ledger.frozen', payout: null });
    const refused = heldBack.attempts.filter((a) => a.outcome === 'refused');
    expect(refused.length).toBeGreaterThanOrEqual(1);
    expect(refused.every((a) => a.reason === 'ledger.frozen')).toBe(true);
    await signIn(page, me);
    const hub = await openHub(page);
    await expect(row(hub, frozenHold.id)).toHaveAttribute('data-status', 'owed');
    await expect(row(hub, frozenHold.id).getByTestId('reward-why')).toHaveAttribute('data-reason', 'ledger.frozen');
    await setPostingFreeze(browser, false);
    await expect.poll(async () => (await progressOf(me, frozenHold.id)).reward.state, { timeout: 60_000 }).toBe('paid');
  } finally {
    await setPostingFreeze(browser, false);
  }
  // Paid once after the freeze: later reconciler passes add nothing, to either reward.
  await page.waitForTimeout(12_000);
  const after = await paidOnce(me, frozenHold.id);
  expect(after.attempts.filter((a) => a.outcome === 'refused').every((a) => a.reason === 'ledger.frozen')).toBe(true);
  const first = await paidOnce(me, hold.id);
  // What the person sees: both rewards paid, each once, each row carrying its own chain transaction.
  const hub = await openHub(page);
  for (const [id, reward] of [
    [hold.id, first],
    [frozenHold.id, after],
  ]) {
    await expect(row(hub, id)).toHaveCount(1);
    await expect(row(hub, id)).toHaveAttribute('data-status', 'paid');
    await expect(row(hub, id).getByTestId('reward-chain-tx')).toHaveAttribute('data-tx', reward.payout.chainTx);
  }
  await stepPicture(page);
});

const LOCK_STEP = { title: 'TEST sell BTC', event: 'trade.fill', market: SYMBOL, side: 'sell', count: 1 };

test(`${J} #4 fails the condition on a locked reward: it shows forfeited once and is not reissued; nothing was ever paid`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(300_000);
  const { me } = state('me', 'fees');
  const locked = await liveCampaign(`TEST locked reward ${tag}`, {
    holdSeconds: 0,
    lock: { kind: 'locked', seconds: 60, step: LOCK_STEP },
  });
  await completeAll(me, [locked.id]);
  const claimed = await call(me, 'POST', 'tasks.claim', { campaignId: locked.id });
  await expect.poll(async () => (await progressOf(me, locked.id)).reward.state, { timeout: 60_000 }).toBe('locked');
  const reward = (await progressOf(me, locked.id)).reward;
  expect(reward).toMatchObject({ form: 'locked', ledgerTxId: null, owed: null });
  expect(reward.lock.condition).toEqual({ title: LOCK_STEP.title, done: 0, target: 1 });

  await signIn(page, me);
  let hub = await openHub(page);
  await expect(row(hub, locked.id)).toHaveAttribute('data-status', 'locked');
  await expect(row(hub, locked.id).getByTestId('reward-status')).toHaveText('Locked');
  await expect(row(hub, locked.id).getByTestId('reward-why')).toContainText(`Locked until you complete “${LOCK_STEP.title}” (0 of 1)`);

  // The customer never sells: the lock ends without its step, and it is forfeited once.
  // A locked reward forfeits a grace minute after its lock ends (late fills may still count, svc-campaigns
  // LOCK_FILL_GRACE_SECONDS), then on the next pass: the TEST reward is made that much earlier (the TEST age door).
  await agePast('campaigns', 'reward', reward.rewardKey, new Date(Date.parse(reward.lock.until) + 60_000).toISOString());
  await expect.poll(async () => (await progressOf(me, locked.id)).reward.state, { timeout: 150_000 }).toBe('forfeited');
  hub = await openHub(page);
  await expect(row(hub, locked.id)).toHaveAttribute('data-status', 'closed');
  await expect(row(hub, locked.id).getByTestId('reward-why')).toHaveAttribute('data-reason', 'campaigns.lock_condition_failed');
  await expect(row(hub, locked.id).getByTestId('reward-why')).toContainText(`Forfeited: “${LOCK_STEP.title}” was not completed by`);
  await expect(row(hub, locked.id).getByTestId('reward-why')).toContainText('It is not given again.');
  await stepPicture(page);

  // Not reissued: claiming again returns the same forfeited reward, and later reconciler passes add nothing.
  const again = await call(me, 'POST', 'tasks.claim', { campaignId: locked.id });
  expect(again.created).toBe(false);
  expect(again.reward).toMatchObject({ rewardKey: claimed.reward.rewardKey, state: 'forfeited' });
  await page.waitForTimeout(12_000);
  const after = (await progressOf(me, locked.id)).reward;
  expect(after.attempts.filter((a) => a.outcome === 'forfeited')).toHaveLength(1);
  expect(after.attempts.filter((a) => a.outcome === 'locked')).toHaveLength(1);
  // Nothing was ever paid: never owed, never unlocked or paid out.
  expect(after.owed).toBeNull();
  expect(after.attempts.filter((a) => ['owed', 'posted', 'unlocked', 'paid'].includes(a.outcome))).toEqual([]);
  expect((await mine(me)).rewards.filter((r) => r.campaignId === locked.id)).toHaveLength(1);
});

test(`${J} #5 tries to spend or withdraw a reward that is still owed: the screen explains it is owed by INTAFACED and not yet in the wallet; nothing is sent`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(360_000);
  const { me, wallet } = state('me', 'fees', 'wallet');
  // Its own owed reward, with a day's hold so it is never paid during the run (#2 and #3 wait for theirs to be paid).
  const still = await liveCampaign(`TEST owed, held a day ${tag}`, { holdSeconds: 86_400 });
  await completeAll(me, [still.id]);
  await call(me, 'POST', 'tasks.claim', { campaignId: still.id });
  await expect.poll(async () => (await progressOf(me, still.id)).reward.state, { timeout: 60_000 }).toBe('owed');
  const owedId = still.id;
  const before = (await progressOf(me, owedId)).reward;
  expect(before.state).toBe('owed');
  // What the outside records hold for the connected wallet before the click: the TEST venue's own record of its account,
  // and the TEST chain's own record of the wallet's TEST USD. Nothing sent means neither moves.
  const venueBefore = await venueBalance(wallet, ASSET);
  const chainBefore = await chainUsd(wallet);
  await signIn(page, me);
  const hub = await openHub(page);
  const due = row(hub, owedId);
  // Every request the page sends from the click on: nothing may go out.
  const sent = [];
  page.on('request', (req) => {
    if (req.method() !== 'GET') sent.push(`${req.method()} ${req.url()}`);
  });
  await due.getByRole('button', { name: 'Spend or withdraw' }).click();
  const note = due.getByTestId('reward-spend-note');
  await expect(note).toHaveAttribute('role', 'status');
  await expect(note).toContainText(
    'This reward is owed to you by INTAFACED and is not in your wallet, so there is nothing to spend or withdraw.',
  );
  await expect(note).toContainText('Nothing was sent.');
  // The picture is this explanation; the Later part below goes on to the bonus and the withdraw form.
  await stepPicture(page);
  await page.waitForTimeout(2_000);
  expect(sent).toEqual([]);
  const after = (await progressOf(me, owedId)).reward;
  expect(after).toMatchObject({ state: 'owed', ledgerTxId: null });
  expect(after.attempts).toEqual(before.attempts);
  // Not yet in the wallet, and nothing sent to it: the venue's and the chain's own records are what they were.
  expect(await venueBalance(wallet, ASSET)).toEqual(venueBefore);
  expect(await chainUsd(wallet)).toBe(chainBefore);

  // Later (OWNER 226): the withdraw path refuses a bonus and the screen explains the restriction. A bonus is the
  // custodial layer's (TEST USDT from the trade-fee pot), so this part runs only while custody is on.
  const bonus = await liveCampaign(`TEST bonus ${tag}`, {
    holdSeconds: 0,
    asset: 'USDT',
    lock: { kind: 'bonus', expirySeconds: 120, appliesTo: ['derivatives'] },
  });
  await completeAll(me, [bonus.id]);
  const usdtBefore = await ledgerBalance(me, 'USDT');
  await fundTradePot(`TEST-${J}-5-${tag}`, BONUS_COVER);
  await call(me, 'POST', 'tasks.claim', { campaignId: bonus.id });
  await expect.poll(async () => (await progressOf(me, bonus.id)).reward.state, { timeout: 60_000 }).toBe('locked');
  const reward = (await progressOf(me, bonus.id)).reward;
  expect(reward).toMatchObject({ form: 'bonus' });
  expect(reward.lock).toMatchObject({ condition: null, appliesTo: ['derivatives'] });
  // The ledger itself keeps the bonus out of what can be withdrawn: the person's USDT is what it was before the claim.
  expect(await ledgerBalance(me, 'USDT')).toEqual(usdtBefore);

  // The withdraw path itself refuses the bonus, whatever a screen lets through: the person, confirmed with their passkey,
  // asks svc-pay to send their available USDT plus the bonus to another account on the platform (it settles inside, so
  // the ledger is the one that answers). The ledger refuses it as more than is available, and nothing moves on either side.
  await signOutBrowser(page.context());
  const friend = await signUp(page, 'jc03f');
  await verify(page, friend);
  const friendAddress = await depositAddress(await api(friend));
  const friendBefore = await ledgerBalance(friend, 'USDT');
  const mineBefore = await ledgerBalance(me, 'USDT');
  const token = await withdrawStepUp(me);
  const over = addDecimal(mineBefore.free, REWARD);
  const asked = await withdrawWith(token, {
    assetId: 'USDT',
    amount: over,
    railId: 'internal',
    destination: { kind: 'crypto', ref: friendAddress },
    clientRef: `${J}-5-bonus-${tag}`,
  });
  const cause = asked.body?.error?.data?.cause;
  expect(asked.status, JSON.stringify(asked.body).slice(0, 400)).not.toBe(200);
  expect(cause?.code, JSON.stringify(asked.body).slice(0, 400)).toBe('pay.internal_settlement_refused');
  // The person's own record of that withdrawal, as svc-pay keeps it: failed, with the ledger's reason, and nothing sent.
  const history = await (await api(me)).get(`/api/pay/trpc/withdrawal.history?input=${encodeURIComponent(JSON.stringify({ limit: 20 }))}`);
  expect(history.status, JSON.stringify(history.body).slice(0, 300)).toBe(200);
  const record = history.body.result.data.items.filter((w) => w.clientRef === `${J}-5-bonus-${tag}`);
  expect(record, JSON.stringify(history.body).slice(0, 600)).toHaveLength(1);
  expect(record[0], 'the ledger refused it as more than is available').toMatchObject({
    assetId: 'USDT',
    status: 'failed',
    railRef: null,
  });
  // svc-bank's answer, from the book's own refusal: more than the person has available.
  expect(record[0].failure?.code, JSON.stringify(record[0])).toMatch(/\.insufficient_funds$/);
  expect(toUnits(record[0].amount)).toBe(toUnits(over));
  // Nothing was sent: the person's USDT and the friend's are what they were, and the bonus is still locked, still theirs.
  expect(await ledgerBalance(me, 'USDT')).toEqual(mineBefore);
  expect(await ledgerBalance(friend, 'USDT')).toEqual(friendBefore);
  expect((await progressOf(me, bonus.id)).reward.state).toBe('locked');
  expect((await mine(me)).totals.filter((t) => t.status === 'locked' && t.asset === 'USDT').map((t) => t.amount)).toEqual([REWARD]);
  await signIn(page, me);
  const bonusHub = await openHub(page);
  await expect(row(bonusHub, bonus.id)).toHaveAttribute('data-status', 'locked');
  await expect(row(bonusHub, bonus.id).getByTestId('reward-why')).toContainText(
    'A bonus for derivatives. It is not in your balance and cannot be withdrawn.',
  );
  const locked = bonusHub.locator('[data-testid="rewards-total"][data-status="locked"][data-asset="USDT"]');
  await expect(locked.getByTestId('rewards-total-amount')).toHaveText(`${REWARD} USDT`);

  // The withdraw form names the bonus as not withdrawable and refuses an amount that would need it.
  await page.goto('/uc/withdraw');
  const form = page.getByTestId('withdraw-form');
  await expect(form).toBeVisible({ timeout: 30_000 });
  await form.getByRole('combobox', { name: /^Asset/ }).selectOption('USDT');
  const note2 = form.getByTestId('withdraw-locked-rewards');
  await expect(note2).toHaveAttribute('data-state', 'ready', { timeout: 30_000 });
  await expect(note2).toHaveAttribute('data-amount', REWARD);
  await expect(note2).toContainText(
    `${REWARD} USDT of campaign rewards is locked or a bonus: it is not in your available balance and cannot be withdrawn.`,
  );
  await expect(note2.getByRole('link', { name: 'See why in My rewards' })).toHaveAttribute('href', '/uc/promotion');
  await form.getByRole('button', { name: 'Use all available' }).click();
  const available = await form.locator('input[aria-describedby="withdraw-amount-help"]').inputValue();
  await form.locator('input[aria-describedby="withdraw-amount-help"]').fill(addDecimal(available, REWARD));
  await expect(form.locator('#withdraw-amount-help')).toHaveText('That is more than you have available.');
  await expect(page.getByTestId('withdraw-review').getByText(addDecimal(available, REWARD))).toHaveCount(0);
  run.write({ bonusId: bonus.id });
});

test(`${J} #6 waits for a bonus to expire: a forfeit shows once and the restricted balance is zero`, async ({ page }) => {
  test.setTimeout(300_000);
  const { me, bonusId, wallet } = state('me', 'bonusId', 'wallet');
  const reward = (await progressOf(me, bonusId)).reward;
  // A bonus is INTAFACED's restricted balance, never the customer's outside money: its forfeit moves nothing on the TEST
  // venue's own record of the connected wallet's account.
  const venueBefore = await venueBalance(wallet, 'USDT');
  // The bonus expires: the TEST reward is made its expiry's length earlier (the TEST age door), not waited out.
  await agePast('campaigns', 'reward', reward.rewardKey, reward.lock.until);
  await expect.poll(async () => (await progressOf(me, bonusId)).reward.state, { timeout: 60_000 }).toBe('forfeited');
  await signIn(page, me);
  const hub = await openHub(page);
  await expect(row(hub, bonusId)).toHaveAttribute('data-status', 'closed');
  await expect(row(hub, bonusId).getByTestId('reward-why')).toHaveAttribute('data-reason', 'campaigns.bonus_expired');
  await expect(row(hub, bonusId).getByTestId('reward-why')).toContainText('Forfeited: the bonus expired on');
  // The restricted balance is zero: no locked total remains, here or on the withdraw form.
  await expect(hub.locator('[data-testid="rewards-total"][data-status="locked"]')).toHaveCount(0);
  expect((await mine(me)).totals.filter((t) => t.status === 'locked')).toEqual([]);
  await page.goto('/uc/withdraw');
  await page
    .getByTestId('withdraw-form')
    .getByRole('combobox', { name: /^Asset/ })
    .selectOption('USDT');
  await page.waitForTimeout(3_000);
  await expect(page.getByTestId('withdraw-locked-rewards')).toHaveCount(0);
  // Once: one forfeit in the log, and later reconciler passes add nothing.
  await page.waitForTimeout(12_000);
  const after = (await progressOf(me, bonusId)).reward;
  expect(after.attempts.filter((a) => a.outcome === 'forfeited')).toHaveLength(1);
  expect(after.ledgerTxId).toBeTruthy();
  expect(await venueBalance(wallet, 'USDT')).toEqual(venueBefore);
});

test(`${J} #7 opens the hub while the campaigns service is down: the error state, no stale number shown as current`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(240_000);
  const { me, heldId } = state('me', 'heldId');
  await signIn(page, me);
  let hub = await openHub(page);
  await expect(row(hub, heldId)).toBeVisible();
  try {
    tool('local-test-stack.mjs', 'stop', 'campaigns');
    hub = await openHub(page);
    await expect(hub).toHaveAttribute('data-state', 'failed');
    await expect(hub.getByTestId('rewards-failed')).toBeVisible();
    await expect(hub.getByTestId('rewards-totals')).toHaveCount(0);
    await expect(hub.getByTestId('reward-row')).toHaveCount(0);
    await expect(hub.getByTestId('rewards-empty')).toHaveCount(0);
    // The picture is the error state, before the service comes back.
    await stepPicture(page);
  } finally {
    tool('local-test-stack.mjs', 'start', '--only', 'campaigns');
  }
  // Recovery: once it answers again, the hub reads the stored rewards afresh.
  await expect
    .poll(
      async () => {
        hub = await openHub(page);
        return hub.getAttribute('data-state');
      },
      { timeout: 90_000, intervals: [3_000] },
    )
    .toBe('ready');
  await expect(row(hub, heldId)).toHaveAttribute('data-status', 'on_hold');
});
