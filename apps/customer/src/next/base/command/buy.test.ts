/** "Buy", and "close" without an account, with the engine's own reader behind the line, as the Mac's Home and the phone show it. TEST figures. */
import { describe, expect, it, vi } from 'vitest';
import type { Account, Holding, Live, Market, Plug, Position, Preview, Quote } from '../../plug.ts';
import { createSay, type SayDeps } from '../../live/say/index.ts';
import { seenNow } from '../../live/say/seen-now.ts';
import { readWait } from '../../live/waits/read.ts';
import type { CopyNow, CopyPart } from '../../plug/copy.ts';
import { say as deskOf } from '../../ui/desk/boxes/say.ts';
import { Command } from './command.ts';

type Daily = NonNullable<Plug['daily']>;

const partial = <T>(one: Partial<T>): T => one as T;
const live = <T>(value: T): Live<T> => ({ read: () => ({ is: 'known', value, at: 0 }), watch: () => () => undefined });
/** Looks again after a millisecond: what is waited for is there at once, and vitest's own pause of 50 was all these tests did. */
const soon = <T>(look: () => T | Promise<T>): Promise<T> => vi.waitFor(look, { interval: 1 });
const market = (id: string, base: string, name: string, kind: 'perp' | 'spot'): Market =>
  partial<Market>({
    id,
    base,
    name,
    kind,
    quote: 'USDC',
    group: id.includes(':') ? 'stock' : 'crypto',
    open: true,
    closed: null,
    maxLeverage: kind === 'perp' ? 20 : null,
    sizeStep: '0.00001',
    priceStep: () => '0.01',
    minValue: '10',
  });
const markets = live([
  market('BTC-PERP', 'BTC', 'Bitcoin', 'perp'),
  market('BTC-USDC', 'BTC', 'Bitcoin', 'spot'),
  market('xyz:NVDA-PERP', 'NVDA', 'NVIDIA', 'perp'),
  market('SOL-PERP', 'SOL', 'Solana', 'perp'),
]);
const at = (price: string) => partial<Quote>({ mark: price, bid: price, ask: price });
const quotes = live({ 'BTC-PERP': at('50000'), 'BTC-USDC': at('50000'), 'xyz:NVDA-PERP': at('50000'), 'SOL-PERP': at('60') });
const plug = partial<Plug>({
  mode: 'test',
  markets,
  quotes,
  positions: live([]),
  orders: live([]),
  dangers: live([]),
  watchlist: { ...live([]), set: () => undefined },
  account: live(partial<Account>({})),
  who: live({ as: 'person', name: null, blocked: null }),
  quote: () => live(partial<Quote>({})),
  book: () => live({ bids: [], asks: [] }),
  preview: () => partial<Preview>({ price: '50000', problems: [] }),
  say: createSay({
    markets,
    quotes,
    account: live({ equity: '10000', free: '10000' }),
    positions: live([]),
    orders: live([]),
    holdings: live([]),
    watchlist: live([]),
    setting: () => ({ leverageBps: 50_000, marginMode: 'cross' }),
    lastRisk: () => null,
  } as SayDeps),
});
const typed = (text: string, owns: boolean) => {
  const box = new Command(plug, { here: () => null, open: () => undefined, ...(owns ? { owns: true as const } : {}) });
  box.open();
  box.type(text);
  const { rows, ghost } = box.read(),
    row = rows.find((r) => r.id === 'line');
  return { draft: row?.thing.is === 'line' ? row.thing.said.draft : null, title: row?.title, off: row?.off, ghost };
};

// Catches: a single dot before three digits yielding a valid but unintended dollar size. The fee reader and the draft each accept exact decimals.
it('keeps the original command and asks for an unambiguous dollar amount before review', () => {
  for (const owns of [false, true]) {
    const box = new Command(plug, { here: () => null, open: () => undefined, ...(owns ? { owns: true as const } : {}) });
    box.open();
    for (const text of ['buy 1.000 $ of btc', 'long btc $1.000 stop 2%', 'send 1.000 USD to Ana', 'move 1.000 USDC to my wallet']) {
      box.type(text);
      expect(box.read(), text).toMatchObject({ text, rows: [{ off: 'Type 1 or 1000.' }] });
      box.run(box.read().rows[0]);
      expect(box.read()).toMatchObject({ text, step: 'list' });
    }
  }
  // A saved line can add the currency sign after the command box has read the words.
  expect(plug.say('long btc $1.234 stop 2%', null)).toMatchObject({
    draft: null,
    problems: [{ weight: 'stops', words: 'Type 1.2340 or 1234.' }],
  });
  for (const [size, amount] of [
    ['$1.2340', '1.234'],
    ['$0.125', '0.125'],
    ['1.000,50 $', '1000.5'],
    ['$1,250.50', '1250.5'],
    ['$1.234.567', '1234567'],
    ['$1.001k', '1001'],
  ]) {
    expect(typed(`buy ${size} btc`, true).draft, size).toMatchObject({ size: { in: 'quote', amount } });
  }
  expect(typed('buy exactly 1.234 btc', true).draft).toMatchObject({ size: { in: 'base', amount: '1.234' } });
});

// Catches: "long btc risk 1.000 stop 2%" prepared as a risk of $1, because no word beside the number says dollars (#20693).
it('asks the same of a number that only its place in the sentence makes dollars, in every language it reads', () => {
  const said = (text: string, owns: boolean) => {
    const box = new Command(plug, { here: () => null, open: () => undefined, ...(owns ? { owns: true as const } : {}) });
    box.open();
    box.type(text);
    return box.read().rows;
  };
  for (const owns of [false, true]) {
    for (const text of [
      'long btc risk 1.000 stop 2%',
      'long btc risk 1.000',
      'long btc 1.000 risk stop 2%',
      'long btc stop 2% risking 1.000',
      'long btc risiko 1.000 stop 2%',
      'long btc riskiere 1.000 stopp 2%',
      'i want to go long btc and risk 1.000 with a 2% stop',
    ])
      expect(
        said(text, owns).map((r) => r.off),
        `${text} ${owns}`,
      ).toEqual(['Type 1 or 1000.']);
    expect(said('long btc risk 1.234 stop 2%', owns)).toMatchObject([{ title: 'Check the number', off: 'Type 1.2340 or 1234.' }]);
    // What can be a number of coins as well is asked with all that it can be. Each answer is read as exactly that.
    for (const [text, coins] of [
      ['long btc 1.000 stop 2%', '1 btc'],
      ['long btc with 1.000 stop 2%', '1 btc'],
      ['long btc für 1.000 stop 2%', '1 btc'],
    ] as const) {
      const rows = said(text, owns);
      expect(rows[0]?.off, text).toBe('Dollars or coins? $1, $1000, or 1 BTC ($50,000).');
      const next = rows.flatMap((r) => (r.thing.is === 'more' ? [r.thing.line] : []));
      expect(
        next.slice(0, 3).map((line) => typed(line, owns).draft),
        text,
      ).toMatchObject([
        { size: { in: 'quote', amount: '1' } },
        { size: { in: 'quote', amount: '1000' } },
        { size: { in: 'base', amount: '1' } },
      ]);
      expect(next[2]).toContain(coins);
    }
    // Prices, coins and percentages are what they say.
    for (const [text, draft] of [
      ['long btc risk 1000 stop 2%', { size: { in: 'risk', amount: '1000' } }],
      ['long btc risk 1.0000 stop 2%', { size: { in: 'risk', amount: '1' } }],
      ['long btc risk 1,000 stop 2%', { size: { in: 'risk', amount: '1000' } }],
      ['long btc risk 1.001k stop 2%', { size: { in: 'risk', amount: '1001' } }],
      ['long btc risk 1.000% stop 2%', { size: { in: 'risk', amount: '100' } }],
      ['long btc risk 100 at 49.000k stop 48.000k target 61.000k', { price: '49000', stop: '48000', target: '61000' }],
      ['long btc 1.234 btc stop 2%', { size: { in: 'base', amount: '1.234' } }],
      ['long btc $1.2340 stop 2%', { size: { in: 'quote', amount: '1.234' } }],
    ] as const)
      expect(typed(text, owns).draft, `${text} ${owns}`).toMatchObject(draft);
  }
  for (const text of ['buy 1.000 of btc', 'buy btc with 1.000', 'buy btc for 1.000', 'kauf btc für 1.000', 'kaufe für 1.000 bitcoin'])
    expect(said(text, true)[0]?.off, text).toMatch(/^Type 1 or 1000\.$|^Dollars or coins\? \$1, \$1000, or 1 BTC/);
});

// Catches: "1.500 sol" of somebody who means fifteen hundred, prepared as one and a half; "stop 45.000" that is refused, or that goes on as 45; and a ladder
// from 48 to 49 dollars for Bitcoin, which would sell at once and a thousand times too much.
it('asks which number of coins is meant where both are possible, and reads a price as the one that lies near the market', () => {
  for (const owns of [false, true]) {
    const box = new Command(plug, { here: () => null, open: () => undefined, ...(owns ? { owns: true as const } : {}) });
    box.open();
    box.type('long 1.500 sol stop 2%');
    expect(box.read().rows).toMatchObject([{ title: 'Check the number', off: 'Type 1.5 or 1500.' }]);
    expect(typed('long exactly 1.500 sol stop 2%', owns).draft).toMatchObject({ size: { in: 'base', amount: '1.5' } });
    // A thousand times that much is more than all they have could hold, so there is one reading.
    expect(typed('long 1.002 btc stop 2%', owns).draft).toMatchObject({ size: { in: 'base', amount: '1.002' } });
    for (const [text, draft] of [
      ['long btc $100 stop 45.000', { stop: '45000' }],
      ['long btc $100 at 48.068 stop 45,000 target 58.068', { price: '48068', stop: '45000', target: '58068' }],
      ['scale into btc $1000 3 orders from 48.000 to 47.000 stop 46.000', { do: 'ladder', from: '48000', to: '47000', stop: '46000' }],
    ] as const)
      expect(typed(text, owns).draft, `${text} ${owns}`).toMatchObject(draft);
    expect(typed('scale into btc $1000 3 orders from 48 to 47 stop 46', owns)).toMatchObject({
      draft: null,
      off: /^48 is far from the price/,
    });
  }
});

// Catches: "buy $99.75 btc" with "It is yours" on the Mac beside a grey "-PERP" that Tab takes, and a question about two markets on the phone.
it('takes the coin for "buy" and the future for "long", and offers nothing else behind the words', () => {
  for (const line of ['buy $99.75 btc', 'buy btc $99.75', 'get $99.75 bitcoin']) {
    const { draft, off, ghost } = typed(line, true);
    expect([line, draft, off, ghost]).toEqual([
      line,
      {
        do: 'open',
        market: 'BTC-USDC',
        side: 'long',
        size: { in: 'quote', amount: '99.75' },
        kind: 'market',
        stop: 'none',
        target: 'none',
      },
      null,
      // A lower price to wait for, in the words that were typed: still the coin.
      ' at 49750',
    ]);
  }
  expect(typed('buy 0.01 btc', true).draft).toMatchObject({ market: 'BTC-USDC', size: { in: 'base', amount: '0.01' } });
  // Without an amount it goes on in the words that were typed, and stays the coin.
  expect(typed('buy btc', true)).toMatchObject({ draft: null, off: 'How much?', ghost: ' $1000' });
  expect(typed('long $99.75 btc no stop', true).draft).toMatchObject({ market: 'BTC-PERP', side: 'long' });
  // The desk goes on asking.
  expect(typed('buy $99.75 btc', false).off).toMatch(/BTC futures or BTC the coin\?$/);
});

// Catches: "Your positions can’t be read right now. Try again in a moment." to somebody who isn't signed in, where no moment changes that.
it('offers signing in to a visitor who types what only an account can do, and never says to try again', () => {
  const unread = { read: () => ({ is: 'unknown' as const, why: 'Signed out.' }), watch: () => () => undefined };
  const out = partial<Plug>({
    ...plug,
    who: live({ as: 'visitor', name: null, blocked: null }),
    positions: unread,
    orders: unread,
    account: unread,
    rest: partial<NonNullable<Plug['rest']>>({ find: () => [], rules: unread }),
    daily: partial<Daily>({
      alerts: partial<Daily['alerts']>({ ...unread, ways: unread, look: () => ({ way: 'up', away: '0.2', problem: null }) }),
      lists: partial<Daily['lists']>(unread),
      inbox: partial<Daily['inbox']>(unread),
      find: () => [],
    }),
    say: createSay({
      markets,
      quotes,
      account: unread,
      positions: unread,
      orders: unread,
      holdings: unread,
      watchlist: live([]),
      setting: () => ({ leverageBps: 50_000, marginMode: 'cross' }),
      lastRisk: () => null,
    } as SayDeps),
  });
  for (const line of ['close half of btc', 'close btc', 'daily limit $500', 'day limit', 'alert btc 60000']) {
    const box = new Command(out, { here: () => null, open: () => undefined, owns: true });
    box.open();
    box.type(line);
    const { rows } = box.read();
    expect([line, rows[0]?.id, rows.some((r) => /can’t be read/.test(`${r.title} ${r.note} ${r.off ?? ''}`))]).toEqual([
      line,
      'do:in',
      false,
    ]);
  }
  // Beside an account that they only look at, the same step says what it brings along.
  const note = (plug: Plug) => {
    const box = new Command(plug, { here: () => null, open: () => undefined, owns: true });
    box.open('stop on everything 5%');
    return box.read().rows.find((r) => r.id === 'do:in')?.note;
  };
  expect(note(out)).toBe('This needs your account.');
  expect(note({ ...out, mode: 'watching', borrowed: partial<NonNullable<Plug['borrowed']>>({ address: null }) })).toBe(
    'A new account starts with a copy of this one.',
  );
});

// Catches: "move all stops to breakeven" offered as sending all STOPS to somebody, and "all stops to breakeven" answered with how safe the account is (2 Jan 2027).
it('takes every stop to its entry for what it says, and for no payment and no question', () => {
  for (const line of ['all stops to breakeven', 'move all stops to breakeven', 'everything to breakeven']) {
    const box = new Command(plug, { here: () => null, open: () => undefined, owns: true });
    box.open();
    box.type(line);
    const ids = box.read().rows.map((r) => r.id);
    expect([line, ids[0], ids.filter((id) => id === 'money' || id === 'question')]).toEqual([line, 'line', []]);
  }
});

// Catches: "ETH isolated", the very words our refusal tells people to type, read as a search, so that Enter puts "eth leverage" there instead (daily run 51675835453).
it('takes a coin with isolated or cross for the change that it is, and either word alone for a search', () => {
  for (const owns of [true, false])
    for (const [line, marginMode] of [
      ['BTC isolated', 'isolated'],
      ['isolated btc', 'isolated'],
      ['bitcoin cross margin', 'cross'],
    ] as const)
      expect([line, typed(line, owns)]).toMatchObject([
        line,
        { draft: { do: 'leverage', market: 'BTC-PERP', leverage: '5', marginMode }, off: null },
      ]);
  for (const line of ['isolated', 'cross']) expect([line, typed(line, true).title]).toEqual([line, undefined]);
  const box = new Command(plug, { here: () => null, open: () => undefined, owns: true });
  box.open();
  box.type('btc isolated');
  expect(box.read().rows[0]).toMatchObject({ id: 'line' });
});

// Catches: the same sentence before anybody read how that market stands: the menu took its place, and Enter wrote "leverage" where "isolated" was typed (daily run 51685296625).
it('keeps a sentence that waits for a reading as it was typed, and takes it once the reading is there', () => {
  let read: { leverageBps: number; marginMode: 'cross' } | null = null;
  const say = createSay({
    markets,
    quotes,
    account: live({ equity: '10000', free: '10000' }),
    positions: live([]),
    orders: live([]),
    holdings: live([]),
    watchlist: live([]),
    setting: () => read,
    lastRisk: () => null,
  } as SayDeps);
  const box = new Command({ ...plug, say }, { here: () => null, open: () => undefined, owns: true });
  box.open();
  box.type('btc isolated');
  const first = box.read().rows[box.read().at];
  expect(first).toMatchObject({ id: 'line', off: 'Your leverage in BTC is still being read.' });
  box.run(first);
  expect(box.read()).toMatchObject({ text: 'btc isolated', hint: 'Your leverage in BTC is still being read.' });
  read = { leverageBps: 50_000, marginMode: 'cross' };
  box.type('btc isolated ');
  expect(box.read().rows[box.read().at]).toMatchObject({
    id: 'line',
    off: null,
    thing: { said: { draft: { do: 'leverage', market: 'BTC-PERP', leverage: '5', marginMode: 'isolated' } } },
  });
});

// Catches: one "borrow" that went through, and from then on every "b" shows eight actions and no Bitcoin.
it('puts a market that begins with the letters above what they led to before, and says which of the two it is', () => {
  let kept: unknown = null;
  const remembers = {
      ...plug,
      kept: <T>(_: string, first: T) => ({
        read: () => ({ is: 'known', value: (kept ?? first) as T, at: 0 }),
        watch: () => () => undefined,
        set: (next: T) => void (kept = next),
      }),
    } as Plug,
    run = vi.fn(),
    places = [
      { id: 'borrow', title: 'Borrow a public account', kind: 'room' as const, go: run },
      { id: 'backup', title: 'Backup codes', kind: 'room' as const, go: run },
    ],
    box = new Command(remembers, { here: () => null, open: () => undefined, places }),
    found = (text: string) => {
      box.open();
      box.type(text);
      return box.read().rows;
    };
  const first = found('borrow')[0]!;
  expect(first.title).toBe('Borrow a public account');
  box.run(first);
  expect(run).toHaveBeenCalledOnce();
  const rows = found('b');
  expect(rows.slice(0, 2).map((r) => [r.title, r.note])).toEqual([
    ['BTC', 'Bitcoin, future'],
    ['BTC coin', 'Bitcoin, the coin itself'],
  ]);
  expect(rows.map((r) => r.title)).toContain('Borrow a public account');
  // What is typed whole is still what opens.
  expect(found('borrow a public account')[0]!.title).toBe('Borrow a public account');
});

// Catches: "buy me bitcoin" standing there as $1,000 and "buy 500 of bitcoin, …" as another amount, because a suggestion was taken for the line.
it('never puts an amount into the line that nobody said', () => {
  expect(typed('buy me bitcoin', true)).toMatchObject({ draft: null, off: 'How much?' });
  expect(typed('buy one bitcoin', true).draft).toBeNull();
  for (const line of ['Buy 500, no wait, 300 of bitcoin', "buy 500 of btc, let's say 300", 'get me 300 of btc'])
    expect([line, typed(line, true).draft]).toMatchObject([line, { market: 'BTC-USDC', size: { in: 'quote', amount: '300' } }]);
  // A stop that was said is never dropped: a coin can't take one, and the line says so.
  expect(typed('buy btc $500 no wait $300 stop 2%', true)).toMatchObject({
    draft: null,
    off: 'A coin gets its stop loss once it is yours. Buy it without, or go long with it?',
  });
  // The desk asks which of the two, and keeps the amount that was meant.
  expect(typed('buy 500 of btc, no wait, 300', false)).toMatchObject({
    draft: null,
    off: expect.stringMatching(/BTC futures or BTC the coin\?$/),
  });
});

// Catches: "1.000 in btc" answered with Bitcoin itself, because its question stood there as an answer and Home dropped it (#20912).
it('asks which amount was meant before dollars are turned into a coin, and only the question stands there', () => {
  const rows = (text: string, owns: boolean) => {
    const box = new Command(plug, { here: () => null, open: () => undefined, ...(owns ? { owns: true as const } : {}) });
    box.open();
    box.type(text);
    return box.read().rows;
  };
  for (const owns of [false, true]) {
    for (const line of ['1.000 in btc', '1.000 to btc', 'how much is 1.000 in btc?', '$1.000 in btc'])
      expect([line, rows(line, owns).map((r) => [r.title, r.off])]).toEqual([line, [['Check the number', 'Type 1 or 1000.']]]);
    // One amount, or a coin's own number: nothing to ask.
    for (const line of ['1000 in btc', '1,000 in btc', '1.0000 in btc', '1.000 btc in usd'])
      expect([line, rows(line, owns)[0]?.id, rows(line, owns)[0]?.off]).toEqual([line, 'answer', null]);
  }
});

// Catches: "give me 500 dollars of btc" shown as a sum, and "actually no" leaving a coin, a form or an amount standing there.
it('offers what somebody wants to have, answers a question about it, and says when it is taken back', () => {
  const rows = (text: string) => {
    const box = new Command(plug, { here: () => null, open: () => undefined, owns: true });
    box.open();
    box.type(text);
    return box.read().rows;
  };
  for (const line of ['give me 500 dollars of btc', 'i want 500 of bitcoin'])
    expect([line, typed(line, true).draft]).toMatchObject([line, { market: 'BTC-USDC', size: { in: 'quote', amount: '500' } }]);
  for (const line of ['how much is 500 dollars of btc?', '500 dollars of btc', 'i want 0.5 btc in usd'])
    expect([line, rows(line)[0]?.id, rows(line).some((r) => r.id === 'line')]).toEqual([line, 'answer', false]);
  for (const line of ['buy 500 of btc, actually no', 'long btc 500 stop 2%, forget it', 'give me 500 of btc, never mind'])
    expect([line, rows(line).map((r) => [r.title, r.off])]).toEqual([line, [['Cancelled', 'Nothing was prepared.']]]);
});

// Catches: the desk answering "No matches" to somebody who only left out how much (26 Dec 2026).
it('asks on the desk how much, when all that was said is "some"', () => {
  const box = new Command(plug, { here: () => null, open: () => undefined });
  box.open();
  for (const line of ['buy me some btc', 'kauf mir etwas btc']) {
    box.type(line);
    const row = box.read().rows[0];
    expect([line, row?.id, row?.off]).toEqual([line, 'line', expect.stringContaining('How much exactly?')]);
  }
});

// Catches: "close btc" offering "Close half" to somebody with a BTC trade and some BTC of their own, seen on the phone (26 Dec 2026).
describe('closing means all of the trade, unless a part was said', () => {
  const holder = (side: 'long' | 'short', silent = false) => {
    const own = {
      markets,
      quotes,
      account: live(partial<Account>({ equity: '10000', free: '10000' })),
      positions: live([
        partial<Position>({
          market: 'BTC-PERP',
          side,
          size: '0.2',
          entry: '49000',
          leverage: '10',
          marginMode: 'cross',
          stop: null,
          target: null,
        }),
      ]),
      holdings: live([partial<Holding>({ asset: 'BTC', amount: '0.01', where: 'trading' })]),
      orders: live([]),
      watchlist: live([]),
    };
    const say = createSay({ ...own, setting: () => ({ leverageBps: 50_000, marginMode: 'cross' }), lastRisk: () => null } as SayDeps);
    return partial<Plug>({
      ...plug,
      ...own,
      watchlist: plug.watchlist,
      // `silent`: the line asks and offers nothing, so the trade's own menu answers.
      say: silent
        ? () => ({ draft: null, parts: [], problems: [{ field: 'market', words: 'Which one?', weight: 'stops' }], next: [] })
        : say,
    });
  };
  const first = (on: Plug, text: string, owns: boolean) => {
    const box = new Command(on, { here: () => null, open: () => undefined, ...(owns ? { owns: true as const } : {}) });
    box.open();
    box.type(text);
    const row = box.read().rows[0],
      act = row?.acts?.[0]?.do;
    return (row?.thing.is === 'line' ? row.thing.said.draft : null) ?? (act?.to === 'review' ? act.draft : null);
  };
  for (const side of ['long', 'short'] as const)
    for (const owns of [true, false])
      for (const silent of [false, true])
        it(`${side}, ${owns ? 'phone and laptop' : 'desk'}, ${silent ? 'the line is off' : 'the line is read'}`, () => {
          const on = holder(side, silent);
          for (const text of ['close btc', 'close my btc', 'exit btc', 'btc out', ...(silent ? [] : ['schließ btc'])])
            expect([text, first(on, text, owns)]).toMatchObject([text, { do: 'close', market: 'BTC-PERP', share: '1' }]);
          expect(first(on, 'close half of btc', owns)).toMatchObject({ do: 'close', market: 'BTC-PERP', share: '0.5' });
        });
});

// Catches: "show my trades" that finds nothing, asks a visitor to sign in although a public address is enough, or shows somebody else's trades as
// one's own; and "my closed trades" taken for the open ones.
it('leads "show my trades" to where a visitor pastes an address, and on the desk to a person\u2019s own open trades', () => {
  const own = vi.fn(),
    out = { ...plug, who: live({ as: 'visitor' as const, name: null, blocked: null }) },
    long = partial<Position>({ market: 'BTC-PERP', side: 'long', size: '0.01' });
  const box = (plug: Plug, text: string, more: object = { own }) => {
    const one = new Command(plug, { here: () => null, open: () => undefined, ...more });
    one.open();
    one.type(text);
    return one;
  };
  for (const text of [
    'Show my trades',
    'my trades',
    'show my own trades',
    'Show me my open positions',
    'use my own trades',
    'zeig mir meine Trades',
  ])
    for (const owns of [{ own }, { own, owns: true as const }]) {
      own.mockClear();
      const one = box(out, text, owns),
        { rows } = one.read();
      expect([text, rows.length, rows[0]?.id, rows[0]?.acts?.map((a) => a.id)]).toEqual([text, 1, 'question', ['own', 'in']]);
      one.run(rows[0]!);
      expect(own).toHaveBeenCalledTimes(1);
    }
  // Where nothing reads an address there is only the way in.
  expect(
    box(out, 'my trades', {})
      .read()
      .rows[0]?.acts?.map((a) => a.id),
  ).toEqual(['in']);
  const mine = { ...plug, positions: live([long]) };
  expect(
    box(mine, 'my trades')
      .read()
      .rows.map((r) => r.id),
  ).toEqual(['position:BTC-PERP']);
  expect(box(plug, 'my trades').read().rows[0]).toMatchObject({ id: 'question', title: 'You have no open trade.' });
  // Not read yet is never "none".
  const unread = { ...plug, positions: { read: () => ({ is: 'loading' as const }), watch: () => () => undefined } } as Plug;
  expect(JSON.stringify(box(unread, 'my trades').read().rows)).not.toContain('no open trade');
  // "Use my trades" is a command of its own there.
  const copies = { ...mine, copy: partial<CopyPart>({ now: live<CopyNow>({ at: 'none' }) }) };
  expect(box(copies, 'use my trades').read().rows[0]?.title).toBe('Use my trades');
  for (const text of ['my closed trades', 'trades', 'my last trades', 'close my trades', 'use my trades'])
    expect([
      text,
      box(mine, text)
        .read()
        .rows.map((r) => r.id),
    ]).not.toEqual([text, ['position:BTC-PERP']]);
});

// Catches: a wallet that is opened before the press, or asked for a signature; a no in the wallet that ends in nothing; and an address that comes
// after somebody signed in, which would be copied into their account.
it('asks a visitor\u2019s own wallet for the address only on the press, and reads it like a pasted one', async () => {
  const address = `0x${'aB'.repeat(20)}`,
    asked = vi.fn(async (): Promise<string | null> => address),
    read = vi.fn(async () => partial<Extract<CopyNow, { at: 'read' }>>({ at: 'read', visiting: true })),
    visit = vi.fn(),
    own = vi.fn(),
    who = { as: 'visitor' as 'visitor' | 'person', name: null, blocked: null };
  const out = partial<Plug>({
    ...plug,
    who: { read: () => ({ is: 'known', value: who, at: 0 }), watch: () => () => undefined } as Plug['who'],
    copy: partial<CopyPart>({ now: live<CopyNow>({ at: 'none' }), read }),
    ownWallets: () => [
      { name: 'Walle', address: asked },
      { name: 'Other', address: async () => null },
    ],
  });
  const box = (owns: boolean, text = 'show my trades') => {
    const one = new Command(out, {
      here: () => null,
      open: () => undefined,
      own,
      visit,
      ...(owns ? { owns: true as const } : {}),
    });
    one.open();
    one.type(text);
    return one;
  };
  const said = async (one: Command) => {
    one.run(one.read().rows[0]!);
    await soon(() => expect(one.read().working).toBe(false));
  };
  for (const [owns, room] of [
    [false, 'desk'],
    [true, 'home'],
  ] as const) {
    const one = box(owns);
    expect(one.read().rows.map((r) => [r.id, r.acts?.map((a) => a.title)])).toEqual([
      ['question', ['Ask Walle', 'Paste your address', 'Sign in']],
      ['step:wallet 0 Other', undefined],
    ]);
    expect(asked).not.toHaveBeenCalled();
    await said(one);
    expect([read.mock.calls, visit.mock.calls, one.read().open]).toEqual([[[{ address }]], [[{ room }]], false]);
    // A pasted one opens in the same place, in one line.
    const pasted = box(owns, address);
    expect(pasted.read().rows.map((r) => r.title)).toEqual(['See this account']);
    await said(pasted);
    expect([read.mock.calls.length, visit.mock.calls.at(-1)]).toEqual([2, [{ room }]]);
    for (const one of [asked, read, visit]) one.mockClear();
  }
  asked.mockResolvedValueOnce(null);
  const no = box(false);
  await said(no);
  expect([own.mock.calls.length, no.read().open, read.mock.calls]).toEqual([1, false, []]);
  asked.mockImplementationOnce(async () => {
    who.as = 'person';
    return address;
  });
  const late = box(false);
  await said(late);
  expect([read.mock.calls, own.mock.calls.length]).toEqual([[], 1]);
});

// Catches: the empty search of somebody who isn't signed in suggesting an order that waits, and answering "You have no trades here yet." when it is
// typed (#19818); each half is right by itself, so only typing what was suggested shows it.
it('answers every sentence that the empty search suggests to a visitor, and says of an order that waits that it needs an account', () => {
  const unread = { read: () => ({ is: 'unknown' as const, why: 'Signed out.' }), watch: () => () => undefined };
  const deps = {
    markets,
    quotes,
    account: unread,
    positions: unread,
    orders: unread,
    holdings: unread,
    watchlist: live([]),
    setting: () => null,
    lastRisk: () => null,
  } as SayDeps;
  const out = partial<Plug>({
    ...plug,
    who: live({ as: 'visitor', name: null, blocked: null }),
    positions: unread,
    orders: unread,
    account: unread,
    say: createSay(deps),
    waits: partial<NonNullable<Plug['waits']>>({
      ...live([]),
      look: (line, here) => readWait({ ...seenNow(deps)!, now: 0, at: () => partial<Preview>({ problems: [] }) }, line, here),
    }),
  });
  const known = [{ base: 'BTC', id: 'BTC-PERP' }];
  const search = (text: string) => {
    const box = new Command(out, {
      here: () => 'BTC-PERP',
      open: () => undefined,
      says: (line) => {
        const desk = deskOf(line, known, ['BTC-PERP'], 'BTC-PERP');
        return desk && { id: 'said', title: desk.title, kind: 'setting', now: () => desk.note, go: () => undefined };
      },
    });
    box.open();
    if (text) box.type(text);
    return box.read().rows;
  };
  const suggested = search('').flatMap((r) => (r.thing.is === 'more' ? [r.thing.line] : []));
  // What somebody new can do comes first, and the door after it.
  expect(suggested).toEqual(['10 charts majors 15m', 'btc 1m 15m 4h with book', 'long btc risk $100 stop 2%']);
  expect(search('').findIndex((r) => r.thing.is === 'more')).toBe(0);
  expect(suggested.map((line) => search(line)[0])).toMatchObject([
    { id: 'said', off: null },
    { id: 'said', title: 'BTC 1m 15m 4h', off: null },
    { id: 'line', off: null },
  ]);
  // The way around offers these two with distances while the market's price isn't known.
  for (const line of ['LONG $BTC SL 1.5% TP 3.2% risk $100', 'long btc risk $100 stop 3% target 3.2%'])
    expect(search(line)[0], line).toMatchObject({ id: 'line', off: null });
  expect(search('if btc closes the hour below 47500, buy $500 stop 2%')[0]).toMatchObject({
    id: 'do:in',
    note: 'This needs your account.',
  });
  // Without anything to do it stays a question about their trades.
  expect(search('if btc goes to 47500')[0]).toMatchObject({ id: 'question' });
});

// Catches: a size typed for BTC returning on another market, or a held repeat key preparing another order.
it('expires the trade line sooner after review and repeats only into review for the original market', () => {
  const line = 'long $99.75 no stop';
  let here = 'BTC-PERP',
    time = 100_000;
  const review = vi.fn(),
    send = vi.fn();
  const box = new Command({ ...plug, send }, { here: () => here, open: () => undefined, review }, { now: () => time });
  const reopen = (after: number) => {
    time += after;
    box.open();
    return box.read().text;
  };
  box.open(line);
  box.close();
  expect(reopen(89_999)).toBe(line);
  box.close();
  expect(reopen(90_000)).toBe('');
  box.type(line);
  box.key({ key: 'Enter' });
  const btc = { do: 'open', market: 'BTC-PERP', side: 'long', size: { in: 'quote', amount: '99.75' } };
  expect(review).toHaveBeenCalledWith(expect.objectContaining(btc));
  expect(reopen(14_999)).toBe(line);
  box.key({ key: 'Enter' });
  expect(review).toHaveBeenCalledTimes(2);
  expect(reopen(15_000)).toBe('');
  box.type(line);
  box.close();
  here = 'xyz:NVDA-PERP';
  expect(reopen(1)).toBe('');
  const again = { key: '.', ctrlKey: true };
  box.key({ ...again, repeat: true });
  expect(review).toHaveBeenCalledTimes(2);
  box.key(again);
  expect(review).toHaveBeenCalledTimes(3);
  expect(review).toHaveBeenLastCalledWith(expect.objectContaining(btc));
  expect(send).not.toHaveBeenCalled();
});
