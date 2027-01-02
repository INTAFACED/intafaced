// The judge is right about what it accuses and about what it lets pass. `node --test tooling/bombadil/judge.test.mjs`
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { judge, units } from './judge.mjs';

const order = (more = {}) => ({
  kind: 'place_order',
  symbol: 'BTC-PERP',
  side: 'buy',
  type: 'market',
  amount: '0.01',
  reduceOnly: false,
  ...more,
});
const press = (words, review, at = 1000) => ({ how: 'press', words, review, label: review, at });
const sent = (intent, at = 1500, name = 'order:a') => ({ at, name, intent, went: 'accepted' });
const told = (more) => judge({ at: 30_000, positions: [], orders: [], yes: [], sent: [], ...more }).map((one) => one.rule);
const buys = press('Confirm buy BTC futures', 'Review · Buy BTC futures Buy 0.01 BTC · Market');

test('one yes sends one order, and a second one under another name has none', () => {
  assert.deepEqual(told({ yes: [buys], sent: [sent(order())] }), []);
  assert.deepEqual(told({ yes: [buys], sent: [sent(order()), sent(order(), 1600, 'order:b')] }), ['sentOnlyAfterYes']);
  assert.deepEqual(told({ yes: [], sent: [sent(order())] }), ['sentOnlyAfterYes']);
});
test('the same order asked about again under its own name is no second one', () => {
  assert.deepEqual(told({ yes: [buys], sent: [sent(order()), sent(order(), 9000)] }), []);
});
test('a reversal is one yes for the way out and the way in, and a cancel is a yes for neither', () => {
  const turns = press('Confirm reverse position', 'Review · Reverse position Turn your BTC long of 0.01 into a short');
  const both = [sent(order({ side: 'sell', reduceOnly: true }), 1500, 'close:a'), sent(order({ side: 'sell' }), 1700, 'open:a')];
  assert.deepEqual(told({ yes: [turns], sent: both }), []);
  assert.deepEqual(told({ yes: [turns], sent: [...both, sent(order({ side: 'sell' }), 1800, 'open:b')] }), ['sentOnlyAfterYes']);
  assert.deepEqual(told({ yes: [press('Confirm cancel order', 'Cancel your order: buy 0.01 BTC')], sent: [sent(order())] }), [
    'sentOnlyAfterYes',
  ]);
});
test('a ladder is one yes for each of its rungs and no more', () => {
  const ladder = press('Confirm buy BTC with 3 orders', 'Review · Buy BTC with 3 orders');
  const rungs = ['r1', 'r2', 'r3', 'r4'].map((name, i) => sent(order(), 1500 + i, name));
  assert.deepEqual(told({ yes: [ladder], sent: rungs.slice(0, 3) }), []);
  assert.deepEqual(told({ yes: [ladder], sent: rungs }), ['sentOnlyAfterYes']);
});
test('a yes to sell is none to buy', () => {
  const sells = press('Confirm sell BTC futures', 'Review · Sell BTC futures Sell 0.01 BTC');
  assert.deepEqual(told({ yes: [sells], sent: [sent(order())] }), ['sentOnlyAfterYes']);
});
test('a yes for one market is none for another', () => {
  assert.deepEqual(told({ yes: [buys], sent: [sent(order({ symbol: 'ETH-PERP' }))] }), ['sentOnlyAfterYes']);
});
test('another amount than the review said is told', () => {
  assert.deepEqual(told({ yes: [buys], sent: [sent(order({ amount: '0.011' }))] }), ['reviewedIsSent']);
  assert.deepEqual(told({ yes: [buys], sent: [sent(order({ amount: '0.0100' }))] }), []);
});
test('a hold on the phone is a yes to what its review says', () => {
  const hold = { ...press('Hold to short ETH', 'Short ETH Review order Sell 0.1666 ETH · Market'), how: 'hold' };
  const sells = (amount, more = {}) => sent(order({ symbol: 'ETH-PERP', side: 'sell', amount, ...more }));
  assert.deepEqual(told({ yes: [hold], sent: [sells('0.1666')] }), []);
  assert.deepEqual(told({ yes: [hold], sent: [sells('0.16')] }), ['reviewedIsSent']);
  assert.deepEqual(told({ yes: [hold], sent: [sells('0.1666', { side: 'buy' })] }), ['sentOnlyAfterYes']);
});
test('with one-click on, one press is a yes to one order of that side and coin, and to nothing else', () => {
  const sells = (amount, more = {}) => sent(order({ symbol: 'SOL-PERP', side: 'sell', amount, ...more }));
  const row = { how: 'once', words: 'One row: Sell 6.31 SOL', review: 'Sell SOL', label: null, at: 1000 };
  const key = { ...row, words: 'One press: Sell 6.31 SOL', review: 'Sell 6.31 SOL' };
  for (const once of [row, key]) {
    assert.deepEqual(told({ yes: [once], sent: [sells('6.31')] }), []);
    assert.deepEqual(told({ yes: [once], sent: [sells('6.31'), { ...sells('6.31'), name: 'order:b' }] }), ['sentOnlyAfterYes']);
    assert.deepEqual(told({ yes: [once], sent: [sells('6.31', { side: 'buy' })] }), ['sentOnlyAfterYes']);
    assert.deepEqual(told({ yes: [once], sent: [sells('6.31', { symbol: 'ETH-PERP' })] }), ['sentOnlyAfterYes']);
    assert.deepEqual(told({ yes: [once], sent: [sells('6.31', { reduceOnly: true })] }), ['sentOnlyAfterYes']);
  }
  assert.deepEqual(told({ yes: [key], sent: [sells('6.32')] }), ['reviewedIsSent']);
  const closes = { ...key, words: 'One press: Close 4 SOL', review: 'Close 4 SOL' };
  assert.deepEqual(told({ yes: [closes], sent: [sells('4', { side: 'buy', reduceOnly: true })] }), []);
  assert.deepEqual(told({ yes: [closes], sent: [sells('4', { side: 'buy' })] }), ['sentOnlyAfterYes']);
});
test('closing all and cancelling in one yes is a yes to every close, and a cancel alone to none', () => {
  const closes = (symbol, name) => ({ ...sent(order({ symbol, side: 'sell', amount: '1', reduceOnly: true })), name });
  const both = {
    ...buys,
    words: 'Confirm close and cancel all Enter',
    label: 'Review · Close and cancel all',
    review: 'Close 2 positions: BTC and SOL',
  };
  const all = [closes('BTC-PERP', 'close:a'), closes('SOL-PERP', 'close:b')];
  assert.deepEqual(told({ yes: [both], sent: all }), []);
  const only = { ...both, words: 'Confirm cancel all Enter', label: 'Review · Cancel all', review: 'Cancel 2 orders in BTC and SOL' };
  assert.deepEqual(told({ yes: [only], sent: all.slice(0, 1) }), ['sentOnlyAfterYes']);
});
const long = { market: 'BTC-PERP', side: 'long', size: '0.01' };
const exit = (more = {}) => ({
  ref: '1',
  id: 'x',
  market: 'BTC-PERP',
  side: 'sell',
  left: '0.01',
  price: '58000',
  role: 'stop_loss',
  reduceOnly: true,
  waits: false,
  parent: null,
  ...more,
});
test('an exit without a trade, and one that would add to it', () => {
  assert.deepEqual(told({ orders: [exit()] }), ['noExitWithoutTrade']);
  assert.deepEqual(told({ orders: [exit({ waits: true })] }), []);
  assert.deepEqual(told({ orders: [exit({ side: 'buy' })], positions: [long] }), ['exitsPointOut']);
  assert.deepEqual(told({ orders: [exit()], positions: [long] }), []);
});
test('a trade sent with a stop has one, unless its person took it away', () => {
  const withStop = {
    kind: 'place_orders',
    orders: [order(), order({ side: 'sell', reduceOnly: true, parentClientOrderKey: 'a', trigger: { role: 'stop_loss', price: '58000' } })],
  };
  const filled = { yes: [buys], sent: [sent(withStop)], positions: [long] };
  assert.deepEqual(told(filled), ['sentWithStopHasStop']);
  assert.deepEqual(told({ ...filled, orders: [exit()] }), []);
  assert.deepEqual(told({ ...filled, sent: [...filled.sent, sent({ kind: 'cancel_orders' }, 5000, 'cancel:a')] }), []);
  const cancels = (symbol) => sent({ kind: 'cancel_orders', orders: [{ symbol, venueClientOrderId: 'x' }] }, 5000, 'cancel:b');
  assert.deepEqual(told({ ...filled, sent: [...filled.sent, cancels('BTC-PERP')] }), []);
  assert.deepEqual(
    told({ ...filled, sent: [...filled.sent, cancels('ETH-PERP')] }),
    ['sentWithStopHasStop'],
    'another market is no excuse',
  );
  assert.deepEqual(told({ ...filled, elsewhere: 6000 }), []);
  assert.deepEqual(told({ ...filled, at: 2000 }), []);
  const fell = (price) => [{ at: 5000, market: 'BTC-PERP', price }];
  assert.deepEqual(told({ ...filled, marks: fell(57000) }), [], 'the price fell past it, so it went off');
  assert.deepEqual(told({ ...filled, marks: fell(59000) }), ['sentWithStopHasStop']);
});
test('amounts are compared exactly, however they are written', () => {
  assert.equal(units('1,234.50'), units('1234.5'));
  assert.notEqual(units('0.1'), units('0.10000000000000001'));
  assert.equal(units('h'), null);
});
