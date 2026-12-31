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
  ['3 calls 90', ['3 calls', '90', null]],
  ['Course 2027 for 300', ['Course 2027', '300', null]],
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
  expect(sellSaid('Group 1.1234567')).toMatchObject({ amount: null, no: expect.stringContaining('six') });
  expect(sellSaid('Group 50% off').amount).toBeNull();
  expect(sellSaid('Group 5k').amount).toBeNull();
});
