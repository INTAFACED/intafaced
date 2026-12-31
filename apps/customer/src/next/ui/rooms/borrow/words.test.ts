import { expect, it } from 'vitest';
import type { BorrowNow } from '../../../plug/rooms/borrow.ts';
import { backStops, costSays, once, rateSays, sellsSays, stops, takes, takesSays, theirs, wouldSell } from './words.ts';

const btc = { coin: 'BTC', free: '0.1', behind: '0', price: '60000', room: '1200', soldBelow: '0.165', sellsAt: '0.75' },
  hype = { coin: 'HYPE', free: '0', behind: '0', price: '40', room: '0', soldBelow: '0.1155', sellsAt: '0.825' };
const none: BorrowNow = {
  asset: 'USDC',
  owed: '0',
  cost: '0',
  changes: 0,
  yearly: '0.05',
  most: '0.2',
  least: '20',
  coins: [btc, hype],
  sells: null,
  mayLeave: '1000',
};
const behind = { ...btc, free: '0.08', behind: '0.02', room: '960' };
const owing: BorrowNow = { ...none, owed: '200', cost: '0.004', coins: [behind, hype], sells: { fall: '0.7', price: '18000' } };

// Catches: a page that names less of the coin than the exchange will take, so the press is refused, or more than they agreed to.
it('says how much of the coin a loan takes, rounded up, counting what stands there already', () => {
  // $200 at a fifth is $1,000 of coin: 0.01666… BTC, and a fiftieth more for a price that falls until it arrives
  expect(takes(none, btc, '200')).toBe('0.01700001');
  expect(takes(owing, behind, '40')).toBe('0');
  expect(takes(owing, behind, '100')).toBe('0.0051');
  // Never more than there is.
  expect(takes(none, btc, '1199')).toBe('0.1');
  expect(takesSays(owing, behind, '40')).toBe('What stands behind your loan is enough for this too.');
  expect(takesSays(none, btc, '200')).toBe(
    '0.01700001 BTC stands behind it. It stays yours, and you can’t sell it until you have paid back.',
  );
  expect(takes({ ...owing, coins: [{ ...behind, price: null }, hype] }, { ...hype, free: '1' }, '20')).toBeNull();
});

// Catches: a danger that is told only once the loan is there, or told smaller than the exchange tells it afterwards.
it('says before the press at which price the exchange would sell, as it is said afterwards', () => {
  // $6,000 on BTC at $60,000: 0.51 stand behind it, and 6,000 / (0.51 × 0.75) is where it is sold.
  const one = { ...none, coins: [{ ...btc, free: '1' }, hype] };
  expect(once(one, one.coins[0]!, '6000')).toMatchObject({
    owed: '6000',
    coins: [{ free: '0.49', behind: '0.51' }, hype],
    sells: { fall: '0.738562091503267973', price: '15686.274509803921568628' },
  });
  expect(wouldSell(one, one.coins[0]!, '6000')).toBe(
    'If BTC falls below $15,687, 73% from here, the exchange sells some of the BTC behind your loan, or all of it if it must, to pay it back, for up to 17% less than its price.',
  );
  // $200 are owed on 0.02 BTC. $40 more need nothing more behind them, so it comes closer: 240 / (0.02 × 0.75).
  expect(wouldSell(owing, behind, '40')).toMatch(/^With this too: if BTC falls below \$16,000, 73% from here, /);
  expect(wouldSell(owing, behind, '20')).toContain('$14,667, 75%');
  // A second coin beside it: 300 owed on 1,200 of BTC and 300 of HYPE, so 300 / (1,200 × 0.75 + 300 × 0.825), rounded down.
  const two = { ...hype, free: '100', room: '800' };
  expect(wouldSell({ ...owing, coins: [behind, two] }, two, '100')).toBe(
    'With this too: if they fall 73% together, the exchange sells some of the coins behind your loan, or all of them if it must, to pay it back, for up to 17% less than their price.',
  );
  expect(wouldSell({ ...owing, coins: [{ ...behind, price: null }, two] }, two, '100')).toBeNull();
});

it('says before the press why a sum doesn’t go, and the next thing to do', () => {
  expect(stops(none, btc, '20')).toBeNull();
  expect(stops(none, btc, '1200')).toBeNull();
  expect(stops(none, btc, '1200.01')).toBe('You can borrow up to $1,200.00 on your BTC.');
  expect(stops(none, btc, '19.99')).toBe('At least $20.');
  expect(stops(none, { ...btc, room: '19.99' }, '15')).toBe('Your free BTC isn’t enough for $20, the least there is.');
  expect(stops(none, { ...btc, price: null }, '50')).toBe('The price of BTC isn’t known right now. Try again in a moment.');
  expect(stops({ ...none, yearly: null }, btc, '50')).toBe('What it costs isn’t known right now, so nothing new is lent.');
  expect(theirs(none).map(({ coin }) => coin)).toEqual(['BTC']);
});

// Catches: "$0.00 a day" for something that costs, and a price rounded so that the sale seems further away than it is.
it('says what it costs and where the exchange would sell, never kinder than it is', () => {
  expect(rateSays(none)).toBe('5% a year, about $0.02 a day for each $100. It is counted every hour, and the rate can change.');
  expect(rateSays({ ...owing, owed: '2000' })).toMatch(/^5% a year, about \$0\.28 a day for what you owe\./);
  expect(rateSays({ ...none, yearly: '0.0001' })).toBe(
    '0.01% a year, less than $0.01 a day for each $100. It is counted every hour, and the rate can change.',
  );
  expect(sellsSays(owing)).toBe(
    'If BTC falls below $18,000, 70% from here, the exchange sells some of the BTC behind your loan, or all of it if it must, to pay it back, for up to 17% less than its price.',
  );
  expect(sellsSays({ ...owing, sells: { fall: '0.699', price: '18000.2' } })).toContain('$18,001, 69%');
  expect(sellsSays({ ...owing, sells: { fall: '0', price: '60000' } })).toBe(
    'The exchange is selling coins behind your loan now, to pay it back.',
  );
  expect(sellsSays({ ...owing, sells: { fall: null, price: null } })).toContain('don’t know the price');
  // Catches: "0% from here" right above the sale.
  expect(sellsSays({ ...owing, sells: { fall: '0.0019', price: '18000' } })).toMatch(
    /^If BTC falls below \$18,000, less than 1% from here, /,
  );
  const both = { ...owing, coins: [behind, { ...hype, behind: '3' }] };
  expect(sellsSays({ ...both, sells: { fall: '0.0019', price: null } })).toMatch(/^If they fall even 1% together, /);
  // Two coins behind it: the most that either can lose, rounded up.
  expect(sellsSays({ ...owing, coins: [behind, { ...hype, behind: '3' }], sells: { fall: '0.5', price: null } })).toBe(
    'If they fall 50% together, the exchange sells some of the coins behind your loan, or all of them if it must, to pay it back, for up to 17% less than their price.',
  );
  expect(sellsSays(none)).toBeNull();
  expect([none, owing, { ...owing, cost: '1.231' }].map(costSays)).toEqual(['$0.00', 'less than $0.01', '$1.24']);
});

it('lets somebody pay back only what is free, and more than is owed counts as all of it', () => {
  expect(backStops(owing, '50')).toBeNull();
  expect(backStops({ ...owing, mayLeave: '200' }, '5000')).toBeNull();
  expect(backStops({ ...owing, mayLeave: '120.559' }, '200')).toBe(
    'Only $120.55 is free in your trading account. Move dollars there first, or pay back less.',
  );
  expect(backStops(owing, '0')).toBe('Say how much.');
});
