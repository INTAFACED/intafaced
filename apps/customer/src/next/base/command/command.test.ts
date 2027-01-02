/** What Enter opens is what was typed, never what the line before it meant. */
import { askTrades } from './copied.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bringManual } from '../manual.ts';
import type { Account, Danger, Draft, Known, Live, Market, MarketId, Order, Plug, Position, Quote, Size } from '../../plug.ts';
import type { Copied, CopyNow, Found } from '../../plug/copy.ts';
import type { Money, Results } from '../../plug/money.ts';
import type { Before, Security, Telling } from '../../plug/person.ts';
import { Command, UNSEEN } from './command.ts';
import { did } from './did.ts';
import { blanksOf, fill, idea } from './lines.ts';
import { label, shelf } from './markets.ts';
import { Mine, shelfOf, type Word } from './mine.ts';
import { askOwn } from './own.ts';
import { amountOf, describe as describeDraft } from './words.ts';

/** What changed by itself is read all at once right after it, before the browser draws: nobody sees or presses anything in between. */
const drawn = (): Promise<void> => Promise.resolve();

const partial = <T>(one: Partial<T>): T => one as T;
const ETH = partial<Market>({ id: 'ETH-PERP', base: 'ETH', quote: 'USDC', name: 'Ethereum', kind: 'perp', group: 'crypto', open: true });
type Daily = NonNullable<Plug['daily']>;
type Value<L> = L extends Live<infer T> ? T : never;
const live = <T>(value: T): Live<T> => ({ read: () => ({ is: 'known', value, at: 0 }), watch: () => () => undefined });
/** Looks again after a millisecond: what is waited for is there at once, and vitest's own pause of 50 was all these tests did. */
const soon = <T>(look: () => T | Promise<T>): Promise<T> => vi.waitFor(look, { interval: 1 });
const DRAFTS: Record<string, Draft> = {
  'close half': { do: 'close', market: 'ETH-PERP', share: '0.5', kind: 'market' },
  'stop to entry': { do: 'protect', market: 'ETH-PERP', stop: 'entry', target: 'keep' },
};
const plug = partial<Plug>({
  mode: 'test',
  markets: live([ETH]),
  positions: live([]),
  orders: live([]),
  dangers: live([]),
  watchlist: { ...live([]), set: () => undefined },
  quotes: live({}),
  account: live(partial<Account>({})),
  who: live({ as: 'person', name: null, blocked: null }),
  quote: () => live(partial<Quote>({})),
  book: () => live({ bids: [], asks: [] }),
  say: (line) => {
    if (line === 'stop to nowhere') throw new Error('a line nobody can read');
    return { draft: DRAFTS[line] ?? null, parts: [], problems: [], next: [] };
  },
});

afterEach(() => vi.unstubAllGlobals());

// Catches: “bid orders” silently preparing both sides, or the last direction winning over a conflicting one.
it('only reviews orders on the named side and refuses conflicting moves', () => {
  const preview = vi.fn(() => partial<ReturnType<Plug['preview']>>({ problems: [] }));
  const box = new Command({ ...plug, preview }, { here: () => 'ETH-PERP', open: () => undefined });
  box.open();
  for (const [phrase, side] of [
    ['buy orders', 'buy'],
    ['bid orders', 'buy'],
    ['bids', 'buy'],
    ['bids limits', 'buy'],
    ['sell orders', 'sell'],
    ['sell limit orders', 'sell'],
    ['ask orders', 'sell'],
    ['offers', 'sell'],
    ['orders', undefined],
    ['bids and asks', undefined],
  ] as const) {
    box.type(`move all eth ${phrase} down 10`);
    const draft = { do: 'move orders', market: 'ETH-PERP', ...(side ? { side } : {}), by: { in: 'price', amount: '-10' } };
    expect(box.read().rows[0]?.acts?.find((a) => a.id === 'review')?.do, phrase).toEqual({ to: 'review', draft });
  }
  for (const line of ['move eth orders up down 10', 'eth bids down +10', 'buy eth down 10', 'sell eth up 10']) {
    preview.mockClear();
    box.type(line);
    expect(
      box.read().rows.some((r) => r.id === 'moves' && r.acts?.length),
      line,
    ).toBe(false);
    expect(preview).not.toHaveBeenCalled();
  }
});

describe('moving waiting orders when ETH trades as both a coin and a future', () => {
  const future = { ...ETH, priceStep: () => '1', sizeStep: '0.01' };
  const coin: Market = { ...future, id: 'ETH-USDC', kind: 'spot', priceStep: () => '0.01' };
  const bid: Order = {
    id: 'bid',
    market: coin.id,
    side: 'buy',
    kind: 'limit',
    price: '2000',
    size: '1',
    filled: '0',
    trigger: null,
    closesOnly: false,
    at: 0,
  };
  const ask: Order = { ...bid, id: 'ask', market: future.id, side: 'sell', price: '3000' };
  const none = 'No ETH order waits at a price.';
  function search(orders: readonly Order[], here = future.id, read: Known<readonly Order[]> = { is: 'known', value: orders, at: 0 }) {
    const preview = (draft: Draft) => {
      const off =
        read.is !== 'known'
          ? 'Checking what is open in ETH.'
          : draft.do === 'move orders' && orders.some((o) => o.market === draft.market)
            ? null
            : none;
      return partial<ReturnType<Plug['preview']>>({ problems: off ? [{ field: 'market', weight: 'stops', words: off }] : [] });
    };
    const box = new Command(
      { ...plug, markets: live([future, coin]), orders: { ...live(orders), read: () => read }, preview },
      { here: () => here, open: () => undefined },
    );
    box.open();
    return (line: string) => {
      box.type(line);
      return box.read().rows[0]!;
    };
  }
  const moves = (market: string) => ({ off: null, acts: [{ do: { to: 'review', draft: { do: 'move orders', market } } }] });

  it('finds the only waiting coin order from the futures desk', () => {
    const row = search([bid])('eth orders down 10');
    expect(row).toMatchObject(moves(coin.id));
    expect(row.title).toContain('ETH coin');
    const action = row.acts?.[0]?.do;
    const { by } = shelf([future, coin]);
    expect(action?.to === 'review' && describeDraft(action.draft, by, (m) => label(m, by)).title).toBe('Move the ETH coin orders down');
  });

  it('keeps a named market and a market left unsaid, even when only the other one has orders', () => {
    const fromCoin = search([ask], coin.id);
    expect(fromCoin('eth orders down 10')).toMatchObject(moves(future.id));
    for (const line of ['eth coin orders down 10', 'ETH-USDC orders down 10', 'orders down 10'])
      expect(fromCoin(line), line).toMatchObject({ off: none, acts: [], of: [coin.id] });
    expect(search([bid])('ETH-PERP orders down 10')).toMatchObject({ off: none, acts: [], of: [future.id] });
  });

  it('keeps the preferred market and offers a separate line for the other orders at the same step', () => {
    for (const [here, other] of [
      [future, coin],
      [coin, future],
    ] as const) {
      const type = search([bid, ask], here.id);
      const row = type('eth orders down 0.5%');
      expect(row).toMatchObject(moves(here.id));
      expect(row.note).toContain(here === future ? 'ETH coin orders stay' : 'ETH futures orders stay');
      expect(row.next).toEqual([here === future ? 'eth coin orders down 0.5%' : 'eth-perp orders down 0.5%']);
      const otherRow = type(row.next![0]!);
      expect(otherRow).toMatchObject(moves(other.id));
      expect(otherRow.acts?.[0]?.do).toMatchObject({ draft: { by: { in: 'share', amount: '-0.005' } } });
      expect(otherRow.next).toBeUndefined();
    }
  });

  it('only counts the requested side and ignores stops, targets, triggers and orders waiting for entry', () => {
    const type = search([bid, ask]);
    expect(type('eth bids up 5')).toMatchObject(moves(coin.id));
    const asks = type('eth asks up 5');
    expect(asks.next).toBeUndefined();
    expect(asks).toMatchObject(moves(future.id));
    for (const other of [{ kind: 'stop' }, { kind: 'target' }, { trigger: '3100' }, { waitsFor: 'entry' }, { price: null }] as const)
      expect(search([bid, { ...ask, ...other }])('eth orders down 10')).toMatchObject(moves(coin.id));
  });

  it('keeps the side and exact step when following the suggestion for the coin', () => {
    const type = search([
      { ...bid, stop: '1900' },
      { ...ask, side: 'buy' },
    ]);
    const row = type('eth bids +12.345678901');
    expect(row.note).toContain('ETH coin bids stay');
    expect(type(row.next![0]!).acts?.[0]?.do).toMatchObject({
      draft: { market: coin.id, side: 'buy', by: { in: 'price', amount: '12.345678901' } },
    });
  });

  it('leaves an empty or uncertain answer to the preview and never picks a market from old orders', () => {
    expect(search([])('eth orders down 10')).toMatchObject({ off: none, acts: [] });
    for (const read of [{ is: 'loading' }, { is: 'old', value: [bid], at: 0 }] as const)
      expect(search([], future.id, read)('eth orders down 10')).toMatchObject({
        off: 'Checking what is open in ETH.',
        acts: [],
        of: [future.id],
      });
  });
});

// Catches: ⌘K keeping the trade of the line before under new words, so that Enter reviews a close for somebody who typed a stop (#17270);
// a stop of 'entry' is a string like every price, so types let it through, and the reader's own tests never draw a row.
// Catches: Enter and a click that do nothing on what stands nearest, because the rows were emptied to look again right before one is taken (31 Dec 2026).
it('takes a nearest row on Enter, and not in the moment it came', () => {
  let now = 1_000_000;
  const box = new Command(plug, { here: () => 'ETH-PERP', open: () => undefined }, { now: () => now });
  box.open();
  box.type('sizing calculator');
  expect(box.read().rows).toEqual([]);
  box.near('sizing calculator');
  const [row] = box.read().rows;
  expect(row!.title).toBe('long eth risk $100 stop 2%');
  box.run(row);
  expect(box.read().text).toBe('sizing calculator');
  now += UNSEEN + 1;
  box.run(box.read().rows[0]);
  expect(box.read().text).toBe('long eth risk $100 stop 2%');
});
// Catches: "sell the copper" with "long btc" ready under Enter, and a story that ended at one-click trading.
it('holds no order, no switch and no other market ready for words nobody understood', () => {
  const box = new Command(plug, { here: () => 'ETH-PERP', open: () => undefined });
  box.open();
  for (const typed of [
    'zebra chain',
    'kupfer long',
    'dreh das kupfer um',
    'streich den auftrag vom kupfer bitte wieder',
    'the man at the bakery got rich with copper, one click and he was done for today',
  ]) {
    box.type(typed);
    box.near(typed);
    const { rows, at } = box.read();
    expect(
      rows.filter((r) => /^(?:more:(?:long|short|stop|alert|scale)|do:|set:|rule:|place:one-click)/.test(r.id)).map((r) => r.id),
      typed,
    ).toEqual([]);
    expect(at < 0 || rows[at]!.thing.is === 'place', typed).toBe(true);
    const before = box.read().text;
    if (at < 0) box.key({ key: 'Enter' });
    expect(box.read().text).toBe(before);
  }
});

it('shows the typed line first, and no older trade under a line that can’t be read', () => {
  const told = vi.fn();
  vi.stubGlobal('reportError', told);
  const box = new Command(plug, { here: () => 'ETH-PERP', open: () => undefined });
  box.open();
  box.type('close half');
  expect(box.read().rows[0]).toMatchObject({ id: 'line', title: 'Close half of ETH' });
  box.type('stop to entry');
  expect(box.read().rows[0]).toMatchObject({ id: 'line', title: 'Protect ETH', note: 'stop to entry' });
  expect(told).not.toHaveBeenCalled();

  box.type('stop to nowhere');
  expect(box.read()).toMatchObject({ text: 'stop to nowhere', rows: [], at: -1 });
  expect(told).toHaveBeenCalledTimes(1);
});

// Catches: "BTC 1% lower: ≈−$6.27 from now" read again and again while the connection was gone and the price had moved on, both in a box that stayed open
// and after typing the question anew; a list of before is as well typed as one of now, and the other questions had their own check.
describe('a warning of before is no answer about now', () => {
  const T0 = Date.UTC(2026, 11, 30, 1, 20);
  const HURT = 'what can hurt me';
  const loss = (market: string, cost: string): Danger => ({
    kind: 'stop',
    market,
    words: `${market.replace('-PERP', '')} 1% lower: ≈−$${cost} from now if it fills at the stop loss.`,
    cost,
    fix: { do: 'close', market, share: '0.5', kind: 'market' },
  });
  const BTC = partial<Market>({ ...ETH, id: 'BTC-PERP', base: 'BTC', name: 'Bitcoin' });
  function desk(list: readonly Danger[]) {
    let dangers: Known<readonly Danger[]> = { is: 'known', value: list, at: T0 },
      positions: Known<readonly Position[]> = { is: 'known', value: [], at: T0 },
      orders: Known<readonly Order[]> = { is: 'known', value: [], at: T0 },
      now = T0;
    const heard = new Set<() => void>();
    const feed = <T>(read: () => Known<T>): Live<T> => ({ read, watch: (f) => (heard.add(f), () => void heard.delete(f)) });
    const review = vi.fn();
    const box = new Command(
      {
        ...plug,
        markets: live([ETH, BTC]),
        dangers: feed(() => dangers),
        positions: feed(() => positions),
        orders: feed(() => orders),
      },
      { here: () => null, open: () => undefined, review },
      { now: () => now },
    );
    const tell = (): void => [...heard].forEach((f) => f());
    const old = <T>(was: Known<T>): Known<T> => ('value' in was ? { ...was, is: 'old' } : was);
    return {
      box,
      review,
      drop(...which: ('dangers' | 'positions' | 'orders')[]) {
        const all = which.length === 0;
        if (all || which.includes('dangers')) dangers = old(dangers);
        if (all || which.includes('positions')) positions = old(positions);
        if (all || which.includes('orders')) orders = old(orders);
        now += 22_000;
        tell();
      },
      fail() {
        dangers = { is: 'unknown', why: 'offline' };
        tell();
      },
      restore(next: readonly Danger[]) {
        now += 7_600;
        dangers = { is: 'known', value: next, at: now };
        positions = { is: 'known', value: [], at: now };
        orders = { is: 'known', value: [], at: now };
        tell();
      },
      wait: (ms: number) => void (now += ms),
      risk: () => box.read().rows.filter((r) => r.id.startsWith('danger:')),
    };
  }
  /** Everything a screen or a press could still take from those rows. */
  const all = (rows: readonly unknown[]): string => JSON.stringify(rows);
  const said = (d: ReturnType<typeof desk>) => d.risk().map((r) => [r.title, r.gone ?? false]);

  it('takes the loss away in an open box, retyped or not, and brings the one of now', async () => {
    const d = desk([loss('BTC-PERP', '6.27'), loss('ETH-PERP', '3.10')]);
    d.box.open(HURT);
    expect(d.risk().map((r) => r.title)).toEqual([loss('BTC-PERP', '6.27').words, loss('ETH-PERP', '3.10').words]);
    d.drop();
    await drawn();
    expect(said(d)).toEqual([
      ['BTC: current risk can’t be confirmed', false],
      ['ETH: current risk can’t be confirmed', false],
    ]);
    expect(d.risk()[0]!.note).toMatch(/^last read at \d\d:\d\d/);
    expect(all(d.box.read().rows)).not.toMatch(/6\.27|3\.10|from now/);
    // Its button went with it: half of a trade was offered for a loss that nobody knows any more.
    d.wait(UNSEEN);
    d.box.run(d.risk()[0]);
    expect(d.review).not.toHaveBeenCalled();
    d.box.type('');
    expect(all(d.box.read().rows)).not.toMatch(/6\.27|3\.10/);
    expect(said(d)).toEqual([['Your current risk can’t be confirmed', false]]);
    d.box.type(HURT);
    expect(said(d)).toEqual([['Your current risk can’t be confirmed', false]]);
    d.restore([loss('ETH-PERP', '9.99'), loss('BTC-PERP', '15.24')]);
    await drawn();
    expect(said(d)).toEqual([
      [loss('ETH-PERP', '9.99').words, false],
      [loss('BTC-PERP', '15.24').words, false],
    ]);
    // An Enter that was already on its way when they came back does nothing.
    d.box.run(d.risk()[0]);
    expect(d.review).not.toHaveBeenCalled();
    d.wait(UNSEEN);
    d.box.run(d.risk()[0], 'fix');
    expect(d.review).toHaveBeenCalledTimes(1);
  });

  it('never says of a warning that it is gone while nobody can read it, and says so once it is', async () => {
    const d = desk([loss('BTC-PERP', '6.27'), loss('ETH-PERP', '3.10')]);
    d.box.open(HURT);
    d.drop();
    await drawn();
    d.fail();
    await drawn();
    expect(d.risk().map((r) => r.gone ?? false)).toEqual([false, false]);
    d.restore([loss('BTC-PERP', '15.24')]);
    await drawn();
    expect(d.risk().map((r) => [r.id, r.gone ?? false])).toEqual([
      ['danger:stop:BTC-PERP', false],
      ['danger:stop:ETH-PERP', true],
    ]);
    expect(d.risk()[0]!.title).toContain('15.24');
  });

  it.each(['dangers', 'positions', 'orders'] as const)('says no loss when only the %s are of before', (part) => {
    const d = desk([loss('BTC-PERP', '6.27')]);
    d.drop(part);
    for (const text of [HURT, 'risk', 'how much could i lose', '']) {
      d.box.open(text);
      expect(all(d.box.read().rows), text).not.toContain('6.27');
      expect(said(d), text).toEqual([['Your current risk can’t be confirmed', false]]);
      d.box.close();
      d.box.type('');
    }
  });

  it('claims no all-clear when the account comes back without a warning', async () => {
    const d = desk([loss('BTC-PERP', '6.27')]);
    d.drop();
    d.box.open(HURT);
    d.restore([]);
    await drawn();
    expect(said(d)).toEqual([['Your account was read again', false]]);
  });
});

// Catches: a market that is on the watchlist and among the most traded standing twice under Markets before a letter is typed (#17278);
// both rows are right by themselves, so only the whole list shows it.
it('lists each market once before a letter is typed', () => {
  const markets = ['ETH', 'BTC', 'SOL', 'XRP'].map((base) => partial<Market>({ ...ETH, id: `${base}-PERP`, base, name: base }));
  const quotes = Object.fromEntries(markets.map((m, i) => [m.id, partial<Quote>({ volume24h: String(9 - i) })]));
  const box = new Command(
    {
      ...plug,
      markets: live(markets),
      quotes: live(quotes),
      watchlist: { ...live(['BTC-PERP', 'ETH-PERP', 'SOL-PERP']), set: () => undefined },
    },
    { here: () => 'ETH-PERP', open: () => undefined },
  );
  box.open();
  const listed = box
    .read()
    .groups.find((g) => g.title === 'Markets')
    ?.rows.map((r) => r.id);
  expect(listed).toEqual(['market:BTC-PERP', 'market:SOL-PERP', 'market:XRP-PERP']);
});

// Catches: the same price alert being searchable by its name only on Home.
it('finds the selected listing’s price action by alert or notify without setting it', () => {
  const box = new Command(plug, { here: () => 'ETH-PERP', open: () => undefined });
  box.open('ETH');
  box.menu(box.read().rows.find((r) => r.id === 'market:' + ETH.id)!);
  for (const words of ['alert', 'notify', 'price alert', 'tell me']) {
    box.menuType(words);
    expect(box.read().menu?.acts.map((a) => a.id)).toEqual(['alert']);
  }
  box.menuType('withdraw alert');
  expect(box.read().menu?.acts).toEqual([]);
  box.close();
});

// Catches: undoing a watchlist change while editing the actions filter over an empty Search.
it('leaves Undo to the action filter and keeps the last action for the empty search field', () => {
  const mine = { ...plug };
  const run = vi.fn();
  const box = new Command(mine, { here: () => 'ETH-PERP', open: () => undefined });
  did(mine, { words: 'watching ETH', undo: { words: 'watching ETH', do: { to: 'stay', run } } });
  box.open();
  box.menu();
  box.menuType('price');
  expect(box.read().menu?.text).toBe('price');
  expect(box.key({ key: 'z', ctrlKey: true })).toBe(false);
  expect(run).not.toHaveBeenCalled();
  box.toggle();
  expect(box.key({ key: 'z', metaKey: true })).toBe(true);
  expect(run).toHaveBeenCalledTimes(1);
  box.close();
});

// Catches: "undo" telling somebody that an order was cancelled when they only looked at the review and closed it, so that they place it a second time;
// the box remembers what it could take back before the review is sent, and types can't tell the two apart.
it('says after a review that was never sent that there is nothing to undo', () => {
  const waits = partial<Order>({
      id: '1',
      market: 'ETH-PERP',
      side: 'buy',
      kind: 'limit',
      price: '2000',
      size: '0.5',
      filled: '0',
    }),
    waiting = [waits],
    draft: Draft = { do: 'cancel', orders: ['1'], market: 'ETH-PERP' },
    mine = {
      ...plug,
      markets: live([{ ...ETH, sizeStep: '0.01', priceStep: () => '0.1' }]),
      orders: live(waiting),
      say: (line: string) => ({ draft: line === 'cancel it' ? draft : null, parts: [], problems: [], next: [] }),
    },
    review = vi.fn(),
    told = vi.fn(),
    box = new Command(mine, { here: () => 'ETH-PERP', open: () => undefined, review });
  vi.stubGlobal('reportError', told);
  box.open();
  box.type('cancel it');
  box.run(box.read().rows[0]!);
  expect(review).toHaveBeenCalledWith(draft);
  box.open();
  box.type('undo');
  expect(box.read().rows.map((r) => r.title)).toContain('Nothing to undo');
  // It fills by itself afterwards: gone from the list, and still never cancelled.
  waiting.length = 0;
  box.type('undo ');
  box.type('undo');
  expect(box.read().rows.map((r) => r.title)).toContain('Nothing to undo');

  did(mine, { words: 'Close half of ETH', undo: null });
  box.type('undo ');
  box.type('undo');
  expect(box.read().rows.map((r) => r.title)).toContain('“Close half of ETH” can’t be undone');
  expect(told).not.toHaveBeenCalled();
});

// Catches: a public address pasted into ⌘K finding nothing on the real desk, which can't show another account itself.
it('opens a pasted public address on the page that shows it, and keeps it out of what a server sees', () => {
  const address = `0x${'aB'.repeat(20)}`,
    opened = vi.fn();
  vi.stubGlobal('window', { open: opened });
  const box = new Command(plug, { here: () => 'ETH-PERP', open: () => undefined });
  box.open();
  expect(box.paste(address, true)).toBe(true);
  expect(box.read().rows.map((r) => [r.title, r.note])).toEqual([['See this account', '0xaBaB…aBaB, read only']]);
  box.run(box.read().rows[0]);
  expect(opened.mock.calls).toEqual([[`/walk-away#${address}`, '_blank', 'noopener,noreferrer']]);
});

// Catches: a recovery phrase or a private key typed into the box by mistake and kept in this browser as a recent search;
// to types it is a line like any other, and only what was written down shows it.
it('keeps no part of a key, a phrase or an address, however the box is left, and drops one kept before', () => {
  const phrase = 'legal winner thank year wave sausage worth useful legal winner thank yellow',
    key = 'c0de'.repeat(16),
    kept: string[] = [];
  let now: unknown = { uses: {}, words: [], recent: [phrase] };
  const store = {
    read: () => ({ is: 'known', value: now, at: 0 }),
    watch: () => () => undefined,
    set: (next: unknown) => {
      now = next;
      kept.push(JSON.stringify(next));
    },
  };
  const box = new Command({ ...plug, kept: () => store as never }, { here: () => null, open: () => undefined });
  for (const typed of [phrase, key, `0x${key}`, `my key is ${key}`, `0x${'aB'.repeat(20)}`])
    for (const leave of ['close', 'back'] as const) {
      box.open();
      box.type('');
      box.type(typed);
      if (box.read().rows[0]) box.mine.used(box.read().rows[0]!.id, typed);
      box[leave]();
      box.close();
    }
  box.open();
  box.type('ethereum');
  box.close();
  expect(kept.length).toBeGreaterThan(0);
  expect(now).toMatchObject({ recent: ['ethereum'] });
  expect(kept.at(-1)).not.toMatch(/winner|c0de|aBaB/i);
});

// Catches: a line typed in a tab that lay open, written down as a visitor's or shown again after its person signed out (#20763).
it('neither writes down nor shows again what was typed before a sign-out, in a box that lay open or was closed', () => {
  for (const lay of ['open', 'closed'] as const) {
    let as: 'person' | 'visitor' = 'person';
    const line = 'long eth $41.25',
      set = vi.fn(),
      box = new Command(
        {
          ...plug,
          who: { read: () => ({ is: 'known', value: { as, name: null, blocked: null }, at: 0 }), watch: () => () => undefined },
          kept: () => ({ ...live({ uses: {}, words: [], recent: [] }), set }) as never,
        },
        { here: () => 'ETH-PERP', open: () => undefined },
      );
    box.open();
    box.type(line);
    if (lay === 'closed') box.close();
    expect(JSON.stringify(set.mock.calls).includes(line)).toBe(lay === 'closed');
    set.mockClear();
    as = 'visitor';
    box.close();
    box.open();
    expect(box.read().text).toBe('');
    box.close();
    expect(set).not.toHaveBeenCalled();
  }
});

// Catches: on a laptop that two people use, the next one finding whom the one before paid, asked or split a bill with, and how much.
it('keeps no line about paying somebody, however the box is left, and drops one kept before', () => {
  const lines = [
      'split the dinner bill with alice',
      'share the dinner bill with bob',
      'send ana the taxi money',
      'pay @alice 50',
      'request @bob 20',
      'split 120 with ana, ben and leo',
      'pay @alice',
    ],
    kept: string[] = [];
  let now: unknown = {
    uses: { 'page:money': { points: 1, at: 0, texts: ['pay @alice 50'] } },
    words: [],
    recent: [...lines, 'long btc 500'],
    last: { row: 'line', act: 'review', text: 'request @bob 20' },
  };
  const store = {
    read: () => ({ is: 'known', value: now, at: 0 }),
    watch: () => () => undefined,
    set: (next: unknown) => {
      now = next;
      kept.push(JSON.stringify(next));
    },
  };
  const box = new Command({ ...plug, kept: () => store as never }, { here: () => null, open: () => undefined });
  for (const typed of lines)
    for (const leave of ['close', 'back'] as const) {
      box.open();
      box.type('');
      box.type(typed);
      if (box.read().rows[0]) box.mine.used(box.read().rows[0]!.id, typed);
      box[leave]();
      box.close();
    }
  box.open();
  box.type('ethereum');
  box.close();
  expect(now).toMatchObject({ recent: ['ethereum', 'long btc 500'] });
  expect(kept.at(-1)).not.toMatch(/alice|bob|ana/i);
});

// Catches: somebody who sets "if eth closes the hour below 1400, close it" instead of a stop and leaves, without having read that it only asks.
it('says before a rule is set that nothing is sent without a yes', () => {
  const box = new Command(
    {
      ...plug,
      waits: {
        ...live([]),
        lookAt: () => null,
        look: () => ({
          ask: {
            line: '',
            market: 'ETH-PERP',
            when: { is: 'touch', way: 'down', price: '1400' },
            draft: { do: 'close', market: 'ETH-PERP', share: '1', kind: 'market' },
          },
          words: 'ETH reaches 1,400',
          act: 'close ETH',
          market: 'ETH-PERP',
          when: { is: 'touch', way: 'down', price: '1400' },
          does: null,
          effect: 'Loses $5.',
          leaves: false,
          warns: null,
          problem: null,
          next: [],
          until: Date.UTC(2026, 11, 27, 12),
          closes: null,
        }),
        make: vi.fn(),
        change: vi.fn(),
        drop: vi.fn(),
      },
    },
    { here: () => 'ETH-PERP', open: () => undefined },
  );
  box.open();
  box.type('if eth falls to 1400 close it');
  expect(box.read().rows[0]?.note).toMatch(
    /^Loses \$5\. Monitoring continues until .+, even with the app closed\. Orders require your confirmation\. A stop loss triggers automatically\.$/,
  );
});

// Catches: "Copy its trades into your account" that never answers a press, because a new price had the row looked up by its name and not found (#17565).
it('copies the account behind a typed address, also after the account changed while the line was open', async () => {
  const address = `0x${'5'.repeat(40)}`;
  const read = vi.fn(async () => ({ at: 'failed', why: 'nothing there', words: 'Nothing there.', others: [], made: null }) as const);
  const box = new Command(partial<Plug>({ ...plug, copy: partial<NonNullable<Plug['copy']>>({ now: live({ at: 'none' }), read }) }), {
    here: () => null,
    open: () => undefined,
  });
  box.open();
  box.type(address);
  const row = box.read().rows.find((one) => one.title === 'Copy its trades into your account');
  box.run(row);
  await soon(() => expect(read).toHaveBeenCalledWith({ address }));
  expect(box.read().hint).not.toMatch(/just changed|isn’t there/);
});

// Catches: "Clear" on Home after a trade on the copy, where no window can ask: the press did nothing anybody could see, or would have cleared without a question.
it('asks on the line itself where the box has no window, and only the next press clears', async () => {
  const asked = { at: 'copied', made: partial<Copied>({}), found: null, asks: null, refused: null } as const;
  let now: CopyNow = asked;
  const clear = vi.fn(async (yes?: boolean): Promise<CopyNow> => {
    now = yes ? { at: 'none' } : { ...asked, asks: 'You have traded on this copy.' };
    return now;
  });
  const copy = partial<NonNullable<Plug['copy']>>({
    now: { read: () => ({ is: 'known', value: now, at: 0 }), watch: () => () => undefined },
    clear,
  });
  const box = new Command(partial<Plug>({ ...plug, copy }), { here: () => null, open: () => undefined, owns: true });
  const line = () => box.read().rows.find((one) => one.id === 'do:clear the copy');
  box.open();
  box.type('clear the copied account');
  const first = line();
  box.run(first);
  await soon(() => expect(box.read().hint).toBe('You have traded on this copy.'));
  box.run(first);
  expect(box.read().hint).toMatch(/just changed/);
  expect(clear.mock.calls).toEqual([[false]]);

  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5_000);
  expect(line()).toMatchObject({ title: 'Clear the copy, and what you did on it', note: 'You have traded on this copy.' });
  box.run(line());
  await soon(() => expect(clear.mock.calls).toEqual([[false], [true]]));
});

// Catches: somebody without an account asked to put a copy in place of an account they don't have, again after every yes, with no way on.
it('shows a visitor the account behind a typed address on Home, and asks them nothing', async () => {
  const address = `0x${'9'.repeat(40)}`;
  const found = partial<Found>({ address, at: 1, trades: [] });
  const read = vi.fn(async (): Promise<CopyNow> => ({ at: 'read', found, asks: null, refused: null, made: null, visiting: true }));
  const visit = vi.fn();
  const copy = partial<NonNullable<Plug['copy']>>({ now: live<CopyNow>({ at: 'none' }), read });
  const box = new Command(partial<Plug>({ ...plug, copy, who: live({ as: 'visitor', name: null, blocked: null }) }), {
    here: () => null,
    open: () => undefined,
    owns: true,
    visit,
  });
  for (const typed of [address, `use the trades of ${address}`]) {
    visit.mockClear();
    box.open();
    box.type(typed);
    expect(box.read().rows.map((one) => one.title)).not.toContain('Copy its trades into your account');
    box.run(box.read().rows.find((one) => one.title === 'See this account'));
    await soon(() => expect(visit).toHaveBeenCalledWith({ room: 'home' }));
    expect(box.read()).toMatchObject({ open: false, ask: null });
  }
  expect(read).toHaveBeenCalledWith({ address });
});

// Catches: a pasted key that only trades is read as another address, so the yes to it stood under every address typed after it and copied the wrong one.
it('offers the yes to a reading only under the address it was sent for', async () => {
  const [key, other] = [`0x${'5'.repeat(40)}`, `0x${'6'.repeat(40)}`];
  let now: CopyNow = { at: 'none' };
  const found = partial<Found>({ address: `0x${'7'.repeat(40)}`, at: 1, trades: [], byKey: 'That is a key that only trades.' });
  const read = vi.fn(
    async (): Promise<CopyNow> => (now = { at: 'read', found, asks: 'You have already traded here.', refused: null, made: null }),
  );
  const copy = partial<NonNullable<Plug['copy']>>({
    now: { read: () => ({ is: 'known', value: now, at: 0 }), watch: () => () => undefined },
    read,
  });
  const box = new Command(partial<Plug>({ ...plug, copy }), { here: () => null, open: () => undefined, owns: true });
  const titles = () => box.read().rows.map((one) => one.title);
  box.open();
  box.type(key);
  box.run(box.read().rows.find((one) => one.title === 'Copy its trades into your account'));
  await soon(() => expect(box.read().hint).toBe('You have already traded here.'));
  box.type(other);
  expect(titles()).toContain('Copy its trades into your account');
  expect(titles()).not.toContain('Copy it in place of your account');
  box.type(key);
  expect(titles()).toContain('Copy it in place of your account');
});

function withWallet(wallet: string) {
  const ways = [
    { id: 'key', kind: 'passkey', words: 'Passkey', added: null, for: ['sign in'] },
    { id: `wallet:${wallet}`, kind: 'wallet', words: '0x8888…8888', added: null, for: ['sign in'] },
  ] as const;
  const unread: Live<never> = { read: () => ({ is: 'loading' }), watch: () => () => undefined };
  return partial<NonNullable<Plug['person']>>({
    me: unread,
    standing: unread,
    devices: unread,
    security: live(partial<Security>({ ways, lock: { is: 'open' }, idle: { seconds: null, range: { from: 5, to: 60 } }, open: [] })),
  });
}

// Catches: somebody who signs in with a wallet of their own having to paste its address, and a line that asks for a yes that it never takes.
it('offers the trades of the wallet somebody signs in with', async () => {
  const wallet = `0x${'8'.repeat(40)}`;
  let now: CopyNow = { at: 'none' };
  const found = partial<Found>({ address: wallet, at: 1, trades: [] });
  const read = vi.fn(
    async (): Promise<CopyNow> => (now = { at: 'read', found, asks: 'You have already traded here.', refused: null, made: null }),
  );
  const done = vi.fn(async (): Promise<CopyNow> => ({ at: 'none' }));
  const person = withWallet(wallet);
  const copy = partial<NonNullable<Plug['copy']>>({
    now: { read: () => ({ is: 'known', value: now, at: 0 }), watch: () => () => undefined },
    read,
    copy: done,
  });
  const box = new Command(partial<Plug>({ ...plug, person, copy }), { here: () => null, open: () => undefined, owns: true });
  box.open();
  box.type('use the trades of');
  const lines = () => box.read().rows.filter(({ title }) => title.includes('0x8888…8888') && title.includes(' of '));
  expect(lines().map(({ title }) => title)).toEqual(['Use the trades of 0x8888…8888']);
  box.run(lines()[0]);
  await soon(() => expect(box.read().hint).toBe('You have already traded here.'));
  expect(read.mock.calls).toEqual([[{ address: wallet }]]);

  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5_000);
  expect(lines()).toMatchObject([{ title: 'Copy 0x8888…8888 in place of your account', note: 'You have already traded here.' }]);
  box.run(lines()[0]);
  await soon(() => expect(done).toHaveBeenCalledTimes(1));
  expect(read).toHaveBeenCalledTimes(1);
});

// Catches: a line that names a switch and then opens a page that can't throw it, with nothing changed (the review of #17654).
it('throws the switch of what we tell somebody, and opens no page for it', async () => {
  const unread: Live<never> = { read: () => ({ is: 'loading' }), watch: () => () => undefined };
  const order = vi.fn(async () => ({ result: 'done' as const, words: 'You aren’t told about it any more.' }));
  const page = vi.fn();
  const person = partial<NonNullable<Plug['person']>>({
    me: unread,
    standing: unread,
    devices: unread,
    security: unread,
    telling: live<Telling>({
      ways: [{ way: 'app', state: 'on', to: null, words: '' }],
      about: [{ id: 'orders', words: 'Orders, stops and low margin', on: ['app'], can: ['app'], always: false }],
    }),
    before: () => partial<Before>({ takes: [] }),
    do: order,
  });
  const box = new Command(partial<Plug>({ ...plug, person }), { here: () => null, open: () => undefined, person: page });
  box.open();
  box.type('tell me about orders');
  const line = box.read().rows.find(({ title }) => title === 'Tell me about Orders, stops and low margin');
  expect(line).toMatchObject({ note: 'in the app' });
  box.run(line);
  await soon(() => expect(order).toHaveBeenCalledWith({ do: 'tell me about', id: 'orders', way: 'app', on: false }));
  expect(page).not.toHaveBeenCalled();
});

// Catches: "use my trades" on Home answering with the trades that are open, or offering a question that no window there can ask.
it('asks for the address on the line itself where there is no window, and takes it from there', async () => {
  const address = `0x${'7'.repeat(40)}`;
  const read = vi.fn(async () => ({ at: 'failed', why: 'nothing there', words: 'Nothing there.', others: [], made: null }) as const);
  const copy = partial<NonNullable<Plug['copy']>>({ now: live({ at: 'none' }), read });
  const box = new Command(partial<Plug>({ ...plug, copy }), { here: () => null, open: () => undefined, owns: true });
  box.open();
  for (const said of ['use my trades', 'copy my trades', 'import my hyperliquid account']) {
    box.type(said);
    expect(box.read().rows[0], said).toMatchObject({ title: 'Use my trades' });
  }
  box.run(box.read().rows[0]);
  expect(box.read()).toMatchObject({ step: 'list', text: 'use the trades of ' });
  expect(box.read().rows[0]).toMatchObject({ title: 'Paste the account’s public address here' });
  box.type(`${box.read().text}${address}`);
  expect(box.read().rows.map(({ title }) => title)).toEqual(['Copy its trades into your account']);
  box.run(box.read().rows[0]);
  await soon(() => expect(read).toHaveBeenCalledWith({ address }));
});

// Catches: a line about margin that never reaches the reader because its first words start no trade, so that Enter opens the coin
// without the amount somebody typed (red team finding 10, 24 December); the reader's own tests read such a line without the box.
it.each(['add 20 margin to eth', 'eth add 20 margin', 'increase eth margin by 20', 'put 20 more margin into eth'])(
  'hands “%s” to the reader and shows it first',
  (line) => {
    const box = new Command(
      {
        ...plug,
        say: () => ({ draft: { do: 'margin', market: 'ETH-PERP', change: 'add', amount: '20' }, parts: [], problems: [], next: [] }),
      },
      { here: () => null, open: () => undefined },
    );
    box.open();
    box.type(line);
    expect(box.read().rows[0]).toMatchObject({ id: 'line', note: '20.00 USDC' });
  },
);

// Catches: "stop on half of eth" and "take profit eth" with "Close half" under them, and an alert that isn't one because it says "half".
it('offers no close and no order under words about a stop, a target or an alert', () => {
  const eth = partial<Position>({
      market: 'ETH-PERP',
      side: 'long',
      leverage: '2',
      value: '1500',
      profit: '1',
      size: '1',
      entry: '1500',
      mark: '1500',
    }),
    look = vi.fn(() => ({ way: 'up' as const, away: null, problem: null })),
    mine: Plug = {
      ...plug,
      markets: live([{ ...ETH, sizeStep: '0.01', priceStep: () => '0.1' }]),
      positions: live([{ ...eth, stop: null, target: null }]),
      quote: () => live(partial<Quote>({ mark: '1500' })),
      daily: partial<Daily>({
        alerts: partial<Daily['alerts']>({
          ...live(partial<Value<Daily['alerts']>>({ list: [], watched: 'always' })),
          ways: partial<Daily['alerts']['ways']>(live([])),
          look,
        }),
        assets: live([]),
        lists: partial<Daily['lists']>(live([])),
        inbox: partial<Daily['inbox']>(live(partial<Value<Daily['inbox']>>({ list: [], unread: 0 }))),
        asset: () => ({ read: () => ({ is: 'loading' }), watch: () => () => undefined }),
        find: () => [],
      }),
    },
    box = new Command(mine, { here: () => 'ETH-PERP', open: () => undefined });
  vi.stubGlobal('reportError', (error: unknown) => {
    throw error;
  });
  box.open();
  for (const line of ['stop on half of eth', 'stop eth', 'take profit eth', 'take profit on half of eth', 'target eth', 'sl half eth']) {
    box.type(line);
    expect([
      line,
      box
        .read()
        .rows.map((r) => r.title)
        .filter((t) => /close|sell|buy|add|turn/i.test(t.replace(/\bauto-(?:sell|close)\b/gi, ''))),
    ]).toEqual([line, []]);
  }
  for (const line of [
    'alert half of eth at 1700',
    'alert on 5 eth at 1700',
    'alert on 50% of eth at 1700',
    'tell me when half my eth is at 1700',
    // The one in front.
    'alert on half at 1700',
    'alert at 1700 for all of it',
  ]) {
    box.type(line);
    expect([line, box.read().rows[0]?.title]).toEqual([line, 'Tell me when ETH rises to 1,700.0']);
    expect(look).toHaveBeenLastCalledWith({ market: 'ETH-PERP', price: '1700', again: false });
  }
  box.type('close half eth');
  expect(box.read().rows.map((r) => r.title)).toContain('ETH long: Close half');
});

// Catches: European decimal commas ("20,50", "0,5") stripped into 100x larger prices or rejected when pasting a trade idea or typing an amount;
// strings pass types and existing tests only pass US comma thousands.
it('reads decimal commas and US thousands the same way in pasted ideas and amounts', () => {
  expect(idea('LONG $SOL entry: 20,50 SL 18,50 TP 25,00')).toEqual({
    line: 'long sol at 20.50 stop 18.50 target 25.00',
    left: [],
  });
  expect(idea('LONG $SOL entry: 0,5 SL 0,4 TP 1,200.50')).toEqual({
    line: 'long sol at 0.5 stop 0.4 target 1200.50',
    left: [],
  });
  expect(idea('LONG $BTC/USDT entry: 88,000 SL 86,500 TP1 92,000 TP2 95,000 (10x)')).toEqual({
    line: 'long btc at 88000 stop 86500 target 92000',
    left: ['only the first take profit is used', '10× leverage'],
  });
  // Catches: spaced target indices ("TP 1 - 85,000", "Target 1 85000", "TP 1) 85000") read as target $1,
  // or a greedy index skipping the leading digit of "SL 86,500" into "6500".
  for (const posted of [
    'LONG $BTC entry: 80,000 SL 86,500 TP 1 - 85,000',
    'LONG $BTC entry: 80,000 SL 86,500 Target 1 85000',
    'LONG $BTC entry: 80,000 SL 86,500 TP 1) 85000',
  ])
    expect(idea(posted), posted).toEqual({ line: 'long btc at 80000 stop 86500 target 85000', left: [] });
  expect([amountOf('20,50'), amountOf('0,5'), amountOf('1,200.50'), amountOf('0,125'), amountOf('1.234,56'), amountOf('1.2.3')]).toEqual([
    '20.5',
    '0.5',
    '1200.5',
    '0.125',
    '1234.56',
    null,
  ]);
});

// Catches: a new line or an edit taking another shortcut’s name. Both lines can be valid trades with the same blanks but different sides or sizes.
it('keeps a saved trade and row alias until their own actions change them', () => {
  const box = new Command({ ...plug }, { here: () => null, open: () => undefined });
  const save = (word: string, line: string) => {
    box.type('save a word of your own');
    box.run(box.read().rows.find((r) => r.id === 'step:word'));
    box.answer('word', word);
    box.answer('line', line);
    box.submit();
  };
  const first = 'long eth risk 100 stop 1%',
    other = 'short eth risk 500 stop 5%';
  box.open();
  save('quick', first);
  const original = { word: 'quick', ...blanksOf(first, (t) => t === 'eth') };
  expect(box.mine.word('quick')).toEqual(original);
  save(' Quick ', other);
  expect(box.read().ask).toMatchObject({ wrong: { field: 'word' }, values: { line: other } });
  expect(box.mine.word('quick')).toEqual(original);
  box.answer('line', 'long eth risk 500 stop 1%');
  box.submit();
  expect(box.read().ask?.wrong?.field).toBe('word');
  expect(box.mine.word('quick')).toEqual(original);
  box.back();

  const alias = { word: 'coinrow', row: 'market:ETH-PERP', title: 'ETH' };
  box.mine.keep(alias);
  box.type('my words');
  box.run(
    box.read().rows.find((r) => r.id === 'word:quick'),
    'edit',
  );
  box.answer('word', alias.word);
  box.answer('line', other);
  box.submit();
  expect(box.read().ask?.wrong?.field).toBe('word');
  expect(box.mine.word(alias.word)).toEqual(alias);
  box.answer('word', 'quick');
  box.submit();
  expect(box.mine.word('quick')).toEqual({ word: 'quick', ...blanksOf(other, (t) => t === 'eth') });
  expect(box.read().step).toBe('list');

  box.type('my words');
  box.run(
    box.read().rows.find((r) => r.id === 'word:quick'),
    'drop',
  );
  expect(box.mine.word('quick')).toBeUndefined();
  save('quick', first);
  box.type('undo');
  expect(box.read().rows.some((r) => r.id === 'step:undo')).toBe(false);
  expect(box.mine.word('quick')).toEqual(original);
});

// Catches: "withdraw 500" saved under a word, searched or done, and its 500 kept in the browser and the account although the page says it never is.
it('keeps the deed of a payout under a word, and nowhere how much', () => {
  const bag = new Map<string, string>();
  vi.stubGlobal('localStorage', partial<Storage>({ getItem: (k) => bag.get(k) ?? null, setItem: (k, v) => void bag.set(k, v) }));
  // What an older version wrote down loses its amount too, and the word stays.
  bag.set(
    'intafaced:command',
    JSON.stringify({
      uses: { 'place:money': { points: 1, at: 1, texts: ['cash out 770', 'money'] } },
      words: [{ word: 'rent', line: 'withdraw {amount}', first: { amount: '770' } }],
      recent: ['cash out 770', 'btc'],
      last: { row: 'line', act: 'review', text: 'withdraw 770' },
    }),
  );
  const mine = new Mine(shelfOf(plug), () => 1);
  expect(mine.kept).toEqual({
    uses: { 'place:money': { points: 1, at: 1, texts: ['money'] } },
    words: [{ word: 'rent', line: 'withdraw {amount}', first: {} }],
    recent: ['btc'],
  });
  for (const line of ['withdraw 770', 'cash out 770', 'send 770', 'move 770 to my wallet', 'take 770 out', 'transfer $770 to my wallet'])
    expect(mine.keep({ word: 'rent', ...blanksOf(line, () => false) }), line).toBe(true);
  expect(mine.keep({ word: 'twice', ...blanksOf('withdraw 770 and 771', () => false) })).toBe(false);
  mine.last({ row: 'line', act: 'review', text: 'cash out 770' });
  mine.used('place:money', 'move 770 to my wallet');
  mine.recent('transfer 770 to my wallet');
  expect([...bag.values()].join()).not.toMatch(/77[01]/);
  // The word still works: it asks how much, each time.
  expect(fill(mine.word('rent') as Extract<Word, { line: string }>, '')).toMatchObject({ missing: 'How much?', ghost: '' });
  // Saved a second time, with another amount, it is the same word.
  const rent = (line: string) => askOwn(plug, null, '').done({ word: 'rent', line });
  expect(rent('transfer $771 to my wallet')).toMatchObject({ to: 'stay' });
  // An order keeps its size, and margin that comes back into the account goes nowhere.
  expect(mine.keep({ word: 'scalp', ...blanksOf('long btc 500', (t) => t === 'btc') })).toBe(true);
  expect(mine.word('scalp')).toMatchObject({ first: { market: 'btc', amount: '500' } });
  mine.last({ row: 'line', act: 'review', text: 'take 20 margin out of btc' });
  expect(mine.kept.last?.text).toBe('take 20 margin out of btc');
});

// Catches: a private key, 12-word recovery phrase or email persisted to localStorage through command last-action or shortcut storage;
// `last` and `keep` accept plain strings, so types and the recent-search test miss both paths.
it('keeps private keys, recovery phrases and emails out of last-action and shortcut storage', () => {
  const key = `0x${'ab'.repeat(32)}`,
    phrase = 'legal winner thank year wave sausage worth useful legal winner thank yellow',
    email = 'person@example.com',
    bag = new Map<string, string>();
  const storage = partial<Storage>({
    getItem: (k) => bag.get(k) ?? null,
    setItem: (k, v) => void bag.set(k, v),
  });
  vi.stubGlobal('localStorage', storage);
  bag.set(
    'intafaced:command',
    JSON.stringify({
      uses: {},
      words: [{ word: 'old', line: phrase, first: {} }],
      recent: [],
      last: { row: 'line', act: 'review', text: key },
    }),
  );
  const mine = new Mine(shelfOf(plug), () => 1);
  expect(mine.kept).toEqual({ uses: {}, words: [], recent: [] });

  mine.last({ row: 'line', act: 'review', text: key });
  mine.last({ row: 'line', act: 'review', text: phrase });
  mine.last({ row: 'line', act: 'review', text: email });
  expect(mine.keep({ word: 'k', line: key, first: {} })).toBe(false);
  expect(mine.keep({ word: 's', line: phrase, first: {} })).toBe(false);
  expect(mine.keep({ word: 'f', line: 'long {market} risk {amount}', first: { market: key } })).toBe(false);
  expect(mine.keep({ word: 'r', row: 'place:help', title: phrase })).toBe(false);
  expect(mine.kept.last).toBeUndefined();
  expect(mine.kept.words).toEqual([]);

  // Ordinary multi-word trade commands (6+ words of 3–8 letters) must persist in both `keep` and `last`,
  // while `askOwn` refuses secrets instead of reporting "Saved".
  const sixWordShortcut = blanksOf('short sol risk 100 limit 150 stop 160 target 130 isolated', (t) => t === 'sol');
  expect(mine.keep({ word: 'scalp', ...sixWordShortcut })).toBe(true);
  mine.last({ row: 'line', act: 'review', text: 'move all btc sell orders down 100' });
  expect(mine.kept.last).toEqual({ row: 'line', act: 'review', text: 'move all btc sell orders down 100' });
  expect(mine.kept.words).toEqual([{ word: 'scalp', ...sixWordShortcut }]);
  const solPlug = { ...plug, markets: live([ETH, partial<Market>({ ...ETH, id: 'SOL-PERP', base: 'SOL', name: 'Solana' })]) };
  expect(askOwn(solPlug, null, '').done({ word: 'secret', line: `long ${key}` })).toMatchObject({ field: 'line' });
  expect(
    askOwn(solPlug, null, '').done({ word: 'scalp', line: 'short sol risk 100 limit 150 stop 160 target 130 isolated' }),
  ).toMatchObject({ to: 'stay', said: expect.stringMatching(/^Saved\./) });

  // A rejected last action clears the previous one instead of leaving an older action behind for ⌘.
  mine.last({ row: 'line', act: 'review', text: key });
  expect(mine.kept.last).toBeUndefined();
  expect(bag.get('intafaced:command')).not.toMatch(/ababab|winner|person@example\.com|move all btc/i);
});

// Catches: a max / free-margin sized order ({ in: 'free', amount: '1' }) described as "1 BTC" instead of max or a share of free margin;
// a cascading ternary on `Size['in']` passes types when `'free'` falls into the `'base'` branch.
it('describes every Size unit honestly, including free-margin orders', () => {
  const btcPerp = partial<Market>({
      ...ETH,
      id: 'BTC-PERP',
      base: 'BTC',
      quote: 'USDC',
      name: 'Bitcoin',
      kind: 'perp',
      priceStep: () => '1',
    }),
    btcSpot = partial<Market>({ ...btcPerp, id: 'BTC-USDC', kind: 'spot' }),
    by = new Map<MarketId, Market>([
      [btcPerp.id, btcPerp],
      [btcSpot.id, btcSpot],
    ]),
    label = (m: Market) => m.base,
    open = (market: MarketId, size: Size): string =>
      describeDraft({ do: 'open', market, side: 'long', size, kind: 'market', stop: 'none', target: 'none' }, by, label).title;
  expect(open('BTC-PERP', { in: 'free', amount: '1' })).toBe('Long BTC, max');
  expect(open('BTC-PERP', { in: 'free', amount: '0.25' })).toBe('Long BTC, 25% of free margin');
  expect(open('BTC-USDC', { in: 'free', amount: '0.5' })).toBe('Buy BTC, 50% of free USDC');
  expect(open('BTC-PERP', { in: 'base', amount: '0.5' })).toBe('Long BTC, 0.5 BTC');
  expect(open('BTC-PERP', { in: 'quote', amount: '500' })).toBe('Long BTC, 500 USDC');
  expect(open('BTC-PERP', { in: 'risk', amount: '200' })).toBe('Long BTC, risk 200 USDC');
  // A sale and a close share the same draft shape, but only one sells a coin the person owns.
  const close = (market: MarketId, share: string) => describeDraft({ do: 'close', market, share, kind: 'market' }, by, label).title;
  expect(close(btcSpot.id, '0.5')).toBe('Sell half of your BTC');
  expect(close(btcSpot.id, '1')).toBe('Sell all of your BTC');
  expect(close(btcPerp.id, '0.5')).toBe('Close half of BTC');
});

// Catches: pressing Esc while an async command (`working: true`) is in flight fails to bump `turn` and clears `working`,
// so reopening ⌘K before the first call settles lets the stale result hijack the reopened box or clear `working` for a new call.
it('closing ⌘K while working invalidates the turn so reopening does not get hijacked or lose working state (project-state#5683)', async () => {
  const addrA = `0x${'a'.repeat(40)}`;
  const addrB = `0x${'b'.repeat(40)}`;
  const resolvers: Array<(value: CopyNow) => void> = [];
  const read = vi.fn(
    () =>
      new Promise<CopyNow>((resolve) => {
        resolvers.push(resolve);
      }),
  );
  const told = vi.fn();
  const copy = partial<NonNullable<Plug['copy']>>({ now: live<CopyNow>({ at: 'none' }), read });
  const box = new Command(partial<Plug>({ ...plug, copy }), { here: () => null, open: () => undefined, told });

  // 1) Start async work A, press Esc (back) while pending, then reopen ⌘K and type something else.
  box.open();
  box.type(addrA);
  box.run(box.read().rows.find((one) => one.title === 'Copy its trades into your account'));
  expect(box.read().working).toBe(true);
  box.back();
  expect(box.read().open).toBe(false);

  box.open();
  box.type('ethereum');
  expect(box.read().text).toBe('ethereum');
  resolvers.shift()!({ at: 'failed', why: 'nothing there', words: 'Stale A failed.', others: [], made: null });
  // Stale result A must go to host.told instead of mutating the reopened box's hint/state.
  await soon(() => expect(told).toHaveBeenCalledWith('Stale A failed.', false));
  expect(box.read().hint).toBeNull();
  expect(box.read().text).toBe('ethereum');

  // 2) Start work A, press Esc, reopen and start work B; when A resolves, B must still show working: true.
  box.close();
  box.open();
  box.type(addrA);
  box.run(box.read().rows.find((one) => one.title === 'Copy its trades into your account'));
  expect(box.read().working).toBe(true);
  box.back();

  box.open();
  box.type(addrB);
  box.run(box.read().rows.find((one) => one.title === 'Copy its trades into your account'));
  expect(box.read().working).toBe(true);
  expect(resolvers).toHaveLength(2);

  // Resolve A while B is still pending: B's working flag must stay true!
  resolvers.shift()!({ at: 'failed', why: 'nothing there', words: 'Stale A2.', others: [], made: null });
  await soon(() => expect(told).toHaveBeenCalledWith('Stale A2.', false));
  expect(box.read().working).toBe(true);

  // Resolve B: now working clears and B's hint appears in the open box.
  resolvers.shift()!({ at: 'failed', why: 'nothing there', words: 'B finished.', others: [], made: null });
  await soon(() => expect(box.read().hint).toBe('B finished.'));
  expect(box.read().working).toBe(false);
});

// Catches: a week answered with the sum of a day or a month, fees told as funding, and a sum that isn't known yet shown as zero;
// every one of them is a well-formed amount, so types let it through.
it('answers what fees and funding cost in the last 7 and 30 days, and never a zero nobody knows', () => {
  const sums = {
      '1D': { fees: '-1.11', funding: '-2.22' },
      '1W': { fees: '-1234.56', funding: '78.9' },
      '1M': { fees: '-4321.09', funding: '-65.43' },
    } as Record<string, Partial<Results>>,
    boxOf = (results: (range: string) => Live<Results>): Command => {
      const box = new Command(
        { ...plug, money: partial<Money>({ results, moves: live([]), mayLeave: live('0'), ways: live([]), statements: live([]) }) },
        { here: () => 'ETH-PERP', open: () => undefined },
      );
      box.open();
      return box;
    },
    said = (box: Command, text: string) => {
      box.type(text);
      const row = box.read().rows.find((r) => r.id === 'answer');
      return row && [row.title, row.note, row.acts?.find((a) => a.id === 'copy')?.do];
    },
    known = boxOf((range) => live(partial<Results>(sums[range]!))),
    copy = (text: string) => ({ to: 'copy', text });

  for (const text of ['fees 7d', 'fees 7d ?', 'fees last 7 days', 'fees past 7 days'])
    expect(said(known, text), text).toEqual(['−1,234.56 USDC', 'Fees in the last 7 days', copy('-1234.56')]);
  for (const text of [
    'how much did I pay in fees this month?',
    'what did I pay in fees over the last 30 days?',
    'fees this month',
    'fees month',
    'fees 30d',
    'fees last 30 days',
    'monthly fees',
  ])
    expect(said(known, text), text).toEqual(['−4,321.09 USDC', 'Fees in the last 30 days', copy('-4321.09')]);
  for (const text of ['funding 7d', 'funding last 7 days', 'funding past 7 days'])
    expect(said(known, text), text).toEqual(['+78.90 USDC', 'Funding in the last 7 days', copy('78.9')]);
  for (const text of ['how much did I pay in funding this month?', 'funding this month', 'funding month', 'funding 30d', 'monthly funding'])
    expect(said(known, text), text).toEqual(['−65.43 USDC', 'Funding in the last 30 days', copy('-65.43')]);
  for (const text of ['fees 24h', 'fees last 24 hours', 'fees today', 'fees'])
    expect(said(known, text), text).toEqual(['−1.11 USDC', 'Fees in the last 24 hours', copy('-1.11')]);
  for (const text of ['funding 24h', 'funding today', 'funding paid'])
    expect(said(known, text), text).toEqual(['−2.22 USDC', 'Funding in the last 24 hours', copy('-2.22')]);
  // Without a time, or with one of the calendar, the account's own answer stands: a row here would hide it and say another sum (#18697).
  for (const text of [
    'what did I pay in fees?',
    'What did I pay in fees',
    'how much did I pay in fees',
    'what did I pay in funding?',
    'what did I pay in fees today?',
    'what did I pay in fees this week?',
    'what did I pay in funding this week',
    'what did I pay in fees in the last 7 days?',
    'how much did I pay in fees over the past 7 days',
    'what did I pay in funding in the last 7 days',
    'what did I pay in fees 7d',
    'what did I pay in fees 24h',
    'what did I pay in fees last month?',
    'what did I pay in fees yesterday',
    'what did I pay in funding on eth',
    'fees this week',
    'funding this week',
    'fees past week',
    'fees last week',
  ]) {
    known.type(text);
    expect(
      known.read().rows.filter((r) => r.typed),
      text,
    ).toEqual([]);
  }
  // the engine's own sum of the fees is there long before the prices of every coin that `results` waits for
  const quick = new Command({ ...plug, fees: () => live('-7.25') }, { here: () => 'ETH-PERP', open: () => undefined });
  quick.open();
  expect(said(quick, 'fees 30d')).toEqual(['−7.25 USDC', 'Fees in the last 30 days', copy('-7.25')]);

  const loading = boxOf(() => ({ read: () => ({ is: 'loading' }), watch: () => () => undefined })),
    unknown = boxOf(() => ({ read: () => ({ is: 'unknown', why: 'no answer' }), watch: () => () => undefined }));
  for (const [text, note] of [
    ['what did I pay in fees this month?', 'Fees in the last 30 days'],
    ['fees 7d', 'Fees in the last 7 days'],
    ['funding 7d', 'Funding in the last 7 days'],
    ['funding this month', 'Funding in the last 30 days'],
  ] as const) {
    expect(said(loading, text), text).toEqual(['Loading', note, undefined]);
    expect(said(unknown, text), text).toEqual(['Not known right now', note, undefined]);
  }
});

// Catches: a position that no price closes being told as one whose liquidation price couldn't be read (#22185), and the other way round.
it('says that a position has no liquidation price at its size, and "not known" only where it wasn’t read', () => {
  const market = { ...ETH, priceStep: () => '0.1', sizeStep: '0.01' };
  const answer = (own: Partial<Position>, text: string): string | undefined => {
    const position = partial<Position>({ market: ETH.id, side: 'long', size: '0.3', entry: '3000', mark: '3000', ...own });
    const quote = partial<Quote>({ mark: '3000' });
    const box = new Command(
      { ...plug, markets: live([market]), positions: live([position]), quotes: live({ [ETH.id]: quote }), quote: () => live(quote) },
      { here: () => ETH.id, open: () => undefined },
    );
    box.open();
    box.type(text);
    const row = box.read().rows.find((r) => r.typed);
    return row && `${row.title} · ${row.note}`;
  };
  for (const text of ['liquidation price eth', 'liq eth', 'eth liquidation']) {
    expect(answer({ liquidation: null, noLiquidation: true }, text), text).toBe('None at size · Liquidation of your ETH long');
    expect(answer({ liquidation: null }, text), text).toBe('Not known right now · Liquidation of your ETH long');
    expect(answer({ liquidation: null, noLiquidation: true, unread: ['liquidation'] }, text), text).toBe(
      'Not known right now · Liquidation of your ETH long',
    );
  }
  expect(answer({ liquidation: null, noLiquidation: true }, 'eth to liq')).toContain('can’t be liquidated at this size');
  expect(answer({ liquidation: null, noLiquidation: true, unread: ['liquidation'] }, 'eth to liq')).toContain('No liquidation price known');
});

// Catches: "fees 7d" saying "Loading" for as long as it stands there, because the week is only fetched while somebody watches it and the box
// only looked (#18697); each part is right by itself, and a figure that is there from the start never shows it.
it('watches the week an answer is read from while it stands there, and says it when it comes', async () => {
  const now: Record<string, Known<Results>> = {},
    watchers: Record<string, Set<() => void>> = { '1D': new Set(), '1W': new Set(), '1M': new Set() },
    lives = Object.fromEntries(
      Object.entries(watchers).map(([range, all]): [string, Live<Results>] => [
        range,
        {
          read: () => now[range] ?? { is: 'loading' },
          watch: (tell) => {
            all.add(tell);
            return () => void all.delete(tell);
          },
        },
      ]),
    ),
    come = (range: string, sums: Partial<Results>): void => {
      now[range] = { is: 'known', value: partial<Results>(sums), at: 0 };
      for (const tell of watchers[range]!) tell();
    },
    watched = () => Object.keys(watchers).filter((range) => watchers[range]!.size > 0),
    box = new Command(
      {
        ...plug,
        money: partial<Money>({
          results: (range) => lives[range]!,
          moves: live([]),
          mayLeave: live('0'),
          ways: live([]),
          statements: live([]),
        }),
      },
      { here: () => 'ETH-PERP', open: () => undefined },
    ),
    said = () => {
      const row = box.read().rows.find((r) => r.id === 'answer');
      return row && [row.title, row.acts?.find((a) => a.id === 'copy')?.do];
    };
  box.open();
  expect(watched()).toEqual([]);
  box.type('fees 7d');
  expect([said(), watched()]).toEqual([['Loading', undefined], ['1W']]);
  come('1W', { fees: '-4.25', funding: '1.5' });
  await drawn();
  expect(said()).toEqual(['−4.25 USDC', { to: 'copy', text: '-4.25' }]);
  come('1W', { fees: '-5', funding: '1.5' });
  await drawn();
  expect([said(), watchers['1W']!.size]).toEqual([['−5.00 USDC', { to: 'copy', text: '-5' }], 1]);

  // another line and a closed box let go of it: a read nobody looks at would go on for as long as the page is open
  box.type('funding this month');
  expect([said(), watched()]).toEqual([['Loading', undefined], ['1M']]);
  box.type('eth');
  expect(watched()).toEqual([]);
  box.type('fees 7d');
  expect(watched()).toEqual(['1W']);
  box.close();
  expect(watched()).toEqual([]);
  // the same line again in a box that opens again
  box.open();
  box.type('');
  box.type('fees 7d');
  expect(watched()).toEqual(['1W']);
});

// Catches: Enter on an earlier copy question taking a new reading under exactly the same words.
it.each(['typed', 'saved'])('a %s address needs a new press when another reading arrived', async (way) => {
  const address = `0x${'8'.repeat(40)}`;
  let now: CopyNow = { at: 'none' },
    revision = 0;
  const take = vi.fn(async (): Promise<CopyNow> => ({ at: 'none' }));
  const copy = partial<NonNullable<Plug['copy']>>({
    now: { ...live(now), read: () => ({ is: 'known', value: now, at: 0 }) },
    read: async () =>
      (now = {
        at: 'read',
        revision: ++revision,
        found: partial<Found>({ address, at: 1, trades: [] }),
        asks: 'You have traded here.',
        made: null,
        refused: null,
      }),
    copy: take,
  });
  const person = withWallet(address);
  const read = async () => {
    const start = askTrades(copy);
    if (start.to !== 'ask') throw new Error('missing question');
    const work = start.ask.done({ address });
    if (!('to' in work) || work.to !== 'work') throw new Error('missing read');
    await work.run();
  };
  await read();
  const box = new Command({ ...plug, copy, person }, { here: () => null, open: () => undefined, owns: true });
  box.open();
  box.type(way === 'typed' ? address : 'use the trades of');
  const shown = box.read().rows.find((r) => r.title.includes('in place of your account'))!;
  expect(shown).toBeDefined();
  await read();
  box.run(shown);
  expect(take).not.toHaveBeenCalled();
  expect(box.read().hint).toContain('just changed');
});

// Catches: "borrow" that leads to a starting screen, or an account that stands on the desk they are leaving before Home is there.
it('borrows a public account by what somebody types, and goes Home before it shows', async () => {
  vi.stubGlobal('location', { pathname: '/trade/futures', search: '?symbol=ETH-PERP', hash: '' });
  const done: string[] = [];
  const borrow = vi.fn(async () => ({ show: () => void done.push('shown') }));
  const copy = partial<NonNullable<Plug['copy']>>({ now: live<CopyNow>({ at: 'none' }), borrow });
  const app = {
    ...plug,
    look: undefined,
    mode: 'practice' as const,
    copy,
    who: live({ as: 'person' as const, name: null, blocked: null }),
  };
  const box = new Command(partial<Plug>(app), {
    here: () => null,
    open: () => undefined,
    visit: ({ room }) => void done.push(room),
  });
  // The manual has a page about borrowing. It comes a moment after Search opens, and stands under this.
  await bringManual();
  for (const text of [
    'borrow',
    'public account',
    'someone else’s trades',
    "somebody else's trades",
    'borrow a public account',
    'view a public account',
  ]) {
    box.open();
    box.type(text);
    expect(box.read().rows[0], text).toMatchObject({ title: 'View a public account' });
  }
  box.run(box.read().rows[0]!);
  expect(box.read().hint).toContain('takes a few seconds');
  await soon(() => expect(done).toEqual(['home', 'shown']));
  expect(borrow).toHaveBeenCalledWith('/trade/futures?symbol=ETH-PERP');
  expect(box.read().open).toBe(false);
  // What was there before is still found by its own words.
  for (const [text, title] of [
    ['first look', 'First look'],
    ['public address', 'See any account'],
    ['again', 'Again: View a public account, do it'],
  ]) {
    box.open();
    box.type(text!);
    expect(box.read().rows[0], text).toMatchObject({ title });
  }
  // The second time it stands there once, not a second time as "Again".
  box.open();
  box.type('borrow');
  expect(box.read().rows.map((r) => r.title)).not.toContain('Again: View a public account, do it');
  vi.unstubAllGlobals();
});

// Catches: "Leave it first" on Home beside a borrowed account, and nothing that answers to "leave".
it('leaves a borrowed account on Home by its word, and only while one stands there', async () => {
  vi.stubGlobal('location', { origin: 'https://here.example' });
  const went: unknown[] = [];
  const look = vi.fn(async () => ({ address: '', back: '/home' }));
  const found = partial<Found>({ address: null, at: 1, trades: [] });
  let now: CopyNow = { at: 'read', found, asks: null, refused: null, made: null, visiting: true };
  const copy = partial<NonNullable<Plug['copy']>>({
    now: { read: () => ({ is: 'known', value: now, at: 0 }), watch: () => () => undefined },
    desk: (own) => ({ ...own, mode: 'watching', look }),
  });
  const who = live({ as: 'person' as const, name: null, blocked: null });
  const box = new Command(partial<Plug>({ ...plug, look: undefined, mode: 'practice', copy, who }), {
    here: () => null,
    open: () => undefined,
    visit: (to) => void went.push(to),
  });
  box.open();
  box.type('leave');
  expect(box.read().rows[0]).toMatchObject({ title: 'Back to your own account' });
  box.run(box.read().rows[0]!);
  await soon(() => expect(went).toHaveLength(1));
  expect(look).toHaveBeenCalledWith(null);

  now = { at: 'none' };
  box.open();
  box.type('leave');
  expect(box.read().rows.map((r) => r.title)).not.toContain('Back to your own account');
  vi.unstubAllGlobals();
});

// Catches: "Allow trading" offered first on somebody else's account, and a way back by key that ends somewhere else than "Leave".
it('on a borrowed desk offers nothing to get ready, and goes back to the page they came from', async () => {
  const went: unknown[] = [];
  const next = { words: 'Allow trading', start: async () => undefined };
  const borrowed = {} as NonNullable<Plug['borrowed']>;
  const look = vi.fn(async () => ({ address: '', back: '/trade' }));
  const who = live({ as: 'person' as const, name: null, blocked: null, next });
  const box = new Command(partial<Plug>({ ...plug, mode: 'watching', borrowed, look, who }), {
    here: () => null,
    open: () => undefined,
    visit: (to) => void went.push(to),
  });
  vi.stubGlobal('location', { origin: 'https://here.example' });
  box.open();
  expect(box.read().rows.map((r) => r.title)).not.toContain('Allow trading');
  const back = box.read().rows.find((r) => r.title === 'Back to your own account')!;
  box.run(back);
  await soon(() => expect(went).toEqual([{ room: 'markets' }]));
  expect(look).toHaveBeenCalledWith(null);
  vi.unstubAllGlobals();
});

// Catches: the selected “star” action turning into “Stop watching” on a live update, then appearing twice after another press.
it.each(['star', 'unstar'])('keeps the direction of %s through refresh, stale taps and repeated Enter', async (verb) => {
  const add = verb === 'star',
    before = add ? ['BTC-PERP'] : ['BTC-PERP', ETH.id],
    after = add ? ['BTC-PERP', ETH.id] : ['BTC-PERP'];
  let ids = before,
    now = 1000,
    refresh = (): void => {};
  const publish = (next: readonly MarketId[]) => {
    ids = [...next];
    refresh();
  };
  const set = vi.fn(publish);
  const box = new Command(
    {
      ...plug,
      watchlist: {
        read: () => ({ is: 'known', value: ids, at: now }),
        watch: (tell) => {
          refresh = tell;
          return () => {};
        },
        set,
      },
    },
    { here: () => ETH.id, open: () => undefined },
    { now: () => now },
  );
  box.open();
  box.type(verb + ' ETH');
  const selected = () => box.read().rows[box.read().at]!;
  const first = selected();
  expect(first.title).toBe(add ? 'ETH: Watch' : 'ETH: Stop watching');
  box.key({ key: 'Enter' });
  expect(set.mock.calls).toEqual([[after]]);
  const done = selected();
  expect(box.read().rows).toHaveLength(1);
  expect(done.off).toBe(add ? 'Nothing to add.' : 'Nothing to take out.');
  now += UNSEEN + 1;
  box.run(first);
  box.run(done);
  box.key({ key: 'Enter' });
  box.repeat();
  expect(set.mock.calls).toEqual([[after]]);

  // Another tab reverses the change. A tap on the old status must never trigger the newly available action.
  publish(before);
  await drawn();
  now += UNSEEN + 1;
  box.run(done);
  expect(set).toHaveBeenCalledTimes(1);
  expect(box.read().rows).toHaveLength(1);
  expect(selected().title).toBe(first.title);
  box.run(selected());
  expect(set.mock.calls).toEqual([[after], [after]]);
  box.type('ETH');
  const coin = box.read().rows.find((r) => r.id === 'market:' + ETH.id);
  box.run(coin, 'watch');
  box.run(coin, 'watch');
  expect(set.mock.calls.slice(2)).toEqual([[before], [after]]);
  box.close();
});

// Catches: a market put on the watchlist from ⌘K that leaves it again when it couldn't be saved, with nobody told and an "Undo" of what never held (#19374);
// the lists answer with the refusal, and types let whoever asked throw it away.
it('says that a market couldn’t be put on the watchlist, also when the box is closed by then', async () => {
  const refused = { refused: 'next.list_kept', words: 'That wasn’t saved, so nothing changed. Try again.' },
    words = `ETH: ${refused.words}`,
    told = vi.fn(),
    asked: ((is: typeof refused | { done: true }) => void)[] = [],
    set = () => new Promise<typeof refused | { done: true }>((answer) => asked.push(answer)),
    box = new Command({ ...plug, watchlist: { ...live([]), set } }, { here: () => 'ETH-PERP', open: () => undefined, told }),
    press = () => {
      box.type('watch eth');
      const row = box.read().rows.find((r) => /watch/i.test(r.title))!;
      box.run(row);
    };
  box.open();
  press();
  expect(box.read().working).toBe(false);
  asked.shift()!(refused);
  await vi.waitFor(() => expect(box.read().hint).toBe(words));
  box.type('undo');
  expect(box.read().rows.map((r) => r.title)).toContain('Nothing to undo');
  expect(told).not.toHaveBeenCalled();

  press();
  press();
  box.close();
  asked.shift()!(refused);
  asked.shift()!({ done: true });

  box.open();
  press();
  box.close();
  asked.shift()!(refused);
  await vi.waitFor(() => expect(told).toHaveBeenCalledWith(words, false));
  // and nothing was said of the first of the two presses, which no longer stood
  expect(told).toHaveBeenCalledTimes(1);
});

// Catches: a keyboard jump or a filtered action preparing a trade for a different row than the trader selected.
it('keeps the highlighted market through jumps and filtering and dismisses the whole action menu on Shift Escape', () => {
  const markets = Array.from({ length: 9 }, (_, i) => ({ ...ETH, id: `COIN${i}-PERP`, base: `COIN${i}`, name: `Coin ${i}` }));
  const review = vi.fn(),
    open = vi.fn();
  const box = new Command(
    { ...plug, markets: live(markets), watchlist: { ...live(markets.map((m) => m.id)), set: () => undefined } },
    { here: () => markets[0]!.id, open, review },
  );
  box.open();
  const rows = box.read().rows;
  expect(rows.length).toBeGreaterThan(13);
  for (const [key, altKey, index] of [
    ['ArrowDown', true, 5],
    ['PageDown', false, 13],
    ['PageUp', false, 5],
    ['ArrowUp', true, 0],
  ] as const) {
    box.key({ key, altKey });
    box.menu();
    expect(box.read().menu?.row.id).toBe(rows[index]!.id);
    box.key({ key: 'Escape' });
  }
  box.menu(rows[5]!);
  box.menuType('lo coin');
  const menu = box.read().menu!;
  expect(menu.acts.map((a) => a.title)).toEqual([`Long ${rows[5]!.title}…`]);
  box.key({ key: 'Escape', shiftKey: true });
  expect(box.read().open).toBe(false);
  expect(open).not.toHaveBeenCalled();
  expect(review).not.toHaveBeenCalled();
});

// Catches: a new position moving Enter from the selected alert to a close in the same slot.
it('keeps the action by identity when a position arrives and clears selection if the action disappears', async () => {
  let changed = () => {};
  vi.stubGlobal('reportError', (e: unknown) => {
    throw e;
  });
  let positions: Position[] = [];
  const box = new Command(
    {
      ...plug,
      markets: live([{ ...ETH, priceStep: () => '0.1', sizeStep: '0.01' }]),
      positions: {
        read: () => ({ is: 'known', at: 0, value: positions }),
        watch: (f) => {
          changed = f;
          return () => {};
        },
      },
    },
    { here: () => ETH.id, open: vi.fn() },
  );
  box.open('eth');
  const choose = (id: string) => {
    box.menu(box.read().rows.find((r) => r.id === 'market:' + ETH.id)!);
    const index = box.read().menu!.acts.findIndex((a) => a.id === id);
    expect(index).toBeGreaterThanOrEqual(0);
    box.menuChoose(index);
  };
  const selected = () => {
    const menu = box.read().menu!;
    return menu.acts[menu.at]?.id;
  };
  choose('alert');
  positions = [partial<Position>({ market: ETH.id, side: 'long', profit: '1', size: '1', entry: '1700', mark: '1800' })];
  changed();
  await drawn();
  expect(selected()).toBe('alert');
  choose('half');
  positions = [];
  changed();
  await drawn();
  expect(selected()).toBeUndefined();
  box.menuRun();
  expect(box.read().menu).not.toBeNull();
  expect(box.read().step).toBe('list');
  box.close();
});

// Catches: ETH-USDC from a spot row also being an alias for a future priced in USDC.
it('keeps the exact instrument from a spot action when a future is in front', () => {
  const future = { ...ETH, priceStep: () => '0.1', sizeStep: '0.01' };
  const spot = { ...future, kind: 'spot' as const, id: 'ETH-USDC' };
  const look = vi.fn(() => ({ way: 'up' as const, away: null, problem: null }));
  const daily = partial<Daily>({
    alerts: partial<Daily['alerts']>({
      ...live({ list: [], watched: 'always' as const, room: null }),
      ways: partial<Daily['alerts']['ways']>(live([])),
      look,
    }),
    assets: live([]),
    lists: partial<Daily['lists']>(live([])),
    inbox: partial<Daily['inbox']>(live({ list: [], unread: 0 })),
    asset: () => ({ read: () => ({ is: 'loading' }), watch: () => () => undefined }),
    find: () => [],
  });
  const box = new Command(
    { ...plug, markets: live([future, spot, { ...spot, id: 'ETH-USDT', quote: 'USDT' }]), daily },
    { here: () => future.id, open: vi.fn() },
  );
  box.open('eth');
  const coin = box.read().rows.find((r) => r.id === 'market:' + spot.id)!;
  expect(coin).toBeDefined();
  box.run(coin, 'alert');
  expect(box.read().text).toBe('alert ETH-USDC ');
  box.type(box.read().text + '1800');
  expect(look).toHaveBeenLastCalledWith(expect.objectContaining({ market: spot.id }));
  expect(box.read().rows[0]?.title).toContain('ETH coin');
  box.type('alert ETH-PERP 1700');
  expect(look).toHaveBeenLastCalledWith(expect.objectContaining({ market: future.id }));
  box.close();
});

// Catches: one new price running the whole search again for each figure that moved with it, in the middle of whatever somebody was pressing,
// and a press in the moment before that one look which still takes the row of before.
it('looks once for one price, however many figures it moves, and a press before that look meets what is true now', async () => {
  const tell = new Set<() => void>(),
    moving = <T>(value: () => T): Live<T> => ({
      read: () => ({ is: 'known', value: value(), at: 0 }),
      watch: (f) => {
        // one of its own for each figure, as the real ones have
        const own = (): void => f();
        tell.add(own);
        return () => void tell.delete(own);
      },
    }),
    draft: Draft = { do: 'close', market: ETH.id, share: '0.5', kind: 'market' },
    review = vi.fn();
  let held = true;
  const say = vi.fn<NonNullable<Plug['say']>>(() => ({ draft: held ? draft : null, parts: [], problems: [], next: [] })),
    box = new Command(
      { ...plug, say, positions: moving(() => []), orders: moving(() => []), dangers: moving(() => []) },
      { here: () => ETH.id, open: () => undefined, review },
    ),
    price = (): void => {
      for (const f of tell) f();
    };
  box.open();
  box.type('close half');
  await drawn();
  say.mockClear();
  [...tell][0]!();
  await drawn();
  const once = say.mock.calls.length;
  expect(once).toBeGreaterThan(0);
  say.mockClear();
  expect(tell.size).toBeGreaterThanOrEqual(3);
  price();
  await drawn();
  expect(say).toHaveBeenCalledTimes(once);

  const row = box.read().rows[0]!;
  expect(row.id).toBe('line');
  held = false;
  price();
  box.run(row);
  expect(review).not.toHaveBeenCalled();
  held = true;
  await drawn();
  box.close();
});
