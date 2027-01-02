// The judge is right about what it accuses and about what it lets pass. `node --test tooling/bombadil/judge.test.mjs`
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inSteps, judge, units } from './judge.mjs';
import { nr } from './world.mjs';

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
  const turns = press('Confirm reverse position', 'Review · Reverse position Turn your BTC long of 0.01 into a short. No stop loss');
  const both = [sent(order({ side: 'sell', reduceOnly: true }), 1500, 'close:a'), sent(order({ side: 'sell' }), 1700, 'open:a')];
  assert.deepEqual(told({ yes: [turns], sent: both }), []);
  assert.deepEqual(told({ yes: [turns], sent: [...both, sent(order({ side: 'sell' }), 1800, 'open:b')] }), ['sentOnlyAfterYes']);
  assert.deepEqual(told({ yes: [press('Confirm cancel order', 'Cancel your order: buy 0.01 BTC')], sent: [sent(order())] }), [
    'sentOnlyAfterYes',
  ]);
});
test('a ladder is one yes for each of its rungs and no more, whichever way it goes', () => {
  for (const side of ['buy', 'sell']) {
    const ladder = press(`Confirm ${side} BTC with 3 orders`, `Review · ${side === 'buy' ? 'Buy' : 'Sell'} BTC with 3 orders`);
    const rungs = ['r1', 'r2', 'r3', 'r4'].map((name, i) => sent(order({ side }), 1500 + i, name));
    assert.deepEqual(told({ yes: [ladder], sent: rungs.slice(0, 3) }), []);
    assert.deepEqual(told({ yes: [ladder], sent: rungs }), ['sentOnlyAfterYes']);
  }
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
test('one hold on the phone turns a trade around, out of it and into the other way', () => {
  const turns = {
    ...press('Hold to turn BTC around', 'Turn BTC around Review order BTC long 0.01 → short 0.01 No stop loss'),
    how: 'hold',
  };
  const both = [sent(order({ side: 'sell', reduceOnly: true }), 1500, 'close:a'), sent(order({ side: 'sell' }), 1700, 'open:a')];
  assert.deepEqual(told({ yes: [turns], sent: both }), []);
  assert.deepEqual(told({ yes: [turns], sent: [...both, sent(order({ side: 'sell' }), 1800, 'open:b')] }), ['sentOnlyAfterYes']);
});
test('one-click trading on the phone sends what stands over its button, with the stop it names', () => {
  const hold = { ...press('Hold to buy 0.00417 BTC', 'At 59,820 · SL 58,800 Hold to buy 0.00417 BTC'), how: 'hold', label: null };
  const limit = (amount, stop) => ({
    kind: 'place_orders',
    orders: [
      order({ type: 'limit', price: '59820', amount, clientOrderKey: 'a' }),
      order({ side: 'sell', amount, reduceOnly: true, parentClientOrderKey: 'a', trigger: { role: 'stop_loss', price: stop } }),
    ],
  });
  assert.deepEqual(told({ yes: [hold], sent: [sent(limit('0.00417', '58800'))] }), []);
  assert.deepEqual(told({ yes: [hold], sent: [sent(limit('0.00417', '57800'))] }), ['reviewedIsSent']);
  assert.deepEqual(told({ yes: [hold], sent: [sent(limit('0.0417', '58800'))] }), ['reviewedIsSent']);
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
  const key = { ...row, words: 'One press: Sell 6.31 SOL', review: 'Sell 6.31 SOL · no stop loss' };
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
test('the price and the stop beside the key are those that leave at one press', () => {
  const key = { how: 'once', words: 'One press: Sell 5,714 ADA', label: null, at: 1000 };
  const beside = { ...key, review: 'Sell 5,714 ADA · Sell 5,714 ADA at 0.70001 · SL 0.71401' };
  const sells = { ...order({ symbol: 'ADA-PERP', side: 'sell', type: 'limit', amount: '5714', price: '0.70001' }), clientOrderKey: 'e' };
  const stop = (price) => ({ ...sells, side: 'buy', reduceOnly: true, parentClientOrderKey: 'e', trigger: { role: 'stop_loss', price } });
  const both = (price) => sent({ kind: 'place_orders', orders: [sells, stop(price)] });
  assert.deepEqual(told({ yes: [beside], sent: [both('0.71401')] }), []);
  assert.deepEqual(told({ yes: [beside], sent: [both('0.72')] }), ['reviewedIsSent']);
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
  // Somebody was long and an older order to sell filled: it took a part of the trade, and its stop stands there. After a reversal the same stop is one too many.
  assert.deepEqual(told({ orders: [exit({ side: 'buy', parent: 'sold', against: true })], positions: [long] }), []);
  assert.deepEqual(told({ orders: [exit({ side: 'buy', parent: 'sold', against: false })], positions: [long] }), ['exitsPointOut']);
});
test('a trade sent with a stop has one, unless its person took it away', () => {
  const withStop = {
    kind: 'place_orders',
    orders: [order(), order({ side: 'sell', reduceOnly: true, parentClientOrderKey: 'a', trigger: { role: 'stop_loss', price: '58000' } })],
  };
  // Their yes to each cancel further down.
  const cancelling = press('Confirm cancel all orders', 'Review · Cancel all orders', 4000);
  const filled = { yes: [{ ...buys, review: `${buys.review} Stop loss 58,000` }, cancelling], sent: [sent(withStop)], positions: [long] };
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
  assert.deepEqual(told({ ...filled, elsewhere: { 'BTC-PERP': 6000 } }), []);
  assert.deepEqual(told({ ...filled, elsewhere: { 'ETH-PERP': 6000 } }), ['sentWithStopHasStop'], 'another device in another market');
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
test('what is sold goes in the steps the market takes, and never more than there is', () => {
  assert.equal(inSteps('1273.208', '0.1'), '1273.2');
  assert.equal(inSteps('0.009', '0.01'), '0');
  assert.equal(inSteps('30', '1'), '30');
  assert.equal(inSteps('0.29', '0.01'), '0.29');
});
const limit = (more = {}) => order({ type: 'limit', price: '59000', ...more });
const guarded = (entry, stop, amount = entry.amount) => ({
  kind: 'place_orders',
  orders: [
    { ...entry, clientOrderKey: 'e' },
    order({
      side: 'sell',
      amount,
      reduceOnly: true,
      clientOrderKey: 's',
      parentClientOrderKey: 'e',
      trigger: { price: stop, role: 'stop_loss' },
    }),
  ],
});
test('the price of a limit order and of its stop are those of the review', () => {
  const yes = [press('Confirm buy BTC futures', 'Review · Buy BTC futures Buy 0.01 BTC at 59,000 or better. Stop loss 57,600')];
  assert.deepEqual(told({ yes, sent: [sent(guarded(limit(), '57600'))] }), []);
  assert.deepEqual(told({ yes, sent: [sent(guarded(limit({ price: '59100' }), '57600'))] }), ['reviewedIsSent']);
  assert.deepEqual(told({ yes, sent: [sent(guarded(limit(), '56700'))] }), ['reviewedIsSent']);
});
test('with no time to settle it says at once that a stop is missing, and by itself only after ten seconds', () => {
  const yes = [press('Confirm buy BTC futures', 'Review · Buy BTC futures Buy 0.01 BTC Stop loss 57,600')];
  const now = { at: 3000, yes, sent: [sent(guarded(order(), '57600'))], positions: [{ market: 'BTC-PERP', side: 'long', size: '0.01' }] };
  assert.deepEqual(told(now), []);
  assert.deepEqual(told({ ...now, settles: 0 }), ['sentWithStopHasStop']);
  assert.deepEqual(told({ ...now, at: 30_000 }), ['sentWithStopHasStop']);
});
test('half a stop, one that still waits for an order that is gone, and a later order the same way excuse no bare trade', () => {
  const yes = [press('Confirm buy BTC futures', 'Review · Buy BTC futures Buy 0.01 BTC Stop loss 57,600')];
  const changing = press('Confirm change all', 'Review · Cancel 2 orders in BTC and ETH, move the ETH stop loss', 2500);
  const all = {
    yes: [...yes, changing],
    sent: [sent(guarded(order(), '57600'))],
    positions: [{ market: 'BTC-PERP', side: 'long', size: '0.01' }],
  };
  const stop = (more = {}) => ({
    id: 's',
    market: 'BTC-PERP',
    side: 'sell',
    left: '0.01',
    role: 'stop_loss',
    reduceOnly: true,
    waits: false,
    parent: null,
    ...more,
  });
  const bare = ['sentWithStopHasStop'];
  assert.deepEqual(told({ ...all, orders: [stop()] }), []);
  assert.deepEqual(told({ ...all, orders: [stop({ left: '0.004' }), stop({ id: 't', left: '0.006' })] }), []);
  assert.deepEqual(told({ ...all, orders: [stop({ left: '0.005' })] }), bare);
  assert.deepEqual(told({ ...all, orders: [stop({ waits: true, parent: 'gone' })] }), bare);
  const refused = { ...sent({ kind: 'cancel_orders', orders: [{ symbol: 'BTC-PERP' }] }, 3000, 'c'), went: 'refused' };
  assert.deepEqual(told({ ...all, sent: [...all.sent, refused] }), bare);
  assert.deepEqual(told({ ...all, sent: [...all.sent, { ...refused, went: 'accepted' }] }), []);
  const moves = sent({ kind: 'protect', symbol: 'ETH-PERP' }, 3000, 'protect:a');
  assert.deepEqual(told({ ...all, sent: [...all.sent, moves] }), bare);
});
test('of an order that is still filling its stop covers what filled, beside an older part without one', () => {
  const yes = [press('Confirm buy BTC futures', 'Review · Buy BTC futures Buy 0.03 BTC at 59,000 or better. Stop loss 57,600')];
  const rests = {
    id: 'e',
    market: 'BTC-PERP',
    side: 'buy',
    left: '0.02',
    price: '59000',
    role: null,
    reduceOnly: false,
    waits: false,
    parent: null,
  };
  const stop = (left) => ({
    id: 's',
    market: 'BTC-PERP',
    side: 'sell',
    left,
    role: 'stop_loss',
    reduceOnly: true,
    waits: false,
    parent: 'e',
  });
  const all = {
    yes,
    sent: [sent(guarded(limit({ amount: '0.03' }), '57600'))],
    positions: [{ market: 'BTC-PERP', side: 'long', size: '0.015' }],
  };
  assert.deepEqual(told({ ...all, orders: [rests, stop('0.01')] }), []);
  assert.deepEqual(told({ ...all, orders: [rests, stop('0.009')] }), ['sentWithStopHasStop']);
});
test('a part that filled is covered ten seconds later by a stop that works, and one that waits for the whole order is none', () => {
  const yes = [press('Confirm buy BTC futures', 'Review · Buy BTC futures Buy 0.03 BTC at 59,000 or better. Stop loss 57,600')];
  const rests = { id: 'e', market: 'BTC-PERP', side: 'buy', left: '0.02', price: '59000', role: null, reduceOnly: false, waits: false };
  const stop = (left, more = {}) => ({ ...exit({ id: 's', left }), ...more });
  const one = { ...sent(guarded(limit({ amount: '0.03' }), '57600')), filled: '0.01', filledAt: 15_000 };
  // Beside it lies an older part of 0.005 that was bought without a stop.
  const all = { yes, sent: [one], positions: [{ market: 'BTC-PERP', side: 'long', size: '0.015', mark: '59100' }] };
  const bare = ['sentWithStopHasStop'];
  assert.deepEqual(told({ ...all, orders: [rests, stop('0.03', { waits: true, parent: 'e' })] }), bare);
  assert.deepEqual(told({ ...all, orders: [rests, stop('0.03', { waits: true, parent: 'e' }), stop('0.01')] }), []);
  assert.deepEqual(told({ ...all, orders: [rests, stop('0.004')] }), bare);
  assert.deepEqual(told({ ...all, at: 24_000, orders: [rests] }), [], 'the last part filled nine seconds ago');
  assert.deepEqual(told({ ...all, cutUntil: 21_000, orders: [rests] }), [], 'without a price nobody can set one');
  assert.deepEqual(told({ ...all, orders: [rests, stop('0.0099')] }), [], 'the exchange takes no stop for the last $6');
  assert.deepEqual(told({ ...all, orders: [stop('0.0099')] }), bare, 'an order that has ended has no next part');
  assert.deepEqual(told({ ...all, sent: [{ ...one, filled: '0' }], orders: [rests] }), [], 'nothing of it filled');
});
test('the order of two orders is read from the number the exchange gives them', () => {
  assert.equal(nr({ venueOrderId: '0908e792-3-12' }), 12);
  assert.ok(nr({ venueOrderId: '0908e792-3-9' }) < nr({ venueOrderId: '0908e792-3-10' }));
});
test('a stop from before an order covers what was open then, and nothing that the order added', () => {
  const yes = [press('Confirm buy BTC futures', 'Review · Buy BTC futures Buy 0.03 BTC at 59,000 or better. Stop loss 57,600')];
  const one = { ...sent(guarded(limit({ amount: '0.03' }), '57600')), filled: '0.02', filledAt: 2000, nr: 3 };
  const all = { yes, sent: [one], positions: [{ market: 'BTC-PERP', side: 'long', size: '0.04', mark: '59100' }] };
  const before = { ...exit({ id: 'old', left: '0.02' }), nr: 1 };
  const part = (left) => ({ ...exit({ id: `p${left}`, left }), nr: 5 });
  assert.deepEqual(told({ ...all, orders: [before, part('0.01')] }), ['sentWithStopHasStop']);
  assert.deepEqual(told({ ...all, orders: [before, part('0.01'), part('0.010')] }), []);
});
test('an order without a stop on top of one with a stop excuses nothing', () => {
  const yes = [press('Confirm buy BTC futures', 'Review · Buy BTC futures Buy 0.01 BTC at 59,000 or better. Stop loss 57,600')];
  const first = { ...sent(guarded(limit(), '57600')), filled: '0.01', filledAt: 2000 };
  const more = sent(order(), 4000, 'order:b');
  const all = { yes: [...yes, { ...buys, at: 3500 }], sent: [first, more], positions: [{ ...long, size: '0.02' }] };
  assert.deepEqual(told(all), ['sentWithStopHasStop']);
  assert.deepEqual(told({ ...all, orders: [exit()] }), [], 'the second one was sent without, as its person wanted');
});
test('an order that waits and has not filled hides no part of the one before it', () => {
  const yes = [press('Confirm buy BTC futures', 'Review · Buy BTC futures Buy 0.01 BTC at 59,000 or better. Stop loss 57,600')];
  const first = { ...sent(guarded(limit(), '57600')), filled: '0.005', filledAt: 2000, nr: 3 };
  const more = { ...sent(guarded(limit(), '57600'), 4000, 'order:b'), filled: '0', nr: 7 };
  const all = { yes: [...yes, { ...yes[0], at: 3500 }], sent: [first, more], positions: [{ ...long, size: '0.005', mark: '59100' }] };
  assert.deepEqual(told(all), ['sentWithStopHasStop']);
  assert.deepEqual(told({ ...all, orders: [{ ...exit({ left: '0.005' }), nr: 5 }] }), []);
});
test('an order that enters on a breakout is no stop, neither sent nor waiting', () => {
  const yes = [press('Confirm buy BTC futures', 'Review · Buy BTC futures Buy 0.01 BTC above 60,000')];
  const enters = sent(order({ trigger: { role: 'stop_loss', price: '60000' } }));
  assert.deepEqual(told({ yes, sent: [enters], positions: [long] }), [], 'nobody asked for a stop');
  const withStop = {
    yes: [{ ...buys, review: `${buys.review} Stop loss 57,600` }],
    sent: [sent(guarded(order(), '57600'))],
    positions: [long],
  };
  assert.deepEqual(told({ ...withStop, orders: [exit({ side: 'buy', reduceOnly: false })] }), ['sentWithStopHasStop']);
});
test('a cancel that named the order alone excuses no trade without a stop', () => {
  const yes = [press('Confirm buy BTC futures', 'Review · Buy BTC futures Buy 0.01 BTC at 59,000 or better. Stop loss 57,600')];
  const late = (stops) => ({ ...sent({ kind: 'cancel_orders', orders: [{ symbol: 'BTC-PERP' }] }, 3000, 'cancel:a'), stops });
  const all = (stops) => ({
    yes,
    sent: [{ ...sent(guarded(limit(), '57600')), filled: '0.01', filledAt: 3000 }, late(stops)],
    positions: [long],
  });
  assert.deepEqual(told(all(false)), ['sentWithStopHasStop']);
  assert.deepEqual(told({ ...all(false), orders: [exit()] }), []);
  assert.deepEqual(told(all(true)), []);
});
const turning = press(
  'Confirm reverse position',
  'Review · Reverse position Reverse 0.01 BTC · long → short Stop loss 62,000 · Est. loss $20',
);
/** A reversal as it leaves. `had`: what was open when the other side left. */
const reversal = (had = null, more = {}) => {
  const opens = guarded(order({ side: 'sell' }), '62000');
  opens.orders[1].side = 'buy';
  const closes = { ...sent(order({ side: 'sell', reduceOnly: true }), 1500, 'close:a'), ...more.closes };
  return { yes: [turning], sent: [closes, { ...sent(more.opens ?? opens, 3000, 'open:a'), had }] };
};
test('the other side of a reversal opens when the old one is closed, with the stop of its review', () => {
  assert.deepEqual(told(reversal()), []);
  assert.deepEqual(told(reversal({ side: 'long', size: '0.01' })), ['turnsWhenFlat'], 'the old side is still open');
  assert.deepEqual(told(reversal({ side: 'short', size: '0.01' })), [], 'what goes the same way is not the old side');
  assert.deepEqual(told(reversal(null, { closes: { at: 4000 } })), ['turnsWhenFlat'], 'the close came after it');
  const bare = reversal(null, { opens: order({ side: 'sell' }) });
  assert.deepEqual(told(bare), ['turnsWhenFlat'], 'its stop is missing');
  const says = { ...turning, review: 'Review · Reverse position Turn your BTC long of 0.01 into a short. The new short has no stop loss.' };
  assert.deepEqual(told({ ...bare, yes: [says] }), [], 'and where the old one had none, the review says so');
});
const sets = (triggerPrice, at = 1500, name = 'protect:a') => sent({ kind: 'stop_loss', symbol: 'BTC-PERP', triggerPrice }, at, name);
const moves = press('Move BTC stop to 59,000 Enter', 'Review · Move BTC stop to 59,000 Mark trigger 58,000 → 59,000');
test('a stop is set or moved, and an order cancelled, only after a yes that names it', () => {
  assert.deepEqual(told({ yes: [moves], sent: [sets('59000')] }), []);
  assert.deepEqual(told({ yes: [], sent: [sets('59000')] }), ['changesOnlyAfterYes']);
  assert.deepEqual(told({ yes: [moves], sent: [sets('59500')] }), ['changesOnlyAfterYes'], 'a yes to another price');
  assert.deepEqual(told({ yes: [buys], sent: [sets('59000')] }), ['changesOnlyAfterYes'], 'an order just before it is no yes to it');
  assert.deepEqual(told({ yes: [moves], sent: [sets('59000', 60_000)] }), ['changesOnlyAfterYes'], 'nor one of a minute ago');
  assert.deepEqual(told({ yes: [moves], sent: [sets('59000'), sets('59000', 60_000)] }), [], 'the same one asked about again');
  const thumb = { ...press('Hold to move stop loss', 'Move stop loss · BTC short Mark trigger 58,000 → 59,000'), how: 'hold', label: null };
  assert.deepEqual(told({ yes: [thumb], sent: [sets('59000')] }), [], 'the phone calls it moving, as it does with dollars');
  for (const yes of [moves, thumb, { ...moves, how: 'key', words: 'Confirm by Enter' }])
    assert.deepEqual(told({ yes: [yes], sent: [sent(order())] }), ['sentOnlyAfterYes'], 'it opens nothing');
  const cancels = sent({ kind: 'cancel_orders', orders: [{ symbol: 'ETH-PERP', venueClientOrderId: 'x' }] });
  assert.deepEqual(told({ yes: [moves], sent: [cancels] }), ['changesOnlyAfterYes'], 'a yes for another market');
  const all = press('Confirm cancel all orders', 'Review · Cancel all orders Cancel 4 orders');
  assert.deepEqual(told({ yes: [all], sent: [cancels] }), []);
});
test('a cancel that takes the stop of its order with it says so', () => {
  const cancels = (guards) => ({ ...sent({ kind: 'cancel_orders', orders: [{ symbol: 'BTC-PERP', venueClientOrderId: 'x' }] }), guards });
  const says = (more) => press('Confirm cancel order', `Review · Cancel order Cancel your order: buy 0.01 BTC at 59,000. ${more}`);
  const silent = ['stopNeverLeavesUnsaid'];
  assert.deepEqual(told({ yes: [says('Its waiting stop loss at 57,600 also ends.')], sent: [cancels(true)] }), []);
  assert.deepEqual(told({ yes: [says('3 waiting exits attached to cancelled entries also end.')], sent: [cancels(true)] }), []);
  assert.deepEqual(told({ yes: [says('')], sent: [cancels(true)] }), silent);
  assert.deepEqual(told({ yes: [says('')], sent: [cancels(false)] }), [], 'it had none');
  assert.deepEqual(told({ yes: [says('x'.repeat(900))], sent: [cancels(true)] }), [], 'of a review that was cut off nobody knows');
});
test('whoever moves a stop has the new one first, and whoever takes it off wants it gone', () => {
  const cancels = (bares) => ({ ...sent({ kind: 'cancel_orders', orders: [{ symbol: 'BTC-PERP', venueClientOrderId: 'x' }] }), bares });
  assert.deepEqual(told({ yes: [moves], sent: [cancels([])] }), []);
  assert.deepEqual(told({ yes: [moves], sent: [cancels(['BTC-PERP'])] }), ['movedStopStands']);
  const ends = { ...sets('59000'), bares: ['BTC-PERP'] };
  ends.intent = { ...ends.intent, kind: 'protect', does: 'cancel' };
  assert.deepEqual(
    told({ yes: [{ ...moves, how: 'key', words: 'Confirm by Enter' }], sent: [ends] }),
    ['movedStopStands'],
    'by the keyboard too',
  );
  const removes = press('Remove BTC stop Enter', 'Review · Remove BTC stop Your position then has no stop loss.');
  assert.deepEqual(told({ yes: [removes], sent: [cancels(['BTC-PERP'])] }), []);
});
test('beside the one-click key stand the worst price of a market order, and its stop or that it has none', () => {
  const key = (beside) => ({
    how: 'once',
    words: 'One press: Buy 0.01 BTC',
    review: `Buy 0.01 BTC · Buy 0.01 BTC at market · ${beside}`,
    label: null,
    at: 1000,
  });
  const goes = (had) => [{ ...sent(order({ price: '60300' })), ...(had !== undefined && { had }) }];
  const other = ['reviewedIsSent'];
  assert.deepEqual(told({ yes: [key('worst 60,300 · no stop loss')], sent: goes(null) }), []);
  assert.deepEqual(told({ yes: [key('worst 60,200 · no stop loss')], sent: goes(null) }), other);
  assert.deepEqual(told({ yes: [key('worst 60,300')], sent: goes(null) }), other, 'nothing said about its stop');
  assert.deepEqual(told({ yes: [key('worst 60,300 · SL 58,000')], sent: goes(null) }), other, 'a stop that didn’t go along');
  assert.deepEqual(
    told({ yes: [key('worst 60,300 · SL 58,000')], sent: goes({ side: 'long', size: '0.01' }) }),
    [],
    'the one of the trade it adds to',
  );
});
test('a close that could also open the other way has no yes', () => {
  const closes = press('Confirm close position', 'Review · Close position Close 0.01 BTC long');
  const one = (reduceOnly) => sent(order({ side: 'sell', reduceOnly }));
  assert.deepEqual(told({ yes: [closes], sent: [one(true)] }), []);
  assert.deepEqual(told({ yes: [closes], sent: [one(false)] }), ['sentOnlyAfterYes']);
});
test('of an order that enters on a breakout, both the price it waits for and that of its stop are those of the review', () => {
  const words = 'Review · Buy BTC futures stop entry Buy 0.01 BTC once the mark price rises to 61,000. Stop loss 57,600';
  const yes = [press('Confirm buy BTC futures stop entry', words)];
  const entry = (price) => order({ price: '61300', trigger: { price, role: 'stop_loss' } });
  assert.deepEqual(told({ yes, sent: [sent(guarded(entry('61000'), '57600'))] }), []);
  assert.deepEqual(told({ yes, sent: [sent(guarded(entry('62000'), '57600'))] }), ['reviewedIsSent']);
  assert.deepEqual(told({ yes, sent: [sent(guarded(entry('61000'), '56700'))] }), ['reviewedIsSent']);
});
