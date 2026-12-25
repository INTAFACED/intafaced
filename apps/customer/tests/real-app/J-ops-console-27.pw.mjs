// World: book, restart, gates, stack
import { randomBytes } from 'node:crypto';
import { createPublicClient, createWalletClient, encodeFunctionData, http, parseAbiItem } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { test, expect } from './journey.mjs';
import { STACK_PORTS, fromUnits, journeyState, restartService, toUnits } from './stack.mjs';
import { signUp, verify } from './desk.mjs';
import { ADMIN } from './admin.mjs';
import { mineBlocks } from './chain-node.mjs';
import { bankOn, personApi, walletPerson } from './own-wallet-person.mjs';
import { CHAIN_ID, TOKEN_USD, fundOnTestChain, testChain } from './dex.mjs';
import { confirmStepUp, restorePasskey, testPasskey } from './p2p.mjs';
import { testWalletKey } from './test-wallet.mjs';
import { venueStatus } from './venue-reads.mjs';
import {
  chainBalance,
  connectVenueWallet,
  doorOk,
  otherTraderKey,
  otherTraderRun,
  sameDecimal,
  testDeposit,
  testVenue,
  venueBalance,
  venueForThisFile,
  venueInfo,
  venueRecord,
  walletDoorAct,
} from './venue.mjs';

// J-ops-console-27, in the running app (docs/roadmap/journeys.json): the money loop reconciles to the cent in the founder's
// console, on the launch money model: INTAFACED holds none of the customer's money. Run in order on one TEST account with one
// TEST wallet key on the stack's TEST chain. The venue is the stack's LOCAL TEST venue (svc-trade's user-venue door, switched on
// for this file); the partner is the stack's TEST partner bank, its custody off, so it holds the spending money itself; the person
// paid in #5 is a second TEST wallet. Every signed action is the customer's own, signed with that key through the doors the app
// uses; each figure those doors give is read from its own source at the same moment and kept, and #8 holds every one of them to its
// source. What a person sees and presses has walks of its own in the app that is left (project-state decision PR #5630): buying and
// selling in next-spot, the confirmed withdrawal in next-pending, sending in next-transfers, Spending beside trading in next-loop. The ledger posts only our builder fee on each sale's fill.
const J = 'J-ops-console-27';
const run = journeyState(`${J}-${process.env.JOURNEY_RUN_ID ?? 'local'}`);
const SPOT = 'BTC-USDC';
/** The row's own TEST 100 USDC, deposited into the venue account in #3. */
const DEPOSIT = '100';
/** What one `local-test-chain.mjs fund <address> venue` gives in TEST USD (seed-test-chain.ts VENUE_FUNDING). */
const VENUE_FUNDING = '100';
const BUY = '0.001';
const SELL = '0.0005';
/** TEST: what #8's planted break sells, put on the venue account by the TEST venue's deposit control (#7 left less than one lot of it, which no order can sell). */
const BREAK_SELL = '0.0002';
/** TEST: what #8's planted partner break sends from the customer's wallet to their partner pay-in address while partner credits are held. */
const BREAK_PAY_IN = '1';
/** What #5 pays the recipient, and what #6 moves from the venue to spending: TEST figures. */
const PAY = '25';
const PROFIT = '20';
const PARTNER_RECORD = `http://127.0.0.1:${STACK_PORTS.bank}/test-partner`;
/** The stack's TEST chain, read the way any wallet or explorer reads it, made on first use (the stack is up by then). */
let chainClient;
const chain = () => (chainClient ??= createPublicClient({ transport: http(testChain().gateUrl), cacheTime: 0 }));

test.describe.configure({ mode: 'default' });
venueForThisFile(test);

const state = () => walletPerson(run, `${J} #1`);
const walletKey = () => privateKeyToAccount(state().walletKey);

/**
 * A figure our own door gave for the customer and its source's own figure, read at the same moment, kept for #8. `shown` and
 * `source` are decimal strings; `what` names the figure and its source.
 */
function keepShown(step, what, shown, source) {
  const s = run.read();
  run.write({ shown: [...(s.shown ?? []), { step, what, shown: String(shown), source: String(source), at: new Date().toISOString() }] });
}

let session;
test.beforeEach(() => {
  session = undefined;
});
/** The customer's own API through Edge, one sign-in per step. */
const door = () => (session ??= personApi(run, `${J} #1`));
const bank = bankOn(door);
/** What our venue door tells this customer's app on one of its reads. */
const ours = async (read) => doorOk(await (await door()).get(`/api/v1/venue/${read}?owner=${state().owner}`));

/** The customer's ledger balances: every asset reads 0 (or none is listed). INTAFACED holds nothing for them. */
async function ledgerHoldsNothing(what) {
  const balances = await (await door()).balances();
  for (const [asset, row] of Object.entries(balances))
    expect(toUnits(row.total), `${what}: the ledger's ${asset} for the customer`).toBe(0n);
  return balances;
}

// ---- the founder side: svc-ledger's operator door and svc-trade's builder-fee recon, as the TEST founders read them ----

let founderDoor;
async function founders() {
  founderDoor ??= (async () => {
    const gates = await import('../../../../tooling/scripts/local-test-gates.mjs');
    const ctx = await gates.makeContext({ log: () => {} });
    const sessions = await gates.approverSessions(ctx);
    return { ctx, sessions };
  })();
  return founderDoor;
}

/** One read of svc-ledger's own operator door (admin:treasury). */
async function ledgerRead(route) {
  const { ctx, sessions } = await founders();
  const res = await fetch(`${ctx.url('ledger')}${route}`, { headers: { authorization: `Bearer ${await sessions.a.treasuryToken()}` } });
  const text = await res.text();
  expect(res.status, text.slice(0, 300)).toBe(200);
  return JSON.parse(text);
}

/** What the ledger booked under our builder-fee key for one venue fill (`builder-fee:<venueId>:<owner>:<fillId>`). */
const builderFeeTrace = async (venueId, owner, fillId) =>
  ledgerRead(`/operator/trace?businessKey=${encodeURIComponent(`builder-fee:${venueId}:${owner}:${fillId}`)}`);

/** The fee a builder-fee transaction books as earned: its one debit, as a decimal string. */
function bookedFee(trace) {
  const debits = trace.postings.filter((p) => p.direction === 'debit');
  expect(debits, JSON.stringify(trace).slice(0, 400)).toHaveLength(1);
  return { asset: debits[0].assetId, amount: debits[0].amount };
}

/** The builder-fee recon the console reads for a period (svc-trade `admin.builderFees.recon`), as the TEST founders read it. */
async function recon(from, to) {
  const { ctx, sessions } = await founders();
  const res = await ctx.edge.query(
    'trade',
    'admin.builderFees.recon',
    { from: from.toISOString(), to: to.toISOString() },
    await sessions.a.tradeOpsToken(),
  );
  expect(res.status, res.text.slice(0, 300)).toBe(200);
  return JSON.parse(res.text).result.data;
}

/** The partner pay-in recon the console reads for a period (svc-bank `ops.partnerPayInRecon`), as the TEST founders read it. */
async function partnerRecon(from, to) {
  const { ctx, sessions } = await founders();
  const res = await ctx.edge.query(
    'bank',
    'ops.partnerPayInRecon',
    { from: from.toISOString(), to: to.toISOString() },
    await sessions.a.tradeOpsToken(),
  );
  expect(res.status, res.text.slice(0, 300)).toBe(200);
  return JSON.parse(res.text).result.data;
}

/** A decimal string without trailing zeros, so the venue's "0.0000100" and the console's "0.00001" compare equal. */
const dec = (s) =>
  String(s)
    .replace(/(\.\d*?)0+$/, '$1')
    .replace(/\.$/, '');

/**
 * svc-trade restarted with the venue door on (as for the whole file) and the builder-fee poster on or off
 * (tooling/scripts/local-stack-services/trade.mjs): both settings in one restart, so the door never drops.
 */
async function tradeWith({ poster }) {
  await restartService('trade', { LOCAL_STACK_USER_VENUE: 'on', LOCAL_STACK_BUILDER_FEE_POSTER: poster ? undefined : 'off' });
}

// ---- the customer's own hands: their wallet key, on the chain and through our door ----

/** TEST USD, the TEST chain's dollar token, in its own 6-decimal units, as a decimal string, and back. */
const usd = (raw) => fromUnits(raw * 10n ** 12n);
const usdUnits = (amount) => toUnits(amount) / 10n ** 12n;

/** Sends `amount` TEST USD from the customer's wallet, signed with its key; returns the mined transaction's hash. */
async function sendUsd(to, amount) {
  const wallet = createWalletClient({
    account: walletKey(),
    chain: {
      id: CHAIN_ID,
      name: 'TEST chain',
      nativeCurrency: { name: 'TEST ETH', symbol: 'ETH', decimals: 18 },
      rpcUrls: { default: { http: [testChain().gateUrl] } },
    },
    transport: http(testChain().gateUrl),
  });
  const hash = await wallet.sendTransaction({
    to: TOKEN_USD.address,
    data: encodeFunctionData({
      abi: [parseAbiItem('function transfer(address to, uint256 value) returns (bool)')],
      functionName: 'transfer',
      args: [to, usdUnits(amount)],
    }),
  });
  await mined(hash);
  return hash.toLowerCase();
}

/** Waits until the chain has mined a transaction, which must have worked. */
async function mined(hash) {
  const receipt = await chain().waitForTransactionReceipt({ hash, timeout: 60_000 });
  expect(receipt.status).toBe('success');
  return receipt;
}

/** The hashes of every transaction `from` sent in the blocks after `afterBlock` up to `head`, as the chain lists them. */
async function sentSince(from, afterBlock, head) {
  const hashes = [];
  for (let n = afterBlock + 1n; n <= head; n += 1n) {
    const block = await chain().getBlock({ blockNumber: n, includeTransactions: true });
    for (const tx of block.transactions) if (tx.from.toLowerCase() === from.toLowerCase()) hashes.push(tx.hash.toLowerCase());
  }
  return hashes;
}

const limit = (side, amount, price, timeInForce, clientOrderKey) => ({
  kind: 'place_order',
  symbol: SPOT,
  side,
  type: 'limit',
  amount,
  price,
  timeInForce,
  reduceOnly: false,
  clientOrderKey,
  builderFee: null,
});

/** One order of the customer's, signed once with their key through our door. */
const order = async (side, amount, price) =>
  walletDoorAct(await door(), walletKey(), {
    intent: limit(side, amount, price, 'GTC', `order:${J}:${side}:${state().owner}:${randomBytes(3).toString('hex')}`),
  });

/** What our door says the customer's USDC is, unit for unit what the venue says, kept for #8; returns the venue's read. */
async function doorEqualsVenue(step) {
  let venue;
  let told;
  await expect(async () => {
    venue = await venueBalance(state().owner, 'USDC');
    const read = await ours('balances');
    expect(Date.parse(read.asOf), 'the door dates its read').not.toBeNaN();
    told = read.value.find((b) => b.asset === 'USDC') ?? { free: '0', locked: '0' };
    expect(toUnits(told.free), 'free').toBe(toUnits(venue.free));
    expect(toUnits(told.locked), 'used').toBe(toUnits(venue.locked));
  }).toPass({ timeout: 30_000 });
  keepShown(step, 'venue USDC free, from the venue', told.free, venue.free);
  keepShown(step, 'venue USDC used, from the venue', told.locked, venue.locked);
  return venue;
}

/** The venue's fills of this account for one order, by its client order id, from the venue's own record. */
async function fillsOf(clientOrderId, since) {
  const { owner } = state();
  const fills = (await venueRecord(owner, '/fills', { since: since.toISOString() })).value;
  return fills.filter((f) => f.venueClientOrderId === clientOrderId);
}

/** Each of the venue's fills as our door lists it: its price, amount, venue fee and builder fee, kept for #8. */
async function fillsToldAsVenue(step, fills, since) {
  const told = doorOk(
    await (await door()).get(`/api/v1/venue/fills?owner=${state().owner}&since=${encodeURIComponent(since.toISOString())}`),
  ).value;
  for (const f of fills) {
    const [line, ...more] = told.filter((t) => t.fillId === f.fillId);
    expect(more, `${f.fillId} is listed once`).toEqual([]);
    for (const figure of ['price', 'amount', 'venueFee', 'builderFee']) {
      expect(toUnits(line[figure]), `${f.fillId} ${figure}`).toBe(toUnits(f[figure]));
      keepShown(step, `fill ${f.fillId} ${figure}, from the venue`, line[figure], f[figure]);
    }
  }
}

/** TEST prices this file's own counterparties rest at: inside the TEST ladder's spread neither (they only make sure a
 * crossing order of the customer's meets enough size, at that price or better). */
const SELLER_ASK = '60100';
const BUYER_BID = '59900';

/** A TEST counterparty's resting order taken off the venue again, so nothing of this file's stays on the shared book. */
async function takeBack(name, clientOrderKey) {
  await otherTraderRun(name, { kind: 'cancel_order', symbol: SPOT, clientOrderKey });
}

/** A TEST counterparty of this file's own rests an order, so the customer's meets its whole size whatever the shard left on the book. */
async function rest(name, side, amount, price) {
  const { owner } = state();
  const [asset, funds] = side === 'sell' ? ['BTC', amount] : ['USDC', '1000'];
  await testDeposit(otherTraderKey(name).address, asset, funds, `seed:${name}:${owner}:${asset}`);
  const rested = await otherTraderRun(name, limit(side, amount, price, 'GTC', `order:${name}:${owner}`));
  expect(rested, JSON.stringify(rested).slice(0, 300)).toMatchObject({ definite: true, accepted: true });
}

/**
 * The venue's own record of this account's one order on `side` placed since `since`, once it has filled `amount` whole:
 * its fills. The account is this run's own, so its only order on that side placed since then is the one just signed.
 */
async function filledOnVenue(side, since, amount) {
  const { owner } = state();
  let fills = [];
  await expect
    .poll(
      async () => {
        const orders = (await venueRecord(owner, '/order-history')).value.filter(
          (r) => r.order.side === side && new Date(r.placedAt) >= since,
        );
        if (orders.length !== 1) return `orders ${orders.length}`;
        fills = await fillsOf(orders[0].order.venueClientOrderId, since);
        return fromUnits(fills.reduce((s, f) => s + toUnits(f.amount), 0n));
      },
      { timeout: 30_000 },
    )
    .toBe(fromUnits(toUnits(amount)));
  return fills;
}

/** The ledger's builder fee for each of a sale's fills: booked once, under the fill's own key, equal to the venue's. */
async function builderFeeBookedOnce(venueId, fills) {
  const { owner } = state();
  for (const f of fills) {
    await expect.poll(async () => (await builderFeeTrace(venueId, owner, f.fillId)).found, { timeout: 60_000 }).toBe(true);
    const booked = bookedFee(await builderFeeTrace(venueId, owner, f.fillId));
    expect(booked.asset).toBe(f.feeAsset);
    expect(dec(booked.amount), `the ledger's builder fee for ${f.fillId} is the venue's`).toBe(dec(f.builderFee));
  }
}

/**
 * One withdrawal of the customer's from the venue to their wallet: refused until they confirm it with their passkey, then signed
 * once with their key. The venue pays it out on the chain; its amount and fees are the venue's own, and what our door lists is
 * the same. Returns what arrived in the wallet, in the token's own units.
 */
async function withdraw(step, amount) {
  const { owner, passkey: saved } = state();
  const walletBefore = await chainBalance(TOKEN_USD.address, owner);
  const withdrawalKey = `withdraw:${owner}:${step}-${randomBytes(3).toString('hex')}`;
  const intent = { kind: 'withdraw', asset: 'USDC', amount, destination: owner, withdrawalKey };
  const me = await door();
  const refused = await me.post('/api/v1/venue/prepare', { owner, signer: { role: 'owner', address: owner }, intent });
  expect(refused.status, JSON.stringify(refused.body).slice(0, 300)).toBe(403);
  expect(refused.body.intafacedCode).toBe('identity.step_up_required');
  const passkey = await restorePasskey(saved, { keep: (kept) => run.write({ passkey: kept }) });
  const stepUpApprovalId = await confirmStepUp(me, passkey, {
    scope: 'trade.step_up.venue.withdraw',
    purpose: 'venue.withdraw',
    target: withdrawalKey,
    amount,
    fields: { withdrawalKey, owner, subAccount: '', asset: 'USDC', amount, destination: owner },
  });
  const { nonce } = await walletDoorAct(me, walletKey(), { intent, stepUpApprovalId });
  // The venue's own chain sender pays it out after its withdrawal delay and settles it done with the payment's hash.
  let told;
  await expect
    .poll(
      async () => {
        told = (await ours('withdrawals')).value.find((one) => String(one.nonce) === String(nonce));
        return told?.status;
      },
      { timeout: 60_000 },
    )
    .toBe('done');
  const w = (await venueRecord(owner, '/withdrawal', { nonce: String(nonce) })).value;
  expect(w).toMatchObject({ asset: 'USDC', status: 'done', destination: owner });
  expect(toUnits(w.amount)).toBe(toUnits(amount));
  expect(w.fee, 'the venue reports the withdrawal fee it took').toMatchObject({ known: true });
  expect(w.networkFee, 'the venue reports the network fee it took').toMatchObject({ known: true });
  expect(told.fee, 'and our door passes it on').toMatchObject({ known: true });
  keepShown(step, 'venue withdrawal amount, from the venue', told.amount, w.amount);
  keepShown(step, 'venue withdrawal fee, from the venue', told.fee.value, w.fee.value);
  // What arrived, read from the chain: one transfer to the wallet, of exactly the amount less the network fee the venue took.
  const payout = await mined(w.txHash);
  const toWallet = payout.logs.filter(
    (l) =>
      l.address.toLowerCase() === TOKEN_USD.address.toLowerCase() &&
      l.topics[0] === TRANSFER_TOPIC &&
      `0x${l.topics[2].slice(-40)}`.toLowerCase() === owner,
  );
  expect(toWallet, 'one TEST USD transfer to the wallet in the payout').toHaveLength(1);
  const arrived = (await chainBalance(TOKEN_USD.address, owner)) - walletBefore;
  expect(arrived, 'the wallet rose by exactly the payout').toBe(BigInt(toWallet[0].data));
  expect(arrived, 'the payout is the withdrawal less the venue’s network fee').toBe(
    (toUnits(amount) - toUnits(w.networkFee.value)) / 10n ** 12n,
  );
  return { arrived, fee: w.fee.value };
}

/** Every move on the customer's record at the TEST partner, oldest first, as its own book lists it. */
const partnerMoves = async (userId) => (await venueRecord(userId, '/moves', {}, PARTNER_RECORD, null)).value;
const payIns = (moves) => moves.filter((m) => m.key.startsWith('bank.pay-in:'));

/** keccak256("Transfer(address,address,uint256)"): an ERC-20 transfer's log topic. */
const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

test(`${J} #1 and #2 a fresh customer signs up and is fully verified: INTAFACED holds nothing for them, and the ledger has no balance for them`, async ({
  page,
}) => {
  test.setTimeout(240_000);
  const who = await signUp(page, 'jm');
  run.reset({ who, walletKey: testWalletKey() });
  const me = await door();
  expect(me.userId).toMatch(/^[0-9a-f-]{36}$/);
  run.write({ userId: me.userId });
  await ledgerHoldsNothing('a new account');
  // No money of theirs sits anywhere INTAFACED could be holding it: read from the venue's own record and from the chain.
  const { owner } = state();
  const atVenue = await venueRecord(owner, '/balances');
  expect(Date.parse(atVenue.asOf), 'the venue dates its read').not.toBeNaN();
  for (const b of atVenue.value) expect(toUnits(b.total), `the venue holds no ${b.asset} for the new account`).toBe(0n);
  expect(await chainBalance(TOKEN_USD.address, owner), 'the new wallet holds no TEST USD on the chain').toBe(0n);
  // The bank refuses them until they are fully verified, and answers after it.
  const spaces = async () => (await (await door()).get(`/api/bank/trpc/spaces.list?input=${encodeURIComponent('{"limit":50}')}`)).status;
  expect(await spaces(), 'the bank refuses an account verified for trading only').toBe(403);
  await verify(page, who);
  session = undefined;
  expect(await spaces(), 'the bank answers once fully verified').toBe(200);
  await ledgerHoldsNothing('a verified account');
});

test(`${J} #3 the customer deposits TEST 100 USDC from their wallet into their venue account: credited once, read back with its as-of time; the ledger records nothing for them`, async () => {
  test.setTimeout(300_000);
  const { who, owner } = state();
  // The stack's TEST chain gives the wallet TEST ETH for gas and TEST USD, twice, so #5 has some left to pay with. The TEST
  // venue pays withdrawals out from its TEST deposit address, which gets its own TEST USD.
  for (let i = 0; i < 2; i += 1) fundOnTestChain(owner, 'venue');
  const route = (await testVenue('/venue')).body.deposit;
  expect(route, 'the TEST venue publishes its TEST deposit route').toMatchObject({ chainId: CHAIN_ID, asset: 'USDC' });
  expect(route.token.toLowerCase()).toBe(TOKEN_USD.address.toLowerCase());
  fundOnTestChain(route.address, 'venue');
  const walletBefore = await chainBalance(TOKEN_USD.address, owner);
  expect(walletBefore).toBe(2n * usdUnits(VENUE_FUNDING));
  await connectVenueWallet(who, state().walletKey);
  await sendUsd(route.address, DEPOSIT);
  expect(await chainBalance(TOKEN_USD.address, owner), 'the wallet moved exactly the deposit').toBe(walletBefore - usdUnits(DEPOSIT));
  await expect.poll(async () => toUnits((await venueBalance(owner, 'USDC')).free), { timeout: 120_000 }).toBe(toUnits(DEPOSIT));
  await doorEqualsVenue(3);
  await ledgerHoldsNothing('after the venue deposit');
});

test(`${J} #4 the customer buys, then sells part of it: one venue order each; no builder fee on the buy; our builder fee for the sale's fill on the ledger once, equal to the venue's`, async () => {
  test.setTimeout(420_000);
  const { who, owner } = state();
  const { id: venueId } = await venueInfo();
  const seller = `${J}-seller-${process.env.JOURNEY_RUN_ID ?? 'local'}`;
  const buyer = `${J}-buyer-${process.env.JOURNEY_RUN_ID ?? 'local'}`;
  await rest(seller, 'sell', BUY, SELLER_ASK);
  await rest(buyer, 'buy', SELL, BUYER_BID);
  try {
    const ledgerBefore = await ledgerHoldsNothing('before the trades');
    const buySince = new Date(Date.now() - 1_000);
    await order('buy', BUY, SELLER_ASK);
    const buyFills = await filledOnVenue('buy', buySince, BUY);
    for (const f of buyFills) expect(toUnits(f.builderFee), 'no builder fee on a spot buy').toBe(0n);

    // Our builder fee is approved once with the customer's key; without that the venue takes no sale that carries it.
    const { builder } = await venueStatus(who);
    await walletDoorAct(await door(), walletKey(), {
      intent: { kind: 'approve_builder_fee', builder: builder.address, maxFeeBps: builder.feeBps },
      actionKey: `builder-fee:${J}:${owner}:${randomBytes(3).toString('hex')}`,
    });
    const sellSince = new Date(Date.now() - 1_000);
    await order('sell', SELL, BUYER_BID);
    const sellFills = await filledOnVenue('sell', sellSince, SELL);
    for (const f of sellFills) expect(toUnits(f.builderFee) > 0n, 'the sale carries our builder fee').toBe(true);

    await fillsToldAsVenue(4, [...buyFills, ...sellFills], buySince);
    await doorEqualsVenue(4);
    // The ledger: our builder fee for each of the sale's fills, booked once under its fill's own key, equal to the venue's.
    await builderFeeBookedOnce(venueId, sellFills);
    // Nothing for the buy: no builder fee was charged, so none was booked (the poster has run past it: the sale is booked).
    for (const f of buyFills) expect((await builderFeeTrace(venueId, owner, f.fillId)).found, `${f.fillId} booked nothing`).toBe(false);
    expect(await (await door()).balances(), 'nothing on the ledger for the customer').toEqual(ledgerBefore);
    run.write({ sellFills, loopFrom: buySince.toISOString() });
  } finally {
    await takeBack(seller, `order:${seller}:${owner}`).catch(() => undefined);
    await takeBack(buyer, `order:${buyer}:${owner}`).catch(() => undefined);
  }
});

test(`${J} #5 the customer pays a person from their wallet: moved by exactly the amount, and neither the ledger nor the partner has a trace of it`, async () => {
  test.setTimeout(120_000);
  const { owner, userId } = state();
  const recipient = privateKeyToAccount(testWalletKey()).address;
  const before = await chainBalance(TOKEN_USD.address, owner);
  const fromBlock = await chain().getBlockNumber();
  const hash = await sendUsd(recipient, PAY);
  expect(await chainBalance(TOKEN_USD.address, owner), 'the sender paid exactly the amount').toBe(before - usdUnits(PAY));
  expect(await chainBalance(TOKEN_USD.address, recipient), 'the recipient got exactly the amount').toBe(usdUnits(PAY));
  expect(await sentSince(owner, fromBlock, await chain().getBlockNumber()), 'the wallet sent one transaction').toEqual([hash]);
  await ledgerHoldsNothing('after the send');
  expect(payIns(await partnerMoves(userId)), 'the partner has no pay-in from it').toEqual([]);
});

test(`${J} #6 the customer moves profit to spending: a confirmed, signed venue withdrawal to the wallet, then one send the TEST partner credits once; trading and spending are each their source's own figure`, async () => {
  test.setTimeout(300_000);
  const { owner, userId } = state();
  // The partner holds the spending money itself (custody off), as at launch.
  await bank.mutate('testPartner.set', { custody: 'off' });
  // A first passkey ends the account's other sessions, so the next call signs in afresh.
  const passkey = await testPasskey(await door());
  run.write({ passkey: passkey.saved() });
  session = undefined;

  const before = await venueBalance(owner, 'USDC');
  const { arrived, fee } = await withdraw(6, PROFIT);
  const after = await venueBalance(owner, 'USDC');
  expect(toUnits(before.total) - toUnits(after.total)).toBe(toUnits(PROFIT) + toUnits(fee));

  // The partner sees the send pending, then credits it once after its confirmations, keyed by the transfer itself.
  const { payIn } = await bank.query('payYourself.summary');
  expect(payIn, JSON.stringify(payIn)).toMatchObject({ label: 'TEST', chainId: CHAIN_ID });
  expect(payIn.token.toLowerCase()).toBe(TOKEN_USD.address.toLowerCase());
  const amount = usd(arrived);
  const hash = await sendUsd(payIn.address, amount);
  const credit = async () => (await bank.query('payYourself.summary')).credits.find((c) => c.txHash.toLowerCase() === hash);
  await expect.poll(async () => (await credit())?.status, { timeout: 60_000 }).toMatch(/^(pending|available)$/);
  await mineBlocks(payIn.confirmations);
  await expect.poll(async () => (await credit())?.status, { timeout: 60_000 }).toBe('available');
  const moves = payIns(await partnerMoves(userId));
  const key = `bank.pay-in:usdc:${CHAIN_ID}:${hash}:0`;
  expect(
    moves.map((m) => m.key),
    'the partner credited the send once, and nothing else',
  ).toEqual([key]);
  expect(sameDecimal(moves[0].amount, amount), `${moves[0].amount} credited for ${amount} sent`).toBe(true);
  run.write({ payIn: { key, amount, address: payIn.address, confirmations: payIn.confirmations } });
  keepShown(6, 'partner credit of the send, from the partner', (await credit()).amount, moves[0].amount);
  const withdrawable = async () => (await venueRecord(owner, '/account-summary')).value.withdrawable;
  await expect
    .poll(async () => sameDecimal((await ours('account-summary')).value.withdrawable, await withdrawable()), { timeout: 30_000 })
    .toBe(true);
  keepShown(6, 'withdrawable on the venue, from the venue', (await ours('account-summary')).value.withdrawable, await withdrawable());
  await ledgerHoldsNothing('after moving profit to spending');
});

test(`${J} #7 the customer sells what is left of the coin, then withdraws what is left on the venue: our builder fee for the sale on the ledger once; the venue account reads empty in every asset but the coin under one lot and the USDC under one unit of the token it pays out in; the ledger records nothing for the customer`, async () => {
  test.setTimeout(420_000);
  const { owner, sellFills: earlierSales } = state();
  if (!earlierSales?.length) throw new Error(`${J} #4 kept no sale, so there is no coin left of it to sell`);
  const { id: venueId } = await venueInfo();
  const ledgerBefore = await ledgerHoldsNothing('before the last sale');

  // What is left of the coin, as the venue reports it: #4's buy less the venue's fee on it (taken in the coin) and less
  // #4's sale. An order sells whole lots of the venue's own lot size, so the sale is every whole lot of it.
  const coin = await venueBalance(owner, 'BTC');
  expect(toUnits(coin.locked), 'none of the coin is locked behind an order').toBe(0n);
  const market = (await venueRecord(owner, '/markets')).value.find((m) => m.symbol === SPOT);
  const lot = toUnits(market.lotSize);
  const saleUnits = (toUnits(coin.free) / lot) * lot;
  expect(saleUnits > 0n, `the venue holds ${coin.free} BTC, at least one lot of ${market.lotSize}`).toBe(true);
  const sale = fromUnits(saleUnits);
  const buyer = `${J}-last-buyer-${process.env.JOURNEY_RUN_ID ?? 'local'}`;
  await rest(buyer, 'buy', sale, BUYER_BID);
  try {
    const since = new Date(Date.now() - 1_000);
    await order('sell', sale, BUYER_BID);
    const lastSale = await filledOnVenue('sell', since, sale);
    for (const f of lastSale) expect(toUnits(f.builderFee) > 0n, 'the sale carries our builder fee').toBe(true);
    await fillsToldAsVenue(7, lastSale, since);
    await doorEqualsVenue(7);
    await builderFeeBookedOnce(venueId, lastSale);
    expect(await (await door()).balances()).toEqual(ledgerBefore);
    run.write({ sellFills: [...earlierSales, ...lastSale] });
  } finally {
    await takeBack(buyer, `order:${buyer}:${owner}`).catch(() => undefined);
  }

  // Less than one lot of the coin is left, which no order can sell and no withdrawal moves: it stays on the venue.
  const dustUnits = toUnits(coin.total) - saleUnits;
  expect(toUnits((await venueBalance(owner, 'BTC')).total), 'what is left of the coin after the sale').toBe(dustUnits);
  expect(dustUnits < lot, `${fromUnits(dustUnits)} BTC is under one lot of ${market.lotSize}`).toBe(true);

  // All the USDC: the venue's free USDC less the withdrawal fee the venue publishes for it, in whole units of the USDC token it
  // pays out in. The venue keeps its fees finer than that unit, so what is left under one unit stays there, exactly.
  const usdcUnit = 10n ** (18n - BigInt(TOKEN_USD.decimals));
  const before = await venueBalance(owner, 'USDC');
  expect(toUnits(before.locked), 'nothing is locked behind an order').toBe(0n);
  const terms = (await testVenue('/withdrawal-terms', { asset: 'USDC' })).body.value;
  expect(terms.fee, 'the venue publishes its withdrawal fee').toMatchObject({ known: true });
  const published = toUnits(terms.fee.value);
  const leftUnits = ((toUnits(before.free) - published) / usdcUnit) * usdcUnit;
  const underUnit = toUnits(before.free) - published - leftUnits;
  expect(leftUnits > 0n, `free ${before.free} covers the fee ${fromUnits(published)}`).toBe(true);
  await withdraw(7, fromUnits(leftUnits));
  expect(underUnit >= 0n && underUnit < usdcUnit, `${fromUnits(underUnit)} USDC is under one unit of the payout token`).toBe(true);
  const every = (await venueRecord(owner, '/balances')).value;
  expect(
    every.map((b) => b.asset),
    'the venue lists the two assets the loop used',
  ).toEqual(expect.arrayContaining(['BTC', 'USDC']));
  for (const b of every) {
    const kept = b.asset === 'USDC' ? underUnit : b.asset === 'BTC' ? dustUnits : 0n;
    expect(toUnits(b.free), `the venue account's free ${b.asset}`).toBe(kept);
    expect(toUnits(b.locked), `the venue account holds no locked ${b.asset}`).toBe(0n);
    expect(toUnits(b.total), `the venue account's ${b.asset}`).toBe(kept);
  }
  await doorEqualsVenue(7);
  await ledgerHoldsNothing('after the last withdrawal');
});

test(`${J} #8 the founder runs the reconciliation: the ledger's own records for the loop equal what the venue and the partner report, to the cent, and the control PASSes; every figure our doors gave in #3 to #7 equals its source; a difference is a break row, never an entry posted to make them agree`, async ({
  founders,
  stepPicture,
}) => {
  test.setTimeout(480_000);
  const { owner, sellFills, loopFrom, payIn, shown = [], userId, planted = [], plantedPayIns = [] } = state();
  if (!sellFills?.length || !loopFrom) throw new Error(`${J} #4 kept no sale, so the loop has nothing of ours to reconcile`);
  if (!payIn?.key || !payIn?.address) throw new Error(`${J} #6 kept no partner pay-in, so the loop has no partner side to reconcile`);
  const { id: venueId } = await venueInfo();
  const from = new Date(loopFrom);
  const to = new Date(Date.now() + 10 * 60_000);

  // What the venue reports for the loop now, read from its own record: every sale of this account since the loop began,
  // each with our builder fee. They are the fills #4 and #7 kept, fee for fee, and no other (a fill this step's own
  // planted break made on an earlier try is this step's, not the loop's).
  const venueSales = (await venueRecord(owner, '/fills', { since: from.toISOString() })).value.filter(
    (f) => f.side === 'sell' && !planted.includes(f.fillId),
  );
  expect(venueSales.map((f) => [f.fillId, dec(f.builderFee)]).sort()).toEqual(sellFills.map((f) => [f.fillId, dec(f.builderFee)]).sort());
  expect(venueSales.length, 'the loop sold twice: part of the coin in #4, what was left in #7').toBeGreaterThanOrEqual(2);
  for (const f of venueSales) expect(toUnits(f.builderFee) > 0n, `${f.fillId} carries our builder fee`).toBe(true);
  // The ledger's own records for the loop: our builder fee on each sale's fill, equal to the venue's, and nothing for the
  // customer.
  await ledgerHoldsNothing('at the reconciliation');
  for (const f of venueSales) expect(dec(bookedFee(await builderFeeTrace(venueId, owner, f.fillId)).amount)).toBe(dec(f.builderFee));
  // What the partner reports for the loop now, read from its own book: the customer's pay-in from #6 matches key and amount
  // to the cent (excluding any planted partner break from an earlier try), and no fee or other move of ours sits on it.
  const moves = await partnerMoves(userId);
  const loopPayIns = payIns(moves).filter((m) => !plantedPayIns.includes(m.key));
  expect(loopPayIns.map((m) => [m.key, dec(m.amount)])).toEqual([[payIn.key, dec(payIn.amount)]]);
  expect(
    moves.filter((m) => !m.key.startsWith('bank.pay-in:')),
    JSON.stringify(moves).slice(0, 400),
  ).toEqual([]);

  // The founder runs both reconciliations for the loop's period in the console:
  // 1) builder-fee recon (venue vs ledger), and 2) partner pay-in recon (our chain record vs the partner's own book).
  // Both PASS, to the cent.
  await expect
    .poll(
      async () => {
        const v = (await recon(from, to)).venues.find((one) => one.venueId === venueId);
        if (!v || v.matched) return v ? 'matched' : 'venue not read';
        const breaks = v.lines.filter((l) => l.status !== 'matched' && l.status !== 'not_our_order');
        return JSON.stringify({ verdict: v.verdict, compared: v.compared, totals: v.totals, venueTotals: v.venueTotals, breaks }).slice(
          0,
          2500,
        );
      },
      { timeout: 90_000 },
    )
    .toBe('matched');
  await expect
    .poll(
      async () => {
        const p = (await partnerRecon(from, to)).partner;
        if (p.state === 'read' && p.matched) return 'matched';
        return JSON.stringify(p).slice(0, 2500);
      },
      { timeout: 60_000 },
    )
    .toBe('matched');
  const { page } = await founders.console('a');
  const open = async () => {
    await page.goto(`${ADMIN}/ledger/treasury?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`);
    await expect(page.getByRole('heading', { name: 'Builder-fee recon', exact: true })).toBeVisible({ timeout: 60_000 });
    return page.locator(`[data-testid="builder-fee-venue"][data-venue-id="${venueId}"]`);
  };
  const venue = await open();
  await expect(venue).toHaveAttribute('data-state', 'green');
  await expect(venue.getByTestId('builder-fee-verdict')).toContainText('Green: every builder fee the venue reports matches the ledger.');
  for (const f of venueSales) {
    const row = venue.getByTestId('builder-fee-lines').locator(`tr[data-fill-id="${f.fillId}"]`);
    await expect(row).toHaveAttribute('data-state', 'matched');
    const cells = row.locator('td');
    await expect.poll(async () => dec(await cells.nth(4).innerText()), 'the venue’s builder fee, to the cent').toBe(dec(f.builderFee));
    await expect.poll(async () => dec(await cells.nth(5).innerText()), 'the ledger’s builder fee, to the cent').toBe(dec(f.builderFee));
  }
  const partner = page.getByTestId('partner-recon');
  await expect(partner).toHaveAttribute('data-state', 'green');
  await expect(partner.getByTestId('partner-recon-test')).toHaveText('TEST');
  await expect(partner.getByTestId('partner-recon-verdict')).toContainText(
    'Green: every pay-in on our record matches the partner’s own book.',
  );
  const partnerUsdc = partner.getByTestId('partner-recon-totals').locator('tr[data-asset="USDC"]');
  await expect(partnerUsdc).toHaveAttribute('data-state', 'green');
  const pTotalCells = partnerUsdc.locator('td');
  await expect
    .poll(async () => dec(await pTotalCells.nth(1).innerText()), 'our USDC pay-in total')
    .toBe(dec(await pTotalCells.nth(2).innerText()));
  await expect(pTotalCells.nth(3), 'partner USDC total difference is zero').toHaveText('0');
  const payInRow = partner.getByTestId('partner-recon-lines').locator(`tr[data-pay-in-key="${payIn.key}"]`);
  await expect(payInRow).toHaveAttribute('data-state', 'matched');
  const pCells = payInRow.locator('td');
  await expect.poll(async () => dec(await pCells.nth(4).innerText()), 'our record of the pay-in, to the cent').toBe(dec(payIn.amount));
  await expect.poll(async () => dec(await pCells.nth(5).innerText()), 'the partner’s own credit, to the cent').toBe(dec(payIn.amount));
  await stepPicture(page);

  // Every figure our doors gave the customer's app in #3 to #7 equals its source, read at the same moment (#5 is a send of their own
  // wallet, which none of our doors tells anything about).
  for (const step of [3, 4, 6, 7]) expect(shown.filter((s) => s.step === step).length, `#${step} kept what it was told`).toBeGreaterThan(0);
  for (const s of shown) expect(sameDecimal(s.shown, s.source), `#${s.step} ${s.what}: shown ${s.shown}, source ${s.source}`).toBe(true);

  // A difference is a break row, never an entry posted to make them agree: with the poster stopped, a sale by the customer,
  // sent through our door and signed by their wallet key, carries our builder fee the ledger does not have yet. #7 left
  // less than one lot of BTC, which no order can sell, so the TEST BTC it sells is put there by the TEST venue's deposit control: a planted fault,
  // apart from the loop. The recon names that fill as a break; the ledger books nothing for it then, and books the fee
  // itself, once, when the poster runs again.
  const counter = `${J}-break-bid-${process.env.JOURNEY_RUN_ID ?? 'local'}-${randomBytes(3).toString('hex')}`;
  const counterKey = `order:${counter}:buy`;
  await tradeWith({ poster: false });
  let fill;
  try {
    await testDeposit(otherTraderKey(counter).address, 'USDC', '1000', `seed:${counter}:USDC`);
    expect(await otherTraderRun(counter, limit('buy', BREAK_SELL, BUYER_BID, 'GTC', counterKey))).toMatchObject({
      definite: true,
      accepted: true,
    });
    await testDeposit(owner, 'BTC', BREAK_SELL, `seed:${counter}:${owner}:BTC`);
    const breakFrom = new Date(Date.now() - 1_000);
    await walletDoorAct(await door(), walletKey(), {
      intent: limit('sell', BREAK_SELL, BUYER_BID, 'IOC', `order:${J}:break:${owner}:${randomBytes(3).toString('hex')}`),
    });
    await expect
      .poll(
        async () => {
          fill = (await venueRecord(owner, '/fills', { since: breakFrom.toISOString() })).value.find((f) => toUnits(f.builderFee) > 0n);
          return fill ? 'filled' : 'none';
        },
        { timeout: 30_000 },
      )
      .toBe('filled');
    run.write({ planted: [...planted, fill.fillId] });
    await expect
      .poll(
        async () => {
          const line = (await recon(from, to)).venues.find((v) => v.venueId === venueId)?.lines.find((l) => l.fillId === fill.fillId);
          return line ? { status: line.status, ledgerAmount: line.ledgerAmount } : 'no line';
        },
        { timeout: 30_000 },
      )
      .toEqual({ status: 'not_in_ledger', ledgerAmount: null });
    const broken = await open();
    await expect(broken).toHaveAttribute('data-state', 'break');
    await expect(broken.getByTestId('builder-fee-verdict')).toContainText('Break: the venue and the ledger do not agree.');
    const row = broken.getByTestId('builder-fee-lines').locator(`tr[data-fill-id="${fill.fillId}"]`);
    await expect(row).toHaveAttribute('data-state', 'not_in_ledger');
    await expect(row.locator('td').nth(5)).toHaveText('none');
    // Nothing was posted to make them agree.
    expect((await builderFeeTrace(venueId, owner, fill.fillId)).found).toBe(false);
  } finally {
    await tradeWith({ poster: true });
    await takeBack(counter, counterKey);
  }
  // The poster books the fee itself, once, and the recon reads green again.
  await expect.poll(async () => (await builderFeeTrace(venueId, owner, fill.fillId)).found, { timeout: 60_000 }).toBe(true);
  expect(dec(bookedFee(await builderFeeTrace(venueId, owner, fill.fillId)).amount)).toBe(dec(fill.builderFee));
  await expect
    .poll(async () => (await recon(from, to)).venues.find((v) => v.venueId === venueId)?.matched ?? null, { timeout: 60_000 })
    .toBe(true);

  // Planted mismatch with the partner: with partner pay-in credits held, the customer's wallet sends TEST 1 USDC on chain
  // to their pay-in address and the transfer confirms. Our record has the confirmed pay-in while the partner's book has not
  // credited it: the partner recon shows a break row (`not_reported_by_partner`), nothing is posted to the ledger or
  // credited at the partner to make them agree, and releasing the hold lets the partner credit it once so the recon reads
  // green again.
  let breakKey;
  await bank.mutate('testPartner.set', { payIn: 'held' });
  try {
    const breakHash = await sendUsd(payIn.address, BREAK_PAY_IN);
    breakKey = `bank.pay-in:usdc:${CHAIN_ID}:${breakHash}:0`;
    run.write({ plantedPayIns: [...plantedPayIns, breakKey] });
    await mineBlocks(payIn.confirmations);
    await expect
      .poll(
        async () => {
          const p = (await partnerRecon(from, to)).partner;
          if (p.state !== 'read') return p.state;
          const line = p.lines.find((l) => l.key === breakKey);
          return line
            ? { verdict: p.verdict, status: line.status, appAmount: line.appAmount, partnerAmount: line.partnerAmount }
            : 'no line';
        },
        { timeout: 30_000 },
      )
      .toEqual({ verdict: 'break', status: 'not_reported_by_partner', appAmount: BREAK_PAY_IN, partnerAmount: null });
    await open();
    const brokenPartner = page.getByTestId('partner-recon');
    await expect(brokenPartner).toHaveAttribute('data-state', 'break');
    await expect(brokenPartner.getByTestId('partner-recon-verdict')).toContainText('Break: our records and the partner do not agree.');
    const brokenRow = brokenPartner.getByTestId('partner-recon-lines').locator(`tr[data-pay-in-key="${breakKey}"]`);
    await expect(brokenRow).toHaveAttribute('data-state', 'not_reported_by_partner');
    await expect(brokenRow.locator('td').nth(4)).toHaveText(BREAK_PAY_IN);
    await expect(brokenRow.locator('td').nth(5)).toHaveText('none');
    // Nothing was posted to the ledger or credited on the partner's book to make them agree.
    await ledgerHoldsNothing('during the planted partner break');
    expect((await partnerMoves(userId)).find((m) => m.key === breakKey)).toBeUndefined();
  } finally {
    await bank.mutate('testPartner.set', { payIn: 'answered' });
  }
  await expect
    .poll(async () => (await partnerMoves(userId)).find((m) => m.key === breakKey)?.amount ?? null, { timeout: 60_000 })
    .toBe(BREAK_PAY_IN);
  await expect
    .poll(
      async () => {
        const p = (await partnerRecon(from, to)).partner;
        return p.state === 'read' ? p.matched : null;
      },
      { timeout: 60_000 },
    )
    .toBe(true);
});
