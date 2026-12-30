/** A sentence that is read by a model: what stands there to be pressed meanwhile, and after. */
import { expect, it, vi } from 'vitest';
import type { Draft, Live, Market } from '../../plug.ts';
import type { HeardSentence } from '../../plug/heard.ts';
import { Command, PAUSE, UNSEEN } from './command.ts';
import { heardRows, isClear } from './heard-rows.ts';
import { GO_ON, type Group } from './rows.ts';

const live = <T>(value: T): Live<T> => ({ read: () => ({ is: 'known', value, at: 0 }), watch: () => () => undefined });
const ETH: Market = {
  id: 'ETH-PERP',
  base: 'ETH',
  quote: 'USDC',
  name: 'Ethereum',
  kind: 'perp',
  group: 'crypto',
  open: true,
  closed: null,
  maxLeverage: 25,
  sizeStep: '0.0001',
  minValue: '10',
  priceStep: () => '0.1',
};
const DRAFTS: Record<string, Draft> = {
  'close 50% ETH-PERP': { do: 'close', market: 'ETH-PERP', share: '0.5', kind: 'market' },
  'ETH-PERP stop entry': { do: 'protect', market: 'ETH-PERP', stop: 'entry', target: 'keep' },
};
const SENTENCE = 'ether was good to me so half of it can go now, and get the stop to where I got in';

function box(sentence = SENTENCE) {
  let now: HeardSentence | null = null,
    tell = (): void => undefined;
  const ask = vi.fn(() => {
      now = { is: 'reading' };
      tell();
    }),
    open = vi.fn(),
    plug = {
      mode: 'test',
      markets: live([ETH]),
      positions: live([]),
      orders: live([]),
      dangers: live([]),
      watchlist: { ...live([]), set: () => undefined },
      quotes: live({}),
      account: live({}),
      who: live({ as: 'person', name: null, blocked: null }),
      quote: () => live({}),
      book: () => live({ bids: [], asks: [] }),
      say: (line: string) => ({
        draft: DRAFTS[line] ?? null,
        parts: [],
        problems: line.startsWith('sell 350') ? [{ words: 'You have none free.' }] : [],
        next: [],
      }),
      review: () => new Promise(() => undefined),
      daily: {
        assets: live([]),
        lists: live([]),
        inbox: live({ list: [], unread: 0 }),
        find: () => [],
        asset: () => live({}),
        alerts: {
          ...live({ list: [], watched: 'always' }),
          look: () => ({ way: 'up', away: '5', problem: null }),
          ways: live([]),
          make: ({ price }: { price: string }) =>
            Promise.resolve(price === '1' ? { refused: 'price', words: 'Not there.' } : { id: 'a', price }),
        },
      },
      heard: {
        on: () => true,
        of: (text: string) => (text.startsWith(sentence) ? now : null),
        ask,
        watch: (f: () => void) => ((tell = f), () => undefined),
      },
    } as never,
    c = new Command(plug, { here: () => null, open, told: () => undefined });
  return {
    c,
    ask,
    open,
    came: (is: HeardSentence): void => {
      now = is;
      tell();
    },
  };
}

// Catches: an Enter that was meant for the words, and lands on an order that was guessed from them or that came in that very moment.
it('has nothing to press while a sentence is read, and not in the moment its order comes', () => {
  vi.useFakeTimers();
  const { c, ask, came } = box();
  c.open();
  c.type(SENTENCE);
  expect(c.read().rows[0]).toMatchObject({ id: 'heard' });
  expect(c.read().rows.some((r) => r.thing.is === 'line')).toBe(false);
  expect(ask).not.toHaveBeenCalled();
  vi.advanceTimersByTime(PAUSE);
  expect(ask).toHaveBeenCalledTimes(1);
  c.run(c.read().rows[0]);
  expect(c.read().step).toBe('list');

  came({ is: 'orders', orders: [{ line: 'close 50% ETH-PERP' }] });
  expect(c.read().rows[0]).toMatchObject({ id: 'line', title: 'Close half of ETH' });
  c.run(c.read().rows[0]);
  expect(c.read().step).toBe('list');
  vi.advanceTimersByTime(UNSEEN);
  c.run(c.read().rows[0]);
  expect(c.read().step).toBe('review');
  vi.useRealTimers();
});

// Catches: the second order of a sentence lost once the first was opened, so that somebody believes both were done.
it('goes on with the second order of a sentence when the box opens again', () => {
  vi.useFakeTimers();
  const { c, came } = box();
  c.open();
  c.type(SENTENCE);
  came({ is: 'orders', orders: [{ line: 'close 50% ETH-PERP' }, { line: 'ETH-PERP stop entry' }] });
  expect(c.goesTo(c.read().rows[0])).toBe(true);
  c.type('');
  c.close();
  c.open();
  expect(c.read()).toMatchObject({ text: SENTENCE, at: 1 });
  expect(c.read().rows[0]!.note).toContain('opened a moment ago');
  // Cleared, it is gone for good.
  c.type('');
  c.close();
  c.open();
  expect(c.read().text).toBe('');
  vi.useRealTimers();
});

// Catches: "tell me at 1700, and the stop to where I got in": the alert is set, the box is empty, and the stop is forgotten.
it('goes on with the next order once an alert is set, and stays with an alert that was refused', async () => {
  vi.stubGlobal('reportError', (e: unknown) => {
    throw e;
  });
  vi.useFakeTimers();
  for (const [price, at] of [
    ['1700', 1],
    ['1', 0],
  ] as const) {
    const { c, came } = box();
    c.open();
    c.type(SENTENCE);
    came({ is: 'orders', orders: [{ line: `alert eth ${price}` }, { line: 'ETH-PERP stop entry' }] });
    vi.advanceTimersByTime(UNSEEN);
    c.run(c.read().rows[0]);
    await vi.advanceTimersByTimeAsync(1);
    expect(c.goesOn()).toBe(at === 1);
    if (at) c.open();
    expect(c.read()).toMatchObject({ text: SENTENCE, at });
  }
  vi.useRealTimers();
});

// Catches: "close it, then all that is free into …": the second one is refused for want of money, and nobody says that the first brings it.
it('says of an order that it goes after the ones before it', () => {
  vi.useFakeTimers();
  const { c, came } = box();
  c.open();
  c.type(SENTENCE);
  came({ is: 'orders', orders: [{ line: 'close 50% ETH-PERP' }, { line: 'ETH-PERP stop entry', after: true }] });
  const notes = c.read().rows.map((r) => r.note ?? '');
  expect(notes[0]).not.toContain('once the ones before it are done');
  expect(notes[1]).toContain('once the ones before it are done');
  // No line can be read as it yet, because its coins are still held.
  came({
    is: 'orders',
    orders: [
      { line: 'close 50% ETH-PERP' },
      { line: 'sell 350 ETH-PERP', after: true, title: 'Sell 350 of it' },
      { line: 'ETH-PERP stop entry', after: true },
    ],
  });
  const [first, sale, next] = c.read().rows;
  expect(first!.off).toBeNull();
  expect(sale).toMatchObject({ title: 'Sell 350 of it', off: expect.any(String) });
  // What is to be paid with the sale would go out of other money.
  expect(next!.off).toBe(sale!.off);
  vi.advanceTimersByTime(UNSEEN);
  c.run(next);
  expect(c.read().step).toBe('list');
  vi.useRealTimers();
});

// Catches: a question answered by the Enter that asked it: which answer they mean is the one thing nobody knows yet.
it('chooses no answer to a question', () => {
  vi.useFakeTimers();
  const { c, came } = box();
  c.open();
  c.type(SENTENCE);
  came({ is: 'ask', say: 'The open trade, or the coins?', replies: ['the trade', 'the coins'] });
  expect(c.read().rows[c.read().at]).toMatchObject({ id: 'question', title: 'The open trade, or the coins?' });
  vi.advanceTimersByTime(UNSEEN);
  c.run(c.read().rows[c.read().at]);
  expect(c.read()).toMatchObject({ step: 'list', at: 1 });
  vi.useRealTimers();
});

// Catches: "Reading what you mean…" for good beside words that were read long ago, where nothing in the app has a name in them.
it('stops reading once somebody read it, also where the list then has nothing', () => {
  const said = 'my brother in law put his whole bonus into it and then burned the goose, honestly what a week';
  const { c, came } = box(said);
  c.open();
  c.type(said);
  expect(c.read().rows[0]).toMatchObject({ id: 'heard' });
  came({ is: 'nothing' });
  expect(c.read().rows.map((r) => r.id)).not.toContain('heard');
});

// Catches: "no stop" beside a sentence with two orders, and Enter that opens the first of them once more instead of the one that waited for it.
it('goes on with the order that lacked its stop once somebody said it has none', () => {
  vi.useFakeTimers();
  const { c, came } = box();
  c.open();
  c.type(SENTENCE);
  came({ is: 'orders', orders: [{ line: 'close 50% ETH-PERP' }, { line: 'ETH-PERP stop entry', lacks: 'stop' }] });
  expect(c.goesTo(c.read().rows[0])).toBe(true);
  vi.advanceTimersByTime(UNSEEN);
  c.run(c.read().rows.find((r) => r.thing.is === 'more' && r.heard));
  expect(c.read().text).toBe(`${SENTENCE}, no stop`);
  came({ is: 'orders', orders: [{ line: 'close 50% ETH-PERP' }, { line: 'ETH-PERP stop entry' }] });
  expect(c.read().rows[c.read().at]).toMatchObject({ id: 'line:2' });
  vi.useRealTimers();
});

// Catches: "what if we run it on 10x, go ahead" answered as a question about a move, so that the wish is never read.
it('has a wish read that only begins like a question', () => {
  expect(isClear([], 'what if everything falls 10 percent from here until tomorrow')).toBe(true);
  expect(isClear([], 'what if we run microsoft on 10x instead of 5, go ahead and change that')).toBe(false);
});

// Catches: money for a trade of their own taken for money that is sent to somebody, and a payment to a person going to the reader.
it('has money for a trade of theirs read, and keeps a payment to somebody here', () => {
  const sends = [
    { title: 'Do', rows: [{ id: 'send', title: 'Send $50', note: '', word: null, thing: { is: 'step' }, off: null }] },
  ] as never;
  expect(isClear(sends, 'move 5,000 from my free cash into the BNB trade as extra cushion')).toBe(false);
  expect(isClear(sends, 'send 50 dollars to anna for the trade fair tickets')).toBe(true);
  expect(isClear(sends, 'send 50 dollars to my trade partner please')).toBe(true);
  expect(isClear(sends, 'move fifty dollars over to my brother please')).toBe(true);
});

// Catches: a wish about a waiting order taken for our own short command that moves orders by a percentage, which then says it doesn't understand.
it('has a wish about one waiting order read, and keeps the short command that is whole', () => {
  const moves = (off: string | null) =>
    [{ title: 'Do', rows: [{ id: 'moves', title: 'Move bids down', note: '', word: null, thing: { is: 'step' }, off }] }] as never;
  expect(isClear(moves('I don’t know “to same amount”.'), 'move my bnb bid down to 430, same amount')).toBe(false);
  expect(isClear(moves(null), 'move my btc bids down by 0.1 percent')).toBe(true);
});

// Catches: "short 0.05 btc with 10x and the stop two percent above", that nobody could read in time, with a target and a price under it that nobody named.
it('adds nothing to an order that our own reader read alone', () => {
  const row = (id: string, is: string, off: string | null) => ({
      id,
      title: id,
      note: '',
      word: null,
      thing: { is, missing: null },
      off,
      means: id,
    }),
    list = (off: string | null) =>
      [
        { title: 'Trade', rows: [row('line', 'line', off)] },
        { title: GO_ON, rows: [row('more:short btc target 2r', 'more', null)] },
      ] as never as readonly Group[],
    of = (off: string | null) => heardRows({ is: 'off' }, list(off), SENTENCE, {} as never);
  expect(of(null)?.map((g) => g.title)).toEqual(['Trade']);
  // An order that still lacks something keeps what it can go on with.
  expect(of('Where is the stop?')).toBeNull();
});

// Catches: "sol 5x isolated" given to a reader that has no word for it, though our own holds all of it.
it('keeps a line with “isolated” that our own reader takes', () => {
  const of = (off: string | null) => [{ title: 'Trade', rows: [{ id: 'line', thing: { is: 'line' }, off }] }] as never as readonly Group[],
    said = 'set solana to five times isolated please';
  expect(isClear(of(null), said)).toBe(true);
  expect(isClear(of('Isolated or cross is set on its own: “sol isolated”.'), `long 600 and ${said}`)).toBe(true);
  expect(isClear(of('I don’t know “lovely”.'), `${said} lovely`)).toBe(false);
  expect(isClear(of(null), said.replace('isolated', ''))).toBe(false);
});
