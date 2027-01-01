/** Planted accounts, worked out by hand, for the four sentences of `app-rules.mjs`. */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  afterOwnWithdrawals,
  APP_RULE_ARMS,
  DAY_ARMS,
  leavesRoom,
  NEAR_ARMS,
  offeredStop,
  ROOM_ARMS,
  firstTradeOf,
  FIRST_ORDER_ARMS,
  FOLLOW_ARMS,
  isBadDay,
  lossStop,
  maxSafeWithdrawal,
  priceStep,
  pricePoints,
  rebuiltWell,
  keptAfter,
  smallerNext,
  suggestDayLimit,
  verdictOf,
  walkFirstOrder,
  walkTwoWorlds,
  winOffer,
} from './app-rules.mjs';
import { buildMarginTiers, formatDec, parseDec, ZERO } from './money.mjs';
import { normalizeCandles, reconstructAccount } from './reconstruct.mjs';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const T0 = Date.UTC(2026, 6, 1);
const d = parseDec;
const MARKETS = new Map([
  ['BTC', { coin: 'BTC', maxLeverage: 40, szDecimals: 5, tiers: buildMarginTiers([{ from: '0', maxLeverage: 40 }], 40) }],
  ['SOL', { coin: 'SOL', maxLeverage: 20, szDecimals: 2, tiers: buildMarginTiers([{ from: '0', maxLeverage: 20 }], 20) }],
]);
const arm = (id) => APP_RULE_ARMS.find((a) => a.id === id);
const firstArm = (id) => FIRST_ORDER_ARMS.find((a) => a.id === id);

let order = 0;
const fill = (h, side, size, price, before, made = null, more = {}) => ({
  orderId: `o${(order += 1)}`,
  coin: 'BTC',
  side,
  price: String(price),
  size: String(size),
  before: String(before),
  made: made === null ? null : String(made),
  taker: true,
  fee: '0',
  feeCoin: 'USDC',
  liquidates: false,
  atMs: T0 + h * HOUR,
  ...more,
});
/** Hourly candles of BTC from `[hour, open, high, low, close]`; every hour not named stands still at the last close. */
const hours = (rows, until) => {
  const by = new Map(rows.map((r) => [r[0], r]));
  let last = rows[0][1];
  const out = [];
  for (let h = -48; h < until; h += 1) {
    const r = by.get(h) ?? [h, last, last, last, last];
    last = r[4];
    out.push([T0 + h * HOUR, ...r.slice(1).map(String)]);
  }
  return out;
};
const person = ({ money, fills, moves = [], candles = hours([[-48, 100, 100, 100, 100]], 100) }) =>
  reconstructAccount(
    { id: 'planted', initialCash: String(money), fills, moves, fillsFromMs: null },
    { candlesByCoin: normalizeCandles({ BTC: { '1h': candles } }), marketMap: MARKETS },
  );
const usd = (v) => Number(formatDec(v));

test('the app’s own figures: the limit offered, a bad day, the price step and the stop', () => {
  assert.equal(formatDec(suggestDayLimit(d('9700'))), '475');
  assert.equal(formatDec(suggestDayLimit(d('1000'))), '50');
  assert.equal(formatDec(suggestDayLimit(d('150'))), '7');
  assert.equal(isBadDay(d('24.99'), d('1000')), false);
  assert.equal(isBadDay(d('25'), d('1250')), true);
  assert.equal(isBadDay(d('25'), d('1251')), false);
  assert.equal(isBadDay(d('5'), d('100')), true);
  assert.equal(formatDec(priceStep(d('87123.4'), 5)), '1');
  assert.equal(formatDec(priceStep(d('123.456'), 2)), '0.01');
  assert.equal(formatDec(priceStep(d('0.1234567'), 0)), '0.00001');
  // A day from 98 to 102 around 100 is 4 %, half of it 2 %: the stop of a long stands at 98.
  assert.equal(formatDec(lossStop({ entry: d('100'), high: d('102'), low: d('98'), lever: 1, side: 'long', sizeDecimals: 2 })), '98');
  assert.equal(formatDec(lossStop({ entry: d('100'), high: d('102'), low: d('98'), lever: 25, side: 'short', sizeDecimals: 2 })), '101');
});

test('money can leave only where no forced close comes nearer', () => {
  const long = [{ coin: 'BTC', size: d('5'), mark: d('100'), entry: d('100') }];
  assert.equal(formatDec(maxSafeWithdrawal([], d('1000'), MARKETS)), '1000');
  // 5 at $100 with $1,000 behind them can't be force-closed: all but the trade, 90 days of funding twice and a cent.
  assert.equal(formatDec(maxSafeWithdrawal(long, d('1000'), MARKETS)), '472.99');
  assert.equal(maxSafeWithdrawal(long, d('400'), MARKETS), ZERO);
  assert.equal(maxSafeWithdrawal([{ ...long[0], size: d('-0.1') }], d('1000'), MARKETS), ZERO);
});

test('whoever never hears a sentence ends to the cent as without it, and the copy with own sums ends there too', () => {
  const calm = person({ money: 10000, fills: [fill(1, 'buy', 1, 100, 0), fill(3, 'sell', 1, 101, 1, 1)] });
  for (const id of ['day_at_once', 'day_next_order', 'win_same', 'win_smaller']) {
    const w = walkTwoWorlds(calm, arm(id));
    assert.equal(w.spoken, 0, id);
    assert.equal(w.change, ZERO, id);
    assert.equal(w.ruined, w.ruinedReal, id);
  }
  assert.equal(rebuiltWell(calm).good, true);
  assert.equal(usd(walkTwoWorlds(calm, null).end), 10001);
});

test('safe money: half of $1,000 is out before the trade that takes everything, and only the dollar for the way is the price otherwise', () => {
  const candles = hours([[-48, 100, 100, 100, 100], [12, 100, 100, 90, 90]], 100);
  const fills = [
    fill(1, 'buy', 1, 100, 0, null),
    fill(2, 'sell', 1, 100, 1, 0),
    fill(10, 'buy', 90, 100, 0, null),
    fill(12.5, 'sell', 90, 89.5, 90, -945, { liquidates: true }),
  ];
  const lost = walkTwoWorlds(person({ money: 1000, fills, candles }), arm('safe_50_same'));
  assert.equal(lost.spoken, 1);
  // $501 left trading and $500 arrived.
  assert.equal(usd(lost.pot), 500);
  assert.equal(lost.forcedReal && lost.forced, true);
  assert.equal(usd(lost.endReal), 55);
  // With $499 behind 90 at $100 it is closed within the same fall, and what lies outside is untouched.
  assert.equal(usd(lost.end), 500);
  assert.equal(verdictOf(lost), 'helped');

  const quiet = walkTwoWorlds(person({ money: 1000, fills: fills.slice(0, 2) }), arm('safe_50_same'));
  assert.equal(usd(quiet.change), -1);
  assert.equal(verdictOf(quiet), 'same');
});

test('money outside can cost a trade that would have come back: closed only because it was thinner', () => {
  const candles = hours([[-48, 100, 100, 100, 100], [12, 100, 100, 93, 100]], 100);
  const fills = [fill(1, 'buy', 1, 100, 0), fill(2, 'sell', 1, 100, 1, 0), fill(10, 'buy', 100, 100, 0), fill(20, 'sell', 100, 110, 100, 1000)];
  const w = walkTwoWorlds(person({ money: 1000, fills, candles }), arm('safe_50_same'));
  assert.equal(w.ruinedReal, false);
  assert.equal(w.forced, true);
  assert.equal(usd(w.endReal), 2000);
  assert.equal(usd(w.end), 500);
  // In proportion it holds: 49.9 pieces with $499 are as far from it as 100 with $1,000.
  const smaller = walkTwoWorlds(person({ money: 1000, fills, candles }), arm('safe_50_smaller'));
  assert.equal(smaller.forced, false);
  assert.equal(Math.round(usd(smaller.end)), 1498);
});

test('after a win: a third of $100 leaves, once, and not after a loss as the last trade', () => {
  const won = person({ money: 1000, fills: [fill(1, 'buy', 10, 100, 0), fill(2, 'sell', 10, 110, 10, 100)] });
  const w = walkTwoWorlds(won, arm('win_same'));
  assert.equal(w.spoken, 1);
  assert.equal(usd(w.movedOut), 33.33);
  assert.equal(usd(w.change), -1);
  const thenLost = person({
    money: 1000,
    fills: [fill(1, 'buy', 10, 100, 0), fill(2, 'sell', 10, 110, 10, 100), fill(2.005, 'buy', 100, 110, 0), fill(3, 'sell', 100, 109, 100, -100)],
  });
  assert.equal(walkTwoWorlds(thenLost, arm('win_same')).spoken, 0, 'the next trade began within a minute, and the last one lost');
  assert.equal(winOffer([{ at: 2, result: d('49.99') }], 1, d('1000')), null);
  assert.equal(formatDec(winOffer([{ at: 2, result: d('50') }], 1, d('1000'))), '16.66');
  assert.equal(winOffer([{ at: 2, result: d('60') }], 2, d('1000')), null);
});

test('the day: offered at $300 of $10,000, reached at $500, no new trade until midnight UTC, closing goes on', () => {
  const fills = [
    fill(1, 'buy', 30, 100, 0),
    fill(2, 'sell', 30, 90, 30, -300),
    fill(3, 'buy', 20, 90, 0),
    fill(4, 'sell', 20, 80, 20, -200),
    // Not placed any more: it would have lost $1,000.
    fill(5, 'buy', 100, 80, 0),
    fill(6, 'sell', 100, 70, 100, -1000),
    // The next day counts from nothing.
    fill(26, 'buy', 10, 70, 0),
    fill(27, 'sell', 10, 80, 10, 100),
  ];
  const candles = hours([[-48, 100, 100, 100, 100], [1, 100, 100, 90, 90], [3, 90, 90, 80, 80], [5, 80, 80, 70, 70], [26, 70, 80, 70, 80]], 60);
  for (const id of ['day_at_once', 'day_next_order']) {
    const w = walkTwoWorlds(person({ money: 10000, fills, candles }), arm(id));
    assert.equal(w.spoken, 2, id);
    assert.equal(w.blocked, 1, id);
    assert.equal(usd(w.endReal), 8600, id);
    assert.equal(usd(w.end), 9600, id);
  }
  // On an account of $5,000 the same $300 is past the $225 it would offer: it says nothing, the worst days are the silent ones.
  assert.equal(walkTwoWorlds(person({ money: 5000, fills: fills.slice(0, 2), candles: hours([[-48, 100, 100, 100, 100]], 60) }), arm('day_next_order')).spoken, 0);
});

test('what holding costs falls only on what they hold: nothing on a trade the limit kept them from', () => {
  const fills = [
    fill(1, 'buy', 30, 100, 0),
    fill(2, 'sell', 30, 90, 30, -300),
    fill(3, 'buy', 20, 90, 0),
    fill(4, 'sell', 20, 80, 20, -200),
    fill(5, 'buy', 100, 80, 0),
    fill(7, 'sell', 100, 80, 100, 0),
  ];
  const candles = hours([[-48, 100, 100, 100, 100], [1, 100, 100, 90, 90], [3, 90, 90, 80, 80]], 60);
  const a = person({ money: 10000, fills, candles });
  a.events.push({ kind: 'funding', atMs: T0 + 6 * HOUR, order: 1, seq: 0, data: { coin: 'BTC', amount: d('-50') } });
  a.events.sort((x, y) => x.atMs - y.atMs);
  const w = walkTwoWorlds(a, arm('day_at_once'));
  assert.equal(usd(w.endReal), 9450);
  assert.equal(usd(w.end), 9500);
});

test('a withdrawal later on comes out of what already lies outside, and nothing is counted twice', () => {
  const fills = [fill(1, 'buy', 1, 100, 0), fill(2, 'sell', 1, 100, 1, 0), fill(30, 'buy', 1, 100, 0), fill(31, 'sell', 1, 100, 1, 0)];
  const moves = [{ what: 'withdrawal', amount: '-900', worth: '-900', atMs: T0 + 20 * HOUR }];
  const w = walkTwoWorlds(person({ money: 1000, fills, moves }), arm('safe_50_same'));
  assert.equal(usd(w.endReal), 100);
  assert.equal(usd(w.end), 99);
  assert.equal(w.ruined, false);
});

test('prices between two events: finest first, no extreme from outside the window', () => {
  const by = normalizeCandles({
    BTC: { '1h': [[T0, '100', '120', '80', '101'], [T0 + HOUR, '101', '130', '70', '102']], '1d': [[T0 - DAY, '90', '95', '60', '92'], [T0, '100', '200', '10', '102']] },
  });
  const seen = pricePoints(by, ['BTC'], T0 - 12 * HOUR, T0 + 1.5 * HOUR).map((p) => usd(p.prices[0][1]));
  // Of yesterday only the close, of the first hour everything, of the second only the open.
  assert.deepEqual(seen, [92, 100, 80, 120, 101, 101]);
});

test('the first order: the loss typed gives the size, the stop ends it, and more than 1 % is a difference', () => {
  // Yesterday went from 98 to 102, so the stop stands at 98; 1 % of $1,000 is $10, and at $2 a piece and the fees that is 4.5 pieces.
  const rows = [[-48, 100, 100, 100, 100], [-5, 100, 102, 98, 100], [3, 100, 100, 95, 95], [4, 95, 95, 90, 90]];
  const fills = [fill(1, 'buy', 40, 100, 0, null, { fee: '2' }), fill(6, 'sell', 40, 90, 40, -400, { fee: '1.8' })];
  const a = person({ money: 1000, fills, candles: hours(rows, 20) });
  const trade = firstTradeOf(a);
  assert.equal(trade.fills.length, 2);
  const how = { money: d('1000'), bars: a.candlesByCoin.get('BTC').get('1h'), step: HOUR, sizeDecimals: 5 };
  const w = walkFirstOrder(a, trade, how, firstArm('loss_0.01_for'));
  assert.equal(w.stopped, true);
  assert.equal(usd(w.endReal), 596.2);
  // Exactly the $10 typed, fees in it, but for the size's last digit.
  assert.ok(Math.abs(usd(w.end) - 990) < 0.01, String(usd(w.end)));
  assert.equal(verdictOf(w), 'helped');
  // Against the sentence it gets out 0.25 % worse.
  assert.ok(usd(walkFirstOrder(a, trade, how, firstArm('loss_0.01_against')).end) < 989);
  const own = walkFirstOrder(a, trade, how, firstArm('loss_own_for'));
  // 40 pieces are $4,000 on $1,000, so 5x: never more than a quarter of the margin, and 2 % away is still nearer.
  assert.equal(own.larger, false);
  assert.ok(usd(own.end) > 910 && usd(own.end) < 925, String(usd(own.end)));
});

test('the first order: a trade that dips and comes back is the price of the stop', () => {
  const rows = [[-48, 100, 100, 100, 100], [-5, 100, 102, 98, 100], [3, 100, 100, 97, 100], [6, 100, 120, 100, 120]];
  const fills = [fill(1, 'buy', 10, 100, 0), fill(8, 'sell', 10, 120, 10, 200)];
  const a = person({ money: 1000, fills, candles: hours(rows, 20) });
  const w = walkFirstOrder(a, firstTradeOf(a), { money: d('1000'), bars: a.candlesByCoin.get('BTC').get('1h'), step: HOUR, sizeDecimals: 5 }, firstArm('loss_0.02_for'));
  assert.equal(w.stopped, true);
  assert.equal(usd(w.endReal), 1200);
  assert.equal(verdictOf(w), 'hurt');
});

test('after taking out half: orders half as big are in proportion, as big as before are the same', () => {
  const round = (h, size) => [fill(h, 'buy', size, 100, 0), fill(h + 1, 'sell', size, 100, size, 0)];
  const moves = [{ what: 'withdrawal', amount: '-500', worth: '-500', atMs: T0 + 20 * HOUR }];
  const before = [...round(1, 10), ...round(3, 10), ...round(5, 10)];
  const how = (size) => afterOwnWithdrawals(person({ money: 1000, moves, fills: [...before, ...round(30, size), ...round(32, size), ...round(34, size)] }));
  assert.deepEqual(how(5), { same: 0, smaller: 1 });
  assert.deepEqual(how(9), { same: 1, smaller: 0 });
  assert.deepEqual(afterOwnWithdrawals(person({ money: 1000, moves, fills: [...before, ...round(30, 5)] })), { same: 0, smaller: 0 });
});

test('the smaller next order: the usual size less the share that left, until the money is back', () => {
  const opens = (...rows) => rows.map(([at, usd]) => ({ at, usd: d(String(usd)) }));
  const out = (at, usd) => ({ at, out: d(String(usd)) });
  const told = (o, m, equity, kept = null) => {
    const t = smallerNext(keptAfter(kept, o, m), m, d(String(equity)));
    return t && [usd(t.usual), usd(t.left), usd(t.next)];
  };
  const habit = opens([5, 1000], [4, 900], [3, 5000]);
  assert.deepEqual(told(habit, [out(10, 500)], 500), [1000, 500, 500]);
  assert.deepEqual(told(habit, [out(10, 500)], 499.99), [1000, 500, 499]);
  // However many orders follow, and also when none of the old ones is listed any more: the size from before the money left.
  const kept = keptAfter(null, habit, [out(10, 500)]);
  const later = opens(...Array.from({ length: 12 }, (_, i) => [30 - i, 500]));
  for (const o of [[...later, ...habit], later, []]) assert.deepEqual(told(o, [out(10, 500)], 500, kept), [1000, 500, 500]);
  assert.equal(told(later, [out(10, 500)], 500), null);
  // Part of it came back, then all but the fee. Three orders later the next money that leaves starts anew.
  assert.deepEqual(told(habit, [out(11, -250), out(10, 500)], 750, kept), [1000, 250, 750]);
  const home = [out(20, -499), out(10, 500)];
  assert.equal(told(habit, home, 999, kept), null);
  assert.deepEqual(told([...opens([22, 700]), ...habit], [out(23, 300), ...home], 700, kept), [1000, 301, 699]);
  const since = [...opens([22, 700], [21.5, 700], [21, 700]), ...habit];
  assert.equal(keptAfter(kept, since, home), null);
  assert.deepEqual(told(since, [out(23, 300), ...home], 700, kept), [700, 300, 490]);
  // Too few orders to call it usual, less than 1 % gone, an order the market doesn't take, nothing left.
  assert.equal(told(habit.slice(1), [out(10, 500)], 500), null);
  assert.equal(told(habit, [out(10, 9)], 991), null);
  assert.equal(told(opens([5, 20], [4, 20], [3, 20]), [out(10, 500)], 500), null);
  assert.equal(told(habit, [out(10, 500)], 0), null);
  // The middle of ten, the lower one of two, and nothing older.
  assert.equal(told(opens(...Array.from({ length: 12 }, (_, i) => [9 - i, i < 10 ? 100 * (i + 1) : 1])), [out(10, 100)], 100)[0], 500);
});

test('whoever follows stays smaller for as long as the money is away', () => {
  const round = (h, size, made = 0) => [fill(h, 'buy', size, 100, 0), fill(h + 1, 'sell', size, 100 + made / size, size, made)];
  // Three rounds of $1,000, a win of $100, and then five orders of $2,000 that make $20 each.
  const fills = [...round(1, 10), ...round(3, 10), ...round(5, 10), ...round(7, 10, 100), ...[30, 32, 34, 36, 38].flatMap((h) => round(h, 20, 20))];
  const follow = (id) => walkTwoWorlds(person({ money: 1000, fills }), FOLLOW_ARMS.find((a) => a.id === id));
  const exact = follow('win_back_exact');
  // $33.33 left $1,100: $969, or a little more as the account grows, instead of $2,000. Each makes about $9.70 instead of $20.
  assert.equal(exact.suggested, 5);
  assert.ok(usd(exact.change) < -2 - 5 * 10 && usd(exact.change) > -2 - 5 * 10.5, String(usd(exact.change)));
  const small = [...fills.slice(0, 8), ...round(30, 5, 5)];
  const one = (id) => usd(walkTwoWorlds(person({ money: 1000, fills: small }), FOLLOW_ARMS.find((a) => a.id === id)).change);
  // A $500 order: exactly what is filled in makes it $969 and earns $9.69, and who only goes smaller keeps the $500. Both paid the dollar.
  assert.ok(Math.abs(one('win_back_exact') - (-1 + 9.69 - 5)) < 0.0001, String(one('win_back_exact')));
  assert.equal(one('win_back_less'), -1);
});

const january = (id) => [...ROOM_ARMS, ...DAY_ARMS, ...NEAR_ARMS].find((a) => a.id === id);

test('room for how they trade: a fifth of the largest trade of the week stays, and an older one no longer counts', () => {
  const at = T0 + 10 * DAY;
  const room = (sizes, open, by) => usd(leavesRoom(d('1000'), d('1000'), sizes, open, by, at));
  assert.equal(room([{ at: at - DAY, usd: d('3000') }], [], 5), 400);
  assert.equal(room([{ at: at - DAY, usd: d('3000') }], [d('4000')], 5), 200);
  assert.equal(room([{ at: at - 8 * DAY, usd: d('3000') }], [], 5), 1000);
  assert.equal(room([{ at: at - DAY, usd: d('3000') }], [], 1), 0);
  // Ten times their money in the first trade: nothing may leave, and the second one that dips and comes back stays theirs.
  const fills = [fill(1, 'buy', 100, 100, 0), fill(2, 'sell', 100, 100, 100, 0), fill(10, 'buy', 100, 100, 0), fill(20, 'sell', 100, 110, 100, 1000)];
  const a = person({ money: 1000, fills, candles: hours([[-48, 100, 100, 100, 100], [12, 100, 100, 93, 100]], 100) });
  assert.equal(walkTwoWorlds(a, arm('safe_50_same')).forced, true);
  const w = walkTwoWorlds(a, january('safe_50_room5_same'));
  assert.equal(w.spoken, 0);
  assert.equal(w.change, ZERO);
  // Three times their money: $600 stay, $400 leave, and $399 arrive.
  const less = person({ money: 1000, fills: [fill(1, 'buy', 30, 100, 0), fill(2, 'sell', 30, 100, 30, 0)] });
  assert.equal(usd(walkTwoWorlds(less, january('safe_50_room5_same')).pot), 399);
  assert.equal(usd(walkTwoWorlds(less, january('safe_50_room3_same')).spoken), 0);
});

test('a day past the limit offered: nothing stops today, and the limit counts from the next day', () => {
  // $300 of $5,000 are past the $225 it offers.
  const fills = [
    fill(1, 'buy', 30, 100, 0),
    fill(2, 'sell', 30, 90, 30, -300),
    fill(5, 'buy', 10, 90, 0),
    fill(6, 'sell', 10, 80, 10, -100),
    fill(26, 'buy', 30, 80, 0),
    fill(27, 'sell', 30, 70, 30, -300),
    fill(28, 'buy', 50, 70, 0),
    fill(29, 'sell', 50, 60, 50, -500),
  ];
  const a = person({ money: 5000, fills, candles: hours([[-48, 100, 100, 100, 100]], 60) });
  for (const id of ['day_lost_next_order', 'day_both_next_order']) {
    const w = walkTwoWorlds(a, january(id));
    assert.equal(w.blocked, 1, id);
    assert.equal(w.spoken, 2, id);
    assert.equal(usd(w.endReal), 3800, id);
    assert.equal(usd(w.end), 4300, id);
  }
  // $300 of $10,000 is under its $475: only the offer for today speaks there.
  const calm = person({ money: 10000, fills: fills.slice(0, 2) });
  assert.equal(walkTwoWorlds(calm, january('day_lost_at_once')).spoken, 0);
});

test('a forced close is near: the stop ends the trade before it, half of it stays', () => {
  assert.equal(usd(offeredStop('long', d('100'), d('0.08'), d('0.3'))), 93.2);
  assert.equal(usd(offeredStop('short', d('100'), d('0.08'), d('0.1'))), 105);
  const fills = [fill(10, 'buy', 100, 100, 0), fill(20, 'sell', 100, 110, 100, 1000)];
  const a = person({ money: 1000, fills, candles: hours([[-48, 100, 100, 100, 100], [12, 100, 100, 93, 100]], 100) });
  // 10x is closed by force 8.9 % lower. With no year to look back on a bad day is 10 %, so the stop stands at 95.
  const stop = walkTwoWorlds(a, january('near_10_stop'));
  assert.equal(stop.spoken, 1);
  assert.equal(stop.forced, false);
  // $500, 0.25 % of $9,500 worse, and a hundredth of a percent of the $9,476.25 for the fee.
  assert.equal(usd(stop.end), 475.302375);
  const half = walkTwoWorlds(a, january('near_10_half'));
  assert.equal(usd(half.end), 1487.00125);
  // At 8.9 % it isn't under 5 % yet; the dip to 93 brings it there.
  assert.equal(walkTwoWorlds(a, january('near_5_half')).spoken, 1);
  // At 93 there are $300 behind it, $116.25 of them for the exchange: 2.0008 % to go, so never under 2 %.
  assert.equal(walkTwoWorlds(a, january('near_2_half')).spoken, 0);
  // Three times their money is nowhere near.
  const calm = person({ money: 1000, fills: [fill(10, 'buy', 30, 100, 0), fill(20, 'sell', 30, 110, 30, 300)] });
  assert.equal(walkTwoWorlds(calm, january('near_10_stop')).spoken, 0);
  assert.equal(walkTwoWorlds(calm, january('near_10_stop')).change, ZERO);
});
