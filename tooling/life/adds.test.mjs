// Would the sum notice? A life that adds up, and one mistake at a time put into it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { adds, cents, line, paydayOf, said, unexplained, unpromised } from './adds.mjs';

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

/** What Activity lists of that life: 15.00 of the shop's 23.50 stay paid, 100 went to the landlord, 120 waits, and 75 came in by bank. */
const listed = () =>
  [
    ['1500', '0'],
    ['10000', '0'],
    ['0', '12000'],
    ['0', '0'],
    ['-7500', '0'],
  ].map(([gone, waits]) => ({ gone, waits }));
const off = (rows) => unexplained(rows, adds(good(), life), 'u1');
test('the list explains every cent that is not free in Spending, and what is set aside', () => {
  assert.deepEqual(off(listed()), { free: 0n, aside: 0n });
});
test('a payment that is missing, twice, a cent off or in the wrong place shows', () => {
  assert.equal(off(listed().slice(1)).free, 15_000_000n);
  assert.equal(off([...listed(), { gone: '1500', waits: '0' }]).free, -15_000_000n);
  assert.equal(off([...listed(), { gone: '1', waits: '0' }]).free, -10_000n);
  // What waits and is called gone changes no dollar that is free, and is wrong all the same.
  const moved = listed().map((r) => (r.waits === '12000' ? { gone: '12000', waits: '0' } : r));
  assert.deepEqual(off(moved), { free: 0n, aside: 120_000_000n });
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
test('every payment that left the wallet has one receipt, and counts once against the day', () => {
  const { left } = adds(good(), life);
  assert.deepEqual(
    left.map((x) => [said(x.amount), x.home]),
    [
      ['500.00', true],
      ['25.00', false],
    ],
  );
  const its = { amount: '25', state: 'final', isRefund: false, fact: { id: `84532:${left[1].tx}:0`, amount: '25' } };
  const waits = { amount: '5', state: 'later', isRefund: false, fact: null };
  const over = { amount: '9', state: 'released', isRefund: false, fact: null };
  assert.deepEqual(unpromised([its, waits, over], { used: '30' }, left, 0n), []);
  assert.match(unpromised([], { used: '0' }, left, 0n)[0], /has no receipt$/);
  assert.match(unpromised([its, its], { used: '50' }, left, 0n)[0], /has 2 receipts$/);
  assert.match(unpromised([{ ...its, fact: { ...its.fact, amount: '24' } }], { used: '24' }, left, 0n)[0], /its receipt says 24$/);
  assert.match(unpromised([its], { used: '25' }, [], 0n)[0], /never left the wallet$/);
  assert.match(unpromised([its], { used: '50' }, left, 0n)[0], /^50 counts against the day, and 25.00 was agreed to$/);
});
test('what goes to their own savings may have a receipt, and doesn’t count against the day', () => {
  const left = [{ tx: '0xa', log: 1, amount: cents('1400'), home: true }];
  const into = { room: 'savings', amount: '1400', state: 'final', isRefund: false, fact: { id: '84532:0xa:1', amount: '1400' } };
  assert.deepEqual(unpromised([into], { used: '0' }, left, 0n), []);
  assert.match(unpromised([into], { used: '1400' }, left, 0n)[0], /^1400 counts against the day, and 0.00 was agreed to$/);
  assert.match(unpromised([into, into], { used: '0' }, left, 0n)[0], /has 2 receipts$/);
});
test('the day counts wallet payments, net card purchases and bank transfers together, to the cent', () => {
  const out = saved();
  out.mine.push(net(me, friend, '15'));
  out.firm.push({ is: 'cleared', card: 'c1', minor: '1275' }, { is: 'refund', card: 'c1', minor: '200' });
  out.landlord = [];
  const check = (used) => {
    const sum = adds(out, saving);
    const receipts = sum.left.map(({ tx, log, amount }) => ({ state: 'final', fact: { id: `84532:${tx}:${log}`, amount: said(amount) } }));
    return unpromised(receipts, { used }, sum.left, sum.spendingToday);
  };
  assert.deepEqual(check('65.75'), []);
  assert.deepEqual(check('65.76'), ['65.76 counts against the day, and 65.75 was agreed to']);
  out.landlord.push({ state: 'arrived', debit: '9975', fee: '25' }, { state: 'returned', debit: '5000', fee: '0' });
  assert.deepEqual(check('165.75'), []);
  assert.deepEqual(check('165.74'), ['165.74 counts against the day, and 165.75 was agreed to']);
});

test('a card approval counts until released or replaced by the purchase, and a refusal never counts', () => {
  const out = { ...good(), mine: [], routed: [], landlord: [], firm: [] };
  const check = (used) => {
    const sum = adds(out, life);
    assert.deepEqual(unpromised([], { used }, sum.left, sum.spendingToday), []);
  };
  out.firm.push(
    { is: 'ask', id: 'shop', card: 'c1', minor: '2350', result: { approved: true } },
    { is: 'ask', id: 'refused', card: 'c1', minor: '100', result: { approved: false } },
  );
  check('23.50');
  out.firm.push({ is: 'released', ask: 'shop', card: 'c1', minor: '350' });
  check('20');
  out.firm.push({ is: 'cleared', ask: 'shop', card: 'c1', minor: '1500', last: true });
  check('15');
});

test('an amount is exact or refused', () => {
  assert.equal(cents('48.575925'), 48_575_925n);
  assert.equal(cents('1.000000000000000000'), 1_000_000n);
  assert.throws(() => cents('0.0000001'), /finer/);
  assert.throws(() => cents('1e3'), /no amount/);
  assert.equal(said(-1n), '-0.000001');
});

test('a payday is the share of what was won and the fee, in whole cents and never rounded up', () => {
  // The bank offered this on a walk of 2 January 2027.
  assert.equal(said(paydayOf('190.303702', 25)), '48.57');
  assert.equal(said(paydayOf('200', 25)), '51.00');
  assert.equal(said(paydayOf('190.359999', 25)), '48.58');
});
