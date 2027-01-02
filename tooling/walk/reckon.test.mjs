import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { units } from './kit.mjs';
import { centsDown, exact, holdsBelong, judge, movement, once, stands, tellsStop, TERMS } from './reckon.mjs';

const CENT = units('0.01');
const win = movement('Pay myself', { way: 'out of trading', from: 'trading', to: 'wallet', out: units('65.24') });
const paid = movement('A friend is paid', { way: 'to a person', from: 'wallet', to: 'friend', out: units('10.25') });
const saved = movement('Saving', { way: 'into savings', from: 'wallet', to: 'savings', out: units('185.6') });
const day = [win, paid, saved];
const seen = ({ from, to, arrives }) => ({ from, to, amount: arrives });
const right = ({ out, fee, arrives }) => ({ review: { out, fee, arrives }, left: out, came: arrives });

test('the terms here are the ones the practice exchange keeps', () => {
  const moves = readFileSync(new URL('../../packages/venue-practice/src/moves.ts', import.meta.url), 'utf8');
  assert.equal(/WITHDRAWAL_FEE = parseAmount\('([\d.]+)'\)/.exec(moves)?.[1], TERMS['out of trading']);
  assert.throws(() => movement('x', { way: 'by pigeon', from: 'a', to: 'b', out: 1n }), /no terms are agreed/);
});

test('each movement and each place come to the exact amount', () => {
  assert.deepEqual([win.fee, win.arrives], [units('1'), units('64.24')]);
  assert.deepEqual([paid.fee, paid.arrives], [0n, units('10.25')]);
  for (const one of day) judge(one, right(one));
  assert.deepEqual(stands({ trading: units('10064.890796'), wallet: units('1031.61') }, day), {
    trading: units('9999.650796'),
    wallet: units('900'),
    friend: units('10.25'),
    savings: units('185.6'),
  });
  assert.equal(centsDown(units('97.869999')), units('97.86'));
  assert.equal(exact(units('185.599999')), '$185.599999');
  assert.equal(exact(-CENT), '-$0.01');
});

// Catches: a preview and a payout that are wrong together, which a comparison of the two never shows.
test('a destination that gets a cent less or more fails, even when the review agrees with it', () => {
  for (const one of day)
    for (const by of [-CENT, CENT]) {
      const other = one.arrives + by;
      assert.throws(() => judge(one, { ...right(one), came: other }), new RegExp(`what came to ${one.to}`));
      const agreeing = { review: { out: one.out, fee: one.fee - by, arrives: other }, left: one.out, came: other };
      assert.throws(() => judge(one, agreeing), new RegExp(`what came to ${one.to}`));
      assert.throws(
        () => once(day, [...day.filter((each) => each !== one).map(seen), { ...seen(one), amount: other }]),
        /agreed by nobody/,
      );
    }
  assert.throws(() => judge(win, { ...right(win), left: win.out + CENT }), /what left trading/);
});

test('a movement that happened twice, never, or to somebody else fails', () => {
  once(day, day.map(seen).reverse());
  assert.throws(() => once(day, [...day.map(seen), seen(paid)]), /\$10\.25 from wallet to friend moved twice/);
  assert.throws(() => once(day, [seen(win), seen(saved)]), /A friend is paid is not on record/);
  assert.throws(() => once(day, [seen(win), seen(saved), { ...seen(paid), to: 'somebody else' }]), /to somebody else was agreed by nobody/);
});

test('a hold that no movement accounts for fails, and so does a second one for the same', () => {
  holdsBelong(day, []);
  holdsBelong(day, [seen(saved), seen(paid)]);
  assert.throws(() => holdsBelong(day, [{ from: 'wallet', to: 'friend', amount: CENT }]), /\$0\.01 from wallet to friend is held/);
  assert.throws(() => holdsBelong(day, [seen(paid), seen(paid)]), /is held, and no movement accounts for it/);
});

// Catches: a walk that is content with the price of a stop anywhere, while the trade itself shows another stop or none.
test('only the trade’s own stop counts: its market, its side, all of it, at its price', () => {
  const stop = ['id', 'sell', '0.00833', '0.00833', '58000', 'waiting'];
  const shown = 'BTC long: all 0.00833 BTC, at 58,000';
  assert.equal(tellsStop('BTC', stop, shown), true);
  assert.equal(tellsStop('BTC', stop, 'BTC long: all 0.00833 BTC, at 58,000.0'), true);
  for (const other of [
    'BTC long: None · No stop loss',
    'BTC long: all 0.00833 BTC, at No stop loss',
    'BTC long: Unknown · Last seen at 58,000',
    'BTC long: not certain, all 0.00833 BTC, at 58,000',
    'BTC long: 0.004 of 0.00833 BTC, at 58,000',
    'BTC long: all 0.00833 BTC, first at 58,000',
    'BTC long: all 0.00833 BTC, at 57,000',
    'BTC long: all 0.00834 BTC, at 58,000',
    'BTC short: all 0.00833 BTC, at 58,000',
    'ETH long: all 0.00833 ETH, at 58,000',
    `a chart at 58,000 beside ${shown}`,
  ])
    assert.match(String(tellsStop('BTC', stop, other)), /and the exchange holds sell 0.00833 at 58000/, other);
  assert.notEqual(tellsStop('BTC', stop.with(5, 'triggered'), shown), true);
});
