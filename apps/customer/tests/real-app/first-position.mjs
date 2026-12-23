import { api, fromUnits, toUnits } from './stack.mjs';
import { expect } from './journey.mjs';
import { differs } from './figures.mjs';
import { ledgerRead } from './ledger-door.mjs';
import { marketTick, sameDecimal, testVenue, venueBalance, venueInfo, venueRecord } from './venue.mjs';

// What J-derivatives-01 proves about a person's money, the same on every front: what they were shown, what their wallet
// signed, what the exchange holds and what our ledger saved. `hands` presses and reads on one front (hands-old.mjs,
// hands-next.mjs) and hands back only what a person sees there; every verdict is here. Every figure is TEST.

/** A TEST market long of 0.1 BTC at 10x isolated, without a stop, at most 60100 where the front lets the person type that. */
export const TRADE = { symbol: 'BTC-PERP', base: 'BTC', side: 'long', size: '0.1', leverage: '10', stop: 'none', limit: '60100' };
const { symbol } = TRADE;

const since = () => new Date(Date.now() - 3_600_000).toISOString();
const digitsOf = (step) => (step.split('.')[1] ?? '').replace(/0+$/, '').length;
const sum = (list, of) => fromUnits(list.reduce((t, one) => t + toUnits(of(one)), 0n));
const heldNow = async (owner) => (await venueRecord(owner, '/positions')).value;
const restingNow = async (owner) => (await venueRecord(owner, '/open-orders')).value;
export const fillsOf = async (owner) => (await venueRecord(owner, '/fills', { since: since() })).value.filter((f) => f.symbol === symbol);

/** The shown figure is the exact one (figures.mjs `differs`). */
const says = (name, figure, exact, atLeast) => expect(differs(figure, exact, atLeast), `${name}: ${figure.text}`).toBeNull();
/** Both amounts are within one percent: a review's estimate against what then happened. */
const near = (name, figure, exact) => {
  expect(figure.value, `${name} is known on the review`).not.toBeNull();
  const off = toUnits(figure.value) - toUnits(exact);
  expect((off < 0n ? -off : off) * 100n <= toUnits(exact), `${name}: the review said ${figure.text}, and it became ${exact}`).toBe(true);
};

/** How many times in a row the same must be read, a quarter of a second apart, before nothing more is on its way. */
const SAME_READS = 8;
/**
 * No answer says that a second order will never land. So the exchange (what is held, resting and filled) and what left this
 * page are read until they are the same `SAME_READS` times in a row. The caller then judges what stands there.
 */
async function settles({ owner, wallet, submits }) {
  let last = '';
  let same = 0;
  const read = async () => {
    const [held, resting, fills] = await Promise.all([heldNow(owner), restingNow(owner), fillsOf(owner)]);
    const now = JSON.stringify([
      held.map((p) => [p.symbol, p.side, p.size]),
      resting.map((o) => o.venueOrderId),
      fills.map((f) => f.fillId),
      wallet.requests.length,
      submits.length,
    ]);
    same = now === last ? same + 1 : 1;
    last = now;
    return same;
  };
  await expect
    .poll(read, { message: 'the exchange and this page come to rest', intervals: [250], timeout: 30_000 })
    .toBeGreaterThanOrEqual(SAME_READS);
}

/** Every action the person's wallet signed for the exchange since its request number `from`, as the exchange reads it. */
const signedSince = (wallet, from) =>
  wallet.requests.slice(from).map(({ method, params }) => {
    if (method !== 'eth_signTypedData_v4') return { kind: method };
    const { kind, payload } = JSON.parse(params[1]).message;
    return { ...JSON.parse(payload), kind };
  });
const ordersIn = (signed) => signed.filter((one) => /order/.test(one.kind));
/** What opening a first position may ask the wallet for beside the order. Anything else is a signature nobody reviewed. */
const MAY_SIGN = new Set(['place_order', 'update_leverage', 'approve_builder_fee']);

/** Every signed action the page sends to our door from now on, with the door's answer. */
export function watchDoor(page) {
  const submits = [];
  page.on('response', (res) => {
    const req = res.request();
    if (req.method() === 'POST' && new URL(req.url()).pathname === '/api/v1/venue/submit')
      submits.push(res.json().then((answer) => ({ body: req.postDataJSON(), answer })));
  });
  return submits;
}

/** The review of an open says what was asked for, with every figure known, and nothing has left yet. */
export async function provesOpenReview({ hands, wallet, owner }) {
  const from = wallet.requests.length;
  const before = await heldNow(owner);
  const review = await hands.reviewOpen(TRADE);
  expect(review.side, 'the review says which way').toMatch(/\b(long|buy)\b/);
  says('size', review.size, TRADE.size, 'all');
  says('leverage', review.leverage, TRADE.leverage, 'all');
  for (const name of ['worst', 'margin', 'fee']) expect(review[name].value, `${name} is known: "${review[name].text}"`).not.toBeNull();
  expect(ordersIn(signedSince(wallet, from)), 'no order is signed before the person confirms').toEqual([]);
  expect(await heldNow(owner)).toEqual(before);
  expect(await restingNow(owner)).toEqual([]);
  return review;
}

/** One order was signed since `from`, and it is the reviewed one: its side, its size and the worst price the person saw. */
function oneOrderAsReviewed(wallet, from, review, { side, closes }) {
  const signed = signedSince(wallet, from);
  expect(
    signed.map((one) => one.kind).filter((kind) => !MAY_SIGN.has(kind)),
    'nothing was signed that the person did not review',
  ).toEqual([]);
  const orders = ordersIn(signed);
  expect(orders, 'one confirmation is one signed order').toHaveLength(1);
  const [order] = orders;
  expect(order).toMatchObject({ kind: 'place_order', symbol, side, timeInForce: 'IOC', reduceOnly: closes });
  says('the size signed', review.size, order.amount, 'all');
  says('the worst price signed', review.worst, order.price, 'all');
  return order;
}
const byOrder = (fills) => Map.groupBy(fills, (f) => f.venueClientOrderId);

/** Confirms twice in one moment: one signature for one order, and the exchange holds exactly what the review said. */
export async function provesOneOpen({ page, hands, wallet, owner }, { onReview = async () => {} } = {}) {
  expect(await heldNow(owner), 'nothing is held yet').toEqual([]);
  const fillsBefore = new Set((await fillsOf(owner)).map((f) => f.fillId));
  const submits = watchDoor(page);
  const from = wallet.requests.length;
  const review = await provesOpenReview({ hands, wallet, owner });
  await onReview();
  await hands.send({ twice: true });
  const answer = await hands.answer();
  await settles({ owner, wallet, submits });
  oneOrderAsReviewed(wallet, from, review, { side: 'buy', closes: false });

  const held = await heldNow(owner);
  expect(held).toHaveLength(1);
  expect(held[0]).toMatchObject({ symbol, side: 'long', marginMode: 'isolated', leverageBps: Number(TRADE.leverage) * 10_000 });
  expect(sameDecimal(held[0].size, TRADE.size)).toBe(true);
  expect(await restingNow(owner)).toEqual([]);
  if (answer) says('filled', answer.filled, held[0].size, 'all');

  // What happened is what the review promised: never a worse price, never a higher fee, the margin it named.
  const fills = (await fillsOf(owner)).filter((f) => !fillsBefore.has(f.fillId));
  expect(byOrder(fills).size, 'the exchange filled one order').toBe(1);
  for (const f of fills)
    expect(toUnits(f.price) <= toUnits(review.worst.value), `filled at ${f.price}, worst ${review.worst.text}`).toBe(true);
  const paid = sum(fills, (f) => fromUnits(toUnits(f.venueFee) + toUnits(f.builderFee)));
  const lastDigit = 10n ** BigInt(18 - review.fee.digits);
  expect(toUnits(paid) < toUnits(review.fee.value) + lastDigit, `paid ${paid} in fees, the review said ${review.fee.text}`).toBe(true);
  near('fee', review.fee, paid);
  near('margin', review.margin, held[0].margin);
  if (held[0].liquidationPrice.known) near('liquidation', review.liquidation, held[0].liquidationPrice.value);
  return { signed: wallet.requests.length - from, submits: await Promise.all(submits) };
}

/** Every figure of the position is the exchange's own, at the market's own digits. The price moves, so both are read again. */
export async function provesPosition({ hands, owner }) {
  const price = digitsOf(await marketTick(owner, symbol));
  await expect(async () => {
    const shown = await hands.position(symbol);
    const [held] = await heldNow(owner);
    says('size', shown.size, held.size, 'all');
    says('entry', shown.entry, held.entryPrice, price);
    says('mark', shown.mark, held.markPrice, price);
    says('open profit', shown.profit, held.unrealisedPnl);
    says('margin', shown.margin, held.margin);
    says('leverage', shown.leverage, String(held.leverageBps / 10_000), 'all');
    expect(shown.marginMode).toContain(held.marginMode);
    if (held.liquidationPrice.known) says('liquidation', shown.liquidation, held.liquidationPrice.value, price);
    else expect(shown.liquidation.value, 'a liquidation price nobody knows is never a figure').toBeNull();
  }).toPass({ timeout: 30_000 });
}

/** One reviewed close, confirmed twice in one moment: one close-only order for the size on the review, and no more. */
async function closesOnce({ page, hands, wallet, owner }, part, onReview) {
  const [before] = await heldNow(owner);
  const from = wallet.requests.length;
  const submits = watchDoor(page);
  const review = await hands.reviewClose(symbol, part);
  expect(review.side, 'the review says which way').toMatch(/\b(sell|close)/);
  const size = toUnits(review.size.value);
  if (part) expect(size > 0n && size < toUnits(before.size), `${review.size.text} is a part of ${before.size}`).toBe(true);
  else says('the whole position', review.size, before.size, 'all');
  for (const name of ['worst', 'fee']) expect(review[name].value, `${name} is known: "${review[name].text}"`).not.toBeNull();
  expect(wallet.requests.length - from, 'nothing is signed before the person confirms').toBe(0);
  expect(submits, 'nothing is sent before the person confirms').toHaveLength(0);
  await onReview(part);

  await hands.send({ twice: part });
  const answer = await hands.answer();
  await settles({ owner, wallet, submits });
  oneOrderAsReviewed(wallet, from, review, { side: 'sell', closes: true });
  if (answer) says('closed', answer.filled, review.size.value, 'all');
  const left = fromUnits(toUnits(before.size) - size);
  await expect.poll(async () => (await heldNow(owner))[0]?.size ?? '0', { timeout: 15_000 }).toBe(left);
  return { size: review.size.value, left, signed: wallet.requests.length - from, submits: await Promise.all(submits) };
}

/** The same signed close sent again, as a lost answer's retry would: the first answer comes back, and nothing more closes. */
async function repeatsNothing({ wallet, person, owner }, sent, left) {
  expect(sent.answer.outcome, JSON.stringify(sent.answer).slice(0, 400)).toMatchObject({ definite: true, accepted: true });
  expect(sent.answer.replayed).toBe(false);
  const before = await fillsOf(owner);
  const replay = await person.post('/api/v1/venue/submit', sent.body);
  expect(replay.status, JSON.stringify(replay.body).slice(0, 400)).toBe(200);
  expect(replay.body.replayed).toBe(true);
  expect(replay.body.outcome).toEqual(sent.answer.outcome);
  await settles({ owner, wallet, submits: [] });
  expect((await heldNow(owner))[0]?.size).toBe(left);
  expect(await restingNow(owner)).toEqual([]);
  expect(await fillsOf(owner)).toHaveLength(before.length);
}

/**
 * A part closes, then the rest. The two together are the whole position, the screen and the exchange both hold nothing and
 * lock nothing, each closing fill shows the exchange's own result, and our ledger posts our builder fee and nothing else.
 */
export async function provesCloses(ctx, { onReview = async () => {} } = {}) {
  const { hands, owner, account } = ctx;
  const person = await api(account);
  const ledgerBefore = await person.balances();
  const [opened] = await heldNow(owner);
  const first = await closesOnce(ctx, true, onReview);
  await repeatsNothing({ ...ctx, person }, first.submits[0], first.left);
  const rest = await closesOnce(ctx, false, onReview);

  expect(await heldNow(owner)).toEqual([]);
  expect(await restingNow(owner)).toEqual([]);
  await hands.holdsNothing(symbol);
  await expect.poll(async () => (await hands.marginUsed()).value, { timeout: 15_000 }).toMatch(/^0(\.0+)?$/);
  expect(sameDecimal((await venueBalance(owner, 'USDC')).locked, '0')).toBe(true);

  const fills = await fillsOf(owner);
  const closing = fills.filter((f) => f.realisedPnl !== null);
  const sizes = [...byOrder(closing).values()].map((list) => sum(list, (f) => f.amount));
  expect(sizes.sort(), 'two closes, each its own order').toEqual([first.size, rest.size].map((s) => fromUnits(toUnits(s))).sort());
  expect(sum(closing, (f) => f.amount)).toBe(opened.size);
  await hands.history();
  for (const f of closing)
    await expect(async () => says('the result of a closing fill', await hands.fillProfit(f.fillId), f.realisedPnl)).toPass({
      timeout: 20_000,
    });

  await provesFeesPosted(owner, fills, closing);
  expect(await person.balances(), "the person's own balances on our ledger never move").toEqual(ledgerBefore);
  return { first, rest, closing };
}

/** One transaction for each fill that carries our builder fee, under the fill's own key, exactly as the exchange charged it. */
async function provesFeesPosted(owner, fills, closing) {
  const { id } = await venueInfo();
  for (const f of closing) expect(toUnits(f.builderFee), `our builder fee on close fill ${f.fillId}`).toBeGreaterThan(0n);
  for (const f of fills) {
    const businessKey = `builder-fee:${id}:${owner.toLowerCase()}:${f.fillId}`;
    const trace = () => ledgerRead(`/operator/trace?businessKey=${encodeURIComponent(businessKey)}`);
    if (toUnits(f.builderFee) === 0n) {
      expect(await trace()).toEqual({ found: false, businessKey });
      continue;
    }
    await expect.poll(async () => (await trace()).found, { timeout: 30_000, message: `${businessKey} posted` }).toBe(true);
    const tx = await trace();
    expect(tx).toMatchObject({ businessKey, module: 'trade', reason: 'trade.builder_fee.earned' });
    expect(tx.postings).toHaveLength(2);
    for (const p of tx.postings) {
      expect(p.assetId).toBe(f.feeAsset);
      expect(sameDecimal(p.amount, f.builderFee)).toBe(true);
    }
  }
}

/** The closed trade's result is the exchange's, and the screen says it either before the fees with the fees beside it, or after them. */
export async function provesClosedTrade({ hands, owner }) {
  expect(await heldNow(owner), 'the position is closed').toEqual([]);
  const fills = await fillsOf(owner);
  expect(fills.length).toBeGreaterThan(0);
  const gross = sum(
    fills.filter((f) => f.realisedPnl !== null),
    (f) => f.realisedPnl,
  );
  const fees = sum(fills, (f) => fromUnits(toUnits(f.venueFee) + toUnits(f.builderFee)));
  await hands.history();
  await expect(async () => {
    const shown = await hands.closedTrade(symbol);
    if (shown.afterFees) says('result after fees', shown.afterFees, fromUnits(toUnits(gross) - toUnits(fees)));
    else {
      says('result before fees', shown.beforeFees, gross);
      says('fees', shown.fees, fees);
    }
  }).toPass({ timeout: 20_000 });
}

/** While the exchange is down a trade is refused in words a person reads, and nothing is signed, sent or held. */
export async function provesRefusedWhileDown({ page, hands, wallet, owner }) {
  const from = wallet.requests.length;
  const submits = watchDoor(page);
  try {
    expect((await testVenue('/test/switches', { venueDown: true })).status).toBe(200);
    const words = await hands.refusedOpen(TRADE);
    expect(words, 'a sentence, not a code').toMatch(/^\S+(\s+\S+){2,}/);
    expect(words).not.toMatch(/\w+[._]\w+[._]\w+/);
  } finally {
    await testVenue('/test/switches', { venueDown: false });
  }
  expect(wallet.requests.length - from).toBe(0);
  expect(submits).toHaveLength(0);
  expect(await heldNow(owner)).toEqual([]);
  expect(await restingNow(owner)).toEqual([]);
}
