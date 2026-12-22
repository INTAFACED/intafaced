// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestSessionProvider } from '../../../session';
import type { VenueOrder, VenuePosition } from '../../venue-api';
import { VenueReadContext, type SharedRead, type VenueReadOverride } from '../../venue/shared-read';
import type { ChartLayers } from '../futures/desk-parts';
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
          <Part id="depth" market={MARKET} venueName="TEST venue" layers={layers()} kept={kept} keep={keep as never} />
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
  it('keeps the best prices beside the middle, with the last trade and the spread between them', async () => {
    await mount();
    expect(prices('ask')).toEqual(['102.5', '101.0']);
    expect(prices('bid')).toEqual(['100.0', '99.0']);
    expect(all('perps-book-total').map((cell) => cell.textContent)).toEqual(['1.75', '0.50', '2.00', '2.25']);
    expect(one('perps-book-last').textContent).toContain('100.5');
    expect(one('perps-book-spread').textContent).toBe('1 (100.0 bps)');
  });

  it('measures the bars of both sides on one scale', async () => {
    await mount();
    const share = (price: string) => Number(rowAt(price).style.getPropertyValue('--dp-share'));
    expect(share('102.5') / share('99')).toBeCloseTo(1.75 / 2.25, 2);
  });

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

  it.each([false, undefined])('claims nothing when the ticket answers %s to a price', async (answered) => {
    toTicket.mockReturnValue(answered);
    await mount();
    await click(keyAt('102.5'));
    expect(one('perps-book-said').querySelector('[role="status"]')?.textContent).toBe('');
  });

  it('names its two keys by what they do to the ticket', async () => {
    await mount();
    expect(one('perps-book-long').getAttribute('aria-label')).toBe('Set the ticket to long on BTC-PERP');
    expect(one('perps-book-short').getAttribute('aria-label')).toBe('Set the ticket to short on BTC-PERP');
  });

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
    await pointer('pointerout', keyAt('101'));
    expect(prices('ask')).toEqual(['102.5', '101.5']);
  });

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

  it('shows the trader’s orders and entry on their own levels', async () => {
    position = { symbol: 'BTC-PERP', side: 'long', size: '2', entryPrice: '99', unrealisedPnl: '3' } as VenuePosition;
    world.orders = [{ symbol: 'BTC-PERP', side: 'buy', price: '100', remaining: '0.3', trigger: null }];
    await mount();
    expect(rowAt('100').querySelector('[data-testid="perps-book-mine"]')?.textContent).toBe('0.30');
    expect(keyAt('100').getAttribute('aria-label')).toContain('Your order: 0.30 BTC');
    expect(rowAt('99').hasAttribute('data-entry')).toBe(true);
    expect(one('perps-book-position').textContent).toBe('Long 2 at 99');
  });

  it('says when one side is empty instead of drawing it', async () => {
    world.asks = [];
    await mount();
    expect(host.textContent).toContain('No sell orders on the venue');
    expect(one('perps-book-spread').textContent).toBe('one side only');
    expect(prices('bid')).toEqual(['100.0', '99.0']);
  });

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

  it('groups prices by the saved step without showing one better than the venue has', async () => {
    await mount(Depth, { group: 2 });
    expect(prices('ask')).toEqual(['103', '101']);
    expect(prices('bid')).toEqual(['100', '99']);
  });
});

describe('the price ladder', () => {
  const axis = () => all('perps-book-price').map((cell) => cell.textContent?.replace(/[^\d.]/g, ''));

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

  it('turns the last trade the way the ladder does, whoever took it', async () => {
    world.prints = [print('t1', '99', '1', 'buy'), print('t0', '100', '1', 'sell')];
    await mount(DepthTape);
    const tape = one('perps-tape-last').parentElement!.dataset.direction;
    await mount(Depth);
    expect([tape, one('perps-book-last').parentElement!.dataset.direction]).toEqual(['down', 'down']);
  });

  it('hides trades under the saved floor, and says so when none is left', async () => {
    world.prints = [print('big', '100.5', '40', 'buy'), ...usual];
    await mount(DepthTape, { from: '1000' });
    expect(rows()).toHaveLength(1);
    await mount(DepthTape, { from: '100000' });
    expect(rows()).toHaveLength(0);
    expect(one('perps-tape-none').textContent).toBe('No trade from 100.0K USDC among the last 10.');
    expect(one('perps-tape-last').textContent).toBe('100.5');
  });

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
