// World: book, gates, restart, stack
import { randomBytes } from 'node:crypto';
import { expect, test } from './journey.mjs';
import { signUp, verify } from './desk.mjs';
import { differs } from './figures.mjs';
import {
  TRADE,
  provesCloses,
  provesClosedTrade,
  provesOneOpen,
  provesOpenReview,
  provesPosition,
  provesRefusedWhileDown,
} from './first-position.mjs';
import { nextHands } from './hands-next.mjs';
import { api, journeyState, restartService } from './stack.mjs';
import { testWalletKey } from './test-wallet.mjs';
import { testDeposit, testVenue, venueForThisFile, venueRunState } from './venue.mjs';

// J-derivatives-01 on the new front: the proofs of first-position.mjs, which J-derivatives-01-venue.pw.mjs gives on the
// front of today, with this front's own hands. The steps carry the journey's numbers, so a step that both files have must
// pass in both. Only the server opens the new front, for the accounts on its list, so #1 puts its TEST account on the list
// and the file takes it off again. #2 (who may trade what) still has to be written for this front. #3, #5 and #7 pin the
// old ticket.
const J = 'J-derivatives-01';
const run = journeyState(`${J}-next-${process.env.JOURNEY_RUN_ID ?? 'local'}`);

test.describe.configure({ mode: 'default' });
venueForThisFile(test);

/** The TEST account whose user id this is gets the new front from here on; without one, nobody does. */
const givesNewFront = (userId) => restartService('identity', { LOCAL_STACK_NEXT_FRONT: userId });
test.beforeAll(async () => {
  test.setTimeout(240_000);
  // after a failed step a fresh worker goes on, and the one before it emptied the list
  const { userId } = run.read();
  if (userId) await givesNewFront(userId);
});
test.afterAll(async () => {
  test.setTimeout(240_000);
  await givesNewFront(undefined);
});

async function front(page) {
  const { account, walletKey, owner } = venueRunState(run, J);
  const hands = nextHands(page);
  const wallet = await hands.open({ who: account, key: walletKey });
  return { page, hands, wallet, owner, account };
}

test(`${J} #1 opens the new desk with a funded wallet; while the exchange is down a trade is refused in words and nothing leaves`, async ({
  page,
}) => {
  test.setTimeout(300_000);
  const account = await signUp(page, 'vnext');
  await verify(page, account);
  const { userId } = await api(account);
  run.reset({ account, walletKey: testWalletKey(), userId });
  await givesNewFront(userId);
  const { owner } = venueRunState(run, J);
  expect(await testDeposit(owner, 'USDC', '1000', `84532:0x${randomBytes(32).toString('hex')}:0`)).toBe(true);
  await provesRefusedWhileDown(await front(page));
});

test(`${J} #4 reads the market: the price on the screen is the exchange's own`, async ({ page }) => {
  const { hands } = await front(page);
  await expect(async () => {
    const shown = await hands.market(TRADE.symbol);
    const market = (await testVenue('/markets', {})).body.value.find((m) => m.symbol === TRADE.symbol);
    expect(differs(shown.mark, market.mark.value, (market.tickSize.split('.')[1] ?? '').length)).toBeNull();
  }).toPass({ timeout: 20_000 });
});

test(`${J} #6 reviews an open: size, side, leverage, worst price, margin and fee are known; going back sends nothing`, async ({ page }) => {
  const ctx = await front(page);
  const { requests } = ctx.wallet;
  const from = requests.length;
  await provesOpenReview(ctx);
  await ctx.hands.back();
  expect(requests.length - from).toBe(0);
});

test(`${J} #8 confirms twice in one moment: one order, signed as reviewed, and the exchange opens one position`, async ({ page }) => {
  await provesOneOpen(await front(page));
});

test(`${J} #9 reads the position: every figure is the exchange's own`, async ({ page }) => {
  await provesPosition(await front(page));
});

test(`${J} #10 closes a part, then the rest: each once, as reviewed; our ledger posts only our builder fee`, async ({ page }) => {
  test.setTimeout(240_000);
  await provesCloses(await front(page));
});

test(`${J} #11 reads the closed trade: its result is the exchange's, fees counted`, async ({ page }) => {
  await provesClosedTrade(await front(page));
});
