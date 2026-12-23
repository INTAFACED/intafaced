// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiClient } from '../../../../shared/api';
import { TestSessionProvider } from '../../../session';
import type { VenueOrder, VenuePosition } from '../../venue-api';
import { VenueReadContext, useVenueRead, type SharedRead, type VenueReadOverride } from '../../venue/shared-read';
import type { ChartLayers } from '../futures/desk-parts';
import { DeskViewProvider } from '../futures/desk-view';
import { Depth } from './Depth';
import { DepthTape } from './DepthTape';

type Levels = [price: string, amount: string][];
const MARKET = {
  symbol: 'BTC-PERP',
  kind: 'perpetual',
  baseAsset: 'BTC',
  quoteAsset: 'USDC',
  orderTypes: ['limit', 'market'],
  timeInForce: ['GTC'],
  tickSize: '0.5',
  lotSize: '0.01',
  mark: { known: false },
  status: 'trading',
} as never;
const ASKS: Levels = [
  ['101', '0.5'],
  ['102.5', '1.25'],
];
const BIDS: Levels = [
  ['100', '2'],
  ['99', '0.25'],
];

let host: HTMLDivElement;
let root: Root;
let asOf = 0;
let world: { bids: Levels; asks: Levels; prints: object[]; orders: Partial<VenueOrder>[]; live: boolean };
let toTicket: ReturnType<typeof vi.fn<ChartLayers['toTicket']>>;
let keep: ReturnType<typeof vi.fn>;
let position: VenuePosition | null;
let hidden: boolean;

const print = (tradeId: string, price: string, amount: string, takerSide: string | null) => ({
  tradeId,
  symbol: 'BTC-PERP',
  price,
  amount,
  takerSide,
  tradedAt: '2026-12-04T03:00:00.000Z',
});
const levels = (side: Levels) => side.map(([price, amount]) => ({ price, amount }));
const NOTHING: SharedRead<unknown> = { data: null, failure: null, reload: () => undefined, live: false };
let reads: Map<string, SharedRead<unknown>>;
const answer = (value: unknown): SharedRead<unknown> => ({
  data: { venueId: 'sim', asOf: new Date(asOf).toISOString(), test: true, value },
  failure: null,
  reload: () => undefined,
  live: world.live,
});
const publish = () => {
  asOf += 1;
  reads = new Map([
    ['venue-book-20:BTC-PERP', answer({ symbol: 'BTC-PERP', bids: levels(world.bids), asks: levels(world.asks) })],
    ['venue-tape:BTC-PERP', answer(world.prints)],
    ['venue-tape-200:BTC-PERP', answer(world.prints)],
    ['o:0xme', answer(world.orders)],
  ]);
};
const override: VenueReadOverride = (_, key) => reads.get(key ?? '') ?? NOTHING;

const layers = () => ({ toTicket, owner: '0xme', position, positionUnread: false, lines: [], orderLines: [], ticketSide: 'buy' }) as never;
const draw = (Part: typeof Depth | typeof DepthTape, kept: object) =>
  act(async () =>
    root.render(
      <TestSessionProvider value={{ api: { rest: async () => ({ ok: false }) }, userId: null } as never}>
        <VenueReadContext.Provider value={override}>
          <DeskViewProvider value={{ hideBalances: hidden }}>
            <Part id="depth" market={MARKET} venueName="TEST venue" layers={layers()} kept={kept} keep={keep as never} />
          </DeskViewProvider>
        </VenueReadContext.Provider>
      </TestSessionProvider>,
    ),
  );
let shown: [typeof Depth | typeof DepthTape, object] = [Depth, {}];
const mount = async (Part: typeof Depth | typeof DepthTape = Depth, kept: object = {}) => {
  shown = [Part, kept];
  publish();
  await draw(Part, kept);
};
const feed = async (next: Partial<typeof world>) => {
  world = { ...world, ...next };
  publish();
  await draw(...shown);
  await act(async () => void (await vi.advanceTimersByTimeAsync(200)));
};

const all = (id: string) => [...host.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];
const one = (id: string) => all(id)[0]!;
const prices = (side: 'ask' | 'bid') =>
  all('perps-book-row')
    .filter((row) => row.dataset.side === side)
    .map((row) => row.querySelector('button')?.textContent);
const rowAt = (price: string) => all('perps-book-row').find((row) => row.querySelector(`[data-at="${price}"]`))!;
const keyAt = (price: string, pick = '') => rowAt(price).querySelector<HTMLElement>(pick ? `[data-pick="${pick}"]` : 'button')!;
const pointer = (type: string, on: Element) =>
  act(async () => void on.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: 'mouse', button: 0 })));
const click = (on: Element, detail = 1) => act(async () => void on.dispatchEvent(new MouseEvent('click', { bubbles: true, detail })));

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers({ now: Date.parse('2026-12-04T03:00:00.000Z') });
  world = {
    bids: BIDS,
    asks: ASKS,
    prints: [print('t1', '100.5', '0.2', 'buy'), print('t0', '100', '0.2', 'sell')],
    orders: [],
    live: true,
  };
  toTicket = vi.fn(() => true);
  keep = vi.fn();
  position = null;
  hidden = false;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the order book', () => {
  // Catches: asks drawn best first, so the best ask sits farthest from the middle, or a running total that starts at the wrong end; the order of rows is data no type describes.
  it('keeps the best prices beside the middle, with the last trade and the spread between them', async () => {
    await mount();
    expect(prices('ask')).toEqual(['102.5', '101.0']);
    expect(prices('bid')).toEqual(['100.0', '99.0']);
    expect(all('perps-book-total').map((cell) => cell.textContent)).toEqual(['1.75', '0.50', '2.00', '2.25']);
    expect(one('perps-book-last').textContent).toContain('100.5');
    expect(one('perps-book-spread').textContent).toBe('1 (100.0 bps)');
  });

  // Catches: the spread in basis points cut off instead of rounded, so it reads tighter than it is, and a last price coloured as if it said which side traded; both are valid text no type tells apart.
  it('rounds the spread to the nearest tenth and gives the last price no direction', async () => {
    await mount();
    await feed({ bids: [['97', '2']], asks: [['98', '0.5']] });
    expect(one('perps-book-spread').textContent).toBe('1 (103.1 bps)');
    expect(one('perps-book-last').textContent).toBe('100.5');
  });

  // Catches: each side's bars scaled to its own largest level, so a thin side looks as deep as a full one; both scalings are valid numbers, and only the drawn shares tell them apart.
  it('measures the bars of both sides on one scale', async () => {
    await mount();
    const share = (price: string) => Number(rowAt(price).style.getPropertyValue('--dp-share'));
    expect(share('102.5') / share('99')).toBeCloseTo(1.75 / 2.25, 2);
  });

  // Catches: the rounded price on screen sent to the ticket in place of the venue's own, or a click that opens the review; both are strings and flags of the right type.
  it('puts a clicked price on the ticket, exactly, says so, and asks for no review', async () => {
    await mount();
    await click(keyAt('102.5'));
    expect(toTicket).toHaveBeenCalledExactlyOnceWith('buy', { price: '102.5', size: '0.01', review: false });
    expect(one('perps-book-said').querySelector('[role="status"]')?.textContent).toBe(
      'On the BTC-PERP ticket: Long 0.01 BTC at 102.5. Nothing sent.',
    );
    await click(keyAt('99'));
    expect(toTicket).toHaveBeenLastCalledWith('sell', { price: '99', size: '0.01', review: false });
  });

  // Catches: "on the ticket" said although the ticket was busy or belongs to another market; the hand-off may answer nothing at all, which its type allows.
  it.each([false, undefined])('claims nothing when the ticket answers %s to a price', async (answered) => {
    toTicket.mockReturnValue(answered);
    await mount();
    await click(keyAt('102.5'));
    expect(one('perps-book-said').querySelector('[role="status"]')?.textContent).toBe('');
  });

  // Catches: the Long and Short keys named only by their one word, so a screen reader hears no market and the signed-out journey loses them; a name is free text to every type.
  it('names its two keys by what they do to the ticket', async () => {
    await mount();
    expect(one('perps-book-long').getAttribute('aria-label')).toBe('Set the ticket to long on BTC-PERP');
    expect(one('perps-book-short').getAttribute('aria-label')).toBe('Set the ticket to short on BTC-PERP');
  });

  // Catches: a new best price sliding a row under a finger about to click, or sizes frozen along with the prices; it takes a second read arriving mid-hover.
  it('holds every price still while the pointer is on the book, keeps its sizes live, and follows again after', async () => {
    await mount();
    await pointer('pointerover', keyAt('101'));
    await feed({
      asks: [
        ['101.5', '3'],
        ['102.5', '4'],
      ],
    });
    expect(prices('ask')).toEqual(['102.5', '101.0']);
    expect(rowAt('101').querySelector('[data-testid="perps-book-amount"]')?.textContent).toBe('0');
    expect(rowAt('102.5').querySelector('[data-testid="perps-book-amount"]')?.textContent).toBe('4.00');
    expect(rowAt('102.5').querySelector<HTMLElement>('[data-testid="perps-book-amount"]')?.dataset.size).toBe('4');
    await pointer('pointerout', keyAt('101'));
    expect(prices('ask')).toEqual(['102.5', '101.5']);
  });

  // Catches: the price at release used instead of the one pressed when the row changes in between; both are real prices, so nothing else can tell.
  it('uses the price that was pressed, even when the row shows another one at release', async () => {
    await mount();
    const key = keyAt('101');
    await act(async () => void key.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch', button: 0 })));
    await feed({ asks: [['104', '1']] });
    await click(
      all('perps-book-row')
        .find((row) => row.dataset.side === 'ask')!
        .querySelector('button')!,
    );
    expect(toTicket).toHaveBeenCalledWith('buy', expect.objectContaining({ price: '101' }));
  });

  // Catches: an own order drawn on the other side or a level away, or the entry not shown at all; the marks are plain text beside the right sizes.
  it('shows the trader’s orders and entry on their own levels', async () => {
    position = { symbol: 'BTC-PERP', side: 'long', size: '2', entryPrice: '99', unrealisedPnl: '3' } as VenuePosition;
    world.orders = [{ symbol: 'BTC-PERP', side: 'buy', price: '100', remaining: '0.3', trigger: null }];
    await mount();
    expect(rowAt('100').querySelector('[data-testid="perps-book-mine"]')?.textContent).toBe('0.30');
    expect(keyAt('100').getAttribute('aria-label')).toContain('Your order: 0.30 BTC');
    expect(rowAt('99').hasAttribute('data-entry')).toBe(true);
    expect(one('perps-book-position').textContent).toBe('Long 2 at 99');
  });

  // Catches: privacy mode leaving the entry price, an own order's size or the row the trader entered at on screen, in either view; each is plain text no type marks as private.
  it.each(['book', 'ladder'])('shows none of the trader’s own figures in the %s while balances are hidden', async (view) => {
    position = { symbol: 'BTC-PERP', side: 'long', size: '2', entryPrice: '99', unrealisedPnl: '3' } as VenuePosition;
    world.orders = [{ symbol: 'BTC-PERP', side: 'buy', price: '100', remaining: '0.3', trigger: null }];
    hidden = true;
    await mount(Depth, { view });
    expect(one('perps-book-position').textContent).toBe('Long •••••• at ••••••');
    expect(one('perps-book-open-pnl').textContent).toBe('••••••');
    expect(all('perps-book-mine')).toHaveLength(0);
    expect(host.querySelectorAll('[data-entry]')).toHaveLength(0);
    expect(host.textContent).not.toContain('0.30');
  });

  // Catches: the ladder's last price drawn as a key that does nothing, because its handlers sit on the table under it; the key is enabled and named either way.
  it('fills the ticket from the ladder’s last price', async () => {
    await mount(Depth, { view: 'ladder' });
    await click(one('perps-book-last'));
    expect(toTicket).toHaveBeenCalledWith('buy', expect.objectContaining({ price: '100.5', review: false }));
  });

  // Catches: an empty side drawn as blank rows with a made-up spread, which looks like a book still loading; an empty list is a valid read.
  it('says when one side is empty instead of drawing it', async () => {
    world.asks = [];
    await mount();
    expect(host.textContent).toContain('No sell orders on the venue');
    expect(one('perps-book-spread').textContent).toBe('one side only');
    expect(prices('bid')).toEqual(['100.0', '99.0']);
  });

  // Catches: a book that stopped still reading Live, and a click on its old price that doesn't say so; the last read stays valid for ever.
  it('says how old the book is when it stops, and on a price taken from it', async () => {
    await mount();
    expect(one('perps-book-as-of').textContent).toBe('Live');
    await act(async () => void (await vi.advanceTimersByTimeAsync(12_000)));
    expect(one('perps-book-as-of').textContent).toBe('No update for 12 s');
    await click(keyAt('101'));
    expect(one('perps-book-said').textContent).toContain('a price 12 s old');
    await feed({ asks: [['101', '0.6']] });
    expect(one('perps-book-as-of').textContent).toBe('Live');
  });

  // Catches: unchanged book figures advancing only the read clock, then stopping: re-renders must not reset the quiet age back to Live.
  it('stays stale after identical figures advance only the read clock and the feed then stops', async () => {
    let stamp = 0;
    let stop = false;
    const book = { symbol: 'BTC-PERP', bids: levels(BIDS), asks: levels(ASKS) };
    const loadBook = vi.fn(async () => {
      if (stop) return { ok: false as const, reason: 'unreachable' as const, message: 'stopped' };
      stamp += 2_000;
      return { ok: true as const, data: { venueId: 'sim', asOf: new Date(stamp).toISOString(), test: true, value: book } };
    });
    const session = { api: createApiClient(), userId: null };
    function LiveClockDepth() {
      const read: SharedRead<unknown> = useVenueRead(loadBook, 'venue-book-20:BTC-PERP', 2_000);
      return (
        <VenueReadContext.Provider value={(_, key) => (key === 'venue-book-20:BTC-PERP' ? read : NOTHING)}>
          <DeskViewProvider value={{ hideBalances: false }}>
            <Depth id="depth" market={MARKET} venueName="TEST venue" layers={layers()} kept={{}} keep={() => undefined} />
          </DeskViewProvider>
        </VenueReadContext.Provider>
      );
    }
    await act(async () =>
      root.render(
        <TestSessionProvider value={session}>
          <LiveClockDepth />
        </TestSessionProvider>,
      ),
    );
    await act(async () => void (await Promise.resolve()));
    // Advance once so identical book figures move only the read clock past data.asOf.
    await act(async () => void (await vi.advanceTimersByTimeAsync(2_000)));
    expect(one('perps-book-as-of').textContent).toBe('Read every 2 s');

    stop = true;
    await act(async () => void (await vi.advanceTimersByTimeAsync(12_000)));
    expect(one('perps-book-as-of').textContent).toBe('No update for 12 s');
    await act(async () => void (await vi.advanceTimersByTimeAsync(2_000)));
    expect(one('perps-book-as-of').textContent).toBe('No update for 14 s');
  });

  // Catches: the saved group ignored, or asks rounded down so the book shows a better price than the venue has; a rounded price is still a price.
  it('groups prices by the saved step without showing one better than the venue has', async () => {
    await mount(Depth, { group: 2 });
    expect(prices('ask')).toEqual(['103', '101']);
    expect(prices('bid')).toEqual(['100', '99']);
  });
});

describe('the price ladder', () => {
  const axis = () => all('perps-book-price').map((cell) => cell.textContent?.replace(/[^\d.]/g, ''));

  // Catches: the ladder recentring on every move, so prices run past the pointer, or its left side selling; both draw a complete ladder.
  it('keeps each price on its row while the market moves a little, and buys or sells at any row', async () => {
    await mount(Depth, { view: 'ladder', group: 1 });
    const before = axis();
    expect(before).toContain('101.5');
    await feed({ asks: [['101.5', '1']] });
    expect(axis()).toEqual(before);
    await click(keyAt('99.5', 'buy'));
    expect(toTicket).toHaveBeenCalledWith('buy', { price: '99.5', size: '0.01', review: false });
    await click(keyAt('101.5', 'sell'));
    expect(toTicket).toHaveBeenLastCalledWith('sell', expect.objectContaining({ price: '101.5' }));
  });

  // Catches: the ladder following although the trader turned that off, or a key that doesn't say where the market went; the choice is one saved flag.
  it('stays put when the market leaves if asked to, says where it went, and recentres on request', async () => {
    await mount(Depth, { view: 'ladder', group: 1, follow: false });
    const before = axis();
    await feed({ bids: [['120', '1']], asks: [['121', '1']] });
    expect(axis()).toEqual(before);
    const centre = one('perps-book-centre');
    expect(centre.getAttribute('aria-label')).toBe('The market is above this view, at 120.5. Centre on it');
    await click(centre);
    expect(axis()).toContain('120.5');
  });

  // Catches: the ladder jumping to the market while the trader is about to click; it needs a move and a pointer together.
  it('recentres by itself when the market leaves, but never under the pointer', async () => {
    await mount(Depth, { view: 'ladder', group: 1 });
    const before = axis();
    await pointer('pointerover', keyAt('101', 'buy'));
    await feed({ bids: [['120', '1']], asks: [['121', '1']] });
    expect(axis()).toEqual(before);
    await pointer('pointerout', keyAt('101', 'buy'));
    expect(axis()).toContain('120.5');
  });
});

describe('the trades tape', () => {
  const usual = Array.from({ length: 9 }, (_, i) => print(`u${i}`, '100', '1', i % 2 ? 'buy' : 'sell'));
  const rows = () => all('perps-tape-row');

  // Catches: a trade's side told by colour alone, or a large trade that looks like the rest; colour and marks are styles no type sees.
  it('says in words who took each trade, and marks the large one', async () => {
    world.prints = [print('big', '100.5', '40', 'buy'), ...usual];
    await mount(DepthTape);
    expect(rows()).toHaveLength(10);
    expect(rows()[0]!.dataset.large).toBe('true');
    expect(rows()[0]!.textContent).toContain('Buyer took the offer. Large trade');
    expect(rows()[1]!.dataset.large).toBeUndefined();
    expect(rows()[1]!.textContent).toContain('▼');
    expect(rows()[1]!.textContent).toContain('Seller hit the bid');
  });

  // Catches: one last trade drawn green in one panel and red in the other, or with an arrow in only one; each part is right alone.
  it('draws the last trade as plainly as the book does, whoever took it', async () => {
    world.prints = [print('t2', '99', '1', 'buy'), print('t1', '99', '1', 'buy'), print('t0', '100', '1', 'sell')];
    await mount(DepthTape);
    const tape = one('perps-tape-last').parentElement!;
    const drawn = [tape.textContent, tape.dataset.direction];
    await mount(Depth);
    const book = one('perps-book-last').parentElement!;
    expect(drawn).toEqual(['Last99', undefined]);
    expect([book.textContent, book.dataset.direction]).toEqual(['Last99', undefined]);
  });

  // Catches: a floor that hides every trade and leaves an empty tape with no word, or takes the last trade away with the small ones; an empty list is valid.
  it('hides trades under the saved floor, and says so when none is left', async () => {
    world.prints = [print('big', '100.5', '40', 'buy'), ...usual];
    await mount(DepthTape, { from: '1000' });
    expect(rows()).toHaveLength(1);
    await mount(DepthTape, { from: '100000' });
    expect(rows()).toHaveLength(0);
    expect(one('perps-tape-none').textContent).toBe('No trade from 100.0K USDC among the last 10.');
    expect(one('perps-tape-last').textContent).toBe('100.5');
  });

  // Catches: new trades pushing the rows down while one is being read, with nothing saying they came; it needs trades arriving mid-hover.
  it('holds still under the pointer and counts what came in', async () => {
    world.prints = usual;
    await mount(DepthTape);
    await pointer('pointerover', rows()[0]!.querySelector('button')!);
    await feed({ prints: [print('new', '101', '1', 'buy'), ...usual] });
    expect(rows()).toHaveLength(9);
    expect(one('perps-tape-state').textContent).toBe('1 new trade');
    await pointer('pointerout', rows()[0]!.querySelector('button')!);
    expect(rows()).toHaveLength(10);
  });
});
