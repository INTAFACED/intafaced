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
  ['Trading group 50 a month', 'Trading group', 0],
  ['Freedom fund letters 50 a month', 'Freedom fund letters', 0],
  ['Ad-free charts 50 a month', 'Ad-free charts', 0],
])('%s', (line, title, days) => expect(read(line)).toEqual([title, '50', days, null]));

it('what can’t be kept isn’t offered: too long, unclear, or on something that is paid once', () => {
  expect(read('Calls 50 a month, 120 days free')[3]).toBe('At most 90 days can be free.');
  expect(read('Calls 50 a month, free trial')[3]).toContain('How long is it free?');
  expect(read('Course 100, 7 days free')[3]).toBe('Free days need a price by the month or by the week.');
  expect(freeSaid('Calls 50 a month, 0 days free', sellSaid).no).not.toBeNull();
  // What only sounds like it stays a name.
  expect(read('10 days free diving camp $500').slice(2)).toEqual([0, sellSaid('10 days free diving camp $500').no]);
});
