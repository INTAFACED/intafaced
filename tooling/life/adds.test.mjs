// Would the sum notice? A life that adds up, and one mistake at a time put into it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { adds, cents, line, said, unexplained } from './adds.mjs';

const [me, route, exchange, payer, friend, buyer] = ['0xme', '0xroute', '0xexchange', '0xpayer', '0xfriend', '0xbuyer'];
const life = { me, id: 'u1', route, exchange, payer, begun: cents('10000'), cards: ['c1'], banked: cents('75') };
let log = 0;
const net = (from, to, amount) => ({ from, to, amount: cents(amount), tx: `0x${++log}`, log: 0 });
const move = (kind, from_user, to_user, amount) => ({ kind, from_user, to_user, amount });

/** They won 200 less 10 of fees, took 600 out for 1, moved 500 on, and paid a shop 23.50 less 8.50, a landlord 100, a friend 25. A buyer paid 40, a client 75 by bank, and 50 came home. */
const good = () => {
  const [out, on, home] = [net(exchange, me, '600'), net(me, route, '500'), net(payer, me, '50')];
  return {
    summary: { equity: '9589' },
    fills: [
      { realisedPnl: null, venueFee: '4' },
      { realisedPnl: '200', venueFee: '5', builderFee: '1' },
    ],
    funding: [],
    departures: [{ amount: '600', accountFee: '1' }],
    wallet: cents('165'),
    mine: [out, on, home, net(me, friend, '25'), net(buyer, me, '40')],
    routed: [on],
    standing: { free: '291', beside: '120' },
    firm: [
      { is: 'ask', card: 'c1', minor: '2350' },
      { is: 'cleared', card: 'c1', minor: '2350' },
      { is: 'refund', card: 'c1', minor: '850' },
      { is: 'cleared', card: 'somebody else’s', minor: '9999' },
    ],
    landlord: [
      { state: 'arrived', debit: '10000', fee: '0' },
      { state: 'returned', debit: '7000', fee: '0' },
    ],
    book: [
      move('fund', 'partner:incoming-payments', 'u1', '1'),
      move('pay_in', 'partner:incoming-payments', 'u1', '500'),
      { ...move('pay_in', 'partner:incoming-payments', 'u1', '75'), key: 'incoming:client-1:credit' },
      move('move', 'u1', 'partner:chain-out', '50'),
      move('pay_in', 'partner:incoming-payments', 'u2', '700'),
    ],
  };
};
test('a whole life adds up', () => {
  const s = adds(good(), life);
  assert.equal(s.off, 0n, line(s));
  assert.equal(s.parts['on its way'], 0n);
});

/** What Activity lists of that life: 15.00 of the shop's 23.50 stay paid, 100 went to the landlord, 120 is set aside, and 75 came in by bank. */
const listed = () => ['1500', '10000', '12000', '0', '-7500'].map((gone) => ({ gone }));
test('the list explains every cent that is not in Spending any more', () => {
  const s = adds(good(), life);
  assert.equal(unexplained(listed(), s, 'u1'), 0n);
});
test('a payment that is missing, twice or a cent off shows', () => {
  const s = adds(good(), life);
  assert.equal(unexplained(listed().slice(1), s, 'u1'), 15_000_000n);
  assert.equal(unexplained([...listed(), { gone: '1500' }], s, 'u1'), -15_000_000n);
  assert.equal(unexplained([...listed(), { gone: '1' }], s, 'u1'), -10_000n);
});

/** The same life, and 100 of the wallet lay in savings, earned a tenth of a cent, and 30 of it came back. */
const saving = { ...life, savings: ['0xours', '0xpool'] };
const saved = () => {
  const x = good();
  x.mine.push(net(me, '0xpool', '100'), net('0xpool', me, '30'));
  x.wallet -= cents('70');
  x.savings = cents('70.001');
  return x;
};
test('savings are a place, and what goes there is not paid to anybody', () => {
  const s = adds(saved(), saving);
  assert.equal(s.off, 0n, line(s));
  assert.equal(said(s.parts['paid from the wallet']), said(adds(good(), life).parts['paid from the wallet']));
  assert.equal(s.came_in.earned, 1000n);
});
test('a dollar that savings lose, make up or keep on its way back shows', () => {
  for (const amount of ['69.99', '70.02', '100.001', '40.001']) {
    const x = saved();
    x.savings = cents(amount);
    assert.notEqual(adds(x, saving).off, 0n, amount);
  }
});

const spoilt = {
  'a refund that is booked twice': (x) => (x.standing.free = '299.5'),
  'a purchase that is taken twice': (x) => (x.standing.free = '267.5'),
  'a landlord who is paid twice': (x) => x.landlord.push({ state: 'accepted', debit: '10000', fee: '0' }),
  'a deposit that is credited twice': (x) => {
    x.standing.free = '791';
  },
  'a millionth that gets lost in trading': (x) => (x.summary.equity = '9588.999999'),
  'a client’s transfer that is credited twice': (x) => (x.standing.free = '366'),
  'a hold that vanishes': (x) => (x.standing.beside = '0'),
  'a payment to a friend that leaves twice': (x) => (x.wallet = cents('140')),
  'a buyer’s payment that is shown and never came': (x) => (x.wallet = cents('205')),
};
for (const [what, spoil] of Object.entries(spoilt))
  test(`it notices ${what}`, () => {
    const x = good();
    spoil(x);
    assert.notEqual(adds(x, life).off, 0n);
  });

test('what left one keeper and isn’t at the next is on its way, and nothing else is', () => {
  const x = good();
  x.book = x.book.filter((m) => m.amount !== '500');
  x.standing.free = '-209';
  assert.equal(said(adds(x, life).parts['on its way']), '500.00');
  assert.equal(adds(x, life).off, 0n);
  const early = good();
  early.mine = early.mine.filter((t) => t.from !== exchange);
  early.wallet = cents('-435');
  assert.equal(said(adds(early, life).parts['on its way']), '600.00');
  assert.equal(adds(early, life).off, 0n);
});
test('an amount is exact or refused', () => {
  assert.equal(cents('48.575925'), 48_575_925n);
  assert.equal(cents('1.000000000000000000'), 1_000_000n);
  assert.throws(() => cents('0.0000001'), /finer/);
  assert.throws(() => cents('1e3'), /no amount/);
  assert.equal(said(-1n), '-0.000001');
});
