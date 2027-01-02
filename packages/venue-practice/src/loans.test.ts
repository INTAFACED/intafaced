import { DatabaseSync } from 'node:sqlite';
import { add, compare, div, mul, parseAmount, sub, ZERO } from '@intafaced/ledger-client/money';
import type { UserVenueLoan, VenueIntent, VenueSubmitOutcome } from '@intafaced/venue-contracts';
import { expect, it } from 'vitest';
import { coinSymbol } from './coins.js';
import { freshFiles } from './fresh-file.testkit.js';
import { a, f, key, market, order, person, send, signed, world as worldIn, type Person, type World } from './practice.testkit.js';

const freshFile = freshFiles();
const HOUR = 3_600_000;
const priced = (w: World, btc = 60_000, hype = 40): void => {
  w.live('BTC', { bid: String(btc), ask: String(btc) });
  w.live('HYPE', { bid: String(hype), ask: String(hype) });
};
/** Somebody with a tenth of a bitcoin and a hundred HYPE, less what buying them cost. */
async function lender(
  over: { readonly path?: string; readonly lends?: boolean; readonly onlyNeeded?: boolean } = {},
): Promise<{ readonly w: World; readonly who: Person }> {
  const w = worldIn({ path: freshFile(), start: '100000', lends: true, ...over });
  priced(w);
  w.venue.onLoanRate('0.05');
  return { w, who: person('borrower') };
}
const buys = async (w: World, who: Person, coin: string, amount: string, price: string) =>
  done(await send(w, who, market('buy', { symbol: coinSymbol(coin), amount, price })));

function done(outcome: VenueSubmitOutcome): string | null {
  if (!outcome.definite || !outcome.accepted)
    throw new Error(`refused: ${JSON.stringify(outcome, (_, v) => (typeof v === 'bigint' ? f(v) : v))}`);
  return outcome.venueRef;
}
/** Five times the loan in the coin, unless something else is said: exactly what it takes at the prices of `priced`. */
const takes = (amount: string, price: string): string => {
  const unit = a('0.00000001');
  return f(((div(mul(a(amount), a('5')), a(price), 'ceil') + unit - 1n) / unit) * unit);
};
const borrow = (
  amount: string,
  {
    coin = 'BTC',
    behind = takes(amount, coin === 'BTC' ? '60000' : '40'),
    moveKey = key('loan'),
    changes = undefined as number | undefined,
  } = {},
): VenueIntent => ({
  kind: 'borrow',
  asset: 'USDC',
  amount: a(amount),
  behind: { asset: coin, amount: a(behind) },
  moveKey,
  ...(changes === undefined ? {} : { changes }),
});
const repay = (amount: string, moveKey = key('repay'), changes?: number): VenueIntent => ({
  kind: 'repay',
  asset: 'USDC',
  amount: a(amount),
  moveKey,
  ...(changes === undefined ? {} : { changes }),
});
const refusedWith = (code: string) => ({ definite: true, accepted: false, refusal: { code } });

const loan = async (w: World, who: Person): Promise<UserVenueLoan> => (await w.venue.loan(who.account)).value;
const coinIn = (l: UserVenueLoan, coin: string) => l.coins.find(({ asset }) => asset === coin)!;
async function purse(w: World, who: Person) {
  const rows = (await w.venue.balances(who.account)).value;
  const usdc = rows.find(({ asset }) => asset === 'USDC')!;
  return { total: usdc.total, free: usdc.free, owed: usdc.owed, coin: (asset: string) => rows.find((r) => r.asset === asset) };
}
const made = async (w: World, who: Person) => {
  const { pnl } = (await w.venue.accountHistory(who.account, 'all')).value;
  return pnl.known ? pnl.value.at(-1)?.value : null;
};

// Catches: borrowed dollars that look like money of theirs or like a profit, a coin that can be sold while it stands behind a loan, and a debt that a
// restart forgets.
it('lends dollars on a coin that stays theirs, and says what is owed in the reading that shows them', async () => {
  const { w, who } = await lender();
  await buys(w, who, 'BTC', '0.1', '61000');
  const before = await purse(w, who);
  const profit = await made(w, who);
  expect(before.owed).toBe(ZERO);
  const has = coinIn(await loan(w, who), 'BTC');
  expect(has.room).toBe(div(mul(has.free, a('60000')), a('5')));
  done(await send(w, who, borrow('600')));
  const after = await purse(w, who);
  expect([sub(after.total, before.total), after.owed]).toEqual([a('600'), a('600')]);
  // A fifth of its worth: 600 dollars take 3,000 dollars of bitcoin.
  expect(after.coin('BTC')).toMatchObject({ total: has.free, locked: a('0.05'), free: sub(has.free, a('0.05')) });
  expect(await made(w, who)).toBe(profit);
  const [move] = (await w.venue.ownMoves(who.account)).value;
  expect(move).toMatchObject({ with: 'loan', direction: 'in', asset: 'USDC', amount: a('600') });
  expect(await send(w, who, market('sell', { symbol: coinSymbol('BTC'), amount: '0.06', price: '59000' }))).toMatchObject(
    refusedWith('insufficient_balance'),
  );
  w.restart();
  priced(w);
  expect((await purse(w, who)).owed).toBe(a('600'));
  expect(await loan(w, who)).toMatchObject({ owed: a('600'), charged: ZERO });
  expect(coinIn(await loan(w, who), 'BTC').pledged).toBe(a('0.05'));
  w.close();
});

// Catches: one wish that lends or pays twice because its answer was lost, and a second one that hides behind the first one's key.
it('does one wish once, however often it is signed', async () => {
  const { w, who } = await lender();
  await buys(w, who, 'BTC', '0.1', '61000');
  const wish = borrow('500');
  const first = done(await send(w, who, wish));
  expect(done(await send(w, who, wish))).toBe(first);
  const again = await signed(w, who, wish);
  done(await w.venue.submit(again.prepared, again.signature));
  expect(await w.venue.submit(again.prepared, again.signature)).toEqual({ definite: false, reason: 'already_submitted' });
  expect((await purse(w, who)).owed).toBe(a('500'));
  expect(await send(w, who, { ...wish, amount: a('501') } as VenueIntent)).toMatchObject(refusedWith('venue_rejected'));
  const back = repay('200');
  done(await send(w, who, back));
  done(await send(w, who, back));
  expect((await purse(w, who)).owed).toBe(a('300'));
  w.close();
});

// Catches: dollars lent on more than the coin holds, on a coin the exchange lends nothing on, on more than the person agreed to, or at a price or a
// rate that nobody knows.
it('lends nothing beyond what stands behind it, and says why', async () => {
  const { w, who } = await lender();
  await buys(w, who, 'BTC', '0.1', '61000');
  const room = coinIn(await loan(w, who), 'BTC').room!;
  expect(await send(w, who, borrow(f(add(room, a('0.01')))))).toMatchObject(refusedWith('insufficient_balance'));
  await expect(send(w, who, borrow('19.99'))).rejects.toMatchObject({ refusal: { code: 'order_below_venue_min' } });
  expect(await send(w, who, borrow('600', { behind: '0.049' }))).toMatchObject(refusedWith('venue_rejected'));
  expect(await send(w, who, borrow('100', { coin: 'HYPE' }))).toMatchObject(refusedWith('insufficient_balance'));
  await expect(send(w, who, borrow('100', { coin: 'SOL' }))).rejects.toMatchObject({ refusal: { code: 'not_offered' } });
  done(await send(w, who, order('sell', { symbol: coinSymbol('BTC'), amount: '0.09', price: '70000' })));
  expect(await send(w, who, borrow('600'))).toMatchObject(refusedWith('insufficient_balance'));
  w.now += 25 * HOUR;
  priced(w);
  expect(coinIn(await loan(w, who), 'BTC').room).toBeNull();
  expect(await send(w, who, borrow('50'))).toMatchObject(refusedWith('feed_stale'));
  w.venue.onLoanRate('0.05');
  w.venue.onAway(['BTC'], 'silent');
  expect(await send(w, who, borrow('50'))).toMatchObject(refusedWith('feed_stale'));
  expect((await purse(w, who)).owed).toBe(ZERO);
  w.close();
});

// Catches: a room that promises more than the exchange then lends, for the largest loan there is.
it('lends exactly the room it names', async () => {
  const { w, who } = await lender();
  await buys(w, who, 'BTC', '0.12345', '61000');
  await buys(w, who, 'HYPE', '33.3', '41');
  priced(w, 61_237.5, 41.337);
  const [hype, btc] = [f(coinIn(await loan(w, who), 'HYPE').room!), f(coinIn(await loan(w, who), 'BTC').room!)];
  done(await send(w, who, borrow(hype, { coin: 'HYPE', behind: takes(hype, '41.337') })));
  done(await send(w, who, borrow(btc, { behind: f(coinIn(await loan(w, who), 'BTC').free) })));
  expect(coinIn(await loan(w, who), 'BTC').room! < a('0.01')).toBe(true);
  w.close();
});

// Catches: interest that is counted twice, forgotten while nothing ran, or invented for an hour whose rate nobody could read.
it('charges each full hour once at the rate of the real exchange', async () => {
  const { w, who } = await lender();
  await buys(w, who, 'BTC', '0.5', '61000');
  done(await send(w, who, borrow('5000')));
  const perHour = a('0.028539');
  w.now += HOUR;
  w.venue.tick();
  w.venue.tick();
  expect((await purse(w, who)).owed).toBe(add(a('5000'), perHour));
  w.restart(() => (w.now += 3 * HOUR));
  priced(w);
  w.venue.tick();
  const after = await loan(w, who);
  expect(after.owed).toBe(add(a('5000'), after.charged));
  expect(after.charged > mul(perHour, a('4')) && after.charged < a('0.1142')).toBe(true);
  // Two days with nobody to ask: only the hours up to a day after the last rate cost something.
  w.now += 48 * HOUR;
  w.venue.tick();
  const { charged } = await loan(w, who);
  expect(charged > mul(perHour, a('23')) && charged < mul(a('0.0286'), a('24'))).toBe(true);
  // One line a day in the list of what moved, and none for a day that cost nothing.
  const days = (await w.venue.ownMoves(who.account)).value.filter((m) => m.with === 'interest');
  expect(days.map((m) => m.moveId.slice(-10))).toEqual(['2026-12-22', '2026-12-23']);
  expect(days.reduce((sum, m) => add(sum, m.debt ?? ZERO), ZERO)).toBe(charged);
  w.close();
});

// Catches: a debt that stays when all of it is paid, dollars taken beyond it, and a coin that stays behind nothing.
it('takes back no more than is owed, and frees the coins with it', async () => {
  const { w, who } = await lender();
  await buys(w, who, 'BTC', '0.1', '61000');
  const has = (await purse(w, who)).coin('BTC')!.total;
  done(await send(w, who, borrow('600')));
  done(await send(w, who, repay('300')));
  expect((await purse(w, who)).coin('BTC')!.locked).toBe(a('0.025'));
  w.now += HOUR;
  const before = (await purse(w, who)).total;
  done(await send(w, who, repay('90000')));
  const after = await loan(w, who);
  expect(after).toMatchObject({ owed: ZERO, sells: null });
  expect(sub(before, (await purse(w, who)).total)).toBe(add(a('300'), after.charged));
  expect((await purse(w, who)).coin('BTC')).toMatchObject({ total: has, free: has, locked: ZERO });
  expect(await send(w, who, repay('1'))).toMatchObject(refusedWith('venue_rejected'));
  w.close();
});

// Catches: a loan that is paid back with dollars that stand behind a trade.
it('pays back only with dollars that are free', async () => {
  const { w, who } = await lender();
  await buys(w, who, 'BTC', '1.6', '61000');
  done(await send(w, who, borrow('4000')));
  done(await send(w, who, { kind: 'update_leverage', symbol: 'BTC-PERP', leverageBps: 10_000, marginMode: 'cross' }));
  const { free } = await purse(w, who);
  done(await send(w, who, market('buy', { amount: f((div(sub(free, a('500')), a('60000')) / 10n ** 13n) * 10n ** 13n), price: '61000' })));
  expect(await send(w, who, repay('4000'))).toMatchObject(refusedWith('insufficient_balance'));
  done(await send(w, who, repay('100')));
  w.close();
});

// Catches: coins sold too early or too late, a sale that takes more than the debt, and a person who owes something after everything behind it is gone.
it('sells of the coins only once they have fallen far enough, and never more than what stands behind the loan', async () => {
  const { w, who } = await lender();
  await buys(w, who, 'BTC', '1', '61000');
  const has = (await purse(w, who)).coin('BTC')!.total;
  done(await send(w, who, borrow('6000')));
  const { sells } = await loan(w, who);
  // Half a bitcoin stands behind 6,000 dollars, and the exchange sells once they are three quarters of its worth.
  expect(sells).toEqual({ fall: div(sub(a('60000'), a('16000')), a('60000'), 'floor'), price: a('16000') });
  // From these shares the page says the same before anybody signs (the app's `once`).
  expect((await loan(w, who)).coins.map((one) => [one.asset, one.sellsAt])).toEqual([
    ['BTC', a('0.75')],
    ['HYPE', a('0.825')],
  ]);
  priced(w, 16_001);
  expect((await loan(w, who)).owed).toBe(a('6000'));
  const { total } = await purse(w, who);
  priced(w, 15_990);
  const some = await loan(w, who);
  expect(some.owed < a('6000') && some.owed > ZERO).toBe(true);
  expect(compare(some.owed, mul(mul(coinIn(some, 'BTC').pledged, a('15990')), a('0.75'))) <= 0).toBe(true);
  const left = (await purse(w, who)).coin('BTC')!.total;
  expect(sub(has, left)).toBe(sub(a('0.5'), coinIn(some, 'BTC').pledged));
  expect(
    (await w.venue.ownMoves(who.account)).value.filter((m) => m.asset === 'BTC').every((m) => m.with === 'loan' && m.direction === 'out'),
  ).toBe(true);
  // Never for less than what they were told before they borrowed: `soldBelow` under the price, and one unit of the coin for the rounding.
  const [gone, paid] = [sub(a('0.5'), coinIn(some, 'BTC').pledged), sub(a('6000'), some.owed)];
  // 16.5%, its last digit rounded up.
  expect(coinIn(some, 'BTC').soldBelow).toBe(a('0.165000000000000001'));
  const least = mul(mul(sub(gone, a('0.0000001')), a('15990')), sub(a('1'), coinIn(some, 'BTC').soldBelow));
  expect(compare(paid, least) >= 0).toBe(true);
  // A crash in one step: all that stood behind it goes, the rest of the coins and every dollar stay.
  priced(w, 3_000);
  const none = await loan(w, who);
  expect([none.owed, coinIn(none, 'BTC').pledged]).toEqual([ZERO, ZERO]);
  expect((await purse(w, who)).coin('BTC')!.total).toBe(sub(has, a('0.5')));
  expect((await purse(w, who)).total).toBe(total);
  w.restart();
  w.close();
});

// Catches: coins that take a price named before the press nearer, because the exchange put another amount behind the loan than the person read.
it('puts exactly so much behind the loan as was agreed to, whatever the price does until it arrives', async () => {
  const { w, who } = await lender();
  await buys(w, who, 'BTC', '0.2', '61000');
  // Named before the press at $60,000: 0.05 bitcoin, sold below $16,000.
  priced(w, 61_200);
  done(await send(w, who, borrow('600', { behind: '0.05' })));
  expect(coinIn(await loan(w, who), 'BTC').pledged).toBe(a('0.05'));
  expect((await loan(w, who)).sells?.price).toBe(a('16000'));
  // Half of it paid back, at twice the price: the rest is still sold below $16,000.
  priced(w, 120_000);
  done(await send(w, who, repay('300')));
  expect(await loan(w, who)).toMatchObject({ owed: a('300'), sells: { price: a('16000') } });
  expect(coinIn(await loan(w, who), 'BTC').pledged).toBe(a('0.025'));
  await expect(send(w, who, borrow('600', { behind: '0.050000001' }))).rejects.toMatchObject({ refusal: { code: 'venue_rejected' } });
  w.close();
});

// Catches: one wish pressed in two tabs or on two devices that becomes two loans, or is paid back twice.
it('does nothing for whoever read the loan before it last changed', async () => {
  const { w, who } = await lender();
  await buys(w, who, 'BTC', '0.1', '61000');
  const { changes } = await loan(w, who);
  const [first, second] = ['first', 'second'].map((one) => borrow('200', { moveKey: key(one), changes }));
  done(await send(w, who, first!));
  expect(await send(w, who, second!)).toMatchObject(refusedWith('venue_rejected'));
  // The same wish again, after an answer that was lost, is told what became of it.
  done(await send(w, who, first!));
  expect((await purse(w, who)).owed).toBe(a('200'));
  w.now += HOUR;
  w.venue.tick();
  const { changes: now } = await loan(w, who);
  expect(now).toBe(changes + 1);
  done(await send(w, who, repay('50', key('repay'), now)));
  const { owed } = await purse(w, who);
  expect(await send(w, who, repay('50', key('repay'), now))).toMatchObject(refusedWith('venue_rejected'));
  expect((await purse(w, who)).owed).toBe(owed);
  w.restart();
  expect((await loan(w, who)).changes).toBe(now + 1);
  w.close();
});

// Catches: dollars taken for a loan while every coin behind it stays locked, because nobody knew a price yet, and a loan on one coin that waits for the
// price of the other.
it('frees coins and lends on a second one right after a restart', async () => {
  const { w, who } = await lender({ onlyNeeded: true });
  await buys(w, who, 'BTC', '0.1', '61000');
  await buys(w, who, 'HYPE', '100', '41');
  done(await send(w, who, borrow('600')));
  w.restart(() => (w.now += 1_000));
  done(await send(w, who, repay('300')));
  expect((await purse(w, who)).coin('BTC')?.locked).toBe(a('0.025'));
  w.restart(() => (w.now += 1_000));
  for (const [coin, price] of [
    ['BTC', '60000'],
    ['HYPE', '40'],
  ] as const)
    w.prices(coin, price);
  done(await send(w, who, borrow('100', { coin: 'HYPE' })));
  expect(w.books.followed).toEqual(expect.arrayContaining(['BTC', 'HYPE']));
  w.close();
});

// Catches: coins kept by the exchange beyond the debt and its price for them, and a loan that is due by its interest and waits for the next price.
it('takes no more than the debt at its own price, and looks after each hour of interest', async () => {
  const { w, who } = await lender();
  await buys(w, who, 'BTC', '1', '61000');
  const has = (await purse(w, who)).coin('BTC')!.total;
  done(await send(w, who, borrow('6000')));
  // Right at the line, an hour of interest is what is missing.
  priced(w, 16_000);
  expect((await loan(w, who)).owed).toBe(a('6000'));
  w.now += HOUR;
  priced(w, 16_000);
  expect((await loan(w, who)).owed).toBe(a('6000'));
  w.venue.tick();
  expect((await loan(w, who)).owed < a('6000')).toBe(true);
  w.close();

  const deep = await lender();
  await buys(deep.w, deep.who, 'BTC', '1', '61000');
  done(await send(deep.w, deep.who, borrow('6000')));
  priced(deep.w, 14_399);
  const left = (await purse(deep.w, deep.who)).coin('BTC')!;
  const gone = sub(has, left.total);
  // $6,000 at 16.5% under $14,399.
  expect([(await loan(deep.w, deep.who)).owed, left.locked]).toEqual([ZERO, ZERO]);
  expect(gone < a('0.5') && compare(mul(mul(gone, a('14399')), a('0.835')), a('6000')) >= 0).toBe(true);
  expect(compare(mul(mul(sub(gone, a('0.0000001')), a('14399')), a('0.835')), a('6000')) < 0).toBe(true);
  deep.w.close();
});

// Catches: borrowed dollars that stand in the record of the account as if they were theirs.
it('writes down what is theirs, without what is owed', async () => {
  const { w, who } = await lender();
  await buys(w, who, 'BTC', '0.1', '61000');
  const worth = async () => {
    const { accountValue } = (await w.venue.accountHistory(who.account, 'all')).value;
    return accountValue.known ? accountValue.value.map((one) => one.value) : [];
  };
  const before = (await worth()).at(-1);
  w.now += 1_000;
  done(await send(w, who, borrow('600')));
  expect((await worth()).slice(-2)).toEqual([before, before]);
  done(await send(w, who, repay('600')));
  expect((await worth()).slice(-2)).toEqual([before, before]);
  w.close();
});

// Catches: a switch that lends although it is off, or that takes the way back from somebody who owes already.
it('lends nothing while it is switched off, and still takes back what was lent before', async () => {
  const path = freshFile();
  const { w, who } = await lender({ path });
  await buys(w, who, 'BTC', '0.1', '61000');
  done(await send(w, who, borrow('600')));
  w.close();
  const off = worldIn({ path, start: '100000', now: new Date(w.now + 1000).toISOString() });
  priced(off);
  off.venue.onLoanRate('0.05');
  expect((await purse(off, who)).owed).toBe(a('600'));
  await expect(send(off, who, borrow('50'))).rejects.toMatchObject({ refusal: { code: 'not_offered' } });
  expect((await loan(off, who)).coins.every(({ room }) => room === null)).toBe(true);
  await expect(send(off, person('owes nothing'), repay('50'))).rejects.toMatchObject({ refusal: { code: 'not_offered' } });
  done(await send(off, who, repay('600')));
  expect((await purse(off, who)).owed).toBe(ZERO);
  const nobody = person('never borrowed');
  expect((await purse(off, nobody)).owed).toBeUndefined();
  await expect(off.venue.loan(nobody.account)).rejects.toMatchObject({ refusal: { code: 'not_offered' } });
  off.close();
});

// Catches: a debt that is left behind by starting afresh.
it('keeps an account with a debt where it is until that is paid back', async () => {
  const { w, who } = await lender();
  await buys(w, who, 'BTC', '0.1', '61000');
  done(await send(w, who, borrow('600')));
  const { turn } = (await w.venue.practiceRuns(who.account)).value;
  expect((await w.venue.startRun(who.account, { turn, start: a('100000') })).value).toMatchObject({
    refused: 'still_owed',
    holds: 'still_owed',
  });
  done(await send(w, who, repay('600')));
  expect((await w.venue.startRun(who.account, { turn, start: a('100000') })).value.refused).toBeNull();
  expect((await purse(w, who)).owed).toBe(ZERO);
  w.close();
});

// Catches: a file whose debt was changed without the entry that explains it. It must not open.
it('does not open a file whose debt does not add up', async () => {
  const { w, who } = await lender();
  await buys(w, who, 'BTC', '0.1', '61000');
  done(await send(w, who, borrow('600')));
  expect(() =>
    w.restart(() => {
      const db = new DatabaseSync(w.path);
      db.prepare('UPDATE loans SET owed = ?').run(parseAmount('6').toString());
      db.close();
    }),
  ).toThrow('does not add up');
});
