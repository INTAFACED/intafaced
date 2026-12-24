// World: book, gates, restart
import { randomBytes } from 'node:crypto';
import { test, expect } from './journey.mjs';
import { api, journeyState, toUnits, fromUnits } from './stack.mjs';
import { signUp, verify } from './desk.mjs';
import { testWalletKey } from './test-wallet.mjs';
import {
  continueInWallet,
  expectVenuePrice,
  marketTick,
  openVenueDesk,
  sameDecimal,
  sameSigned,
  signedLook,
  testDeposit,
  testVenue,
  venueForThisFile,
  venueInfo,
  venueRecord,
} from './venue.mjs';
import { moreOrderOptions } from './ticket-more.mjs';

// J-derivatives-27: I trade a stock perpetual around the clock, on the user's own venue account, in the running app
// against the stack's TEST venue simulator. Its TEST stock perpetual XSTK-PERP is listed by a TEST HIP-3 deployer, priced
// by the simulator's own TEST feed, and has a TEST home market whose hours the simulator's TEST control sets
// (packages/venue-sim/src/http-server.ts); it tracks no real company's share, and every figure and rule is TEST. One test
// per step, titled "J-derivatives-27 #<n>". Every figure and word the desk shows is compared with the venue's own record,
// never typed here.
// World: the door switched on for this file (restart), and #4's and #5's closed home market on the shared TEST venue (a
// runtime fault, gates). The venue's own books are not the stack's shared books, but #9 and #10 open positions through the
// desk's "Open long" button, which the world scan reads as a book write, so the file declares book too (journey-world.mjs).
// #4 and #5 each close the market's home market on the shared TEST venue and open it again in the same step (and again
// after the file), so no other file sees it closed. #6's ledger half (our ledger posts only our builder fee, once per
// fill) is J-derivatives-17's poster, read here as an operator reads it: the builder-fee recon for each fill, and the
// person's own ledger accounts, which the venue trade never moves.
// #7 and #8 trade the TEST venue's second TEST stock perpetual, XSTD-PERP: its TEST HIP-3 deployer keeps its own margin
// account for it, apart from the main account (as a HIP-3 deployer's market is margined), and caps its open interest.
// #8 lowers that cap on the shared TEST venue for the step and puts it back (and again after the file).
// #9 has the TEST deployer halt XSTD-PERP and #10 has the venue split it (TEST controls): each cancels every order on the
// market, the TEST makers' ladder included, and settles every position at the mark. Each step puts the market back
// trading on its TEST mark with its ladder rested again (and again after the file); no other file trades XSTD-PERP.
const J = 'J-derivatives-27';
const SYMBOL = 'XSTK-PERP';
const DESK = `/trade/futures?symbol=${SYMBOL}`;
const run = journeyState(`${J}-${process.env.JOURNEY_RUN_ID ?? 'local'}`);
/** The TEST stock perpetual on its HIP-3 deployer's own margin account (#7, #8). */
const MARGINED = 'XSTD-PERP';
const MARGINED_DESK = `/trade/futures?symbol=${MARGINED}`;
/** The deployer's TEST open-interest cap on XSTD-PERP (packages/venue-sim/src/http-server.ts), put back after #8. */
const OI_CAP = '500';
/** #7's TEST move into the market's margin account, from the person's main account. */
const MOVE_IN = '300';
/** XSTD-PERP's TEST mark as the stack starts it, and the TEST mark #9 and #10 settle at (packages/venue-sim). */
const MARGINED_MARK = '100';
const SETTLE_MARK = '101';
/** The TEST split of #10: two for one. */
const SPLIT_RATIO = '2';
/** The TEST open of #2: a market long of TEST 2 XSTK at 5x, at most TEST 210 (the TEST ladder's asks start at 200.1). */
const OPEN = { size: '2', worst: '210', times: 5 };
/** The TEST venue's own leverage cap on the stock perpetual (packages/venue-sim/src/http-server.ts), put back after #3. */
const CAP_BPS = 100_000;
/** #3's TEST cap: the venue lowers its cap to 3x, below the 5x the person holds. */
const LOWER_CAP_BPS = 30_000;
/** The words that would claim a protection of ours (the journey's money line: the venue holds and settles). */
const PROTECTION =
  /\b(?:protect\w*|guarantee\w*|safe\w*|insur\w*|no liquidation|never liquidat\w*|we (?:pause|halt|stop|hold|freeze)\w*|covered|secured?)\b/i;
/** A venue's word as the desk shows it: the venue's text, or "not published by this venue". */
const words = (v) => (v.known ? v.value : 'not published by this venue');

test.describe.configure({ mode: 'default' });
venueForThisFile(test);
// The shared TEST venue's home market for the stock perpetual opens again after the file, whatever #4 or #5 left.
test.afterAll(async () => {
  await testVenue('/test/session', { symbol: SYMBOL, state: 'open', published: true }).catch(() => undefined);
  await testVenue('/test/market-leverage', { symbol: SYMBOL, maxLeverageBps: CAP_BPS }).catch(() => undefined);
  await testVenue('/test/open-interest-cap', { symbol: MARGINED, capSize: OI_CAP }).catch(() => undefined);
  await restoreMargined().catch(() => undefined);
});
/** XSTD-PERP back as the stack starts it: trading, its TEST mark, and the TEST makers' ladder resting. */
async function restoreMargined() {
  await testVenue('/test/market-status', { symbol: MARGINED, status: 'trading' });
  await testVenue('/test/set-mark', { symbol: MARGINED, price: MARGINED_MARK });
  await testVenue('/test/seed', {});
}

function state() {
  const s = run.read();
  if (!s.account || !s.walletKey) throw new Error(`${J} #1 made no account and wallet, so this step has no one to act as`);
  return s;
}
function opened() {
  const s = state();
  if (!s.opened) throw new Error(`${J} #2 opened no position, so this step has none to act on`);
  return s;
}
const desk = async (page) => {
  const s = state();
  const wallet = await openVenueDesk(page, s.account, DESK, s.walletKey);
  await expect(page.getByTestId('venue-contract-strip').getByRole('heading')).toContainText(SYMBOL, { timeout: 20_000 });
  return { ...s, wallet, owner: wallet.address };
};
const since = () => new Date(Date.now() - 3_600_000).toISOString();
const market = async () => (await testVenue('/markets', {})).body.value.find((m) => m.symbol === SYMBOL);
const submitsOf = (page) => {
  const submits = [];
  page.on('request', (r) => r.method() === 'POST' && r.url().endsWith('/api/v1/venue/submit') && submits.push(r.url()));
  return submits;
};
const rules = (page) => page.getByTestId('venue-market-rules');
const sessionPanel = (page) => page.getByTestId('venue-session');
/**
 * Close the TEST home market (or open it), as the simulator's TEST control does, and answer the venue's session.
 * `published: false` has the venue publish none of its off-hours words; `true` all of them again.
 */
async function setSession(stateWanted, published) {
  const switched = await testVenue('/test/session', {
    symbol: SYMBOL,
    state: stateWanted,
    ...(published === undefined ? {} : { published }),
  });
  expect(switched.status, JSON.stringify(switched.body)).toBe(200);
  const m = await market();
  expect(m.session.known && m.session.value.state === stateWanted).toBe(true);
  return m.session.value;
}

/** The stack's TEST founders' sessions, for #6's two operator reads (tooling/scripts/local-test-gates.mjs). */
let staff;
const staffDoor = () =>
  (staff ??= (async () => {
    const gates = await import('../../../../tooling/scripts/local-test-gates.mjs');
    const ctx = await gates.makeContext({ log: () => {} });
    return { ctx, sessions: await gates.approverSessions(ctx) };
  })());
/** svc-trade's builder-fee recon lines for a period, as the founders' trade-ops token reads them (admin.builderFees.recon). */
async function reconLines(from, to) {
  const { ctx, sessions } = await staffDoor();
  const res = await ctx.edge.query('trade', 'admin.builderFees.recon', { from, to }, await sessions.a.tradeOpsToken());
  expect(res.status, res.text.slice(0, 300)).toBe(200);
  return JSON.parse(res.text).result.data.venues.flatMap((v) => v.lines);
}
/** Every ledger account of `user:<userId>`, kind and asset to balance, as svc-ledger's operator door with admin:treasury reads it. */
async function ledgerOf(userId) {
  const { ctx, sessions } = await staffDoor();
  const res = await fetch(`${ctx.url('ledger')}/operator/accounts?prefix=${encodeURIComponent(`user:${userId}`)}`, {
    headers: { authorization: `Bearer ${await sessions.a.treasuryToken()}` },
  });
  const text = await res.text();
  expect(res.status, text.slice(0, 300)).toBe(200);
  const page = JSON.parse(text);
  expect(page.nextCursor, 'one page holds every account of one owner').toBeNull();
  return Object.fromEntries(
    page.accounts.filter((a) => a.address === `user:${userId}`).map((a) => [`${a.kind}:${a.assetId}`, fromUnits(toUnits(a.balance))]),
  );
}

/** The ticket filled for a market long of the stock perpetual and Review pressed. */
async function reviewLong(page) {
  const ticket = page.getByTestId('venue-ticket');
  await ticket.getByRole('button', { name: 'Long', exact: true }).click();
  await ticket.getByRole('combobox', { name: 'Order type', exact: true }).click();
  await ticket.getByRole('option', { name: 'Market', exact: true }).click();
  await ticket.getByRole('textbox', { name: 'Size (XSTK)' }).fill(OPEN.size);
  await ticket.getByRole('textbox', { name: 'Worst price (slippage limit)' }).fill(OPEN.worst);
  await moreOrderOptions(ticket);
  await ticket.getByRole('combobox', { name: 'Margin asset' }).selectOption('USDC');
  await ticket.getByRole('button', { name: 'Review long' }).click();
  return ticket;
}

test(`${J} #1 opens a stock perpetual: the venue that lists it (HIP-3 or Ostium), its price feed and mark rules, leverage cap and trading hours, read from the venue`, async ({
  page,
}) => {
  test.setTimeout(300_000);
  const account = await signUp(page, 'vstock');
  await verify(page, account);
  run.reset({ account, walletKey: testWalletKey() });
  const s = state();
  const wallet = await openVenueDesk(page, s.account, '/trade/futures', s.walletKey);
  // The journey's start: TEST collateral in the venue account.
  expect(await testDeposit(wallet.address, 'USDC', '1000', `84532:0x${randomBytes(32).toString('hex')}:0`)).toBe(true);

  const { displayName } = await venueInfo();
  const m = await market();
  expect(m, `${SYMBOL} is not listed on the TEST venue`).toBeTruthy();
  expect(m.kind).toBe('perpetual');
  expect(m.listedBy.known && ['hip3', 'ostium'].includes(m.listedBy.value.kind)).toBe(true);
  // A stock perpetual: one with a home market whose hours it trades around.
  expect(m.session.known).toBe(true);
  // Opens it from the venue's contract list.
  await page
    .getByTestId('venue-contract-list')
    .getByRole('button', { name: `${SYMBOL} · ${displayName}` })
    .click();
  const strip = page.getByTestId('venue-contract-strip');
  await expect(strip.getByRole('heading')).toContainText(SYMBOL);
  await expect(strip.getByTestId('venue-test')).toHaveCount(0);
  // The leverage cap, from the venue's own market record.
  await expect(strip.getByTestId('venue-max-leverage')).toHaveText(`${m.maxLeverageBps / 10_000}x`);

  const panel = rules(page);
  await expect(panel).toBeVisible();
  await expect(panel.getByTestId('venue-test')).toHaveCount(0);
  // Who lists it: the kind of lister the venue names (HIP-3 or Ostium) and the lister's own name.
  const kindWord = { hip3: 'HIP-3', ostium: 'Ostium' }[m.listedBy.value.kind];
  await expect(panel.getByTestId('venue-listing')).toHaveAttribute('data-listing', m.listedBy.value.kind);
  await expect(panel.getByTestId('venue-listing')).toContainText(kindWord);
  await expect(panel.getByTestId('venue-listing')).toContainText(m.listedBy.value.name);
  // Its price feed and mark rules and its trading hours: the venue's own words, or "not published by this venue".
  await expect(panel.getByTestId('venue-oracle-rule')).toHaveText(words(m.oracleRule));
  await expect(panel.getByTestId('venue-mark-rule')).toHaveText(words(m.markRule));
  await expect(panel.getByTestId('venue-trading-hours')).toHaveText(words(m.tradingHours));
  expect(m.oracleRule.known && m.markRule.known && m.tradingHours.known).toBe(true);
  // The price feed it is priced from, in the venue's state.
  expect(m.feed.known).toBe(true);
  await expect(panel.getByTestId('venue-feed-state')).toHaveAttribute('data-state', m.feed.value.state);
  expect((await venueRecord(wallet.address, '/positions')).value).toEqual([]);
  expect(wallet.requests).toHaveLength(0);
});

test(`${J} #2 opens a position within the cap while the stock's home market is open: the venue position with entry, mark and liquidation price; the user signed`, async ({
  page,
}) => {
  test.setTimeout(240_000);
  const { owner, wallet } = await desk(page);
  const m = await market();
  expect(OPEN.times * 10_000 <= m.maxLeverageBps).toBe(true);
  // The home market is open, as the venue reports it and the desk shows it.
  expect(m.session.value.state).toBe('open');
  await expect(sessionPanel(page)).toHaveAttribute('data-state', 'open');
  await expect(sessionPanel(page).getByTestId('venue-home-market')).toHaveText(
    `${m.session.value.homeMarket}: open, as the venue reports it`,
  );

  // The leverage for the contract, within the cap, is a signed setting on the venue.
  const margin = page.getByTestId('venue-margin');
  await margin.getByRole('textbox', { name: 'Leverage (times)' }).fill(String(OPEN.times));
  await margin.getByRole('button', { name: 'Sign this leverage setting' }).click();
  await continueInWallet(page);
  await expect(margin.getByTestId('venue-outcome')).toContainText('The venue accepted it.', { timeout: 15_000 });
  expect((await venueRecord(owner, '/leverage', { symbol: SYMBOL })).value).toEqual({
    symbol: SYMBOL,
    leverageBps: OPEN.times * 10_000,
    marginMode: 'isolated',
  });

  await reviewLong(page);
  const sheet = page.getByTestId('venue-review');
  await expect(sheet).toBeVisible();
  // Our builder fee is approved once on a new account, before the open.
  const approval = sheet.locator('[data-line="builder-approval"]');
  if (!/Signed, up to/.test(await approval.innerText())) {
    await sheet.getByRole('button', { name: 'Approve our builder fee in your wallet' }).click();
    await continueInWallet(page);
    await expect(approval).toHaveText(/Signed, up to/, { timeout: 15_000 });
  }
  const signedBefore = wallet.requests.length;
  const submits = submitsOf(page);
  // Two presses in the same moment: one signature, one order sent.
  const openLong = sheet.getByRole('button', { name: 'Open long' });
  await expect(openLong).toBeEnabled();
  await openLong.evaluate((b) => {
    b.click();
    b.click();
  });
  await continueInWallet(page);
  await expect(sheet.getByTestId('venue-outcome').last()).toContainText('Filled on the venue.', { timeout: 15_000 });
  await page.waitForTimeout(1_500);
  // The user signed the open, once.
  expect(wallet.requests.length - signedBefore).toBe(1);
  expect(submits).toHaveLength(1);

  const positions = (await venueRecord(owner, '/positions')).value;
  expect(positions).toHaveLength(1);
  const [p] = positions;
  expect(p).toMatchObject({ symbol: SYMBOL, side: 'long', marginMode: 'isolated', leverageBps: OPEN.times * 10_000 });
  expect(sameDecimal(p.size, OPEN.size)).toBe(true);
  // The size the venue filled is the size opened.
  const fills = (await venueRecord(owner, '/fills', { since: since() })).value.filter((f) => f.symbol === SYMBOL);
  expect(fills.length > 0).toBe(true);
  const filled = fills.reduce((t, f) => t + toUnits(f.amount), 0n);
  expect(fromUnits(filled)).toBe(fromUnits(toUnits(OPEN.size)));
  await sheet.getByRole('button', { name: 'Back', exact: true }).click();

  const row = page.getByTestId('venue-positions').locator(`tr[data-symbol="${SYMBOL}"]`);
  await expect(row).toBeVisible({ timeout: 15_000 });
  const tick = await marketTick(owner, SYMBOL);
  await expectVenuePrice(row.locator('[data-cell="entry"]'), p.entryPrice, tick);
  await expectVenuePrice(row.locator('[data-cell="mark"]'), p.markPrice, tick);
  expect(p.liquidationPrice.known).toBe(true);
  await expectVenuePrice(row.locator('[data-cell="liquidation"]'), p.liquidationPrice.value, tick);
  run.write({ opened: { entry: p.entryPrice, mark: p.markPrice } });
});

test(`${J} #3 tries an open above the venue's leverage cap: refused with the cap named`, async ({ page }) => {
  test.setTimeout(180_000);
  opened();
  const { owner, wallet } = await desk(page);
  const m = await market();
  expect(m.maxLeverageBps).toBe(CAP_BPS);
  const before = {
    balances: (await venueRecord(owner, '/balances')).value,
    positions: (await venueRecord(owner, '/positions')).value,
    leverage: (await venueRecord(owner, '/leverage', { symbol: SYMBOL })).value,
    orders: (await venueRecord(owner, '/open-orders')).value,
  };
  const submits = submitsOf(page);
  // On this venue an open's leverage is the account's signed setting for the market. Asking for twice the cap is
  // refused by the venue, naming its cap, before the wallet is asked.
  const cap = CAP_BPS / 10_000;
  // The existing position has leverage in force, so open the setting from its summary.
  await page.getByTestId('venue-ticket-leverage-change').click();
  const margin = page.getByTestId('venue-margin');
  await margin.getByRole('textbox', { name: 'Leverage (times)' }).fill(String(cap * 2));
  await margin.getByRole('button', { name: 'Sign this leverage setting' }).click();
  // Refused before the wallet, a session or the venue is asked, naming the cap the venue publishes beside the box.
  await expect(margin.getByTestId('venue-leverage-cap')).toHaveText(`Up to ${cap}x: the cap the venue publishes for ${SYMBOL}.`);
  await expect(margin.getByRole('alert')).toHaveText(
    `${cap * 2}x is above the venue’s cap: ${SYMBOL} allows at most ${cap}x. Nothing was signed or sent.`,
    { timeout: 15_000 },
  );
  await expect(margin.getByTestId('venue-outcome')).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'Check before you sign' })).toHaveCount(0);

  // The open itself above the cap: the venue lowers its cap (TEST control) below the 5x the person holds, and the long
  // they then try is refused by the venue, naming its cap, before anything is signed or sent.
  try {
    const lowered = await testVenue('/test/market-leverage', { symbol: SYMBOL, maxLeverageBps: LOWER_CAP_BPS });
    expect(lowered.status, JSON.stringify(lowered.body)).toBe(200);
    expect((await market()).maxLeverageBps).toBe(LOWER_CAP_BPS);
    await expect(page.getByTestId('venue-contract-strip').getByTestId('venue-max-leverage')).toHaveText(`${LOWER_CAP_BPS / 10_000}x`, {
      timeout: 20_000,
    });
    expect(before.leverage.leverageBps > LOWER_CAP_BPS).toBe(true);
    const ticket = await reviewLong(page);
    await expect(ticket.getByRole('alert')).toContainText(
      `The venue refused it: ${SYMBOL} allows at most ${LOWER_CAP_BPS / 10_000}x; ${before.leverage.leverageBps / 10_000}x is above its cap`,
      { timeout: 15_000 },
    );
    await expect(page.getByTestId('venue-review')).toHaveCount(0);
    await page.waitForTimeout(1_000);
  } finally {
    await testVenue('/test/market-leverage', { symbol: SYMBOL, maxLeverageBps: CAP_BPS });
  }
  // Nothing moved: no signature, no submit, and the venue's leverage, position, orders and balances are as they were.
  expect(wallet.requests).toHaveLength(0);
  expect(submits).toHaveLength(0);
  expect((await venueRecord(owner, '/leverage', { symbol: SYMBOL })).value).toEqual(before.leverage);
  expect((await venueRecord(owner, '/positions')).value).toEqual(before.positions);
  expect((await venueRecord(owner, '/open-orders')).value).toEqual(before.orders);
  expect((await venueRecord(owner, '/balances')).value).toEqual(before.balances);
});

test(`${J} #4 watches the market after the stock's home market closes: the venue's off-hours mode, band, leverage and reopen time as the venue publishes them; where the venue gives no rule, "not published by this venue"`, async ({
  page,
}) => {
  test.setTimeout(180_000);
  opened();
  const { owner } = await desk(page);
  const panel = sessionPanel(page);
  await expect(panel).toHaveAttribute('data-state', 'open');
  const markBefore = (await venueRecord(owner, '/positions')).value[0].markPrice;
  try {
    const session = await setSession('off_hours');
    const { displayName } = await venueInfo();

    // Closed, as the venue reports it, with its off-hours mode, band, leverage and reopen time, each in its words or
    // "not published by this venue".
    await expect(panel).toHaveAttribute('data-state', 'off_hours', { timeout: 20_000 });
    await expect(panel.getByTestId('venue-home-market')).toHaveText(`${session.homeMarket}: closed, as the venue reports it`);
    await expect(panel.getByTestId('venue-off-hours-mode')).toHaveText(words(session.offHoursMode));
    await expect(panel.getByTestId('venue-off-hours-band')).toHaveText(words(session.offHoursBand));
    await expect(panel.getByTestId('venue-off-hours-leverage')).toHaveText(
      session.offHoursMaxLeverageBps === null ? 'not published by this venue' : `At most ${session.offHoursMaxLeverageBps / 10_000}x`,
    );
    if (session.reopensAt === null) await expect(panel.getByTestId('venue-reopens')).toHaveText('not published by this venue');
    else await expect(panel.getByTestId('venue-reopens').locator('time')).toHaveAttribute('datetime', session.reopensAt);
    await expect(panel.getByTestId('venue-off-hours-rule')).toHaveText(words(session.offHoursRule));
    await expect(panel.getByTestId('venue-off-hours')).toHaveText(
      `${displayName} reports ${session.homeMarket} closed: ${SYMBOL} is in the venue’s off-hours mode. The venue’s own rule: ${words(session.offHoursRule)}`,
    );
    // The TEST venue publishes each of them.
    expect(session.offHoursMode.known && session.offHoursBand.known && session.offHoursRule.known).toBe(true);
    expect(session.offHoursMaxLeverageBps).not.toBeNull();
    expect(session.reopensAt).not.toBeNull();

    // The venue's off-hours mode holds the mark: a TEST price update is refused, and the desk's mark is the venue's.
    const moved = await testVenue('/test/set-mark', { symbol: SYMBOL, price: '230' });
    expect(moved.status).toBe(422);
    const [p] = (await venueRecord(owner, '/positions')).value;
    expect(p.markPrice).toBe(markBefore);
    await expectVenuePrice(
      page.getByTestId('venue-positions').locator(`tr[data-symbol="${SYMBOL}"] [data-cell="mark"]`),
      p.markPrice,
      await marketTick(owner, SYMBOL),
    );

    // No protection of ours anywhere on the desk.
    const shown = await page.getByTestId('if-futures').innerText();
    expect(shown.replace(words(session.offHoursRule), '').replace(words(session.offHoursMode), '')).not.toMatch(PROTECTION);

    // Where the venue gives no rule: the venue publishes none of its off-hours words (TEST control), and each reads
    // "not published by this venue", never filled with words of ours.
    const bare = await setSession('off_hours', false);
    expect(bare.offHoursMode.known || bare.offHoursBand.known || bare.offHoursRule.known).toBe(false);
    expect(bare.offHoursMaxLeverageBps).toBeNull();
    expect(bare.reopensAt).toBeNull();
    const none = 'not published by this venue';
    await expect(panel.getByTestId('venue-off-hours-rule')).toHaveText(none, { timeout: 20_000 });
    for (const id of ['venue-off-hours-mode', 'venue-off-hours-band', 'venue-off-hours-leverage', 'venue-reopens'])
      await expect(panel.getByTestId(id), id).toHaveText(none);
    await expect(panel.getByTestId('venue-off-hours')).toHaveText(
      `${displayName} reports ${bare.homeMarket} closed: ${SYMBOL} is in the venue’s off-hours mode. The venue’s own rule: ${none}`,
    );
    expect(await page.getByTestId('if-futures').innerText()).not.toMatch(PROTECTION);
  } finally {
    await setSession('open', true);
  }
  await expect(panel).toHaveAttribute('data-state', 'open', { timeout: 20_000 });
  await expect(panel.getByTestId('venue-reopens')).toHaveText('Open now');
});

test(`${J} #5 tries an open the venue refuses off hours: refused with the venue's reason named`, async ({ page }) => {
  test.setTimeout(180_000);
  opened();
  const { owner, wallet } = await desk(page);
  const before = {
    balances: (await venueRecord(owner, '/balances')).value,
    positions: (await venueRecord(owner, '/positions')).value,
    orders: (await venueRecord(owner, '/open-orders')).value,
  };
  try {
    const session = await setSession('off_hours');
    expect(session.offHoursRule.known).toBe(true);
    const reason = session.offHoursRule.value;
    await expect(sessionPanel(page)).toHaveAttribute('data-state', 'off_hours', { timeout: 20_000 });

    // A market long off hours: the venue refuses it in its own words before the wallet is asked; nothing is sent.
    const submits = submitsOf(page);
    const ticket = await reviewLong(page);
    await expect(ticket.getByRole('alert')).toContainText(`The venue refused it: ${reason}`, { timeout: 15_000 });
    await expect(page.getByTestId('venue-review')).toHaveCount(0);
    await page.waitForTimeout(1_000);
    expect(wallet.requests).toHaveLength(0);
    expect(submits).toHaveLength(0);
    expect((await venueRecord(owner, '/open-orders')).value).toEqual(before.orders);
    expect((await venueRecord(owner, '/positions')).value).toEqual(before.positions);
    expect((await venueRecord(owner, '/balances')).value).toEqual(before.balances);
  } finally {
    await setSession('open');
  }
});

test(`${J} #6 closes the position: the venue's realised result; the ledger posts only our builder fee`, async ({ page }) => {
  test.setTimeout(240_000);
  opened();
  const from = since();
  const { owner, wallet, account } = await desk(page);
  const { userId } = await api(account);
  const before = await ledgerOf(userId);
  const row = page.getByTestId('venue-positions').locator(`tr[data-symbol="${SYMBOL}"]`);
  await expect(row).toBeVisible({ timeout: 15_000 });
  const close = row.getByTestId('venue-close');
  const submits = submitsOf(page);
  await close.getByRole('textbox').fill('100');
  await close.getByRole('button', { name: 'Close 100%' }).click();
  // Two presses of the review's Confirm in the same moment: one close id, one signature, one order.
  const confirmClose = page.getByTestId('venue-close-review').getByRole('button', { name: 'Confirm close', exact: true });
  await expect(confirmClose).toBeEnabled();
  await confirmClose.evaluate((b) => {
    b.click();
    b.click();
  });
  await continueInWallet(page);
  await expect(close).toHaveCount(0, { timeout: 15_000 });
  await page.waitForTimeout(1_500);
  expect(wallet.requests).toHaveLength(1);
  expect(submits).toHaveLength(1);
  expect((await venueRecord(owner, '/positions')).value).toEqual([]);

  const fills = (await venueRecord(owner, '/fills', { since: since() })).value.filter((f) => f.symbol === SYMBOL);
  const closing = fills.filter((f) => f.realisedPnl !== null);
  expect(fromUnits(closing.reduce((t, f) => t + toUnits(f.amount), 0n))).toBe(fromUnits(toUnits(OPEN.size)));
  const realised = fromUnits(closing.reduce((t, f) => t + toUnits(f.realisedPnl), 0n));
  const builderFees = fromUnits(fills.reduce((t, f) => t + toUnits(f.builderFee), 0n));
  // The venue's fills carry our builder fee, as the venue charged it.
  for (const f of fills) expect(toUnits(f.builderFee) > 0n, `fill ${f.fillId} carries no builder fee`).toBe(true);

  await page.getByTestId('venue-blotter').getByRole('button', { name: 'History' }).click();
  const closed = page.getByTestId('venue-history').locator(`tr[data-closed="${SYMBOL}"]`);
  await expect(closed).toBeVisible({ timeout: 15_000 });
  await expect.poll(async () => sameSigned(await closed.locator('[data-cell="realised"]').innerText(), realised)).toBe(true);
  await expect.poll(async () => sameDecimal(await closed.locator('[data-cell="builder-fees"]').innerText(), builderFees)).toBe(true);

  // Our ledger posts our builder fee once per fill, at the venue's amount (the poster's own cadence), and nothing of
  // the person's: the venue holds the collateral and the position, so their ledger accounts read as before the close.
  const to = new Date(Date.now() + 10 * 60_000).toISOString();
  const ours = (lines) => fills.map((f) => lines.filter((l) => l.fillId === f.fillId));
  await expect
    .poll(async () => ours(await reconLines(from, to)).map((ls) => ls.map((l) => l.status).join(',')), { timeout: 60_000 })
    .toEqual(fills.map(() => 'matched'));
  const lines = ours(await reconLines(from, to));
  fills.forEach((f, i) => {
    expect(lines[i], `fill ${f.fillId}: one recon line`).toHaveLength(1);
    expect(sameDecimal(lines[i][0].ledgerAmount, f.builderFee), `fill ${f.fillId}: the ledger's fee is the venue's`).toBe(true);
  });
  expect(await ledgerOf(userId)).toEqual(before);
  run.write({ closed: { fillIds: fills.map((f) => f.fillId), builderFees } });
});

/** The desk opened on the stock perpetual whose deployer keeps its own margin account (#7, #8). */
const marginedDesk = async (page) => {
  const s = state();
  const wallet = await openVenueDesk(page, s.account, MARGINED_DESK, s.walletKey);
  await expect(page.getByTestId('venue-contract-strip').getByRole('heading')).toContainText(MARGINED, { timeout: 20_000 });
  return { ...s, wallet, owner: wallet.address };
};
const marginedMarket = async () => (await testVenue('/markets', {})).body.value.find((m) => m.symbol === MARGINED);
const marketMargin = async (owner) => (await venueRecord(owner, '/market-margin', { symbol: MARGINED })).value;
const mainBalance = async (owner, asset) =>
  (await venueRecord(owner, '/balances')).value.find((b) => b.asset === asset) ?? { asset, free: '0', locked: '0', total: '0' };
/** The kind and owner of the action a wallet signature request asked for (the TEST venue's typed data, signing.ts). */
const signedAction = (request) => {
  const typed = JSON.parse(request.params[1]);
  return { kind: typed.message.kind, owner: typed.message.owner, payload: JSON.parse(typed.message.payload) };
};

test(`${J} #7 opens the market's margin before trading on a HIP-3 market: that market's own margin account on the venue, its collateral asset and margin mode as the deployer set them, kept apart from the main account; moving collateral in is the person's own signed transfer`, async ({
  page,
}) => {
  test.setTimeout(240_000);
  const { owner, wallet } = await marginedDesk(page);
  const m = await marginedMarket();
  expect(m, `${MARGINED} is not listed on the TEST venue`).toBeTruthy();
  // A HIP-3 market, read from the venue.
  expect(m.listedBy).toMatchObject({ known: true, value: { kind: 'hip3' } });
  await expect(rules(page).getByTestId('venue-listing')).toHaveAttribute('data-listing', 'hip3');
  // Its own margin account on the venue, with the collateral asset and margin mode its deployer set.
  expect(m.marginAccount.known).toBe(true);
  const rule = m.marginAccount.value;
  const panel = page.getByTestId('venue-market-margin');
  await expect(panel).toBeVisible();
  await expect(panel.getByTestId('venue-test')).toHaveCount(0);
  await expect(panel.getByTestId('venue-market-margin-name')).toHaveText(rule.name);
  await expect(panel.getByTestId('venue-market-margin-collateral')).toHaveText(rule.collateralAsset);
  await expect(panel.getByTestId('venue-market-margin-mode')).toHaveAttribute('data-mode', rule.marginMode);
  await expect(panel.getByTestId('venue-market-margin-note')).toHaveText(
    `${rule.name} is kept by the deployer of ${MARGINED}, apart from your main account. Orders on ${MARGINED} take their margin from it alone. Only you move collateral in or out, with your own signature.`,
  );

  // Kept apart from the main account: the venue keeps two balances, and the panel shows the market's own, not the main.
  const mainBefore = await mainBalance(owner, rule.collateralAsset);
  const before = await marketMargin(owner);
  expect(before).toMatchObject({ symbol: MARGINED, name: rule.name, collateralAsset: rule.collateralAsset, marginMode: rule.marginMode });
  expect(sameDecimal(before.total, '0')).toBe(true);
  expect(sameDecimal(mainBefore.free, '0')).toBe(false);
  await expect(panel.getByTestId('venue-market-margin-free')).toHaveText(before.free);
  await expect(panel.getByTestId('venue-market-margin-total')).toHaveText(before.total);
  // A market margined on the main account shows no such account.
  await page
    .getByTestId('venue-contract-list')
    .getByRole('button', { name: new RegExp(`^${SYMBOL} · `) })
    .click();
  await expect(page.getByTestId('venue-contract-strip').getByRole('heading')).toContainText(SYMBOL);
  await expect(page.getByTestId('venue-market-margin')).toHaveCount(0);
  await page
    .getByTestId('venue-contract-list')
    .getByRole('button', { name: new RegExp(`^${MARGINED} · `) })
    .click();
  await expect(panel).toBeVisible();

  // Nothing moves without the person's signature: declined in the wallet, both balances are as they were.
  await panel.getByRole('textbox', { name: `Amount to move (${rule.collateralAsset})` }).fill(MOVE_IN);
  wallet.rejectNext();
  await panel.getByRole('button', { name: 'Sign a move into this market’s margin' }).click();
  await page.getByTestId('market-margin-review').getByRole('button', { name: 'Confirm move', exact: true }).click();
  await continueInWallet(page);
  await expect(panel.getByTestId('venue-outcome')).toContainText('You cancelled in your wallet. Nothing was signed or sent.', {
    timeout: 15_000,
  });
  expect(await marketMargin(owner)).toEqual(before);
  expect(await mainBalance(owner, rule.collateralAsset)).toEqual(mainBefore);

  // The person's own signed transfer moves the collateral in, once.
  const signedBefore = wallet.requests.length;
  await panel.getByRole('button', { name: 'Sign a move into this market’s margin' }).click();
  await page.getByTestId('market-margin-review').getByRole('button', { name: 'Confirm move', exact: true }).click();
  await continueInWallet(page);
  await expect(panel.getByTestId('venue-outcome')).toContainText('The venue accepted it.', { timeout: 15_000 });
  expect(wallet.requests.length - signedBefore).toBe(1);
  const action = signedAction(wallet.requests.at(-1));
  expect(action).toMatchObject({
    kind: 'market_margin_transfer',
    owner,
    payload: { symbol: MARGINED, direction: 'into_market', asset: rule.collateralAsset, amount: MOVE_IN },
  });
  const after = await marketMargin(owner);
  expect(fromUnits(toUnits(after.free) - toUnits(before.free))).toBe(fromUnits(toUnits(MOVE_IN)));
  const mainAfter = await mainBalance(owner, rule.collateralAsset);
  expect(fromUnits(toUnits(mainBefore.free) - toUnits(mainAfter.free))).toBe(fromUnits(toUnits(MOVE_IN)));
  await expect(panel.getByTestId('venue-market-margin-free')).toHaveText(after.free, { timeout: 20_000 });
  await expect(panel.getByTestId('venue-market-margin-total')).toHaveText(after.total);
  run.write({ margined: { moved: MOVE_IN } });
});

test(`${J} #8 tries an open that would pass the market's open-interest cap: refused with the venue's cap named; nothing signed`, async ({
  page,
}) => {
  test.setTimeout(240_000);
  const s = state();
  if (!s.margined) throw new Error(`${J} #7 moved no collateral into ${MARGINED}'s margin, so this step has none to trade with`);
  const { owner, wallet } = await marginedDesk(page);
  // The person's leverage on the market, signed, within its cap.
  const margin = page.getByTestId('venue-margin');
  await margin.getByRole('textbox', { name: 'Leverage (times)' }).fill('5');
  await margin.getByRole('button', { name: 'Sign this leverage setting' }).click();
  await continueInWallet(page);
  await expect(margin.getByTestId('venue-outcome')).toContainText('The venue accepted it.', { timeout: 15_000 });

  const before = {
    margin: await marketMargin(owner),
    positions: (await venueRecord(owner, '/positions')).value,
    orders: (await venueRecord(owner, '/open-orders')).value,
    balances: (await venueRecord(owner, '/balances')).value,
  };
  const signedBefore = wallet.requests.length;
  const submits = submitsOf(page);
  const size = '2';
  try {
    // The deployer's cap, one unit above what is open now: an open of two would pass it.
    const open = (await marginedMarket()).openInterest.value.size;
    const cap = fromUnits(toUnits(open) + toUnits('1'));
    const set = await testVenue('/test/open-interest-cap', { symbol: MARGINED, capSize: cap });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    const m = await marginedMarket();
    expect(m.openInterest).toEqual({ known: true, value: { size: open, capSize: cap } });
    // The desk shows the market's open interest and its deployer's cap, as the venue reports them.
    await expect(rules(page).getByTestId('venue-open-interest-cap')).toHaveText(`At most ${cap} ${m.baseAsset} open, set by its deployer`, {
      timeout: 20_000,
    });
    await expect(rules(page).getByTestId('venue-open-interest')).toHaveText(`${open} ${m.baseAsset} open, as the venue reports it`);

    const ticket = page.getByTestId('venue-ticket');
    await ticket.getByRole('button', { name: 'Long', exact: true }).click();
    await ticket.getByRole('combobox', { name: 'Order type', exact: true }).click();
    await ticket.getByRole('option', { name: 'Market', exact: true }).click();
    await ticket.getByRole('textbox', { name: `Size (${m.baseAsset})` }).fill(size);
    await ticket.getByRole('textbox', { name: 'Worst price (slippage limit)' }).fill('105');
    await moreOrderOptions(ticket);
    await ticket.getByRole('combobox', { name: 'Margin asset' }).selectOption('USDC');
    await ticket.getByRole('button', { name: 'Review long' }).click();
    // Refused by the venue, its cap named, before the wallet is asked.
    await expect(ticket.getByRole('alert')).toContainText(
      `The venue refused it: ${MARGINED}'s deployer caps its open interest at ${cap} ${m.baseAsset}; ${open} ${m.baseAsset} is open, so ${size} ${m.baseAsset} more would pass the cap`,
      { timeout: 15_000 },
    );
    await expect(page.getByTestId('venue-review')).toHaveCount(0);
    await page.waitForTimeout(1_000);
  } finally {
    await testVenue('/test/open-interest-cap', { symbol: MARGINED, capSize: OI_CAP });
  }
  // Nothing signed and nothing sent: the margin account, positions, orders and balances are as they were.
  expect(wallet.requests.length).toBe(signedBefore);
  await expect(page.getByRole('dialog', { name: 'Check before you sign' })).toHaveCount(0);
  expect(submits).toHaveLength(0);
  expect(await marketMargin(owner)).toEqual(before.margin);
  expect((await venueRecord(owner, '/positions')).value).toEqual(before.positions);
  expect((await venueRecord(owner, '/open-orders')).value).toEqual(before.orders);
  expect((await venueRecord(owner, '/balances')).value).toEqual(before.balances);
});

/** On the margined market's ticket: a long of `size` at market (worst price 105) or a resting limit at `price`, signed once. */
async function placeLong(page, { size, limit = null, confirm = 'Open long' }) {
  const ticket = page.getByTestId('venue-ticket');
  await ticket.getByRole('button', { name: 'Long', exact: true }).click();
  await ticket.getByRole('combobox', { name: 'Order type', exact: true }).click();
  await ticket.getByRole('option', { name: limit ? 'Limit' : 'Market', exact: true }).click();
  await ticket.getByRole('textbox', { name: 'Size (XSTD)' }).fill(size);
  await ticket.getByRole('textbox', { name: limit ? 'Price' : 'Worst price (slippage limit)', exact: true }).fill(limit ?? '105');
  await moreOrderOptions(ticket);
  await ticket.getByRole('combobox', { name: 'Margin asset' }).selectOption('USDC');
  await ticket.getByRole('button', { name: 'Review long' }).click();
  const sheet = page.getByTestId('venue-review');
  await expect(sheet).toBeVisible({ timeout: 15_000 });
  await sheet.getByRole('button', { name: confirm, exact: true }).click();
  await continueInWallet(page);
  await expect(sheet.getByTestId('venue-outcome').last()).toContainText(limit ? 'Open on the venue.' : 'Filled on the venue.', {
    timeout: 15_000,
  });
  await sheet.getByRole('button', { name: 'Back', exact: true }).click();
}

/** A position open and an order resting on XSTD-PERP, both the person's own, as the venue records them. */
async function holdAndRest(page, owner) {
  await placeLong(page, { size: '2' });
  await placeLong(page, { size: '1', limit: '90', confirm: 'Add to long' });
  const positions = (await venueRecord(owner, '/positions')).value.filter((p) => p.symbol === MARGINED);
  expect(positions).toHaveLength(1);
  expect(sameDecimal(positions[0].size, '2')).toBe(true);
  const resting = (await venueRecord(owner, '/open-orders')).value.filter((o) => o.symbol === MARGINED);
  expect(resting).toHaveLength(1);
  const row = page.getByTestId('venue-positions').locator(`tr[data-symbol="${MARGINED}"]`);
  await expect(row).toBeVisible({ timeout: 15_000 });
  return { position: positions[0], order: resting[0] };
}

/** The person's settlement in the event, the venue's record of it, and the desk's History row for it. */
async function settlementOf(page, owner, event) {
  const all = (await venueRecord(owner, '/settlements', { since: since() })).value.filter((x) => x.symbol === MARGINED);
  const mine = all.filter((x) => x.settledAt === event.eventAt);
  expect(mine).toHaveLength(1);
  await page.getByTestId('venue-blotter').getByRole('button', { name: 'History' }).click();
  const row = page.getByTestId('venue-settlements').locator(`tr[data-settled="${MARGINED}"][data-at="${event.eventAt}"]`);
  await expect(row).toBeVisible({ timeout: 20_000 });
  return { settled: mine[0], row };
}

// The venue publishes neither event yet (journeys.json, `waits`), and a money step that fails and then passes still counts as
// failed, so a second try can change nothing: each is tried once, which is over a minute less on every run.
test.describe(() => {
  test.describe.configure({ retries: 0 });

  test(`${J} #9 the market's deployer halts it while the position is open: orders cancelled and the position settled at the venue's mark price, both as the venue reports them, with the time; no new open until the venue resumes the market`, async ({
    page,
  }) => {
    test.setTimeout(300_000);
    if (!state().margined) throw new Error(`${J} #7 moved no collateral into ${MARGINED}'s margin, so this step has none to trade with`);
    const { owner, wallet, account } = await marginedDesk(page);
    const { userId } = await api(account);
    const { position, order } = await holdAndRest(page, owner);
    const ledgerBefore = await ledgerOf(userId);
    const marginBefore = await marketMargin(owner);
    const { displayName } = await venueInfo();
    try {
      expect((await testVenue('/test/set-mark', { symbol: MARGINED, price: SETTLE_MARK })).status).toBe(200);
      const halted = await testVenue('/test/deployer-halt', { symbol: MARGINED });
      expect(halted.status, JSON.stringify(halted.body)).toBe(200);
      const event = halted.body.event;
      expect(event).toMatchObject({ kind: 'deployer_halt', settlementPrice: SETTLE_MARK, reopenedAt: null });
      const m = await marginedMarket();
      expect(m.status).toBe('halted');
      expect(m.lastEvent).toEqual({ known: true, value: event });

      // The desk shows the venue's report: the halt, its time, the mark every position settled at, and no new open.
      const shown = rules(page).getByTestId('venue-market-event');
      await expect(shown).toHaveAttribute('data-kind', 'deployer_halt', { timeout: 20_000 });
      await expect(shown).toHaveAttribute('data-at', event.eventAt);
      await expect(shown.getByTestId('venue-market-event-words')).toHaveText(
        `${displayName} reports ${MARGINED} halted by its deployer at ${event.eventAt}: every order on it was cancelled and every position settled at the mark price ${event.settlementPrice}.`,
      );
      await expect(shown.getByTestId('venue-market-event-state')).toHaveText(`No new open on ${MARGINED} until the venue resumes it.`);

      // The position settled at the venue's mark, and the order cancelled, as the venue records them.
      expect((await venueRecord(owner, '/positions')).value.filter((p) => p.symbol === MARGINED)).toEqual([]);
      expect((await venueRecord(owner, '/open-orders')).value.filter((o) => o.symbol === MARGINED)).toEqual([]);
      expect((await venueRecord(owner, '/order-by-client-id', { venueClientOrderId: order.venueClientOrderId })).value).toMatchObject({
        status: 'canceled',
      });
      const { settled, row } = await settlementOf(page, owner, event);
      expect(settled).toMatchObject({ kind: 'deployer_halt', side: 'long', price: event.settlementPrice });
      expect(sameDecimal(settled.size, position.size)).toBe(true);
      expect(settled.cancelledOrders).toEqual([order.venueClientOrderId]);
      // Its result is the venue's: (mark - entry) x size on the long it settled.
      expect(
        sameDecimal(
          settled.realisedPnl,
          fromUnits(((toUnits(SETTLE_MARK) - toUnits(position.entryPrice)) * toUnits(position.size)) / toUnits('1')),
        ),
      ).toBe(true);
      await expect(row).toHaveAttribute('data-kind', 'deployer_halt');
      await expect(row.locator('[data-cell="why"]')).toHaveText('Its deployer halted it');
      await expect(row.locator('[data-cell="position"]')).toHaveText(`Long ${settled.size}`);
      await expect(row.locator('[data-cell="price"]')).toHaveText(settled.price);
      await expect(row.locator('[data-cell="realised"]')).toHaveText(signedLook(settled.realisedPnl));
      await expect(row.locator('[data-cell="cancelled"]')).toHaveText('1');
      await expect(row.locator('[data-cell="time"] time')).toHaveAttribute('datetime', event.eventAt);
      await page.getByTestId('venue-blotter').getByRole('button', { name: 'Positions' }).click();
      await expect(page.getByTestId('venue-positions').locator(`tr[data-symbol="${MARGINED}"]`)).toHaveCount(0, { timeout: 20_000 });
      // The margin and the result came back to the market's own account; our ledger posted nothing of the person's.
      const marginAfter = await marketMargin(owner);
      expect(sameDecimal(marginAfter.locked, '0')).toBe(true);
      expect(fromUnits(toUnits(marginAfter.free))).toBe(
        fromUnits(toUnits(marginBefore.free) + toUnits(marginBefore.locked) + toUnits(settled.realisedPnl)),
      );
      expect(await ledgerOf(userId)).toEqual(ledgerBefore);

      // No new open until the venue resumes the market: refused in the venue's words before anything is signed.
      const signedBefore = wallet.requests.length;
      const submits = submitsOf(page);
      const ticket = page.getByTestId('venue-ticket');
      await ticket.getByRole('button', { name: 'Long', exact: true }).click();
      await ticket.getByRole('combobox', { name: 'Order type', exact: true }).click();
      await ticket.getByRole('option', { name: 'Market', exact: true }).click();
      await ticket.getByRole('textbox', { name: 'Size (XSTD)' }).fill('1');
      await ticket.getByRole('textbox', { name: 'Worst price (slippage limit)' }).fill('105');
      await ticket.getByRole('button', { name: 'Review long' }).click();
      await expect(ticket.getByRole('alert')).toContainText(`The venue refused it: ${MARGINED} is halted on ${displayName}`, {
        timeout: 15_000,
      });
      await expect(page.getByTestId('venue-review')).toHaveCount(0);
      await page.waitForTimeout(1_000);
      expect(wallet.requests.length).toBe(signedBefore);
      expect(submits).toHaveLength(0);

      // The venue resumes it, and the desk shows when, as the venue reports it.
      expect((await testVenue('/test/market-status', { symbol: MARGINED, status: 'trading' })).status).toBe(200);
      const resumed = (await marginedMarket()).lastEvent.value;
      expect(resumed.reopenedAt).not.toBeNull();
      await expect(shown.getByTestId('venue-market-event-state')).toHaveText(`The venue resumed ${MARGINED} at ${resumed.reopenedAt}.`, {
        timeout: 20_000,
      });
    } finally {
      await restoreMargined();
    }
  });

  test(`${J} #10 holds a stock perpetual through a TEST split: the position settled and the market reopened as the venue reports them, with the time; my orders cancelled; the result of the settlement in my history`, async ({
    page,
  }) => {
    test.setTimeout(300_000);
    if (!state().margined) throw new Error(`${J} #7 moved no collateral into ${MARGINED}'s margin, so this step has none to trade with`);
    const { owner, account } = await marginedDesk(page);
    const { userId } = await api(account);
    const { position, order } = await holdAndRest(page, owner);
    const ledgerBefore = await ledgerOf(userId);
    const { displayName } = await venueInfo();
    try {
      expect((await testVenue('/test/set-mark', { symbol: MARGINED, price: SETTLE_MARK })).status).toBe(200);
      const split = await testVenue('/test/split', { symbol: MARGINED, ratio: SPLIT_RATIO });
      expect(split.status, JSON.stringify(split.body)).toBe(200);
      const event = split.body.event;
      expect(event).toMatchObject({ kind: 'split', settlementPrice: SETTLE_MARK, splitRatio: SPLIT_RATIO });
      expect(event.reopenedAt).not.toBeNull();
      // The market reopened, as the venue reports it.
      const m = await marginedMarket();
      expect(m.status).toBe('trading');
      expect(m.lastEvent).toEqual({ known: true, value: event });
      const shown = rules(page).getByTestId('venue-market-event');
      await expect(shown).toHaveAttribute('data-kind', 'split', { timeout: 20_000 });
      await expect(shown).toHaveAttribute('data-reopened', event.reopenedAt);
      await expect(shown.getByTestId('venue-market-event-words')).toHaveText(
        `${displayName} reports a ${SPLIT_RATIO} for 1 split on ${MARGINED} at ${event.eventAt}: every order on it was cancelled and every position settled at the mark price ${event.settlementPrice}. The venue reopened it at ${event.reopenedAt}.`,
      );

      // My orders cancelled, and the position settled, as the venue records them.
      expect((await venueRecord(owner, '/open-orders')).value.filter((o) => o.symbol === MARGINED)).toEqual([]);
      expect((await venueRecord(owner, '/order-by-client-id', { venueClientOrderId: order.venueClientOrderId })).value).toMatchObject({
        status: 'canceled',
      });
      expect((await venueRecord(owner, '/positions')).value.filter((p) => p.symbol === MARGINED)).toEqual([]);
      // The page shows the position settled once its next read lands; until then the held row (and its
      // "Exit orders XSTD-PERP" button) is still drawn, so the tab is pressed by its exact name, after the row is gone.
      await page.getByTestId('venue-blotter').getByRole('button', { name: 'Positions', exact: true }).click();
      await expect(page.getByTestId('venue-positions').locator(`tr[data-symbol="${MARGINED}"]`)).toHaveCount(0, { timeout: 20_000 });
      await page.getByTestId('venue-blotter').getByRole('button', { name: 'Open orders', exact: true }).click();
      await expect(page.getByTestId('venue-blotter').getByText(order.venueClientOrderId)).toHaveCount(0);

      // The result of the settlement in my history: the venue's own figures, with the time.
      const { settled, row } = await settlementOf(page, owner, event);
      expect(settled).toMatchObject({ kind: 'split', side: 'long', price: event.settlementPrice });
      expect(sameDecimal(settled.size, position.size)).toBe(true);
      expect(settled.cancelledOrders).toEqual([order.venueClientOrderId]);
      await expect(row.locator('[data-cell="why"]')).toHaveText('A split');
      await expect(row.locator('[data-cell="position"]')).toHaveText(`Long ${settled.size}`);
      await expect(row.locator('[data-cell="price"]')).toHaveText(settled.price);
      await expect(row.locator('[data-cell="realised"]')).toHaveText(signedLook(settled.realisedPnl));
      await expect(row.locator('[data-cell="cancelled"]')).toHaveText('1');
      await expect(row.locator('[data-cell="time"] time')).toHaveAttribute('datetime', event.eventAt);
      // The venue settles; our ledger posts nothing of the person's.
      expect(await ledgerOf(userId)).toEqual(ledgerBefore);
    } finally {
      await restoreMargined();
    }
  });
});
