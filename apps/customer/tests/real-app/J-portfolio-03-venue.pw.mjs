// World: book, gates, restart
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createWalletClient, encodeFunctionData, http, parseAbi, parseUnits } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { test, expect } from './journey.mjs';
import { shownStamp } from './clock.mjs';
import { api, journeyState, ORIGIN } from './stack.mjs';
import { signIn, signUp, verify } from './desk.mjs';
import { CHAIN_ID, connectWhenAsked, fundOnTestChain, testChain } from './dex.mjs';
import { installTestWallet, testWalletKey } from './test-wallet.mjs';
import {
  activityList,
  activityRows,
  openAccountLines,
  openActivityFilters,
  openTradeLines,
  showActivity,
  taxPlaces,
} from './activity-lines.mjs';
import { fundAtPartner, holdAtPartner, setPartner, withPartner } from './partner.mjs';
import { ownSpotMarket } from './own-market.mjs';
import { otherTraderKey, otherTraderRun, testVenue, venueAccount, venueForThisFile, venueInfo, venueRecord } from './venue.mjs';

// J-portfolio-03 #1 to #8 on the launch model (docs/roadmap/journeys.json). #1: "Opens /money/activity" / "Every movement from the wallet,
// venues and partner in one list (trade, deposit, withdrawal, convert, transfer, other), each labelled with its source, in
// plain words with signed amounts and local time". #2: "Filters by date, asset, type, account, address and year, and sorts;
// tries the tax year" / "The list narrows, the year filter by UTC calendar year; an asset filter shows a removable chip and
// an unknown coin reads as empty; the tax year is offered and refused by name (`portfolio.tax_year_start_unset`) while its
// start date is unset", each account being one place that holds the money. #3: "Reads a traded order" / "The lines of one order share one row; a
// cancelled order is one row; a resting order shows as 'Set aside'". #4: "Opens an entry" / "Both legs of a venue fill,
// and any hold and release, as one linked group by the venue's reference; from a purchase, a link to /coin/:asset". #5:
// "Opens Trades" / "One row per trade with price, total and fee; partial fills grouped by order and order type shown".
// #6: "Adds a note to an entry and presses save twice" / "One note saved; it shows on reload and in the notes filter;
// whitespace alone cannot be sent", on the TEST pay-in at the partner bank, whose line the bank keeps the note against.
// #7: "Groups activity by tax effect" / "Types grouped by whether they are income, disposal or neutral", on the launch
// model's own list. #8: "Opens activity when it is empty, fails or is refused" / "A way forward, Try again, or words with a reference; a
// failed Load more keeps the rows", on a new TEST account of its own whose money is only at the TEST partner bank.
// Earn in #1's list is Later (the custodial branch, row d119). INTAFACED holds none of this person's money: with
// svc-trade's user-venue door on for this file (venueForThisFile), the list is what each place holding it reports, and
// every expected line is read from that place's own record, never from the page: the TEST chain's indexer for the wallet,
// the stack's TEST venue simulator for the venue account, and the TEST partner bank's record (svc-bank `activity.list`,
// the lines carrying the partner's name).
//
// TEST setup (beforeAll, not a step), so every source has moved money:
// - wallet: TEST USD minted into the TEST wallet on the TEST chain (`fund <address> venue`), then a TEST USD transfer
//   from that wallet to the venue's published deposit address, signed by the wallet's own key;
// - venue: that deposit, which the venue sees and credits after its confirmations; one TEST conversion of USDC to BTC
//   (Convert on the person's own venue account, J-cex-spot-11: one venue order the wallet's key signs), filled against a
//   sell another TEST trader rests, whose rest that trader then cancels; and one TEST limit buy of BTC the wallet's key
//   signs, kept on the venue's book as its best bid: that trader sells half of it, and the venue holds the quote for the
//   other half until #4 cancels it;
// - partner: the person's bank money moved to the TEST partner bank (`testPartner.set({ custody: 'off' })`) and TEST
//   USDT paid in there (`testPartner.fund`), then TEST USDT paid out to the person's own bank account
//   (`testPartner.spend` kind payout), and a TEST fee the partner charges (`testPartner.spend` kind fee): a movement that
//   is none of the named types, so "other".
// The ledger is read before and after: none of this is posted on it, and the list shows none of its lines.
const J = 'J-portfolio-03';
const SYMBOL = 'BTC-USDC';
const PARTNER_BANK = 'TEST partner bank';
/** The TEST chain's network as the app names it (features/protocol/blockers networkLabel). */
const NETWORK = 'Base Sepolia';
const DEPOSIT = '100';
/**
 * The TEST limit buy: `resting` asked for and kept on the venue's book, `amount` of it filled by another TEST trader's sell,
 * the rest held until #4 cancels it. `price` is the TEST sell the conversion meets.
 */
const BUY = { amount: '0.0005', resting: '0.001', price: '60100' };
const PARTNER_IN = '25';
/** A TEST payout from the partner account to the person's own bank account (`testPartner.spend` kind payout): a withdrawal. */
const PARTNER_OUT = '7';
/** A TEST fee the partner charges on the account (`testPartner.spend` kind fee): an "other" movement. */
const PARTNER_FEE = '1.5';
/** The TEST conversion: USDC spent on BTC through the venue's Convert, against a second TEST sell resting at BUY.price. */
const CONVERT = { spend: '13', rests: '0.0002' };
/** The six types #1's list files every movement under, as its words name them. */
const TYPES = ['trade', 'deposit', 'withdrawal', 'convert', 'transfer', 'other'];
const run = journeyState(`${J}-venue-${process.env.JOURNEY_RUN_ID ?? 'local'}`);

test.describe.configure({ mode: 'default' });
venueForThisFile(test);

function state() {
  const s = run.read();
  if (!s.account || !s.walletKey) throw new Error(`${J}'s TEST setup made no account and wallet, so this step has no one to act as`);
  return { ...s, owner: privateKeyToAccount(s.walletKey).address.toLowerCase() };
}

/** A dollar coin's amount as the Activity screen prints it: exact, with at least two decimals. */
function dollars(decimal) {
  const text = shown(decimal);
  const [whole, frac = ''] = text.split('.');
  return `${whole}.${frac.padEnd(2, '0')}`;
}

/** A decimal as the list prints it: thousands grouped, no trailing zeros. */
function shown(decimal) {
  const [whole, frac = ''] = String(decimal).split('.');
  const f = frac.replace(/0+$/, '');
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${f ? `.${f}` : ''}`;
}
const SCALE = 10n ** 18n;
const units = (d) => {
  const [w, f = ''] = String(d).split('.');
  const v = BigInt(w.replace('-', '')) * SCALE + BigInt((f + '0'.repeat(18)).slice(0, 18));
  return String(d).startsWith('-') ? -v : v;
};
const decimal = (v) => {
  const neg = v < 0n;
  const a = neg ? -v : v;
  const frac = (a % SCALE).toString().padStart(18, '0').replace(/0+$/, '');
  return `${neg ? '-' : ''}${a / SCALE}${frac ? `.${frac}` : ''}`;
};

/** The time as the list writes it on this device: "Today, 21:29", "14 Nov, 21:29", or with the year when it is not this year. */
const localTime = (page, iso) => shownStamp(page, iso);

/** The person signs one action on the TEST venue with their own wallet key, as their wallet would (TEST setup only). */
async function signOnVenue(walletKey, intent) {
  const key = privateKeyToAccount(walletKey);
  const owner = key.address.toLowerCase();
  const prepared = await testVenue('/prepare', { account: await venueAccount(owner), signer: { role: 'owner', address: owner }, intent });
  expect(prepared.status, JSON.stringify(prepared.body)).toBe(200);
  const typed = prepared.body.typedData;
  const signature = await key.signTypedData({
    domain: typed.domain,
    types: typed.types,
    primaryType: typed.primaryType,
    message: typed.message,
  });
  const sent = await testVenue('/submit', {
    prepared: prepared.body,
    signature: { digest: prepared.body.digest, signature, signedBy: owner },
  });
  expect(sent.status, JSON.stringify(sent.body)).toBe(200);
  return sent.body;
}

/** The wallet's own record: its token transfers as the TEST chain's indexer has them, newest first. */
async function walletRecord(who, owner) {
  const session = await api(who);
  const input = encodeURIComponent(JSON.stringify({ chainId: CHAIN_ID, address: owner }));
  const res = await session.get(`/api/indexer/trpc/explorer.address.txs?input=${input}`);
  expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBe(200);
  return res.body.result.data;
}

/** The partner's own record of its moves for this person: the bank's lines that carry the partner's name. */
async function partnerRecord(who) {
  const session = await api(who);
  const input = encodeURIComponent(JSON.stringify({ limit: 200 }));
  const res = await session.get(`/api/bank/trpc/activity.list?input=${input}`);
  expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBe(200);
  return res.body.result.data.items.filter((item) => item.heldAt);
}

test.beforeAll(async ({ browser }) => {
  if (process.env.JOURNEY_RUN_ID && run.read().account) return;
  test.setTimeout(300_000);
  const page = await browser.newPage();
  try {
    const who = await signUp(page, 'pf3v');
    await verify(page, who);
    const walletKey = testWalletKey();
    run.reset({ account: who, walletKey });
    const session = await api(who);
    const ledgerStart = await session.balances();
    const key = privateKeyToAccount(walletKey);
    const owner = key.address.toLowerCase();
    expect(testChain().chain, 'the stack runs its TEST chain').toBe('running');

    // Wallet: TEST USD minted into it, then sent from it to the venue's deposit address.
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
        args: [deposit.address, parseUnits(DEPOSIT, deposit.tokenDecimals)],
      }),
    });
    // Venue: the deposit seen and credited after its confirmations (the TEST chain mines a block every second).
    await expect
      .poll(
        async () => (await venueRecord(owner, '/deposits')).value.find((d) => d.txHash.toLowerCase() === txHash.toLowerCase())?.status,
        {
          timeout: 120_000,
        },
      )
      .toBe('credited');

    const seller = `${J}-${process.env.JOURNEY_RUN_ID ?? 'local'}-${owner.slice(2, 10)}`;
    await testVenue('/test/deposit', {
      account: await venueAccount(otherTraderKey(seller).address),
      asset: 'BTC',
      amount: '1',
      depositRef: `seed:${seller}:BTC`,
    });
    // Venue: one TEST conversion of USDC to BTC, against a sell the other TEST trader rests at BUY.price. A quote holds
    // nothing; accepting it prepares its one venue order, which the wallet's key signs and the door sends once.
    const convertAsk = `order:${seller}:pf3-cvt-${randomBytes(4).toString('hex')}`;
    const restedAgain = await otherTraderRun(seller, {
      kind: 'place_order',
      symbol: SYMBOL,
      side: 'sell',
      type: 'limit',
      amount: CONVERT.rests,
      price: BUY.price,
      timeInForce: 'GTC',
      reduceOnly: false,
      clientOrderKey: convertAsk,
      builderFee: null,
    });
    expect(restedAgain.definite && restedAgain.accepted, JSON.stringify(restedAgain)).toBe(true);
    const quote = await session.post('/api/v1/venue/convert/quote', {
      owner,
      from: 'USDC',
      to: 'BTC',
      amount: CONVERT.spend,
      quoteKey: `pf3v-${randomBytes(6).toString('hex')}`,
    });
    expect(quote.status, JSON.stringify(quote.body).slice(0, 400)).toBe(200);
    expect(quote.body).toMatchObject({ from: 'USDC', to: 'BTC', side: 'buy', held: false });
    const accepted = await session.post('/api/v1/venue/convert/accept', { owner, quoteId: quote.body.quoteId });
    expect(accepted.status, JSON.stringify(accepted.body).slice(0, 400)).toBe(200);
    const typed = accepted.body.prepared.typedData;
    const converted = await session.post('/api/v1/venue/convert/submit', {
      actionKey: accepted.body.actionKey,
      signature: {
        digest: accepted.body.prepared.digest,
        signature: await key.signTypedData({
          domain: typed.domain,
          types: typed.types,
          primaryType: typed.primaryType,
          message: typed.message,
        }),
        signedBy: owner,
      },
    });
    expect(converted.status, JSON.stringify(converted.body).slice(0, 400)).toBe(200);
    const convertOrder = accepted.body.prepared.venueClientOrderId;
    expect(convertOrder, 'the conversion names its venue order').toBeTruthy();
    await expect
      .poll(
        async () =>
          (await venueRecord(owner, '/fills', { since: new Date(0).toISOString() })).value.filter(
            (f) => f.venueClientOrderId === convertOrder,
          ).length,
        {
          timeout: 30_000,
        },
      )
      .toBeGreaterThan(0);

    // What the conversion left of that sell is cancelled, so the buy below meets only the sell rested for it.
    await otherTraderRun(seller, { kind: 'cancel_order', symbol: SYMBOL, clientOrderKey: convertAsk });
    await expect
      .poll(async () => (await venueRecord(otherTraderKey(seller).address, '/open-orders')).value.filter((o) => o.symbol === SYMBOL).length)
      .toBe(0);

    // Venue: one TEST limit buy for BUY.resting, signed by the wallet's key and kept on the venue's book (#4). It is priced
    // one tick above the book's best bid and below its best ask, so it crosses nothing and is the best bid; another TEST
    // trader then sells BUY.amount into it at its price, filling half, and the venue holds the quote for the rest.
    const top = (await testVenue('/book', { symbol: SYMBOL, depth: 1 })).body.value;
    const bestBid = top.bids[0] ? units(top.bids[0].price) : null;
    const bestAsk = top.asks[0] ? units(top.asks[0].price) : null;
    const tick = units('1');
    const limit = bestBid !== null ? bestBid + tick : bestAsk !== null ? bestAsk - tick : units(BUY.price);
    expect(bestAsk === null || limit < bestAsk, `the TEST book leaves no tick between its best bid and ask: ${JSON.stringify(top)}`).toBe(
      true,
    );
    const buyPrice = decimal(limit);
    const buyKey = `order:${owner}:btc-usdc:pf3${randomBytes(4).toString('hex')}`;
    const bought = await signOnVenue(walletKey, {
      kind: 'place_order',
      symbol: SYMBOL,
      side: 'buy',
      type: 'limit',
      amount: BUY.resting,
      price: buyPrice,
      timeInForce: 'GTC',
      reduceOnly: false,
      clientOrderKey: buyKey,
      builderFee: null,
    });
    expect(bought.definite && bought.accepted, JSON.stringify(bought)).toBe(true);
    const sold = await otherTraderRun(seller, {
      kind: 'place_order',
      symbol: SYMBOL,
      side: 'sell',
      type: 'limit',
      amount: BUY.amount,
      price: buyPrice,
      timeInForce: 'IOC',
      reduceOnly: false,
      clientOrderKey: `order:${seller}:pf3-hit-${randomBytes(4).toString('hex')}`,
      builderFee: null,
    });
    expect(sold.definite && sold.accepted, JSON.stringify(sold)).toBe(true);
    const buyFills = async () =>
      (await venueRecord(owner, '/fills', { since: new Date(0).toISOString() })).value.filter((f) => f.venueClientOrderId !== convertOrder);
    await expect.poll(async () => (await buyFills()).length).toBe(1);
    const buyOrder = (await buyFills())[0].venueClientOrderId;
    const kept = (await venueRecord(owner, '/order-by-client-id', { venueClientOrderId: buyOrder })).value;
    expect(kept.status).toBe('partially_filled');
    expect([units(kept.filled), units(kept.remaining)]).toEqual([units(BUY.amount), units(BUY.resting) - units(BUY.amount)]);

    // Partner: the person's bank money at the TEST partner bank, with TEST USDT paid in there.
    await setPartner(who, { custody: 'off' });
    const tag = `${process.env.JOURNEY_RUN_ID ?? 'local'}${session.userId}`.replace(/[^A-Za-z0-9-]/g, '').slice(-40);
    const funded = await session.post('/api/bank/trpc/testPartner.fund', { fundId: `pf3v-${tag}`, assetId: 'USDT', amount: PARTNER_IN });
    expect(funded.status, JSON.stringify(funded.body)).toBe(200);
    expect(funded.body.result.data).toMatchObject({ label: PARTNER_BANK, assetId: 'USDT' });
    const paidOut = await session.post('/api/bank/trpc/testPartner.spend', {
      spendId: `pf3v-out-${tag}`.slice(0, 64),
      assetId: 'USDT',
      amount: PARTNER_OUT,
      kind: 'payout',
    });
    expect(paidOut.status, JSON.stringify(paidOut.body)).toBe(200);
    expect(paidOut.body.result.data).toMatchObject({ label: PARTNER_BANK, amount: PARTNER_OUT });
    const charged = await session.post('/api/bank/trpc/testPartner.spend', {
      spendId: `pf3v-fee-${tag}`.slice(0, 64),
      assetId: 'USDT',
      amount: PARTNER_FEE,
      kind: 'fee',
    });
    expect(charged.status, JSON.stringify(charged.body)).toBe(200);
    expect(charged.body.result.data).toMatchObject({ label: PARTNER_BANK, amount: PARTNER_FEE });
    run.write({ ledgerStart, txHash: txHash.toLowerCase(), convertOrder, buyKey, buyOrder, seller });
  } finally {
    await page.close();
  }
});

test(`${J} #1 opens /money/activity on the launch model: every movement from the wallet, the venue and the partner in one list, each labelled with its source, in plain words with signed amounts and local time`, async ({
  page,
}) => {
  test.setTimeout(240_000);
  const { account: who, walletKey, owner, ledgerStart, txHash, convertOrder } = state();
  const { displayName: venueName } = await venueInfo();

  // Each source's own record of what moved.
  const chain = await walletRecord(who, owner);
  const walletMoves = chain.rows.flatMap((row) =>
    row.transfers
      .filter((t) => t.direction !== 'self')
      .map((t) => ({
        ref: row.hash.toLowerCase(),
        at: new Date(row.timestamp * 1000).toISOString(),
        direction: t.direction,
        asset: t.token.symbol,
        raw: BigInt(t.amount),
        decimals: t.token.decimals,
      })),
  );
  expect(walletMoves.map((m) => m.direction).sort(), 'the wallet received its TEST USD and sent the deposit').toEqual(['in', 'out']);
  const sentOut = walletMoves.find((m) => m.direction === 'out');
  expect(sentOut.ref).toBe(txHash);
  const fills = (await venueRecord(owner, '/fills', { since: new Date(0).toISOString() })).value;
  const deposits = (await venueRecord(owner, '/deposits')).value;
  // The buy's one fill, and the conversion's fills: the venue names the conversion's order on each of them.
  const converts = fills.filter((f) => f.venueClientOrderId === convertOrder);
  expect(converts.length, 'the venue filled the conversion').toBeGreaterThan(0);
  expect(fills.length - converts.length, 'the venue filled the buy once').toBe(1);
  expect(deposits.map((d) => [d.txHash.toLowerCase(), d.amount, d.status])).toEqual([[txHash, DEPOSIT, 'credited']]);
  const partner = await partnerRecord(who);
  for (const line of partner) expect(line.heldAt.label).toBe(PARTNER_BANK);

  // Open Activity with the wallet connected.
  await installTestWallet(page, { chainId: CHAIN_ID, privateKey: walletKey, rpcUrl: testChain().gateUrl });
  await signIn(page, who);
  await page.goto('/money/activity');
  const screen = activityList(page);
  const onScreen = (source, ref) => screen.locator(`[data-testid="money-act"][data-source="${source}"][data-ref="${ref}"]`);
  await expect(screen).toBeVisible({ timeout: 30_000 });
  await connectWhenAsked(page, onScreen('venue', txHash));

  // The screen: one row per movement, newest first. The wallet's send and the venue's credit of it are one movement, so
  // they are one row, and an order's fills are one row.
  const orders = new Set(fills.map((f) => f.venueClientOrderId));
  await expect(activityRows(page)).toHaveCount(walletMoves.length + orders.size + partner.length, { timeout: 30_000 });
  const screenTimes = await activityRows(page)
    .locator('time')
    .evaluateAll((els) => els.map((el) => Date.parse(el.getAttribute('datetime'))));
  expect(screenTimes).toEqual([...screenTimes].sort((a, b) => b - a));
  async function screenRow(source, ref, { title, amount, at, label, status }) {
    const row = onScreen(source, ref);
    await expect(row).toHaveCount(1);
    await expect(row.getByTestId('money-act__title')).toHaveText(title);
    await expect(row.getByTestId('money-act__amount')).toHaveText(amount);
    await expect(row.getByTestId('money-act__source')).toHaveText(label);
    await expect(row.locator('time')).toHaveAttribute('datetime', new Date(at).toISOString());
    await expect(row.getByTestId('money-act__status')).toContainText(status);
  }
  for (const d of deposits)
    await screenRow('venue', d.txHash.toLowerCase(), {
      title: 'Deposit to trading account',
      amount: `−${dollars(d.amount)}`,
      at: d.seenAt,
      label: 'Your wallet',
      status: 'Completed',
    });
  const bought = fills.find((f) => f.venueClientOrderId !== convertOrder);
  const boughtRow = screen.locator(`[data-testid="money-act"][data-order="${bought.venueClientOrderId}"]`);
  await expect(boughtRow).toHaveCount(1);
  await expect(boughtRow.getByTestId('money-act__title')).toHaveText(`Bought ${bought.symbol.split('-')[0]}`);
  await expect(boughtRow.getByTestId('money-act__amount')).toHaveText(
    `−${dollars(decimal((units(bought.price) * units(bought.amount) + SCALE - 1n) / SCALE))}`,
  );
  await expect(boughtRow.getByTestId('money-act__source')).toHaveText('Trading account');
  await expect(boughtRow.getByTestId('money-act__status')).toHaveText('Filled');
  for (const p of partner)
    await screenRow('partner', p.txId, {
      title: { deposit: 'Deposit', withdrawal: 'Withdrawal', fee: 'Fee' }[p.kind],
      amount: `${p.direction === 'in' ? '+' : '−'}${dollars(p.amount)} ${p.asset}`,
      at: p.postedAt,
      label: 'Spending account',
      status: 'Completed',
    });
  await expect(page.getByTestId('money-month')).not.toContainText('—');

  // One tap inside, "Where these lines come from": the same movements as each account reports them, unmerged.
  const list = await openAccountLines(page);

  const rows = list.getByTestId('money-act');
  const expected = walletMoves.length + fills.length + deposits.length + partner.length;
  // One list: exactly one row per movement the sources report, and nothing else (no line of our own ledger).
  await expect(rows).toHaveCount(expected, { timeout: 30_000 });
  await expect(list.locator('[data-testid="money-act"][data-source="wallet"]')).toHaveCount(walletMoves.length);
  await expect(list.locator('[data-testid="money-act"][data-source="venue"]')).toHaveCount(fills.length + deposits.length);
  await expect(list.locator('[data-testid="money-act"][data-source="partner"]')).toHaveCount(partner.length);
  // Every row is labelled with its source.
  await expect(list.getByTestId('money-act__source')).toHaveCount(expected);

  /** The one row a source's reference names, with its words, signed amount, local time and source label. */
  async function rowSays(source, ref, { title, amount, at, label, sub = null, kind }) {
    const row = list.locator(`[data-testid="money-act"][data-source="${source}"][data-ref="${ref}"]`);
    await expect(row).toHaveCount(1);
    await expect(row).toHaveAttribute('data-kind', kind);
    await expect(row.getByTestId('money-act__title')).toHaveText(title);
    await expect(row.locator('[data-direction]').first()).toHaveText(amount);
    await expect(row.getByTestId('money-act__time').locator('time')).toHaveAttribute('datetime', new Date(at).toISOString());
    await expect(row.getByTestId('money-act__time')).toHaveText(await localTime(page, at));
    await expect(row.getByTestId('money-act__source')).toHaveText(label);
    await expect(row.getByTestId('money-act__status')).toHaveText('Completed');
    if (sub) await expect(row.getByTestId('money-act__sub').first()).toHaveText(sub);
    return row;
  }

  // Wallet: what it received and what it sent, on its network, as the chain's indexer has them.
  for (const move of walletMoves) {
    const amount = decimal((move.raw * SCALE) / 10n ** BigInt(move.decimals));
    await rowSays('wallet', move.ref, {
      kind: move.direction === 'in' ? 'transfer_in' : 'transfer_out',
      title: move.direction === 'in' ? 'Received in your wallet' : 'Sent from your wallet',
      amount: `${move.direction === 'in' ? '+' : '−'}${shown(amount)} ${move.asset}`,
      at: move.at,
      label: `Your wallet on ${NETWORK}`,
    });
  }

  // Venue: the deposit it credited and the fill, as the venue records them, with what was paid and the fee.
  const venueLabel = `Your venue account on ${venueName}`;
  for (const d of deposits)
    await rowSays('venue', d.txHash.toLowerCase(), {
      kind: 'deposit',
      title: 'Deposit to your venue account',
      amount: `+${shown(d.amount)} ${d.asset}`,
      at: d.seenAt,
      label: venueLabel,
    });
  // A fill of the conversion's order is a convert, named for what it converted; the buy's fill is a trade.
  for (const f of fills) {
    const [base, quote] = f.symbol.split('-');
    const paid = decimal((units(f.price) * units(f.amount) + SCALE - 1n) / SCALE);
    const fee = units(f.venueFee) + units(f.builderFee);
    const feeText = fee === 0n ? '' : ` · ${fee < 0n ? 'Rebate' : 'Fee'} ${shown(decimal(fee < 0n ? -fee : fee))} ${f.feeAsset}`;
    const converted = f.venueClientOrderId === convertOrder;
    await rowSays('venue', f.fillId, {
      kind: converted ? 'convert' : 'trade',
      title: converted ? `Converted ${quote} to ${base}` : `${f.side === 'buy' ? 'Bought' : 'Sold'} ${base}`,
      amount: `${f.side === 'buy' ? '+' : '−'}${shown(f.amount)} ${base}`,
      at: f.filledAt,
      label: venueLabel,
      sub: `${f.side === 'buy' ? 'Paid' : 'Got'} ${shown(paid)} ${quote}${feeText}`,
    });
  }
  // Partner: each move it reports, named with the partner.
  // The partner reports exactly the pay-in (a deposit), the payout (a withdrawal) and the fee of this setup.
  expect(partner.map((p) => [p.kind, p.direction, p.amount, p.asset]).sort()).toEqual(
    [
      ['deposit', 'in', PARTNER_IN, 'USDT'],
      ['withdrawal', 'out', PARTNER_OUT, 'USDT'],
      ['fee', 'out', PARTNER_FEE, 'USDT'],
    ].sort(),
  );
  const PARTNER_TITLE = { deposit: 'Deposit', withdrawal: 'Withdrawal', fee: 'Fee' };
  for (const p of partner)
    await rowSays('partner', p.txId, {
      kind: p.kind,
      title: PARTNER_TITLE[p.kind],
      amount: `${p.direction === 'in' ? '+' : '−'}${shown(p.amount)} ${p.asset}`,
      at: p.postedAt,
      label: `Your account at ${PARTNER_BANK}`,
    });

  // Every movement is filed under one of the six types the list names, and each of the six is here: the wallet's
  // transfers, the venue's deposit, trade and convert, the partner's deposit, withdrawal and its fee (other).
  const typeOf = (kind) => ({ transfer_in: 'transfer', transfer_out: 'transfer', fee: 'other' })[kind] ?? kind;
  const typed = await rows.evaluateAll((els) => els.map((el) => [el.getAttribute('data-kind'), el.getAttribute('data-type')]));
  for (const [kind, type] of typed) expect(type, `a ${kind} line's type`).toBe(typeOf(kind));
  expect([...new Set(typed.map(([, type]) => type))].sort()).toEqual([...TYPES].sort());

  // One list, newest first across the sources.
  const times = await rows.locator('time').evaluateAll((els) => els.map((el) => Date.parse(el.getAttribute('datetime'))));
  expect(times).toEqual([...times].sort((a, b) => b - a));
  // Each source's note names where its lines were read.
  await expect(list.locator('[data-testid="money-source-note"][data-source="wallet"]')).toHaveText(
    /^Your wallet’s transfers, read from the chain at block \d+\. Network fees your wallet paid aren’t listed\.$/,
  );
  await expect(list.locator('[data-testid="money-source-note"][data-source="venue"]')).toContainText(`as ${venueName} reports them at`);
  await expect(list.locator('[data-testid="money-source-note"][data-source="partner"]')).toHaveText(
    `Your account’s movements, as ${PARTNER_BANK} reports them.`,
  );

  // Money: the list's per-source totals are the movements each source reports, and our own ledger posted nothing.
  const sum = (texts) =>
    texts.reduce((acc, text) => {
      const [signed, asset] = text.trim().split(/\s+/);
      const v = units(signed.replace('+', '').replace('−', '-').replaceAll(',', ''));
      acc[asset] = (acc[asset] ?? 0n) + v;
      return acc;
    }, {});
  const amountsOf = (source) =>
    list.locator(`[data-testid="money-act"][data-source="${source}"] [data-testid="money-act__amount"] [data-direction]`).allInnerTexts();
  const venueSum = sum(await amountsOf('venue'));
  expect(venueSum.USDC).toBe(deposits.reduce((acc, d) => acc + units(d.amount), 0n));
  expect(venueSum.BTC).toBe(fills.reduce((acc, f) => acc + (f.side === 'buy' ? 1n : -1n) * units(f.amount), 0n));
  const partnerSum = sum(await amountsOf('partner'));
  expect(partnerSum.USDT).toBe(partner.reduce((acc, p) => acc + (p.direction === 'in' ? 1n : -1n) * units(p.amount), 0n));

  // Export CSV downloads the list as shown, one line per row (a trade row here is one fill), each with its source's own
  // reference, and each trade line carries its market, side, price, size, fees and realised result as the venue sent them.
  const sheet = await exportedCsv(page, list);
  expect(sheet.name).toMatch(/^intafaced-activity-\d{4}-\d{2}-\d{2}\.csv$/);
  expect(sheet.head).toEqual([
    'Date (UTC)',
    'Activity',
    'Source',
    'Direction',
    'Asset',
    'Amount',
    'Status',
    'Reference',
    'Market',
    'Side',
    'Price',
    'Size',
    'Venue fee',
    'Builder fee',
    'Fee asset',
    'Realised PnL',
  ]);
  const shownRefs = await rows.evaluateAll((els) => els.map((el) => el.getAttribute('data-ref')));
  expect(sheet.rows.map((r) => r[7])).toEqual(shownRefs);
  for (const f of fills) {
    const line = sheet.rows.find((r) => r[7] === f.fillId);
    expect(line, `fill ${f.fillId} in the file`).toBeTruthy();
    expect(line.slice(3, 6)).toEqual([
      f.side === 'buy' ? 'in' : 'out',
      f.symbol.split('-')[0],
      `${f.side === 'buy' ? '' : '-'}${f.amount}`,
    ]);
    expect(line[0]).toBe(new Date(f.filledAt).toISOString());
    expect(line.slice(8, 15)).toEqual([f.symbol, f.side, f.price, f.amount, f.venueFee, f.builderFee, f.feeAsset]);
    expect(line[15]).toBe(f.realisedPnl ?? '');
  }
  expect(await (await api(who)).balances()).toEqual(ledgerStart);
});

/** Clicks Export CSV in `scope` and reads the downloaded file: its name, header and rows (no quoted commas in these values). */
async function exportedCsv(page, scope) {
  const download = page.waitForEvent('download');
  await scope.getByRole('button', { name: 'Export CSV', exact: true }).click();
  const file = await download;
  const text = readFileSync(await file.path(), 'utf8');
  expect(text.startsWith('\uFEFF'), 'the file opens as UTF-8 in a spreadsheet').toBe(true);
  const [head, ...rows] = text
    .slice(1)
    .replace(/\r\n$/, '')
    .split('\r\n')
    .map((line) => line.split(','));
  return { name: file.suggestedFilename(), head, rows };
}

/** The partner's own record for this person, with the bank asked for a filter (`accountId`, `taxYear`): status and body. */
async function partnerAsked(who, filter) {
  const session = await api(who);
  const input = encodeURIComponent(JSON.stringify({ limit: 200, ...filter }));
  return session.get(`/api/bank/trpc/activity.list?input=${input}`);
}

test(`${J} #2 filters by date, asset, type, account, address and year on the launch model, and sorts; tries the tax year: the list narrows, the year by UTC calendar year, an asset chip is removable and an unknown coin reads as empty, the tax year is refused by name`, async ({
  browser,
  stepPicture,
}) => {
  test.setTimeout(240_000);
  const { account: who, walletKey, owner, txHash } = state();
  // A zone 13 hours ahead of UTC, so a local year would not pass for the UTC one.
  const page = await (await browser.newContext({ baseURL: ORIGIN, timezoneId: 'Pacific/Auckland' })).newPage();
  const session = await api(who);
  const door = await session.get('/api/v1/venue/status');
  expect(door.status, JSON.stringify(door.body)).toBe(200);
  const depositAddress = door.body.deposit.address.toLowerCase();

  // Each source's own record. The wallet's one transfer out went to the venue's deposit address: the chain's indexer
  // names each transfer's own parties, which is what the address filter reads.
  const chain = await walletRecord(who, owner);
  const outs = chain.rows.flatMap((row) => row.transfers.filter((t) => t.direction === 'out').map((t) => ({ row, t })));
  expect(outs.map(({ row, t }) => [row.hash.toLowerCase(), t.from?.toLowerCase(), t.to?.toLowerCase()])).toEqual([
    [txHash, owner, depositAddress],
  ]);
  const deposits = (await venueRecord(owner, '/deposits')).value;
  const partner = await partnerRecord(who);
  expect(partner).toHaveLength(3);
  // The bank's own answer for the partner's main account is the partner's three lines: this person has no other account.
  const main = await partnerAsked(who, { accountId: 'main' });
  expect(main.status, JSON.stringify(main.body).slice(0, 300)).toBe(200);
  expect(main.body.result.data.items.map((i) => i.txId).sort()).toEqual(partner.map((p) => p.txId).sort());

  await installTestWallet(page, { chainId: CHAIN_ID, privateKey: walletKey, rpcUrl: testChain().gateUrl });
  await signIn(page, who);
  await page.goto('/money/activity');
  const list = activityList(page);
  await expect(list).toBeVisible({ timeout: 30_000 });
  const fromVenue = list.locator('[data-testid="money-act"][data-source="venue"]').first();
  await connectWhenAsked(page, fromVenue);
  const rows = activityRows(page);
  const empty = list.locator('[data-testid="money-state"][data-kind="empty"]');
  const seen = () =>
    rows.evaluateAll((els) =>
      els.map((el) => ({
        key: `${el.getAttribute('data-source')}:${el.getAttribute('data-ref')}`,
        source: el.getAttribute('data-source'),
        type: el.getAttribute('data-type'),
        at: el.querySelector('time')?.getAttribute('datetime') ?? '',
        amount: el.querySelector('[data-testid="money-act__amount"] [data-direction]')?.textContent ?? '',
      })),
    );
  const keys = async () => (await seen()).map((r) => r.key).sort();
  // Every source read: what the wallet received (its send to the venue is the venue deposit's one row), the venue's lines
  // and the partner's three.
  await expect(list.locator('[data-testid="money-act"][data-source="wallet"]')).toHaveCount(1, { timeout: 30_000 });
  await expect(list.locator('[data-testid="money-act"][data-source="partner"]')).toHaveCount(3, { timeout: 30_000 });
  await expect(list.locator('[data-testid="money-act"][data-source="venue"]')).not.toHaveCount(0);
  const everything = await seen();
  const all = everything.map((r) => r.key).sort();
  const bar = page.getByRole('search', { name: 'Search activity', exact: true });
  const clear = async () => {
    const sheet = await openActivityFilters(page);
    await sheet.getByRole('button', { name: 'Clear', exact: true }).click();
    await expect.poll(keys).toEqual(all);
  };

  // Type: Deposits keeps exactly what came in or went to an account: the venue's deposit, what the wallet received, and the
  // partner's pay-in and payout.
  await page.getByRole('button', { name: 'Deposits', exact: true }).click();
  await expect
    .poll(keys)
    .toEqual(
      [
        ...deposits.map((d) => `venue:${d.txHash.toLowerCase()}`),
        ...new Set(
          chain.rows.filter((row) => row.transfers.some((t) => t.direction === 'in')).map((row) => `wallet:${row.hash.toLowerCase()}`),
        ),
        ...partner.filter((p) => p.kind === 'deposit' || p.kind === 'withdrawal').map((p) => `partner:${p.txId}`),
      ].sort(),
    );
  for (const row of await seen()) expect(row.type).toBe('deposits');
  await clear();
  // Money out keeps only what went out.
  await bar.getByRole('combobox', { name: 'In or out', exact: true }).selectOption('out');
  await expect.poll(keys).toEqual(
    everything
      .filter((r) => r.amount.startsWith('−'))
      .map((r) => r.key)
      .sort(),
  );
  await clear();

  // Date: from the day after the newest line, nothing; from the oldest line's day, everything. Days are in this device's
  // clock, as the list reads them, and come from the lines' own times, never the wall clock: a run that crosses midnight
  // in this zone (Auckland's midnight is 11:00 UTC) reads the same days.
  const lineDays = await page.evaluate(
    (ats) => {
      const ms = ats.map((at) => Date.parse(at));
      if (ms.length === 0 || !ms.every(Number.isFinite)) return null;
      const newest = new Date(Math.max(...ms));
      const after = new Date(newest.getFullYear(), newest.getMonth(), newest.getDate() + 1);
      return { first: new Date(Math.min(...ms)).toLocaleDateString('en-CA'), after: after.toLocaleDateString('en-CA') };
    },
    everything.map((r) => r.at),
  );
  expect(lineDays, 'every line carries its time').not.toBeNull();
  const dates = await openActivityFilters(page);
  await dates.getByLabel('From', { exact: true }).fill(lineDays.after);
  await expect(empty).toContainText('Nothing matches these filters.');
  await expect(rows).toHaveCount(0);
  await dates.getByLabel('From', { exact: true }).fill(lineDays.first);
  await expect.poll(keys).toEqual(all);
  await showActivity(page);
  await clear();

  // Sort: oldest first puts the earliest line at the top, newest first at the bottom.
  const times = everything.map((r) => Date.parse(r.at));
  const newest = (await openActivityFilters(page)).getByRole('switch', { name: 'Newest first', exact: true });
  await newest.click();
  await expect.poll(async () => (await seen()).map((r) => Date.parse(r.at))).toEqual([...times].sort((a, b) => a - b));
  await newest.click();
  await expect.poll(async () => (await seen()).map((r) => Date.parse(r.at))).toEqual([...times].sort((a, b) => b - a));
  await showActivity(page);

  // Account: each of the person's accounts keeps only its own lines; the partner account's are the bank's answer for it.
  const account = bar.getByRole('combobox', { name: 'Account', exact: true });
  const bySource = (source) =>
    everything
      .filter((r) => r.source === source)
      .map((r) => r.key)
      .sort();
  // The deposit left the wallet for the trading account, so both accounts hold it.
  await account.selectOption({ label: 'Wallet' });
  await expect.poll(keys).toEqual([...bySource('wallet'), ...deposits.map((d) => `venue:${d.txHash.toLowerCase()}`)].sort());
  await account.selectOption({ label: 'Trading' });
  await expect.poll(keys).toEqual(bySource('venue'));
  const askedMain = page.waitForRequest(
    (r) => r.url().includes('activity.list') && decodeURIComponent(r.url()).includes('"accountId":"main"'),
  );
  await account.selectOption({ label: 'Spending' });
  await askedMain;
  await expect.poll(keys).toEqual(main.body.result.data.items.map((i) => `partner:${i.txId}`).sort());
  await account.selectOption('');
  await expect.poll(keys).toEqual(all);

  // Year: a UTC calendar year. The screen asks the bank for the partner's lines of one year by number, and keeps the
  // wallet's and the venue's by the UTC year each source gives; the bank keeps exactly the partner lines whose UTC year it
  // is, in every year asked.
  // The lines' own UTC year, never the wall clock's, so a run across the UTC new year reads the same year.
  const thisYear = new Date(Math.max(...everything.map((r) => Date.parse(r.at)))).getUTCFullYear();
  for (const r of everything) expect(new Date(r.at).getUTCFullYear(), `${r.key} moved in one UTC year`).toBe(thisYear);
  for (const asked of [thisYear, thisYear - 1, thisYear + 1]) {
    const kept = await partnerAsked(who, { year: asked });
    expect(kept.status, JSON.stringify(kept.body).slice(0, 300)).toBe(200);
    const want = partner.filter((p) => new Date(p.postedAt).getUTCFullYear() === asked).map((p) => p.id);
    expect(kept.body.result.data.items.map((i) => i.id).sort(), `UTC year ${asked}`).toEqual(want.sort());
  }
  // The year's edges are the UTC ones, to the millisecond, on the partner's record too: a range that ends just before
  // 1 January 00:00 UTC, or starts at the next one, leaves nothing of the year and is refused; a range that touches the
  // first or the last millisecond of the UTC year is answered. A year in any other zone moves at least one edge.
  const edge = async (range) => (await partnerAsked(who, { year: thisYear, ...range })).status;
  expect(await edge({ to: `${thisYear - 1}-12-31T23:59:59.999Z` }), 'ends before the UTC year').toBe(400);
  expect(await edge({ to: `${thisYear}-01-01T00:00:00.000Z` }), 'touches its first UTC millisecond').toBe(200);
  expect(await edge({ from: `${thisYear}-12-31T23:59:59.999Z` }), 'touches its last UTC millisecond').toBe(200);
  expect(await edge({ from: `${thisYear + 1}-01-01T00:00:00.000Z` }), 'starts after the UTC year').toBe(400);
  const askedFor = (y) =>
    page.waitForRequest((r) => r.url().includes('activity.list') && decodeURIComponent(r.url()).includes(`"year":${y}`));
  const year = bar.getByRole('combobox', { name: 'Year', exact: true });
  const asks = askedFor(thisYear);
  await year.selectOption(String(thisYear));
  await asks;
  await expect.poll(keys).toEqual(all);
  const asksLast = askedFor(thisYear - 1);
  await year.selectOption(String(thisYear - 1));
  await asksLast;
  await expect(empty).toContainText('Nothing matches these filters.');
  await expect(rows).toHaveCount(0);
  // The tax year is offered and refused by name while its start date is unset: disabled on the screen, and the bank
  // refuses it by name for this person, whose record is the partner's, so the disabled option is not the only guard.
  await expect(year.locator('option', { hasText: 'Tax year: not set up' })).toHaveAttribute('disabled', '');
  const taxYear = await partnerAsked(who, { taxYear: thisYear });
  expect(taxYear.status, JSON.stringify(taxYear.body).slice(0, 300)).toBe(412);
  expect(JSON.stringify(taxYear.body)).toContain('portfolio.tax_year_start_unset');
  await year.selectOption('');
  await expect.poll(keys).toEqual(all);

  // Address: part of the venue's deposit address, in capitals, keeps the one transfer the wallet sent there; an address
  // nothing went to keeps nothing.
  const part = depositAddress.slice(6, 22);
  const address = (await openActivityFilters(page)).getByLabel('Withdrawal address', { exact: true });
  await address.fill(part.toUpperCase());
  await expect.poll(keys).toEqual([`venue:${txHash}`]);
  await expect(rows.first().getByTestId('money-act__title')).toHaveText('Deposit to trading account');
  await address.fill('0xabcdef0123456789');
  await expect(empty).toContainText('Nothing matches these filters.');
  await showActivity(page);
  await clear();

  // Asset: a removable chip; a coin the person never held reads as empty, not as an error.
  await page.goto('/money/activity?tab=all&asset=BTC');
  await connectWhenAsked(page, fromVenue);
  await expect(rows).not.toHaveCount(0, { timeout: 30_000 });
  for (const r of await seen()) expect(r.source, 'only the venue moved BTC').toBe('venue');
  expect((await seen()).length).toBe(everything.filter((r) => r.source === 'venue' && r.type !== 'deposits').length);
  await page.getByRole('button', { name: 'Remove the BTC filter', exact: true }).click();
  await expect(page).not.toHaveURL(/asset=/);
  await page.goto('/money/activity?tab=all&asset=ZZZ');
  await connectWhenAsked(page, empty);
  await expect(empty).toContainText('Nothing matches these filters.', { timeout: 30_000 });
  await expect(list.locator('[data-slot="state-block"][data-kind="error"]')).toHaveCount(0);
  await expect(rows).toHaveCount(0);
  await stepPicture(page);
  await page.context().close();
});

test(`${J} #4 opens an entry on the launch model: both legs of a venue fill, and any hold and release, as one linked group by the venue's reference, and from a purchase a link to the coin`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(240_000);
  const { account: who, walletKey, owner, buyKey, buyOrder } = state();
  /** The venue's own record of the buy: its fills, and the order as the venue keeps it. */
  const venueOrder = async () => ({
    fills: (await venueRecord(owner, '/fills', { since: new Date(0).toISOString() })).value.filter(
      (f) => f.venueClientOrderId === buyOrder,
    ),
    order: (await venueRecord(owner, '/order-by-client-id', { venueClientOrderId: buyOrder })).value,
  });
  const before = await venueOrder();
  expect(before.fills.length, 'the venue filled part of the buy').toBeGreaterThan(0);
  expect(before.order.status, 'the venue keeps the rest of the buy on its book').toBe('partially_filled');
  expect(units(before.order.locked), 'the venue holds quote for the rest').toBeGreaterThan(0n);
  const [base, quote] = before.order.symbol.split('-');
  /** What one leg of the group shows: the venue's figure, signed, with its asset. */
  const signed = (up, value, asset) => `${up ? '+' : '−'}${shown(value)} ${asset}`;
  /** Both legs of each fill and its fee as the venue records them, then what it held for the whole order (limit × amount). */
  const expected = (record) => [
    ...record.fills.flatMap((f) => {
      const fee = units(f.venueFee) + units(f.builderFee);
      const paid = decimal((units(f.price) * units(f.amount) + SCALE - 1n) / SCALE);
      return [
        ['received', f.fillId, signed(true, f.amount, base)],
        ['paid', f.fillId, signed(false, paid, quote)],
        ...(fee === 0n ? [] : [[fee < 0n ? 'rebate' : 'fee', f.fillId, signed(fee < 0n, decimal(fee < 0n ? -fee : fee), f.feeAsset)]]),
      ];
    }),
    ['held', buyOrder, signed(false, decimal((units(record.order.price) * units(record.order.amount) + SCALE - 1n) / SCALE), quote)],
  ];

  await installTestWallet(page, { chainId: CHAIN_ID, privateKey: walletKey, rpcUrl: testChain().gateUrl });
  await signIn(page, who);
  await page.goto('/money/activity');
  const screen = activityList(page);
  await expect(screen).toBeVisible({ timeout: 30_000 });
  const entryRow = screen.locator(`[data-testid="money-act"][data-order="${buyOrder}"]`);
  await connectWhenAsked(page, entryRow);

  // The screen's own entry: what the fill paid and brought, what the venue set aside for the order and still holds, and
  // the coin's page.
  await entryRow.getByRole('button', { name: `Bought ${base}`, exact: true }).click();
  const panel = page.getByTestId('money-entry');
  const exact = (value, asset) => `${asset.startsWith('USD') ? dollars(value) : shown(value)} ${asset}`;
  const spent = before.fills.reduce((sum, f) => sum + (units(f.price) * units(f.amount) + SCALE - 1n) / SCALE, 0n);
  const setAside = decimal((units(before.order.price) * units(before.order.amount) + SCALE - 1n) / SCALE);
  await expect(panel.getByRole('heading', { name: `Bought ${base}`, exact: true })).toBeVisible();
  await expect(panel).toContainText(`Paid${exact(decimal(spent), quote)}`);
  await expect(panel).toContainText(`Received${exact(before.order.filled, base)}`);
  await expect(panel).toContainText(
    `${exact(setAside, quote)} set aside, ${exact(before.order.locked, before.order.lockedAsset)} still held`,
  );
  await expect(panel.getByRole('link', { name: /, its page$/ })).toHaveAttribute('href', `/coin/${base}`);
  await stepPicture();

  // Catches: the address in a wallet line's record running off a phone's screen (#16809); the text is whole in the page
  // either way, so only its painted place tells.
  const size = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/money/activity');
  const arrived = activityRows(page).and(page.locator('[data-source="wallet"][data-kind="transfer_in"]')).first();
  await connectWhenAsked(page, arrived);
  await arrived.getByRole('button').first().click();
  const from = page.getByTestId('money-entry').getByText(/^From 0x[0-9a-f]{40}$/i);
  await expect(from).toBeVisible();
  const outside = await from.evaluate((el) => {
    const box = el.closest('.app-box').getBoundingClientRect();
    const text = el.firstChild;
    return [...text.data].filter((_, i) => {
      const range = document.createRange();
      range.setStart(text, i);
      range.setEnd(text, i + 1);
      const r = range.getBoundingClientRect();
      return r.left < box.left || r.right > box.right || r.top < box.top || r.bottom > box.bottom;
    });
  });
  expect(outside.join(''), "the characters of the sender's address outside its box").toBe('');
  await page.setViewportSize(size);

  // One tap inside, each part of the order under the venue's own references.
  const list = await openAccountLines(page);
  const row = list.locator(`[data-testid="money-act"][data-source="venue"][data-ref="${before.fills[0].fillId}"]`);
  await expect(row).toHaveCount(1, { timeout: 30_000 });

  // Opening the fill shows its order's parts as one group, under the venue's references for the fill and its order.
  const open = row.getByRole('button', { name: `Bought ${base}`, exact: true });
  await expect(open).toHaveAttribute('aria-expanded', 'false');
  await open.click();
  await expect(open).toHaveAttribute('aria-expanded', 'true');
  const group = list.getByRole('region', { name: 'Parts of this order', exact: true });
  await expect(group).toHaveCount(1);
  await expect(group.locator('[data-label="fill-reference"]')).toHaveText(`Fill reference ${before.fills[0].fillId}`);
  await expect(group.locator('[data-label="order-reference"]')).toHaveText(`Order reference ${buyOrder}`);
  const parts = group.getByTestId('money-act__part');
  /** The group's parts as shown: which part, the venue reference it carries, and its signed amount. */
  const shownParts = () =>
    parts.evaluateAll((els) =>
      els.map((el) => [
        el.getAttribute('data-part'),
        (el.querySelector('code')?.textContent ?? '').trim(),
        (el.querySelector('[data-direction]')?.textContent ?? '').trim(),
      ]),
    );
  // While the order rests: both legs of each fill (the coin it brought and the quote it paid, from the hold), any fee, and
  // the quote the venue holds for the whole order, with what it still holds for the rest named as the venue says.
  await expect.poll(shownParts, { timeout: 30_000 }).toEqual(expected(before));
  await expect(group.locator('[data-label="still-held"]')).toHaveText(
    `The venue still holds ${shown(before.order.locked)} ${before.order.lockedAsset} for the rest of this order.`,
  );

  // The wallet cancels the rest of the order on the venue: the group shows the hold released, as the venue records it.
  await signOnVenue(walletKey, { kind: 'cancel_order', symbol: before.order.symbol, clientOrderKey: buyKey });
  await expect.poll(async () => (await venueOrder()).order.status, { timeout: 30_000 }).toBe('canceled');
  const after = await venueOrder();
  expect(units(after.order.locked)).toBe(0n);
  const released = decimal((units(after.order.price) * units(after.order.remaining) + SCALE - 1n) / SCALE);
  expect(units(released), 'what the venue held for the rest came back').toBe(units(before.order.locked));
  await expect.poll(shownParts, { timeout: 30_000 }).toEqual([...expected(after), ['released', buyOrder, signed(true, released, quote)]]);
  await expect(group.locator('[data-label="still-held"]')).toHaveCount(0);
  await expect(parts.filter({ hasText: 'Held for the order' })).toHaveCount(1);
  await expect(parts.filter({ hasText: 'Paid from the hold' })).toHaveCount(after.fills.length);
  await expect(parts.filter({ hasText: 'Released when the order was cancelled' })).toHaveCount(1);

  // From a purchase, a link to the coin bought.
  const coin = group.getByRole('link', { name: `See ${base} history`, exact: true });
  await expect(coin).toHaveAttribute('href', `/coin/${base}`);
  await coin.click();
  await expect(page).toHaveURL(new RegExp(`/coin/${base}($|[/?#])`));
});

/** Exact `a * b` rounded half-up to 18 decimal places, matching VenueKit's `fillTotal`. */
const mulHalfUp = (a, b) => (units(a) * units(b) + SCALE / 2n) / SCALE;
/** Exact `a / b` rounded half-up to 18 decimal places, matching `groupVenueFillsByOrder`. */
const divHalfUp = (a, b) => (a * SCALE + b / 2n) / b;
/** Exact text `VenueFeeCell` renders for one venue fee decimal string. */
function venueFeeText(value) {
  const v = units(value);
  if (v === 0n) return 'Zero fee';
  if (v < 0n) return `Venue rebate ${decimal(-v)}`;
  return value;
}
const ORDER_TYPE_WORD = {
  limit: 'Limit',
  market: 'Market',
  stop: 'Stop',
  stop_limit: 'Stop limit',
  take_profit: 'Take profit',
  trailing_stop: 'Trailing stop',
};

test(`${J} #3 reads a traded order on the launch model: its lines share one row, a cancelled order is one row, a resting order shows as Set aside`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(240_000);
  const { account: who, walletKey, owner, ledgerStart, seller: savedSeller } = state();
  const seller = savedSeller ?? `${J}-${process.env.JOURNEY_RUN_ID ?? 'local'}-${owner.slice(2, 10)}`;
  const { displayName: venueName } = await venueInfo();
  const venueLabel = `Your venue account on ${venueName}`;

  // A fresh TEST spot market of this step's own (empty book, so no other journey's resting orders can collide with ours).
  const market = await ownSpotMarket(J, 'PF', 'A');
  const seededBase = await testVenue('/test/deposit', {
    account: await venueAccount(otherTraderKey(seller).address),
    asset: market.base,
    amount: '10',
    depositRef: `seed:${seller}:${market.base}`,
  });
  expect(seededBase.status, JSON.stringify(seededBase.body)).toBe(200);
  const multiPrice = '10';
  const restPrice = '8';
  const cancelPrice = '7';

  // 1) A GTC limit buy of 2 base at 10 USDC filled in TWO separate IOC sells of 1 base each by the other TEST trader.
  const multiKey = `order:${owner}:${market.symbol.toLowerCase()}:pf3m${randomBytes(4).toString('hex')}`;
  const multiPlaced = await signOnVenue(walletKey, {
    kind: 'place_order',
    symbol: market.symbol,
    side: 'buy',
    type: 'limit',
    amount: '2',
    price: multiPrice,
    timeInForce: 'GTC',
    reduceOnly: false,
    clientOrderKey: multiKey,
    builderFee: null,
  });
  expect(multiPlaced.definite && multiPlaced.accepted, JSON.stringify(multiPlaced)).toBe(true);
  const multiOrder = multiPlaced.order.venueClientOrderId;
  expect(multiOrder, 'multi-fill order has a venue client order id').toBeTruthy();

  for (const part of [1, 2]) {
    const hit = await otherTraderRun(seller, {
      kind: 'place_order',
      symbol: market.symbol,
      side: 'sell',
      type: 'limit',
      amount: '1',
      price: multiPrice,
      timeInForce: 'IOC',
      reduceOnly: false,
      clientOrderKey: `order:${seller}:pf3m-hit-${part}-${randomBytes(4).toString('hex')}`,
      builderFee: null,
    });
    expect(hit.definite && hit.accepted, JSON.stringify(hit)).toBe(true);
  }
  const multiFillsRead = async () =>
    (await venueRecord(owner, '/fills', { since: new Date(0).toISOString() })).value.filter((f) => f.venueClientOrderId === multiOrder);
  await expect.poll(async () => (await multiFillsRead()).length, { timeout: 30_000 }).toBe(2);
  const multiFills = await multiFillsRead();
  const multiRecord = (await venueRecord(owner, '/order-by-client-id', { venueClientOrderId: multiOrder })).value;
  expect(multiRecord.status).toBe('filled');

  // 2) A resting GTC limit buy on our own market with nothing selling into it: stays open with USDC set aside.
  const restKey = `order:${owner}:${market.symbol.toLowerCase()}:pf3r${randomBytes(4).toString('hex')}`;
  const restPlaced = await signOnVenue(walletKey, {
    kind: 'place_order',
    symbol: market.symbol,
    side: 'buy',
    type: 'limit',
    amount: '1',
    price: restPrice,
    timeInForce: 'GTC',
    reduceOnly: false,
    clientOrderKey: restKey,
    builderFee: null,
  });
  expect(restPlaced.definite && restPlaced.accepted, JSON.stringify(restPlaced)).toBe(true);
  const restingOrder = restPlaced.order.venueClientOrderId;
  const restingRecord = (await venueRecord(owner, '/order-by-client-id', { venueClientOrderId: restingOrder })).value;
  expect(restingRecord.status).toBe('open');
  expect(units(restingRecord.filled)).toBe(0n);
  expect(units(restingRecord.locked)).toBeGreaterThan(0n);

  // 3) A GTC limit buy placed and cancelled with nothing filled.
  const cancelKey = `order:${owner}:${market.symbol.toLowerCase()}:pf3c${randomBytes(4).toString('hex')}`;
  const cancelPlaced = await signOnVenue(walletKey, {
    kind: 'place_order',
    symbol: market.symbol,
    side: 'buy',
    type: 'limit',
    amount: '1',
    price: cancelPrice,
    timeInForce: 'GTC',
    reduceOnly: false,
    clientOrderKey: cancelKey,
    builderFee: null,
  });
  expect(cancelPlaced.definite && cancelPlaced.accepted, JSON.stringify(cancelPlaced)).toBe(true);
  const cancelledOrder = cancelPlaced.order.venueClientOrderId;
  const cancelSent = await signOnVenue(walletKey, { kind: 'cancel_order', symbol: market.symbol, clientOrderKey: cancelKey });
  expect(cancelSent.definite && cancelSent.accepted, JSON.stringify(cancelSent)).toBe(true);
  await expect
    .poll(async () => (await venueRecord(owner, '/order-by-client-id', { venueClientOrderId: cancelledOrder })).value.status, {
      timeout: 30_000,
    })
    .toBe('canceled');
  const cancelledRecord = (await venueRecord(owner, '/order-by-client-id', { venueClientOrderId: cancelledOrder })).value;
  expect(units(cancelledRecord.filled)).toBe(0n);
  expect(units(cancelledRecord.locked)).toBe(0n);

  run.write({ multiOrder, restingOrder, cancelledOrder });

  // The screen, with the wallet connected: one row for the traded order, one for the cancelled one, one resting as Set aside.
  await installTestWallet(page, { chainId: CHAIN_ID, privateKey: walletKey, rpcUrl: testChain().gateUrl });
  await signIn(page, who);
  await page.goto('/money/activity');
  const screen = activityList(page);
  await expect(screen).toBeVisible({ timeout: 30_000 });
  const onScreen = (order) => screen.locator(`[data-testid="money-act"][data-order="${order}"]`);
  await connectWhenAsked(page, onScreen(multiOrder));
  for (const [order, title, amount, status] of [
    [multiOrder, `Bought ${market.base}`, `−${dollars('20')}`, 'Filled'],
    [cancelledOrder, `${market.base} limit buy, cancelled`, `${dollars(cancelPrice)} USDC`, 'Cancelled'],
    [restingOrder, `${market.base} limit buy, resting`, `${dollars(restingRecord.locked)} USDC`, 'Set aside'],
  ]) {
    await expect(onScreen(order), title).toHaveCount(1, { timeout: 30_000 });
    await expect(onScreen(order).getByTestId('money-act__title')).toHaveText(title);
    await expect(onScreen(order).getByTestId('money-act__amount')).toHaveText(amount);
    await expect(onScreen(order).getByTestId('money-act__status')).toHaveText(status);
  }
  await stepPicture();

  // One tap inside, the same three orders as the venue reports them, with their references.
  const list = await openAccountLines(page);

  // Traded order: all 2 fills share ONE row, with summed base, summed quote paid and fee, and both fills inside its parts.
  const multiRow = list.locator(`[data-testid="money-act"][data-source="venue"][data-order="${multiOrder}"]`);
  await expect(multiRow).toHaveCount(1, { timeout: 30_000 });
  const totalBase = decimal(multiFills.reduce((sum, f) => sum + units(f.amount), 0n));
  const totalPaid = decimal(multiFills.reduce((sum, f) => sum + (units(f.price) * units(f.amount) + SCALE - 1n) / SCALE, 0n));
  const totalFee = multiFills.reduce((sum, f) => sum + units(f.venueFee) + units(f.builderFee), 0n);
  const feeSuffix =
    totalFee === 0n
      ? ''
      : ` · ${totalFee < 0n ? 'Rebate' : 'Fee'} ${shown(decimal(totalFee < 0n ? -totalFee : totalFee))} ${multiFills[0].feeAsset}`;
  await expect(multiRow.getByTestId('money-act__title')).toHaveText(`Bought ${market.base}`);
  await expect(multiRow.locator('[data-direction]').first()).toHaveText(`+${shown(totalBase)} ${market.base}`);
  await expect(multiRow.getByTestId('money-act__sub').first()).toHaveText(
    `${multiFills.length} fills · Paid ${shown(totalPaid)} USDC${feeSuffix}`,
  );
  await expect(multiRow.getByTestId('money-act__source')).toHaveText(venueLabel);
  await expect(multiRow.getByTestId('money-act__ref')).toHaveText(`Reference ${multiOrder}`);
  await expect(multiRow.getByTestId('money-act__status')).toHaveText('Completed');

  // Opening the grouped traded order reveals both individual fills under the shared order reference.
  await multiRow.getByRole('button', { name: `Bought ${market.base}`, exact: true }).click();
  const multiParts = list.getByRole('region', { name: 'Parts of this order', exact: true });
  await expect(multiParts.locator('[data-label="order-reference"]')).toHaveText(`Order reference ${multiOrder}`);
  for (const f of multiFills) {
    await expect(multiParts.getByTestId('money-act__part').filter({ hasText: f.fillId })).not.toHaveCount(0);
  }
  await multiRow.getByRole('button', { name: `Bought ${market.base}`, exact: true }).click();

  // Cancelled order: one row ("Order cancelled · nothing spent") with the held amount returned and the venue's order ref.
  const cancelledRow = list.locator(`[data-testid="money-act"][data-source="venue"][data-order="${cancelledOrder}"]`);
  await expect(cancelledRow).toHaveCount(1, { timeout: 30_000 });
  const cancelledHeld = decimal((units(cancelledRecord.price) * units(cancelledRecord.amount) + SCALE - 1n) / SCALE);
  await expect(cancelledRow.getByTestId('money-act__title')).toHaveText('Order cancelled · nothing spent');
  await expect(cancelledRow.locator('[data-direction]').first()).toHaveText(`${shown(cancelledHeld)} USDC`);
  await expect(cancelledRow.getByTestId('money-act__source')).toHaveText(venueLabel);
  await expect(cancelledRow.getByTestId('money-act__ref')).toHaveText(`Reference ${cancelledOrder}`);
  await expect(cancelledRow.getByTestId('money-act__status')).toHaveText('Cancelled');

  // Resting order: one row showing as "Set aside" with the exact amount the venue holds.
  const restingRow = list.locator(`[data-testid="money-act"][data-source="venue"][data-order="${restingOrder}"]`);
  await expect(restingRow).toHaveCount(1, { timeout: 30_000 });
  await expect(restingRow.getByTestId('money-act__title')).toHaveText('Set aside for an order');
  await expect(restingRow.locator('[data-direction]').first()).toHaveText(`−${shown(restingRecord.locked)} ${restingRecord.lockedAsset}`);
  await expect(restingRow.getByTestId('money-act__source')).toHaveText(venueLabel);
  await expect(restingRow.getByTestId('money-act__ref')).toHaveText(`Reference ${restingOrder}`);
  await expect(restingRow.getByTestId('money-act__status')).toHaveText('Set aside');

  expect(await (await api(who)).balances()).toEqual(ledgerStart);
});

test(`${J} #5 opens Trades on the launch model: one row per trade with price, total and fee, partial fills grouped by order and order type shown`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(900_000);
  const { account: who, walletKey, owner, multiOrder } = state();
  expect(multiOrder, '#3 recorded the multi-fill order').toBeTruthy();

  const fills = (await venueRecord(owner, '/fills', { since: new Date(0).toISOString() })).value;
  const orderHistory = (await venueRecord(owner, '/order-history')).value;
  const orderById = new Map(orderHistory.map((entry) => [entry.order.venueClientOrderId.toLowerCase(), entry.order]));
  const ofMulti = fills.filter((f) => f.venueClientOrderId === multiOrder);
  expect(ofMulti.length, 'the multi-fill order has two fills').toBeGreaterThanOrEqual(2);
  for (const f of fills) {
    expect(orderById.get(f.venueClientOrderId.toLowerCase()), `order record for fill ${f.fillId}`).toBeTruthy();
  }

  await installTestWallet(page, { chainId: CHAIN_ID, privateKey: walletKey, rpcUrl: testChain().gateUrl });
  await signIn(page, who);
  await page.goto('/money/activity?tab=trades');
  const screen = activityList(page);
  await connectWhenAsked(page, screen.locator(`[data-testid="money-act"][data-order="${multiOrder}"]`));
  await expect(page.getByRole('button', { name: 'Trades', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(activityRows(page)).toHaveCount(new Set(fills.map((f) => f.venueClientOrderId)).size, { timeout: 30_000 });
  await measurePresses(page, { settle: false });
  // One tap inside, "Trade history".
  await openTradeLines(page, '/money/activity?tab=trades');
  const section = page.getByTestId('money-venue-trades');
  await expect(section).toBeVisible({ timeout: 30_000 });
  await connectWhenAsked(page, section.getByTestId('venue-wallet-address'));

  const table = section.getByTestId('venue-fills').locator('table');
  await expect(table.locator('tbody tr[data-fill]')).toHaveCount(fills.length, { timeout: 30_000 });

  // Every fill has its own row with exact price, amount, total, venue fee, builder fee and order type from the venue.
  for (const f of fills) {
    const row = table.locator(`tbody tr[data-fill="${f.fillId}"]`);
    const quote = f.symbol.split('-')[1];
    const expectedTotal = decimal(mulHalfUp(f.price, f.amount));
    const order = orderById.get(f.venueClientOrderId.toLowerCase());
    const typeWord = ORDER_TYPE_WORD[order.type] ?? order.type;
    await expect(row, `fill ${f.fillId}`).toHaveCount(1);
    await expect(row.locator('[data-cell="type"]')).toHaveText(typeWord);
    await expect(row.locator('[data-cell="price"]')).toHaveText(shown(f.price));
    await expect(row.locator('[data-cell="amount"]')).toHaveText(shown(f.amount));
    await expect(row.locator('[data-cell="total"]')).toHaveText(`${shown(expectedTotal)} ${quote}`);
    await expect(row.locator('[data-cell="venue-fee"]')).toHaveText(venueFeeText(f.venueFee));
    await expect(row.locator('[data-cell="builder-fee"]')).toHaveText(f.builderFee);
  }

  // Partial fills of the multi-fill order sit grouped immediately under one order row naming its order type and fill count.
  const multiRecord = orderById.get(multiOrder.toLowerCase());
  const multiType = ORDER_TYPE_WORD[multiRecord.type] ?? multiRecord.type;
  const orderRow = table.locator(`tbody tr[data-part="order"][data-order="${multiOrder}"]`);
  await expect(orderRow).toHaveCount(1);
  await expect(orderRow.locator('[data-cell="type"]')).toHaveText(`${multiType} order · ${ofMulti.length} fills`);
  const multiAmountUnits = ofMulti.reduce((sum, f) => sum + units(f.amount), 0n);
  const multiTotalUnits = ofMulti.reduce((sum, f) => sum + mulHalfUp(f.price, f.amount), 0n);
  const multiAvg = decimal(divHalfUp(multiTotalUnits, multiAmountUnits));
  const multiVenueFee = decimal(ofMulti.reduce((sum, f) => sum + units(f.venueFee), 0n));
  const multiBuilderFee = decimal(ofMulti.reduce((sum, f) => sum + units(f.builderFee), 0n));
  const multiQuote = ofMulti[0].symbol.split('-')[1];
  await expect(orderRow.locator('[data-cell="amount"]')).toHaveText(shown(decimal(multiAmountUnits)));
  await expect(orderRow.locator('[data-cell="total"]')).toHaveText(`${shown(decimal(multiTotalUnits))} ${multiQuote}`);
  await expect(orderRow.locator('[data-cell="price"]')).toHaveText(shown(multiAvg));
  await expect(orderRow.locator('[data-cell="venue-fee"]')).toHaveText(venueFeeText(multiVenueFee));
  await expect(orderRow.locator('[data-cell="builder-fee"]')).toHaveText(multiBuilderFee);

  const groupedFills = table.locator(`tbody tr[data-fill][data-of="${multiOrder}"]`);
  await expect(groupedFills).toHaveCount(ofMulti.length);
  // Contiguous in the table body: the header row is followed directly by its fill rows.
  const orderTrace = await table.locator('tbody tr').evaluateAll((trs) =>
    trs.map((tr) => ({
      part: tr.getAttribute('data-part'),
      order: tr.getAttribute('data-order'),
      of: tr.getAttribute('data-of'),
      fill: tr.getAttribute('data-fill'),
    })),
  );
  const headAt = orderTrace.findIndex((r) => r.part === 'order' && r.order === multiOrder);
  expect(headAt).toBeGreaterThanOrEqual(0);
  const under = orderTrace.slice(headAt + 1, headAt + 1 + ofMulti.length);
  expect(under.every((r) => r.part === 'fill' && r.of === multiOrder)).toBe(true);
  expect(under.map((r) => r.fill).sort()).toEqual(ofMulti.map((f) => f.fillId).sort());

  // Export CSV downloads one line per fill with its time (UTC), market, side, price, size, both fees, fee asset and
  // realised PnL exactly as the venue reports them, newest first.
  const sheet = await exportedCsv(page, section);
  expect(sheet.name).toMatch(/^intafaced-trades-\d{4}-\d{2}-\d{2}\.csv$/);
  expect(sheet.head).toEqual([
    'Time (UTC)',
    'Market',
    'Side',
    'Price',
    'Size',
    'Venue fee',
    'Builder fee',
    'Fee asset',
    'Realised PnL',
    'Role',
    'Fill',
  ]);
  const asVenue = fills.map((f) => [
    new Date(f.filledAt).toISOString(),
    f.symbol,
    f.side,
    f.price,
    f.amount,
    f.venueFee,
    f.builderFee,
    f.feeAsset,
    f.realisedPnl ?? '',
    f.role,
    f.fillId,
  ]);
  const byFill = (a, b) => a[10].localeCompare(b[10]);
  expect([...sheet.rows].sort(byFill)).toEqual([...asVenue].sort(byFill));
  const times = sheet.rows.map((r) => Date.parse(r[0]));
  expect(times).toEqual([...times].sort((a, b) => b - a));

  await stepPicture();
});

test(`${J} #6 adds a note to an entry on the launch model and presses save twice: one note saved, shown on reload and in the notes filter; whitespace alone cannot be sent`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(240_000);
  const { account: who, walletKey } = state();
  // The entry: the TEST USDT paid in at the TEST partner bank, as the partner's own record has it.
  const payIn = (await partnerRecord(who)).filter((line) => line.kind === 'deposit' && units(line.amount) === units(PARTNER_IN));
  expect(payIn, 'the partner records the one TEST pay-in').toHaveLength(1);
  const entry = payIn[0];
  // Unique to this attempt, so a retry on the same person saves a new note rather than leaving one unchanged.
  const words = `TEST note: partner pay-in ${randomBytes(3).toString('hex')}`;

  await installTestWallet(page, { chainId: CHAIN_ID, privateKey: walletKey, rpcUrl: testChain().gateUrl });
  await signIn(page, who);
  await page.goto('/money/activity');
  const list = activityList(page);
  await expect(list).toBeVisible({ timeout: 30_000 });
  await connectWhenAsked(page, list.locator('[data-testid="money-act"][data-source="venue"]').first());
  // Every source read: the wallet, the venue and the partner.
  await expect(list).toHaveAttribute('data-read', 'all', { timeout: 30_000 });
  const rows = activityRows(page);
  const row = list.locator(`[data-testid="money-act"][data-source="partner"][data-ref="${entry.txId}"]`);
  await expect(row).toHaveCount(1, { timeout: 30_000 });

  // Open the entry beside the list, where the person's note is kept.
  await row.getByRole('button', { name: 'Deposit', exact: true }).click();
  await expect(page.getByTestId('money-entry')).toHaveAttribute('data-entry', (await row.getAttribute('data-entry')) ?? '');
  const note = page.getByLabel('Your note', { exact: true });
  const save = page.locator('form[data-testid="money-note-form"]').first().getByRole('button');
  await expect(note).toBeVisible({ timeout: 30_000 });
  // Whitespace alone cannot be sent.
  await note.fill('   ');
  await expect(save).toBeDisabled();
  const sent = [];
  page.on('request', (r) => {
    if (r.url().includes('activity.note.set')) sent.push(r.postData());
  });
  await note.fill(words);
  await save.dblclick();
  await expect(page.getByText('Note saved.', { exact: true })).toBeVisible();
  expect(sent.length, 'save pressed twice sends one note').toBe(1);
  // One note, kept by the bank against the partner's line.
  const kept = (await partnerRecord(who)).filter((line) => line.privateNote !== undefined);
  expect(kept.map((line) => [line.id, line.privateNote])).toEqual([[entry.id, words]]);

  await page.reload();
  await connectWhenAsked(page, list.locator('[data-testid="money-act"][data-source="venue"]').first());
  await row.getByRole('button', { name: 'Deposit', exact: true }).click();
  await expect(page.getByLabel('Your note', { exact: true })).toHaveValue(words, { timeout: 30_000 });
  // Its full record, behind the entry's reference, keeps the same note.
  await page.getByTestId('money-entry-ref').getByRole('link').click();
  await expect(page).toHaveURL((url) => url.pathname === `/money/activity/${encodeURIComponent(entry.id)}`);
  await expect(page.getByLabel('Your note', { exact: true })).toHaveValue(words, { timeout: 30_000 });

  // The notes filter on the launch model's list: only the noted entry, of every source's lines.
  await page.goto('/money/activity');
  await expect(list).toBeVisible({ timeout: 30_000 });
  await connectWhenAsked(page, list.locator('[data-testid="money-act"][data-source="venue"]').first());
  await expect(list).toHaveAttribute('data-read', 'all', { timeout: 30_000 });
  await expect.poll(async () => rows.count(), { timeout: 30_000 }).toBeGreaterThan(1);
  const noted = (await openActivityFilters(page)).getByRole('switch', { name: 'Only lines with a note', exact: true });
  await noted.click();
  await expect(noted).toBeChecked();
  await showActivity(page);
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toHaveAttribute('data-source', 'partner');
  await expect(rows.first()).toHaveAttribute('data-ref', entry.txId);
  await expect(list.getByTestId('money-state')).toHaveCount(0);
  await stepPicture();
});

/** The tax effects #7's panel names, in the words it shows them. */
const EFFECT_WORD = { income: 'Income', disposal: 'Disposal', neutral: 'Neutral' };

test(`${J} #7 groups activity by tax effect on the launch model: types grouped by whether they are income, disposal or neutral`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(240_000);
  const { account: who, walletKey } = state();
  // The bank's map of each kind of movement to its tax effect (the TEST map on a test stack: an owner and counsel value).
  const session = await api(who);
  const answer = await session.get(`/api/bank/trpc/activity.taxEffects?input=${encodeURIComponent('{}')}`);
  expect(answer.status, JSON.stringify(answer.body).slice(0, 300)).toBe(200);
  const { effects, label } = answer.body.result.data;
  expect(label, 'a test stack answers with the TEST map').toBe('TEST');
  for (const [kind, effect] of Object.entries(effects)) expect(Object.keys(EFFECT_WORD), kind).toContain(effect);
  // Each of the three holds at least one kind, so a map that files everything under one effect does not pass.
  for (const effect of Object.keys(EFFECT_WORD)) {
    expect(Object.values(effects).filter((e) => e === effect).length, `${effect} holds a kind`).toBeGreaterThan(0);
  }

  // The launch model's list: what the wallet, the venue and the partner report, read from their own records.
  await installTestWallet(page, { chainId: CHAIN_ID, privateKey: walletKey, rpcUrl: testChain().gateUrl });
  await signIn(page, who);
  await page.goto('/money/activity');
  const screen = activityList(page);
  await expect(screen).toBeVisible({ timeout: 30_000 });
  await connectWhenAsked(page, screen.locator('[data-testid="money-act"][data-source="venue"]').first());

  // The screen's switch puts every row under its effect: the one the bank's map names for its kind, and a trade or a
  // conversion that spends money sold nothing, so it reads Neutral.
  await page.getByRole('switch', { name: 'Group by tax effect', exact: true }).click();
  await expect(screen.getByTestId('money-tax-group')).not.toHaveCount(0);
  await expect(page.getByTestId('money-tax-effects')).toContainText('Sample groups, not tax advice.');
  const placed = await taxPlaces(page);
  expect(placed.length).toBe(await activityRows(page).count());
  for (const { kind, out, effect } of placed) {
    const named = effects[kind === 'order_cancelled' ? 'order_release' : kind];
    const buys = (kind === 'trade' || kind === 'convert') && out;
    expect(effect, `${kind}${out ? ' out' : ''}`).toBe(named === 'disposal' && buys ? 'neutral' : named);
  }
  await stepPicture();

  // One tap inside, every kind the bank's map names, in its one group.
  const list = await openAccountLines(page);
  const rows = list.locator('tbody tr[data-testid="money-act"]');
  await expect(list.locator('[data-testid="money-source-note"][data-state="read"]')).toHaveCount(3, { timeout: 30_000 });
  await expect(rows).not.toHaveCount(0);

  // Grouped by tax effect, on the launch model's own list: each type under Income, Disposal or Neutral, in exactly the
  // group the bank's map names, and none left without a group.
  await list.getByRole('button', { name: 'Group by tax effect', exact: true }).click();
  const groups = list.locator('[data-label="tax-effects"]');
  await expect(groups).toBeVisible();
  await expect(list.locator('[data-label="tax-effects-test"]')).toBeVisible();
  await expect(groups.locator('[data-effect="unset"]')).toHaveCount(0);
  for (const [effect, word] of Object.entries(EFFECT_WORD)) {
    const group = groups.locator(`[data-effect="${effect}"]`);
    await expect(group).toHaveCount(1);
    await expect(group.locator('dt')).toHaveText(word);
  }
  for (const [kind, effect] of Object.entries(effects)) {
    await expect(groups.locator(`[data-effect="${effect}"] [data-kind="${kind}"]`), kind).toHaveCount(1);
    await expect(groups.locator(`[data-kind="${kind}"]`), `${kind} in one group`).toHaveCount(1);
  }
  await expect(groups.locator('[data-kind]')).toHaveCount(Object.keys(effects).length);

  // Every type this person's list holds, from each source, is in the group the bank names for it. A cancelled order
  // moved nothing: on the venue it is the hold the venue returned, the bank's `order_release`.
  const kinds = [...new Set(await rows.evaluateAll((trs) => trs.map((tr) => tr.getAttribute('data-kind'))))];
  for (const kind of ['transfer_in', 'transfer_out', 'deposit', 'trade', 'withdrawal']) expect(kinds, kind).toContain(kind);
  for (const kind of kinds) {
    const asBank = kind === 'order_cancelled' ? 'order_release' : kind;
    expect(effects[asBank], `${kind} has an effect in the bank's map`).toBeTruthy();
    await expect(groups.locator(`[data-effect="${effects[asBank]}"] [data-kind="${asBank}"]`), kind).toHaveCount(1);
  }
  // The list stays below the groups, every row still shown.
  await expect(rows).not.toHaveCount(0);
});

/** The bank's activity read for `who`: every line it has, all pages (svc-bank `activity.list`). */
async function bankLines(who) {
  const session = await api(who);
  const lines = [];
  let cursor;
  for (let i = 0; i < 20; i++) {
    const input = encodeURIComponent(JSON.stringify({ limit: 50, ...(cursor ? { cursor } : {}) }));
    const res = await session.get(`/api/bank/trpc/activity.list?input=${input}`);
    expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBe(200);
    lines.push(...res.body.result.data.items);
    if (!res.body.result.data.nextCursor) return lines;
    cursor = res.body.result.data.nextCursor;
  }
  throw new Error('activity.list did not end in 20 pages');
}

test(`${J} #8 opens activity on the launch model when it is empty, fails or is refused: a way forward, Try again, or words with a reference; a failed Load more keeps the rows`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(480_000);
  const list = page.getByTestId('activity-by-source');
  const block = (kind) => list.locator(`[data-slot="state-block"][data-kind="${kind}"]`);
  const rows = list.locator('tbody tr[data-testid="money-act"]');

  // Refused: a new TEST account that is not verified yet. The partner bank's record refuses to answer for it, and the list
  // says so in words, with a reference and the way through, instead of reading as empty.
  const fresh = await signUp(page, 'pf3e');
  const session = await api(fresh);
  const asked = await session.get(`/api/bank/trpc/activity.list?input=${encodeURIComponent(JSON.stringify({ limit: 10 }))}`);
  expect(asked.status, 'the bank refuses an unverified person their record').toBe(403);
  // The Activity screen says so in its list, with the way through and the reference one tap away.
  await page.goto('/money/activity');
  const said = activityList(page).locator('[data-slot="state-block"][data-kind="refused"]');
  await expect(said).toContainText('Needs Full verification', { timeout: 30_000 });
  await expect(said).toContainText('You’re verified for trading only.');
  await expect(said.getByRole('link', { name: 'Verify now', exact: true })).toHaveAttribute('href', '/verification');
  await said.getByRole('button', { name: 'For support', exact: true }).click();
  await expect(said).toContainText('Ref VER-1');
  await expect(activityRows(page)).toHaveCount(0);
  await expect(activityList(page).getByTestId('money-end')).toHaveCount(0);
  // One tap inside, the spending account's own answer says the same.
  await page.goto('/money/activity?view=sources');
  await expect(list).toBeVisible({ timeout: 30_000 });
  await expect(block('refused')).toContainText('Needs Full verification', { timeout: 30_000 });
  await expect(block('refused')).toContainText('You’re verified for trading only.');
  await expect(block('refused')).toContainText('Ref VER-1');
  await expect(block('refused').getByRole('link', { name: 'Verify now', exact: true })).toHaveAttribute('href', '/verification');
  await expect(block('empty')).toHaveCount(0);
  await expect(rows).toHaveCount(0);

  // Empty: once verified, with their bank money at the TEST partner and nothing moved yet anywhere, a way forward.
  await verify(page, fresh);
  await holdAtPartner(fresh);
  expect(await bankLines(fresh), 'nothing has moved for the new person').toEqual([]);
  await signIn(page, fresh);
  await page.goto('/money/activity');
  await expect(page.getByText('Your first trade', { exact: true })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: /^Add USDC to trade/ }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.goto('/money/activity?view=sources');
  await expect(block('empty')).toContainText('Nothing has moved yet', { timeout: 30_000 });
  // The way forward is the Buy crypto link to the simple buy screen (Simple is a new account's view).
  const forward = block('empty').getByRole('link', { name: 'Buy crypto', exact: true });
  await expect(forward).toHaveAttribute('href', '/trade/buy?side=buy');
  await forward.click();
  await expect(page).toHaveURL((url) => url.pathname === '/trade/buy');

  // More lines than one page (50): TEST money paid in at the partner, 0.01 USDT at a time, one line each.
  const tag = `${process.env.JOURNEY_RUN_ID ?? 'local'}${session.userId}`.replace(/[^A-Za-z0-9-]/g, '').slice(-30);
  for (let i = 0; i <= 50; i += 1) await fundAtPartner(fresh, `pf3e-${tag}-${i}`, 'USDT', '0.01');
  const lines = await bankLines(fresh);
  expect(lines.length, 'the partner holds more than a page of lines').toBeGreaterThan(50);
  for (const line of lines) expect(line.heldAt?.label).toBe(PARTNER_BANK);

  // Failed: with the TEST partner bank down for this person (its `down` switch), its record of their moves can't be read:
  // the list says so and offers Try again, and does not read as empty. Once the partner is back, Try again shows its lines.
  // The bank isn't restarted: a restart replays the TEST partner's record under new move ids (svc-bank partner/mod.rs).
  const screen = activityList(page);
  const failed = screen.locator('[data-slot="state-block"][data-kind="error"]');
  await withPartner(fresh, { down: true }, async () => {
    await page.goto('/money/activity');
    await expect(failed).toContainText('Couldn’t load your activity', { timeout: 60_000 });
  });
  await failed.getByRole('button', { name: 'Try again', exact: true }).click();
  // The screen shows 50 rows, and Load more shows the rest under them.
  await expect(activityRows(page)).toHaveCount(50, { timeout: 30_000 });
  await screen.getByRole('button', { name: 'Load more', exact: true }).click();
  await expect(activityRows(page)).toHaveCount(lines.length, { timeout: 30_000 });

  await withPartner(fresh, { down: true }, async () => {
    await page.goto('/money/activity?view=sources');
    await expect(block('error')).toContainText('Couldn’t load your activity', { timeout: 60_000 });
    await expect(block('error').getByRole('button', { name: 'Try again', exact: true })).toBeVisible();
    await expect(block('empty')).toHaveCount(0);
  });
  await block('error').getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(rows).toHaveCount(50, { timeout: 30_000 });
  for (const source of await rows.evaluateAll((trs) => trs.map((tr) => tr.getAttribute('data-source')))) expect(source).toBe('partner');

  // A failed Load more keeps the rows already on screen, every one as it was; Try again then loads the next page under them.
  const more = list.getByTestId('money-more');
  await expect(more.getByRole('button', { name: 'Load more from your partner account', exact: true })).toBeVisible();
  const shownBefore = await rows.allInnerTexts();
  await withPartner(fresh, { down: true }, async () => {
    await more.getByRole('button', { name: 'Load more from your partner account', exact: true }).click();
    await expect(more.getByTestId('money-more__note')).toHaveText('Couldn’t load more.', { timeout: 60_000 });
    await expect(rows).toHaveCount(50);
    await expect.poll(async () => rows.allInnerTexts()).toEqual(shownBefore);
    await expect(block('error')).toHaveCount(0);
    await more.scrollIntoViewIfNeeded();
    await stepPicture();
  });
  await more.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(rows).toHaveCount(lines.length, { timeout: 30_000 });
  await expect.poll(async () => (await rows.allInnerTexts()).slice(0, 50)).toEqual(shownBefore);
});

test.afterAll(async () => {
  const s = run.read();
  if (s.account) await setPartner(s.account, { custody: 'on' }).catch(() => undefined);
});

// PROOF ONLY for #17351, never merged: loads Activity and presses "More" many times, and keeps what the page did around each press.
async function measurePresses(page, { settle }) {
  await page.addInitScript(() => {
    const log = (window.__seen = []);
    const at = () => Math.round(performance.now());
    const ids = new WeakMap();
    let next = 1;
    const idOf = (el) => (el ? (ids.get(el) ?? (ids.set(el, next), next++)) : 0);
    const more = () => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'More');
    const yOf = (el) => (el ? Math.round(el.getBoundingClientRect().y) : null);
    for (const type of ['pointerdown', 'pointerup', 'click'])
      window.addEventListener(
        type,
        (e) =>
          log.push([
            at(),
            type,
            e.target.tagName,
            String(e.target.closest?.('button')?.textContent.trim()).slice(0, 20),
            'y',
            Math.round(e.clientY),
            'moreY',
            yOf(more()),
            'moreId',
            idOf(more()),
          ]),
        true,
      );
    let last = '';
    const look = () => {
      const card = document.querySelector('[data-testid="money-card"]');
      const now = JSON.stringify({
        dialog: idOf(document.querySelector('[role="dialog"]')),
        card: idOf(card),
        read: card?.getAttribute('data-read') ?? null,
        reading: Boolean(document.querySelector('[data-testid="money-reading"]')),
        restoring: Boolean(document.querySelector('[data-wallet="restoring"]')),
        more: idOf(more()),
        moreY: yOf(more()),
      });
      if (now !== last) log.push([at(), 'page', (last = now)]);
    };
    new MutationObserver(look).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  });
  const cdp = await page.context().newCDPSession(page);
  const missed = [];
  const tally = {};
  for (const rate of [1, 3, 6]) {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate });
    tally[rate] = { presses: 0, missed: 0 };
    for (let i = 0; i < 45; i += 1) {
      await page.goto('/money/activity?tab=trades');
      if (settle) await expect(activityList(page)).toHaveAttribute('data-read', 'all', { timeout: 30_000 });
      await page
        .getByRole('button', { name: /^(More|Filters)$/ })
        .filter({ visible: true })
        .click();
      tally[rate].presses += 1;
      const opened = await page
        .getByRole('dialog', { name: 'Filters', exact: true })
        .waitFor({ state: 'visible', timeout: 3_000 })
        .then(
          () => true,
          () => false,
        );
      // Still there a moment later, or gone again?
      if (opened) await page.waitForTimeout(150);
      const stays = opened && (await page.getByRole('dialog', { name: 'Filters', exact: true }).isVisible());
      if (stays) continue;
      tally[rate].missed += 1;
      if (missed.length < 6) missed.push({ rate, i, opened, seen: await page.evaluate(() => window.__seen) });
    }
  }
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  console.log(`MEASURED settle=${settle} ${JSON.stringify(tally)}`);
  for (const one of missed) console.log(`MISSED ${JSON.stringify(one)}`);
}
