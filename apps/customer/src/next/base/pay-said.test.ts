import { expect, test } from 'vitest';
import { aboutPaying, readPay } from './pay-said.ts';

const of = (text: string) => {
  const x = readPay(text);
  return x && [x.way, x.amount, x.names.join('+'), x.note, x.every, x.link, x.me];
};
test.each([
  ['split 120 with ana, ben and leo', ['split', '120', 'ana+ben+leo', null, null, false, true]],
  ['Split $1,200.50 with @ana & ben for the villa', ['split', '1200.5', 'ana+ben', 'the villa', null, false, true]],
  ['split 120 for dinner with ana, ben, and leo', ['split', '120', 'ana+ben+leo', 'dinner', null, false, true]],
  ['split dinner 120 with ana and ben', ['split', '120', 'ana+ben', 'dinner', null, false, true]],
  ['split 90 between ana and ben', ['split', '90', 'ana+ben', null, null, false, false]],
  ['split 90 between me, ana and ben', ['split', '90', 'ana+ben', null, null, false, true]],
  ['split the bill', ['split', null, '', null, null, false, true]],
  ['ask ana for 24 for the taxi', ['ask', '24', 'ana', 'the taxi', null, false, false]],
  ['request 24 from ana', ['ask', '24', 'ana', null, null, false, false]],
  ['pay ana 30 for dinner', ['pay', '30', 'ana', 'dinner', null, false, false]],
  ['send 30 dollars to ana reyes', ['pay', '30', 'ana reyes', null, null, false, false]],
  ['pay leo 50 every month', ['pay', '50', 'leo', null, 'month', false, false]],
  ['send leo 12.50 weekly', ['pay', '12.5', 'leo', null, 'week', false, false]],
  ['send a link for 20', ['pay', '20', '', null, null, true, false]],
  ['send 20 by link for coffee', ['pay', '20', '', 'coffee', null, true, false]],
])('%s', (text, said) => expect(of(text)).toEqual(said));

// Catches: another currency, a coin, thousands or an address read as dollars to a person.
test.each([
  'pay ana 30 euros',
  'pay ana 30€',
  'split 120 eur with ana',
  'pay ana 3k',
  'send 0.1 eth to ana',
  'send 30 to 0x7a3f9c21d4e88b06a5c2f1e09b37d6485ac1e2f4',
  'pay ana 1.234',
  'pay ana 0',
  'ask why my stop fired',
  'share my btc trade',
  'split 120 with ana every week',
])('%s is left alone', (text) => {
  const said = readPay(text);
  expect(said?.amount ?? null).toBeNull();
});
// Catches: a long line that isn't a payment holding up every key press in Search.
test('a long line is read at once', () => {
  const from = performance.now();
  for (const text of [`split 120 with ${'a'.repeat(4000)}!`, `pay ${'ana, '.repeat(800)}`, `split ${'the bill '.repeat(400)}?`])
    readPay(text);
  expect(performance.now() - from).toBeLessThan(200);
});

// Catches: whom somebody pays and how much, kept as a search because the line was half typed or its sum can't be read.
test.each([
  'pay @alice 50',
  'Request @bob 20',
  'please pay ana 30 for the doctor',
  'split 120 with ana, ben and leo',
  'pay @alice',
  'split 120 with',
  'request 20 from',
  'pay ana 30 euros',
  'pay ana 3k',
  'pay ana €30',
  'pay leo 50 eur every month',
  'charge ben 15',
  'give ana 20',
])('%s is about paying somebody', (text) => expect(aboutPaying(text)).toBe(true));
test.each([
  'long btc 500 stop 1%',
  'split 0.5 btc into three orders',
  'give me the price of btc',
  'give me 3 ideas',
  'share my btc trade',
  'make a rule',
  'ethereum',
  'buy 100 eth from 2900 to 2800',
  '',
])('%s is not', (text) => expect(aboutPaying(text)).toBe(false));
