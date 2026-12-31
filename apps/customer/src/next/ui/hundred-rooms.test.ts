// @vitest-environment happy-dom
/** The same hundred requests on Home and on the phone: what each of the two would show first. */
import { expect, it } from 'vitest';
import { notYet } from '../base/command/not-yet.ts';
import { onDesk } from '../base/command/desk-things.ts';
import type { Row } from '../base/command/index.ts';
import type { Plug } from '../plug.ts';
import { plug } from './desk/hundred-person.testkit.ts';
import { HUNDRED } from './desk/hundred.testkit.ts';
import { asked, endsHere, titleOf, understood } from './glass/asked.tsx';
import { formsOf } from './glass/stage-ask.ts';
import { createRoomCommand } from './room-command.ts';

await import('./glass/stage-told.ts');
function first(phone: boolean, text: string, who: Plug = plug): string {
  const { c } = createRoomCommand({ plug: who, here: () => null, go: () => {}, visit: () => {}, onColours: () => {}, phone });
  c.open();
  c.type(text);
  const seen = (): readonly Row[] => c.read().rows.filter((r) => !endsHere(r)),
    told = asked(who, text, understood(c.read().rows), c.read().rows[0]);
  if (told) return `told: ${titleOf(told)}`;
  const form = understood(c.read().rows) ? undefined : formsOf(who, text)[0];
  if (form) return `form: ${form.title}`;
  if (!seen().length) c.near(text);
  const row = seen()[0],
    group = c.read().groups.find((g) => row && g.rows.includes(row));
  const said = row ? `${group?.title}: ${row.title} · ${row.off ?? row.note}` : 'NOTHING';
  c.close();
  return said;
}
/** What needs a list of markets that this made-up person hasn't got. */
const UNREAD = ['what moved most today', 'biggest losers today', 'buy eth', 'short sol 1000 10x', 'limit buy btc 500 at 90'];
// Catches: a request that Home or the phone answers with nothing, or with something that only shares a word ("highest funding", and it offers to add money).
it.each([
  ['Home', false],
  ['the phone', true],
] as const)('has something for each of them on %s, and names every miss', (_, phone) => {
  const missed: string[] = [];
  for (const [typed] of Object.values(HUNDRED).flat()) {
    if (UNREAD.includes(typed)) continue;
    const said = first(phone, typed),
      want = !onDesk(typed)
        ? /^(?!NOTHING|I don’t know that yet|(?:told|form): I (?:can’t|don’t))/
        : phone
          ? /^That is on the desk, on a computer\. Here: (?:Markets|Trade on the phone)/
          : /^Your desk: Go on with “.+” on the desk · It opens there/;
    if (!want.test(said)) missed.push(`“${typed}” → ${said}`);
  }
  expect(missed).toEqual([]);
});
// Catches: a trade in ordinary words answered with "I don't know that", or with an order on what is already open (seen on a tester, 31 Dec 2026).
it.each([
  ['put 200 bucks on eth going up and get me out if it drops 3 percent', /^Trade: Long ETH, 200 USDC · at market · stop 97/],
  ['I think sol is going to dump, short it with 200 bucks stop 5%', /^Trade: Short SOL, 200 USDC · at market · stop 105/],
  ['bitcoin goes up, put 100 on it with 5x', /Is \$100 your own money in it, or the whole trade\?/],
  ['can I afford another 1000 on btc', /^Trade: .*Where would you get out\? Then it says what you could lose/],
  ['take some profit on eth', /How much of it\?/],
])('“%s” is the trade it says, or one question about it', (typed, is) => {
  for (const phone of [false, true]) expect(first(phone, typed)).toMatch(is);
});
// Catches: a hundred coins bought by whoever put a hundred dollars into one (review of #21183).
it('never makes coins of a sum that is put into a coin', () => {
  for (const typed of ['put 5 in sol', 'put 100 in sol', 'invest 500 into eth', 'put 5 on sol going up'])
    expect(plug.say(typed, null)).toMatchObject({
      draft: null,
      problems: [{ words: expect.stringMatching(/^(?:Dollars or coins\?|Where is the stop\?)/) }],
    });
  // More coins than the account can carry stay coins: never a trade of $2,000 that seems to answer it.
  for (const line of [...plug.say('can I afford 2000 btc?', null).next, 'buy 2000 btc and get me out if it drops 3%'])
    expect(plug.say(line, null)).not.toMatchObject({ draft: { size: { in: 'quote' } } });
  expect(plug.say('put 100000 in sol no stop', null).draft).toMatchObject({ size: { in: 'quote', amount: '100000' } });
});
// Catches: "I don't understand that" to whoever asks for their win rate before the first trade is closed (seen on a tester, 31 Dec 2026).
it('says that no trade is closed yet', () => {
  const none = { read: () => ({ is: 'known', value: [], at: 0 }) as const, watch: () => () => {} },
    fresh = { ...plug, trades: none, money: { ...plug.money!, trades: none } };
  for (const phone of [false, true])
    for (const typed of ['win rate', 'average win', 'profit factor'])
      expect(first(phone, typed, fresh)).toMatch(/^Answer: No closed trade/);
});
// Catches: "not here yet" said to somebody who asked for their own figure or for something that is here, because one word is the same.
it.each(['tell me what I paid in funding this week', 'chart options', 'trailing 30 days pnl', 'my earnings this week'])(
  '“%s” is never answered with what isn’t built',
  (typed) => expect(notYet(typed)).toBeNull(),
);
// Catches: an alert at a price of $30, offered to whoever asked for one at an RSI of 30 (seen on a tester, 31 Dec 2026).
it('makes no price out of an indicator', () => {
  for (const typed of ['alert me when eth rsi below 30', 'tell me when btc funding is above 0.01']) {
    expect(formsOf(plug, typed)).toEqual([]);
    expect(first(false, typed)).toMatch(/^Alerts follow prices here, not indicators yet: /);
  }
});
