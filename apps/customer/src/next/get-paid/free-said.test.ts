import { expect, it } from 'vitest';
import { freeSaid } from './free-said.ts';
import { sellSaid } from './sell-said.ts';

const read = (line: string) => {
  const { title, amount, freeDays, no } = freeSaid(line, sellSaid);
  return [title, amount, freeDays, no];
};
// Catches: "7 days free" as a mere part of the name, while everybody who joins is charged at once.
it.each([
  ['Trading group 50 a month, 7 days free', 'Trading group', 7],
  ['Trading group, first 7 days free, 50 a month', 'Trading group', 7],
  ['Trading group, 7 days free, then 50 a month', 'Trading group', 7],
  ['Trading group 50 a month with a 14-day free trial', 'Trading group', 14],
  ['Trading group 50 a month (3 day trial)', 'Trading group', 3],
  ['Trading group 50 a month, free for 10 days', 'Trading group', 10],
  ['Trading group 50 a month + 1 day free', 'Trading group', 1],
  ['7 days free, Trading group 50 a month', 'Trading group', 7],
  ['Calls 50 a month, first week free', 'Calls', 7],
  ['Calls 50 a month, two weeks free', 'Calls', 14],
  ['Calls 50 a month, first month free', 'Calls', 30],
  ['Trading group 50 a month 7d free', 'Trading group', 7],
  ['Trading group 50 a month, 1wk free', 'Trading group', 7],
  ['Trading group 50 a month, 2 wks free', 'Trading group', 14],
  ['Trading group 50 a month, 1 mo free', 'Trading group', 30],
  ['Trading group 50 a month, seven day trial', 'Trading group', 7],
  ['Trading group 50 a month, twenty-one day trial', 'Trading group', 21],
  ['Trading group 50 a month, trial for 7 days', 'Trading group', 7],
  ['Trading group 50 a month, trial: 7 days', 'Trading group', 7],
  ['Trading group 50 a month, free 7 day trial', 'Trading group', 7],
  ['Trading group 50 a month, a fortnight free', 'Trading group', 14],
  ['Trading group 7 days free - 50 a month', 'Trading group', 7],
  ['Trading group 50 a month', 'Trading group', 0],
  ['Trial lawyers 50 a month', 'Trial lawyers', 0],
  ['Freedom fund letters 50 a month', 'Freedom fund letters', 0],
  ['Ad-free charts 50 a month', 'Ad-free charts', 0],
])('%s', (line, title, days) => expect(read(line)).toEqual([title, '50', days, null]));

it('what can’t be kept isn’t offered: too long, unclear, or on something that is paid once', () => {
  expect(read('Calls 50 a month, 120 days free')[3]).toBe('A free trial can last up to 90 days.');
  expect(read('Calls 50 a month, free trial')[3]).toContain('How long is the free trial?');
  expect(read('Course 100, 7 days free')[3]).toBe('A free trial needs a monthly or weekly price.');
  expect(freeSaid('Calls 50 a month, 0 days free', sellSaid).no).not.toBeNull();
  // Two of them, a range, or something behind it: nobody knows what is promised.
  for (const more of [
    '7 days free, 14 days free',
    '7 days free 14 days free',
    '7-14 days free',
    '7 days trial, 3 days free',
    'one free month',
    'trial',
  ])
    expect([more, read(`Calls 50 a month, ${more}`).slice(2)]).toEqual([more, [0, expect.stringContaining('How long is the free trial?')]]);
  // What only sounds like it stays a name.
  expect(read('10 days free diving camp $500').slice(2)).toEqual([0, sellSaid('10 days free diving camp $500').no]);
});
