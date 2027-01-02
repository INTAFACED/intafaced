import { expect, it } from 'vitest';
import type { BorrowNow } from '../../../plug/rooms/borrow.ts';
import { backStops, costSays, once, rateSays, sellsSays, stops, takes, takesSays, theirs, wouldSell } from './words.ts';

const btc = { coin: 'BTC', free: '0.1', behind: '0', price: '60000', room: '1200', soldBelow: '0.165', sellsAt: '0.75' },
  hype = { coin: 'HYPE', free: '0', behind: '0', price: '40', room: '0', soldBelow: '0.1155', sellsAt: '0.825' };
const none: BorrowNow = {
  asset: 'USDC',
  owed: '0',
  cost: '0',
  since: 0,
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
  expect(takesSays(owing, behind, '40')).toBe('No extra collateral needed.');
  expect(takesSays(none, btc, '200')).toBe('0.01700001 BTC as collateral. Locked until repayment or liquidation.');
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
    'Liquidation if BTC falls below $15,687, 73% from here. The exchange can sell some or all of your BTC collateral, up to 17% below market price.',
  );
  // $200 are owed on 0.02 BTC. $40 more need nothing more behind them, so it comes closer: 240 / (0.02 × 0.75).
  expect(wouldSell(owing, behind, '40')).toMatch(/^After this loan: liquidation if BTC falls below \$16,000, 73% from here\. /);
  expect(wouldSell(owing, behind, '20')).toContain('$14,667, 75%');
  // A second coin beside it: 300 owed on 1,200 of BTC and 300 of HYPE, so 300 / (1,200 × 0.75 + 300 × 0.825), rounded down.
  const two = { ...hype, free: '100', room: '800' };
  expect(wouldSell({ ...owing, coins: [behind, two] }, two, '100')).toBe(
    'After this loan: liquidation if your collateral falls 73% together. The exchange can sell some or all of it, up to 17% below market price.',
  );
  expect(wouldSell({ ...owing, coins: [{ ...behind, price: null }, two] }, two, '100')).toBeNull();
});

it('says before the press why a sum doesn’t go, and the next thing to do', () => {
  expect(stops(none, btc, '20')).toBeNull();
  expect(stops(none, btc, '1200')).toBeNull();
  expect(stops(none, btc, '1200.01')).toBe('Maximum $1,200.00 against your BTC.');
  expect(stops(none, btc, '19.99')).toBe('Minimum $20.');
  expect(stops(none, { ...btc, room: '19.99' }, '15')).toBe('Not enough free BTC for the minimum loan of $20.');
  expect(stops(none, { ...btc, price: null }, '50')).toBe('BTC price unknown right now. Try again in a moment.');
  expect(stops({ ...none, yearly: null }, btc, '50')).toBe('Interest rate unknown. New loans are paused.');
  expect(theirs(none).map(({ coin }) => coin)).toEqual(['BTC']);
});

// Catches: "$0.00 a day" for something that costs, and a price rounded so that the sale seems further away than it is.
it('says what it costs and where the exchange would sell, never kinder than it is', () => {
  expect(rateSays(none)).toBe('5% a year, about $0.02 a day per $100. Variable rate, charged hourly.');
  expect(rateSays({ ...owing, owed: '2000' })).toMatch(/^5% a year, about \$0\.28 a day on your loan\./);
  expect(rateSays({ ...none, yearly: '0.0001' })).toBe('0.01% a year, less than $0.01 a day per $100. Variable rate, charged hourly.');
  expect(sellsSays(owing)).toBe(
    'Liquidation if BTC falls below $18,000, 70% from here. The exchange can sell some or all of your BTC collateral, up to 17% below market price.',
  );
  expect(sellsSays({ ...owing, sells: { fall: '0.699', price: '18000.2' } })).toContain('$18,001, 69%');
  expect(sellsSays({ ...owing, sells: { fall: '0', price: '60000' } })).toBe(
    'Liquidation threshold reached. The exchange can sell your collateral to repay the loan.',
  );
  expect(sellsSays({ ...owing, sells: { fall: null, price: null } })).toContain('Liquidation price unknown');
  // Catches: "0% from here" right above the sale.
  expect(sellsSays({ ...owing, sells: { fall: '0.0019', price: '18000' } })).toMatch(
    /^Liquidation if BTC falls below \$18,000, less than 1% from here\. /,
  );
  const both = { ...owing, coins: [behind, { ...hype, behind: '3' }] };
  expect(sellsSays({ ...both, sells: { fall: '0.0019', price: null } })).toMatch(
    /^Liquidation if your collateral falls less than 1% together\. /,
  );
  // Two coins behind it: the most that either can lose, rounded up.
  expect(sellsSays({ ...owing, coins: [behind, { ...hype, behind: '3' }], sells: { fall: '0.5', price: null } })).toBe(
    'Liquidation if your collateral falls 50% together. The exchange can sell some or all of it, up to 17% below market price.',
  );
  expect(sellsSays(none)).toBeNull();
  expect([none, owing, { ...owing, cost: '1.231' }].map(costSays)).toEqual(['$0.00', 'less than $0.01', '$1.24']);
});

it('lets somebody pay back only what is free, and more than is owed counts as all of it', () => {
  expect(backStops(owing, '50')).toBeNull();
  expect(backStops({ ...owing, mayLeave: '200' }, '5000')).toBeNull();
  expect(backStops({ ...owing, mayLeave: '120.559' }, '200')).toBe(
    'Only $120.55 available in Trading. Transfer dollars there first, or repay less.',
  );
  expect(backStops(owing, '0')).toBe('Enter an amount.');
});
