// @vitest-environment happy-dom
/** The same hundred requests on Home and on the phone: what each of the two would show first. */
import { expect, it, vi } from 'vitest';
import { bringManual } from '../base/manual.ts';
import { closedPart, selectionAt } from '../base/closed-summary.ts';
import { selectionOf } from '../base/period.ts';
import { notYet } from '../base/command/not-yet.ts';
import { onDesk } from '../base/command/desk-things.ts';
import { Command, type Row } from '../base/command/index.ts';
import type { Known, Live, Plug, Preview, Trade } from '../plug.ts';
import type { Held } from '../plug/more.ts';
import type { Noted, Notes, TradeNote } from '../plug/notes.ts';
import { deps, partial, plug } from './desk/hundred-person.testkit.ts';
import { HUNDRED } from './desk/hundred.testkit.ts';
import { ROOMS } from '../live/rooms/index.ts';
import { createSay } from '../live/say/index.ts';
import { asked, endsHere, titleOf, understood } from './glass/asked.tsx';
import { formsOf } from './glass/stage-ask.ts';
import { chartSaid } from './phone/study-said.ts';
import { createRoomCommand } from './room-command.ts';

await import('./glass/stage-told.ts');
const live = <T>(value: T): Live<T> => {
    const now = { is: 'known', value, at: 0 } as const;
    return { read: () => now, watch: () => () => {} };
  },
  known = <T>(one: Known<T>): T => (one as { value: T }).value;
function first(phone: boolean, text: string, who: Plug = plug): string {
  const { c } = createRoomCommand({
    plug: who,
    here: () => null,
    go: () => {},
    visit: () => {},
    onColours: () => {},
    phone,
    chart: (t) => chartSaid(who, null, t),
  });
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
const UNREAD = [
  'what moved most today',
  'why is eth down',
  'biggest losers today',
  'buy eth',
  'short sol 1000 10x',
  'limit buy btc 500 at 90',
];
// Catches: a request that Home or the phone answers with nothing, or with something that only shares a word ("highest funding", and it offers to add money).
it.each([
  ['Home', false],
  ['the phone', true],
] as const)('has something for each of them on %s, and names every miss', (_, phone) => {
  const missed: string[] = [];
  for (const [typed] of Object.values(HUNDRED).flat()) {
    if (UNREAD.includes(typed)) continue;
    const said = first(phone, typed),
      want =
        !onDesk(typed) || (phone && chartSaid(plug, null, typed))
          ? /^(?!NOTHING|I don’t know that yet|(?:told|form): I (?:can’t|don’t))/
          : phone
            ? /^That is on the desk, on a computer\. Here: (?:Markets|Trade on the phone|BTC ·|ETH ·)/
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
// Catches: a request that ends in "I don't understand that question", in a payment, or in a button that stops trading for the day.
it.each([
  ['what happened overnight', /^told: You are up .* since you left/],
  ['should i buy btc', /^told: Nobody /],
  ['should i close my eth', /^told: Nobody /],
  ['is now a good time to buy eth', /^told: Nobody /],
  ['show me eth on the 1h', /^(?:Your desk: Go on with “eth 1h”|On your phone: Ethereum, candles of 1h)/],
  ['move 500 to savings', /: Money/],
  ['unprotected trades', /^told: Every open trade has a stop/],
  ['support level btc', /^No levels are drawn for you yet/],
])('“%s” gets what was asked', (typed, is) => {
  for (const phone of [false, true]) expect(first(phone, typed)).toMatch(is);
});
// Catches: "I can't answer that yet" to whoever asks whether they can afford a trade: the questions about the account answered first (#22184).
it.each([
  ['can i afford this?', /^Trade: .*Which trade\? Type it with its stop, and it says what you could lose/],
  ['can i afford this trade', /^Trade: .*Which trade\?/],
  ['can i afford long btc 5000 stop 2%', /^Trade: Long BTC, 5,000 USDC · at market · stop 98/],
  ['can i afford a 5000 btc long', /^Trade: .*Dollars or coins\? \$5000, or 5000 BTC/],
  ['can i afford a $5000 btc long', /^Trade: .*Where is the stop\?/],
  ['can i afford 500 of sol stop 3%', /^Trade: Long SOL, 500 USDC · at market · stop 97/],
  ['can i afford eth', /^Trade: .*How much\?/],
])('“%s” leads to that trade', (typed, is) => {
  for (const phone of [false, true]) expect(first(phone, typed)).toMatch(is);
  const desk = new Command(plug, { here: () => 'BTC-PERP' as never, open: () => undefined });
  desk.open();
  desk.type(typed);
  const [row] = desk.read().rows;
  expect(`Trade: ${row!.title} · ${row!.off ?? row!.note}`).toMatch(is);
  desk.close();
});
// Catches: “Who may act for you” taken for a question, so that Enter opened Activity (#22980).
it('the whole name of a row is that row and no question', () => {
  const who = { ...plug, person: { ...plug.person!, traders: live([]) } } as Plug;
  for (const phone of [false, true]) {
    for (const typed of ['who may act for you', 'Who may act for you?'])
      expect(first(phone, typed, who)).toMatch(/^Do: Who may act for you ·/);
    // Neither has a window for what this rule still asks, so the answer stays.
    expect(first(phone, 'limit how many trades I open in a day', who)).toMatch(/^told: /);
  }
});
// Catches: a hundred coins bought by whoever put a hundred dollars into one (review of #21183).
it('never makes coins of a sum that is put into a coin', () => {
  for (const typed of ['put 5 in sol', 'put 100 in sol', 'invest 500 into eth', 'put 5 on sol going up'])
    expect(plug.say(typed, null)).toMatchObject({
      draft: null,
      problems: [{ words: expect.stringMatching(/^(?:Dollars or coins\?|Where is the stop\?)/) }],
    });
  // More coins than the account can carry stay coins: never a trade of $2,000 that seems to answer it.
  for (const line of [
    ...plug.say('can I afford 2000 btc?', null).next,
    ...plug.say('can I afford another 2000 btc long', null).next,
    'buy 2000 btc and get me out if it drops 3%',
  ])
    expect(plug.say(line, null)).not.toMatchObject({ draft: { size: { in: 'quote' } } });
  for (const typed of ['can I afford a 2000 btc long', 'can I afford the 2000 btc long stop 2%', 'is there room for a 2000 btc long']) {
    const said = plug.say(typed, null);
    expect([said.draft, said.problems[0]!.words]).toEqual([null, 'Dollars or coins? $2000, or 2000 BTC.']);
    expect(plug.say(said.next[1]!, null)).not.toMatchObject({ draft: { size: { in: 'quote' } } });
  }
  expect(plug.say('can I afford 2000 btc long stop 2%', null)).not.toMatchObject({ draft: { size: { in: 'quote' } } });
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
// Catches: "I don't understand that" to whoever types "note" or asks which of their setups earns money (seen on a tester, 31 Dec 2026).
it('finds their notes, and tells which setup earned most and least', () => {
  const live = <T>(value: T) => ({ read: () => ({ is: 'known', value, at: 0 }) as const, watch: () => () => {} }),
    trades = live([
      partial<Trade>({ id: 'a', market: 'BTC-PERP', openedAt: 1, closedAt: 5, result: '14.763' }),
      partial<Trade>({ id: 'b', market: 'ETH-PERP', openedAt: 2, closedAt: 6, result: '9.371' }),
      partial<Trade>({ id: 'c', market: 'ETH-PERP', openedAt: 3, closedAt: 7, result: '-4.5' }),
      partial<Trade>({ id: 'd', market: 'ETH-PERP', openedAt: 4, closedAt: 8, result: '-99' }),
    ]),
    note = (trade: string, market: string, setup: string | null) =>
      [trade, { trade, market, setup, words: 'why', at: '2026-12-31T00:00:00Z' }] as const,
    told = (...of: ReturnType<typeof note>[]): Plug => ({
      ...plug,
      trades,
      money: { ...plug.money!, trades },
      notes: partial<Notes>({ read: live(partial<Noted>({ of: new Map(of), planned: new Map(), setups: ['Breakout', 'Fade'] })) }),
    }),
    both = told(
      note('BTC-PERP:1', 'BTC-PERP', 'Breakout'),
      note('ETH-PERP:2', 'ETH-PERP', 'breakout'),
      note('ETH-PERP:3', 'ETH-PERP', 'Fade'),
    );
  for (const phone of [false, true]) {
    for (const typed of ['note', 'my notes', 'setups', 'best setup', 'which setup earns money', 'which of my setups makes the most'])
      expect(first(phone, typed, both), typed).toMatch(
        /^Answer: Breakout: \+\$?24\.13 USDC · Your best setup of 2 · so far · 2 of 2 won · too few/,
      );
    for (const typed of ['worst setup', 'which setup loses money'])
      expect(first(phone, typed, both), typed).toMatch(/^Answer: Fade: −\$?4\.50 USDC · Your worst setup of 2 · so far · 0 of 1 won/);
    expect(first(phone, 'note', told(note('BTC-PERP:1', 'BTC-PERP', null)))).toMatch(/^Answer: 1 note, no result for a setup so far/);
    expect(first(phone, 'note', told())).toMatch(/^Answer: No note yet/);
  }
});
// Catches: on the beta five sentences met another answer on Home and the phone than on the desk (walked at c2e1bb3ad3, 31 Dec 2026).
it('answers with the thing that was named, and never with a figure beside it', () => {
  const [eth] = known(plug.positions.read()),
    [waits] = known(plug.orders.read()),
    held = (...bases: readonly string[]): Plug => {
      const positions = live(bases.map((base) => ({ ...eth!, market: `${base}-PERP` })));
      return { ...plug, positions, say: createSay({ ...deps, positions }) };
    },
    late: Plug = {
      ...plug,
      orders: live([waits!]),
      preview: () => partial<Preview>({ problems: [{ field: 'price', words: 'At 60,000 it would trade at once.', weight: 'stops' }] }),
    };
  for (const phone of [false, true]) {
    for (const typed of ['is the market up today', 'are the markets down today', 'how is the market'])
      expect(first(phone, typed), typed).toMatch(/^told: 2 of 3 coins rose/);
    expect(first(phone, 'am i up today'), 'their own money').not.toMatch(/coins rose/);
    for (const typed of ['what did I really make', 'what did i really lose'])
      expect(first(phone, typed), typed).toContain(': My real trades');
    expect(first(phone, 'take 60% at 60000 and 60% at 65000 on btc', held('BTC'))).toMatch(
      /· Together that is more than the whole trade\.$/,
    );
    expect(first(phone, 'double my position', held('BTC'))).toMatch(/^Trade: long btc 10 btc · Where is the stop\?/);
    expect(first(phone, 'double my position', held('BTC', 'ETH', 'SOL', 'LINK', 'HYPE'))).toMatch(/^Do: Double a trade · Which trade\?/);
    expect(first(phone, 'move my buy order to 60000', late)).toMatch(/· At 60,000 it would trade at once\.$/);
    expect(first(phone, 'add a note')).toMatch(/^Answer: A note stands beside its trade · Open the trade/);
  }
});
// Catches: "I can't answer that yet" to the first question about a setup, because nobody had asked for the notes before (seen on the beta, 31 Dec 2026).
it('asks for the notes itself, and answers when they are there', async () => {
  let now: Known<Noted> = { is: 'loading' };
  const heard = new Set<() => void>(),
    trades = live([partial<Trade>({ id: 'a', market: 'BTC-PERP', openedAt: 1, closedAt: 5, result: '90' })]),
    who: Plug = {
      ...plug,
      trades,
      money: { ...plug.money!, trades },
      notes: partial<Notes>({ read: { read: () => now, watch: (tell) => (heard.add(tell), () => void heard.delete(tell)) } }),
    };
  for (const phone of [false, true]) {
    now = { is: 'loading' };
    const { c } = createRoomCommand({ plug: who, here: () => null, go: () => {}, visit: () => {}, onColours: () => {}, phone });
    c.open();
    expect(heard.size).toBeGreaterThan(0);
    c.type('how does my breakout setup do');
    expect(c.read().rows[0]).toMatchObject({ id: 'answer', title: 'Loading', note: 'Your setups' });
    now = {
      is: 'known',
      value: partial<Noted>({
        of: new Map([['BTC-PERP:1', partial<TradeNote>({ trade: 'BTC-PERP:1', setup: 'Breakout', words: '' })]]),
        planned: new Map(),
        setups: ['Breakout'],
      }),
      at: 0,
    };
    heard.forEach((tell) => tell());
    // one beat, as a browser has between a change and its next picture
    await Promise.resolve();
    expect(c.read().rows[0]!.title).toMatch(/^\+\$?90\.00 USDC$/);
    c.close();
    expect(first(phone, 'how does my fade setup do', who)).toMatch(/^Answer: No setup called “fade” · Yours: Breakout/);
  }
});
// Catches: the figure of all time and every coin told to whoever asked which setup made money today, or on one coin.
it('counts only the time, the coin and the side a question about setups names, and says them', () => {
  const live = <T>(value: T) => ({ read: () => ({ is: 'known', value, at: 0 }) as const, watch: () => () => {} }),
    now = Date.now(),
    trades = live([
      partial<Trade>({ id: 'a', market: 'BTC-PERP', side: 'long', openedAt: 1, closedAt: 5, result: '90' }),
      partial<Trade>({ id: 'b', market: 'ETH-PERP', side: 'short', openedAt: 2, closedAt: now, result: '7' }),
    ]),
    note = (trade: string, setup: string) => [trade, partial<TradeNote>({ trade, setup, words: '' })] as const,
    who = {
      ...plug,
      trades,
      money: { ...plug.money!, trades },
      notes: partial<Notes>({
        read: live(
          partial<Noted>({
            of: new Map([note('BTC-PERP:1', 'Breakout'), note('ETH-PERP:2', 'Fade')]),
            planned: new Map(),
            setups: ['Breakout', 'Fade'],
          }),
        ),
      }),
    };
  for (const [typed, want] of [
    ['which setup made money', /^Answer: Breakout: \+\$?90\.00 USDC · Your best setup of 2 · so far · 1 of 1/],
    ['which setup made money today', /^Answer: Fade: \+\$?7\.00 USDC · Your only setup · today · 1 of 1/i],
    ['which setup makes the most on eth', /^Answer: Fade: \+\$?7\.00 USDC · Your only setup · so far in ETH/],
    ['best setup for longs', /^Answer: Breakout: \+\$?90\.00 USDC · Your only setup · so far longs only/],
    ['best setup on btc today', /^Answer: 2 notes, no result for a setup today in BTC/i],
  ] as const)
    expect(first(false, typed, who), typed).toMatch(want);
  // A word it doesn't know gets no figure at all.
  for (const typed of ['which setup makes money on mondays', 'which setup loses money at night'])
    expect(first(false, typed, who), typed).not.toMatch(/Breakout|Fade/);
});
// Catches: "Not known right now" for as long as the box stood open, because nobody had asked for the notes (seen on a tester, 31 Dec 2026).
it('reads the notes for whoever asks about a setup, and answers when they are there', async () => {
  let tell = () => {},
    now: ReturnType<Notes['read']['read']> = { is: 'loading' };
  const read: Notes['read'] = { read: () => now, watch: (on) => ((tell = on), () => {}) },
    who = { ...plug, notes: partial<Notes>({ read }) },
    { c } = createRoomCommand({ plug: who, here: () => null, go: () => {}, visit: () => {}, onColours: () => {}, phone: false });
  c.open();
  c.type('which setup earns money');
  expect(c.read().rows[0]?.title).toBe('Loading');
  now = { is: 'known', value: partial<Noted>({ of: new Map(), planned: new Map(), setups: [] }), at: 0 };
  tell();
  // one beat, as a browser has between a change and its next picture
  await Promise.resolve();
  expect(c.read().rows[0]?.title).toBe('No note yet');
  c.close();
});
// Catches: "not here yet" said to somebody who asked for their own figure or for something that is here, because one word is the same.
it.each(['tell me what I paid in funding this week', 'chart options', 'trailing 30 days pnl', 'my earnings this week'])(
  '“%s” is never answered with what isn’t built',
  (typed) => expect(notYet(typed)).toBeNull(),
);
/** The same person with these trades open, on the account that got its money from us. */
const with_ = (...markets: readonly string[]): Plug => {
  const [eth] = known(plug.positions.read()),
    positions = live(markets.map((market) => ({ ...eth!, market })));
  return {
    ...plug,
    mode: 'practice',
    lines: partial<NonNullable<Plug['lines']>>({ on: true, now: live(null) }),
    positions,
    say: createSay({ ...deps, positions }),
  };
};
// Catches: the first questions of somebody new answered with "I don't understand that" (played on the beta, 31 Dec 2026).
it('says whether the money is real, and shows how a trade is closed', () => {
  for (const phone of [false, true]) {
    for (const typed of [
      'is this real money',
      'Is this real?',
      'am i trading with real money',
      'can i lose my own money',
      'whose money is this',
    ])
      expect(first(phone, typed, with_()), typed).toMatch(/^Answer: It isn’t real money · The money here came from us, .* It can’t leave/);
    expect(first(phone, 'are the prices real', with_())).toMatch(/^Answer: The prices are real\. The money isn’t\./);
    expect(first(phone, 'is this real money', plug)).not.toMatch(/came from us/);
    for (const typed of ['how do i close my trade', 'How do I close a trade?', 'how to close my position', 'how do i get out']) {
      expect(first(phone, typed, with_('ETH-PERP')), typed).toMatch(/^Trade: Close ETH · at market/);
      expect(first(phone, typed, with_('ETH-PERP', 'SOL-PERP')), typed).toMatch(/^Trade: close my (?:trade|position) · Which market\?/);
      expect(first(phone, typed, with_()), typed).toMatch(/· You have no open trade\.$/);
    }
    // How to sell a coin may as well ask where, or whether.
    expect(first(phone, 'how do i sell eth?', with_('ETH-PERP'))).not.toMatch(/^Trade/);
    for (const typed of ['close my account', 'how do i close my account'])
      expect(first(phone, typed, with_('ETH-PERP')), typed).toMatch(/^Do: Close my account/);
  }
});
// Catches: a trade for the next half hour sent at once, or called something this app can't do.
it('makes a trade that goes out over time', () => {
  const who: Plug = { ...with_(), spreads: partial<NonNullable<Plug['spreads']>>({}) };
  for (const phone of [false, true]) {
    for (const typed of [
      'buy $5000 of btc over 30 minutes no stop',
      'long btc $5000 no stop twap 30m',
      'twap long btc $5000 no stop over half an hour',
    ])
      expect(first(phone, typed, who), typed).toMatch(/^Trade: Long BTC, 5,000 USDC over 30 minutes · in pieces · no stop/);
    // A trade without a stop is never made up: where it ends is asked.
    for (const typed of ['buy $5000 of btc over 30 minutes', 'long btc $5000 twap 30m'])
      expect(first(phone, typed, who), typed).toMatch(/^Trade: .*Where is the stop\? Or say “no stop”/);
    expect(first(phone, 'long btc over 30 minutes', who)).toMatch(/^Trade: .*How much/);
    expect(first(phone, 'split my order', who)).toMatch(/^Trade: /);
    expect(first(phone, 'twap 10000 btc', who)).toMatch(/Long or short\?/);
    expect(first(phone, 'iceberg', who)).toMatch(/^No hidden order here\. One can go out over time/);
    expect(first(phone, 'long btc $5000 stop 2% over 30 minutes', who)).toMatch(
      /^Trade: Long BTC, 5,000 USDC over 30 minutes · in pieces · stop /,
    );
    expect(first(phone, 'long btc $5000 target 5% over 30 minutes', who)).toMatch(/carries a stop, and no other price yet/);
    expect(first(phone, 'long btc $5000 over 30 minutes', with_())).not.toMatch(/^Trade: Long/);
  }
});
// Catches: candles or an indicator that the phone has, answered with "that is on the desk"; and one it hasn't, promised (a trader's walk, 1 Jan 2027).
it('opens the chart on the phone where one was asked for', () => {
  expect(first(true, 'show me btc on the 15 minute chart')).toMatch(/: (?:Bitcoin|BTC), candles of 15m · Opens its chart$/);
  expect(first(true, 'btc 4h')).toMatch(/: (?:Bitcoin|BTC), candles of 4h/);
  expect(first(true, 'add ema 200')).toMatch(/: Add EMA 200 · On Ethereum, candles of 15m$/);
  for (const typed of ['btc 3m', 'log scale', 'draw a trendline'])
    expect(first(true, typed), typed).toMatch(/^That is on the desk, on a computer/);
});
// Catches: an order offered without the end that was said for it.
it('never offers a trade without the exit that was said', () => {
  for (const phone of [false, true])
    for (const typed of [
      'buy 200 of bitcoin and sell if it falls 3%',
      'buy 5 of sol and sell if it falls 3%',
      'buy $200 of bitcoin and sell at 110',
      'buy 200 of bitcoin and sell when it gets scary',
    ]) {
      const said = first(phone, typed, with_());
      expect(said, typed).toMatch(/^Trade: (?:Long .* stop|.*(?:Dollars or coins\?|profit, or your stop\?|When should it end\?))/);
      expect(said, typed).not.toMatch(/without/);
    }
});
// Catches: "I don't know that" to whoever uses the name another app has for something that is here.
it('knows what the rooms are called elsewhere', () => {
  const rooms = ['card', 'get-paid', 'savings', 'ai', 'pay', 'till'].map((name) => ({
      name,
      title: `Room ${name}`,
      called: [name],
      also: '',
      tells: name,
    })),
    who: Plug = { ...plug, more: partial<NonNullable<Plug['more']>>({ rooms: live(rooms) as never, holds: live([]) }) },
    missed: string[] = [];
  for (const [typed, want] of [
    ['debit card', 'Room card'],
    ['lost my debit card', 'Room card'],
    ['I lost my card', 'Room card'],
    ['freeze my card', 'Room card'],
    ['invoice', 'Room get-paid'],
    ['subscription', 'Room get-paid'],
    ['split a bill', 'Room pay'],
    ['iban', 'Room pay'],
    ['standing order', 'Room pay'],
    // Where no win waits to be paid out, and so there is no amount to offer.
    ['pay myself', 'Money'],
    ['pay myself 200', 'Money'],
    ['pay me', 'Money'],
    ['weekly payout', 'Money'],
    ['staking', 'Room savings'],
    ['interest on dollars', 'Room savings'],
    ['developers', 'Room ai'],
    ['merchant', 'Room till'],
    ['capital gains', 'Tax reports'],
    ['forgot password', 'Create new recovery codes'],
    ['sessions', 'Your account'],
    ['kyc', 'Your account'],
  ] as const)
    for (const phone of [false, true]) {
      const said = first(phone, typed, who);
      if (!said.includes(`: ${want}`)) missed.push(`“${typed}” → ${said}`);
    }
  expect(missed).toEqual([]);
});
// Catches: "share a card" answered with Cardano, and no way to the card (#22939).
it.each([false, true])('leads to sharing a card, above any market (phone: %s)', (phone) => {
  const visit = vi.fn(),
    who: Plug = { ...plug, more: partial<NonNullable<Plug['more']>>({ rooms: live(ROOMS), holds: live([]) }) },
    { c } = createRoomCommand({ plug: who, here: () => null, go: () => {}, visit, onColours: () => {}, phone });
  for (const typed of ['share a card', 'shared card', 'family card']) {
    c.open();
    c.type(typed);
    const [first] = c.read().rows;
    expect(first?.id, typed).toBe('place:my-card-share');
    c.run(first!);
    expect(visit.mock.calls.at(-1)?.[0], typed).toEqual({ room: 'more', part: 'card/share' });
  }
  c.close();
});
// Catches: "pay me" opening a shop's till for somebody who has no shop, only because "payment" begins with it (#23593).
it.each([
  ['Home', false],
  ['the phone', true],
] as const)('leads “pay me” to their own money, and to a till only where they have a shop, on %s', (_, phone) => {
  const ids = (typed: string, held: readonly Held[]): string[] => {
    const who: Plug = { ...plug, more: partial<NonNullable<Plug['more']>>({ rooms: live(ROOMS), holds: live(held) }) },
      { c } = createRoomCommand({ plug: who, here: () => null, go: () => {}, visit: () => {}, onColours: () => {}, phone });
    c.open();
    c.type(typed);
    const all = c.read().rows.map((r) => r.id);
    c.close();
    return all;
  };
  const till: Held = {
      id: 'own-till',
      title: 'Your shop’s till',
      called: ['my till'],
      tells: 'Take a payment at your shop.',
      part: 'till',
    },
    nobody = ['place:money', 'place:my-pay-ask', 'place:my-get-paid'];
  for (const typed of ['pay me', 'Pay me', 'please pay me']) {
    expect(ids(typed, []), typed).toEqual(nobody);
    expect(ids(typed, [till]), typed).toEqual(['place:my-own-till', ...nobody]);
  }
  // The till keeps its own words for everybody.
  expect(ids('take a payment', [])[0]).toBe('place:my-till');
  expect(ids('payment', [])).toContain('place:my-till');
});
// Catches: "Your AI" twice in the list, and the second one opened the account (seen on the beta, 31 Dec 2026).
it.each([
  ['Home', false],
  ['the phone', true],
] as const)('has one row for each room on %s, and it opens that room', (_, phone) => {
  const visit = vi.fn(),
    who: Plug = {
      ...plug,
      person: partial<NonNullable<Plug['person']>>({ ...plug.person, traders: live([]) }),
      more: partial<NonNullable<Plug['more']>>({ rooms: live(ROOMS), holds: live([]) }),
    },
    { c } = createRoomCommand({ plug: who, here: () => null, go: () => {}, visit, onColours: () => {}, phone }),
    found = (text: string): readonly Row[] => (c.type(text), c.read().rows);
  c.open();
  // Every row that leads to a place, over all that is typed here: one name never stands on two of them.
  const ids = new Map<string, Set<string>>();
  for (const text of [...ROOMS.flatMap(({ title, called }) => [title, ...called]), 'mcp', 'program', 'pair', 'keys', 'account', 'money'])
    for (const { id, title } of found(text)) if (/^(?:place|do):/.test(id)) ids.set(title, (ids.get(title) ?? new Set()).add(id));
  expect([...ids].filter(([, of]) => of.size > 1).map(([title, of]) => [title, ...of])).toEqual([]);
  for (const text of ['your ai', 'my ai', 'assistant', 'pair', 'mcp']) expect(found(text)[0]?.id, text).toBe('place:my-ai');
  // The keys keep the name of their own page.
  expect(found('keys').map(({ title }) => title)).toContain('Who may act for you');
  for (const { name, title } of ROOMS) {
    const rows = found(title).filter((row) => row.title === title);
    expect(rows.map(({ id }) => id)).toEqual([`place:my-${name}`]);
    visit.mockClear();
    c.run(rows[0]!);
    expect(visit.mock.calls, title).toEqual([[{ room: 'more', part: name }, expect.anything(), false]]);
    c.open();
  }
  c.close();
});
// Catches: an alert at a price of $30, offered to whoever asked for one at an RSI of 30 (seen on a tester, 31 Dec 2026).
it('makes no price out of an indicator', () => {
  for (const typed of ['alert me when eth rsi below 30', 'tell me when btc funding is above 0.01']) {
    expect(formsOf(plug, typed)).toEqual([]);
    expect(first(false, typed)).toMatch(/^Do: Tell me when (?:ETH: RSI 14 next goes below 30|· Percent an hour\?)/);
  }
});

// Catches a trade counted twice, ranking by absolute move, or a filtered answer opening unrelated activity.
it('shows the same closed trades net of costs on Home and phone, with the matching time and no order', () => {
  const day = 86_400_000,
    now = Date.now();
  const one = (i: number, market: string, side: 'long' | 'short', result: string, days = 1) =>
    partial<Trade>({
      id: `t${i}`,
      market,
      side,
      result,
      closedAt: now - days * day,
      costs: { fees: '-0.125', funding: '0.01' },
    });
  const trades = live([
    ...Array.from({ length: 18 }, (_, i) => one(i, 'BTC-PERP', 'long', '0.005')),
    one(18, 'SOL-PERP', 'short', '5'),
    one(19, 'ETH-PERP', 'short', '-20.50'),
    one(20, 'BTC-PERP', 'long', '200', 31),
  ]);
  const mine = { ...plug, money: { ...plug.money!, trades } };
  for (const phone of [true, false]) {
    const ask = (s: string) => first(phone, s, mine);
    expect(ask('what do I earn by?')).toContain(
      'Net PnL −15.41 USDC · last 30 days · 20 closed trades · Best SOL +5.00 USDC (1) · Worst ETH −20.50 USDC (1)',
    );
    expect(ask('my worst coin')).toMatch(/^Answer: Worst ETH −20.50 USDC/);
    expect(ask('which coin makes me money')).toMatch(/^Answer: Best SOL \+5.00 USDC/);
    expect(ask('am I better long or short')).toMatch(/^Answer: Long \+0.09 USDC \(18\) · Short −15.50 USDC \(2\)/);
    expect(ask('what costs me the most')).toMatch(/^Answer: Fees −2.50 USDC · Funding \+0.20 USDC/);
    expect(ask('pnl by coin last 90 days')).toMatch(/^Answer: Best BTC \+200.09 USDC/);
    expect(ask('win rate last 30 days')).toMatch(/^Answer: 95% · Win rate last 30 days · 19 of 20 won/);
    expect(ask('pnl by coin today')).toMatch(/^Answer: No closed trades/);
    expect(ask('pnl by coin last quarter')).not.toContain('Net PnL');
    const visit = vi.fn(),
      { c } = createRoomCommand({ plug: mine, here: () => null, go: () => {}, visit, onColours: () => {}, phone });
    c.open();
    c.type('win rate this month');
    const row = c.read().rows[0]!;
    expect(row.acts?.[0]?.title).toBe('View closed trades');
    c.run(row);
    expect(visit).toHaveBeenCalledWith({ room: 'activity', part: 'closed:This month::' }, expect.any(Function), false);
    c.close();
  }
});

// Catches: "Best xyz:TSLA" in an answer, the exchange's own prefix (seen on the beta, 1 Jan 2027), and two markets of one name that nobody can tell apart.
it('names a stock market as the rest of the screen does', () => {
  const one = (market: string, result: string) =>
      partial<Trade>({ market, side: 'long', result, closedAt: Date.now() - 1000, costs: { fees: '-0.1', funding: '0' } }),
    those = (market: string, result: string) => Array.from({ length: 10 }, () => one(market, result)),
    said = (phone: boolean, text: string, trades: readonly Trade[]) =>
      first(phone, text, { ...plug, money: { ...plug.money!, trades: live(trades) } });
  for (const phone of [false, true]) {
    const plain = [...those('xyz:TSLA-PERP', '1'), ...those('BTC-PERP', '-1')];
    expect(said(phone, 'which coin makes me money', plain)).toMatch(/^Answer: Best TSLA \+10\.00 USDC \(10\) · Worst BTC −10\.00 USDC/);
    expect(said(phone, 'what costs me the most', plain)).toContain('Best TSLA +10.00 USDC (10)');
    const twice = [...those('xyz:TSLA-PERP', '1'), ...those('flx:TSLA-PERP', '-1')];
    expect(said(phone, 'which coin makes me money', twice)).toMatch(/^Answer: Best TSLA on xyz \+10\.00 .* · Worst TSLA on flx −10\.00/);
  }
});

// Catches a calendar month silently widened to 30 days, or another account's last trade shown as a fresh answer.
it('keeps calendar boundaries and never ranks old, incomplete or public history', () => {
  const selection = { span: 'Last month', market: 'xyz:GOLD-PERP', side: 'short' } as const;
  const restored = selectionOf(closedPart(selection));
  expect(restored).toEqual(selection);
  expect(selectionAt(restored!, new Date(2027, 0, 20).getTime())).toEqual({
    from: new Date(2026, 11, 1).getTime(),
    to: new Date(2027, 0, 1).getTime(),
    market: selection.market,
    side: selection.side,
  });
  expect(selectionOf('closed:All:wrong:BTC-PERP')).toBeNull();
  const value = Array.from({ length: 24 }, (_, i) =>
    partial<Trade>({ market: i % 2 ? 'BTC-PERP' : 'ETH-PERP', side: 'long', closedAt: Date.now(), result: i % 2 ? '12.34' : '-5' }),
  );
  const mine = { ...plug, money: { ...plug.money!, trades: live(value), untold: live([{ market: 'ETH-PERP', at: Date.now() }]) } };
  const old: Live<readonly Trade[]> = { read: () => ({ is: 'old', value, at: 1 }), watch: () => () => {} };
  for (const phone of [false, true]) {
    const ask = (p: Plug) => first(phone, 'my worst coin', p);
    const incomplete = ask(mine);
    expect(incomplete).toContain('1 trade excluded');
    expect(incomplete).not.toContain('Worst');
    expect(ask({ ...mine, money: { ...mine.money, trades: old } })).toMatch(/^Answer: Closed trades out of date/);
    expect(ask({ ...mine, mode: 'watching' })).not.toMatch(/Net PnL|148\.08/);
  }
});

// Catches: the very words of a first order's form answered with "I don't understand that question", above or instead of the page that explains them.
it.each([false, true])('leads from the words of a first order to its page (phone: %s)', async (phone) => {
  await bringManual();
  const page = first(phone, 'first order');
  expect(page).toContain(': Your first trade · ');
  for (const words of ['How much to buy', 'how much to short?', 'Which amount do you mean?', '1.000 or 1,000'])
    expect(first(phone, words), words).toBe(page);
  expect(first(phone, 'how much to buy of this')).not.toBe(page);
});
