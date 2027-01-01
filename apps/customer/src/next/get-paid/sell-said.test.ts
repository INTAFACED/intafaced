import { expect, test } from 'vitest';
import { sellSaid } from './sell-said.ts';

const read = (line: string) => {
  const { title, amount, every } = sellSaid(line);
  return [title, amount, every];
};
// Catches: a link that asks for another sum, or again and again, than the person who made it typed.
test.each([
  ['Trading group 50 a month', ['Trading group', '50', 'month']],
  ['trading group for $49.99 per month', ['trading group', '49.99', 'month']],
  ['$1,250 a week mentoring', ['mentoring', '1250', 'week']],
  ['Signals, 20/week', ['Signals', '20', 'week']],
  ['Signals: 20 dollars weekly', ['Signals', '20', 'week']],
  ['One hour with me 120', ['One hour with me', '120', null]],
  ['3 calls $90', ['3 calls', '90', null]],
  ['Course 2027 for 300 usd', ['Course 2027', '300', null]],
  ['Trading group 50 a month, 7 days free', ['Trading group, 7 days free', '50', 'month']],
  ['$100 for 3 months of signals', ['3 months of signals', '100', null]],
  ['1:1 coaching 200', ['1:1 coaching', '200', null]],
  ['E-book – 19.90 usd', ['E-book', '19.9', null]],
  ['120', ['', '120', null]],
  ['A month of calls 80', ['A month of calls', '80', null]],
  ['Trading group', ['Trading group', null, null]],
  ['Trading group 0 a month', ['Trading group', null, 'month']],
  ['', ['', null, null]],
])('"%s"', (line, is) => {
  expect(read(line)).toEqual(is);
});
test('another money is never read as dollars, and nothing is cut off a price', () => {
  for (const line of ['Group €50 a month', 'Group 50 euros a month', 'Group 0.01 btc', 'Group rp 50000']) {
    expect(sellSaid(line)).toMatchObject({ amount: null, no: expect.stringContaining('dollars') });
  }
  expect(sellSaid('Group 1.1234567')).toMatchObject({ amount: null, no: expect.stringContaining('6 decimals') });
  expect(sellSaid('Group 50% off').amount).toBeNull();
  expect(sellSaid('Group 5k').amount).toBeNull();
});
// Catches: the last number on the line taken for the price, so that everybody is asked for $7 instead of $50.
test('which of several numbers is the price is asked, and never guessed', () => {
  for (const line of ['3 calls 90', 'Course 100, seats 20', 'Group 50 for 3', '$20 a week or $50 a month', '7 days free, then 50'])
    expect(sellSaid(line)).toMatchObject({ amount: null, no: expect.stringMatching(/^Which/) });
});

const offers = (line: string) => sellSaid(line).readings.map(({ amount, every, title }) => [amount, every, title]);
test('it offers what the line can mean', () => {
  expect(offers('2 a week coaching 50')).toEqual([
    ['50', null, '2 a week coaching'],
    ['50', 'week', '2 a week coaching'],
    ['2', 'week', 'coaching 50'],
  ]);
  expect(offers('Course 1.500')).toEqual([
    ['1500', null, 'Course'],
    ['1.5', null, 'Course'],
  ]);
  expect(offers('Monthly newsletter 15')).toEqual([
    ['15', null, 'Monthly newsletter'],
    ['15', 'month', 'Monthly newsletter'],
  ]);
  expect(offers('VIP Group 2026')).toEqual([['2026', null, 'VIP Group']]);
  expect(offers('Tier 2 Access')).toEqual([]);
});
test('a short way to write how often is how often', () => {
  expect(read('Trading group $50/mo')).toEqual(['Trading group', '50', 'month']);
  expect(read('Alerts $15/wk')).toEqual(['Alerts', '15', 'week']);
});
test('a minus is refused, and other dollars aren’t ours', () => {
  for (const line of ['Trading group -50', 'Trading group −$50', 'Trading group $-50'])
    expect(sellSaid(line)).toMatchObject({ amount: null, readings: [], no: expect.stringContaining('negative') });
  for (const line of ['Coaching 100 AUD', 'Coaching C$100', 'Coaching 100 CHF', 'Coaching 100 USDT', 'Coaching 95 dollars canadian'])
    expect(sellSaid(line)).toMatchObject({ amount: null, readings: [], no: expect.stringContaining('US dollars') });
});
