import { expect, it } from 'vitest';
import { billSaid } from './bill-said.ts';

/** A Wednesday. */
const NOW = new Date(2027, 0, 20, 15, 30).getTime();

// Catches: a rent noted with another sum, or for another day, than the one that was typed.
it.each([
  ['note a bill', {}],
  ['add a bill', {}],
  ['Add reminder', {}],
  ['add my rent', { name: 'Rent' }],
  ['note the phone bill 80.50', { name: 'Phone bill', amount: '80.5' }],
  ['add a bill for electricity $120 due tomorrow', { name: 'Electricity', amount: '120', days: '1' }],
  ['remind me to pay rent 9500 on friday', { name: 'Rent', amount: '9500', days: '2' }],
  ['please remind me to pay the rent $9,500 today.', { name: 'Rent', amount: '9500', days: '0' }],
  ['remind me to pay rent 9.5k in 2 weeks', { name: 'Rent', amount: '9500', days: '14' }],
  ['remind me to pay rent 2000 usdc on the 1st', { name: 'Rent', amount: '2000', days: '12' }],
  ['remind me to pay rent on wednesday', { name: 'Rent', days: '7' }],
  ['remind me about rent', { name: 'Rent' }],
  ['remind me my rent is due on friday', { name: 'Rent', days: '2' }],
])('“%s” brings what was said', (text, said) => {
  expect(billSaid(text, NOW)).toEqual(said);
});
// Catches: a guess where the words leave it open.
it('leaves a sum or a day empty that could be two', () => {
  expect(billSaid('remind me to pay rent 9500 next friday', NOW)).toEqual({ name: 'Rent', amount: '9500', days: '' });
  expect(billSaid('remind me to pay rent 9500 in 90 days', NOW)).toEqual({ name: 'Rent', amount: '9500', days: '' });
  expect(billSaid('remind me to pay rent €9500 on friday', NOW)).toEqual({ name: 'Rent', days: '2' });
  expect(billSaid('remind me to pay rent 9500 eur', NOW)).toEqual({ name: 'Rent' });
  expect(billSaid('remind me to pay flat 12 9500', NOW)).not.toHaveProperty('amount');
  expect(billSaid('remind me to pay rent 1.000 on friday', NOW)?.unsure).toBe('Type 1 or 1000.');
});
// Catches: a payment, a trade or a question taken for a bill.
it.each([
  'pay rent',
  'pay my rent',
  'split the dinner bill with alice',
  'remind me to buy btc',
  'remind me to pay myself',
  'add 100 to btc',
  'add bollinger',
  'are my bills covered',
  'what did I pay in fees on friday',
  'set up my morning',
  'note the current price',
])('“%s” is none', (text) => {
  expect(billSaid(text, NOW)).toBeNull();
});
