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
  for (const text of [`split 120 with ${'a'.repeat(4000)}!`, `pay ${'ana, '.repeat(800)}`, `split ${'the bill '.repeat(400)}?`]) {
    readPay(text);
    aboutPaying(text);
  }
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
  // The bill in more than one word (#20518), or as another word, and no sum.
  'split the dinner bill with ana',
  'share the dinner bill with ana',
  'Split the Friday night dinner bill with @ana and ben',
  'split our electricity and water bill between ana, ben and me',
  'divide the hotel with ana',
  'split a pizza with ana reyes',
  'split it with ana',
  'split with ana',
  'go halves with ana on the taxi',
  'let’s split the dinner bill with ana',
  'can we split the dinner bill with ana',
  'share my btc trade with ana',
  // Half typed.
  'split the dinner bill',
  'split the dinner bill wit',
  'split the dinner bill with',
  'split the dinner bill with a',
  // Paying and asking without a sum, or with it somewhere else.
  'pay ana back',
  'pay back ana',
  'pay ana for the dinner bill',
  'pay my landlord',
  'pay the rent to ana',
  'send money to ana',
  'send ana some money',
  'send the taxi money to ana',
  'transfer 20 to ana',
  'ask ana for the taxi money',
  'ask ana to pay me back',
  'request money from ana',
  'request the dinner money from ana and ben',
  'remind ana',
  'i owe ana 20',
  'ana owes me 20',
  'did ana pay me',
  'what did i pay ana last month',
  'lend ana 20',
  'borrowed 20 from ana',
  '@ana 20',
  // Names that are words, or coins.
  'pay will 20',
  'pay ada',
  'pay sol 20',
  'split the taxi and dinner with will',
  'ask bill for the dinner money',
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
  'split my btc position',
  'split btc into 3 orders',
  'split 0.5 btc between 2900 and 3000',
  'share the btc chart',
  'share price of apple',
  'apple share price',
  'sell half my apple shares with a stop at 200',
  'how much funding did i pay on eth',
  'what do i pay in fees',
  'who pays the funding',
  'fees i paid last week',
  'when does funding get paid',
  'send 100 to spot',
  'send my usdc to my wallet',
  'ask why my stop fired',
  'long btc @ 60000',
  'long eth @market',
  'give me 3 trade ideas',
  'transfer funds from trading to my wallet',
  'borrow a public account',
  'ask a person',
  'ask to unfreeze',
  'close everything',
  'go short eth',
  'going long with 5x',
  'compare gold with btc',
  'markets with the highest funding',
  '',
])('%s is not', (text) => expect(aboutPaying(text)).toBe(false));
