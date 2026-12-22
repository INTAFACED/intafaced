// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket, VenueUp } from '../../venue-api';
import { VenueFuturesDesk, WithLayers, type DeskParts } from '../futures/VenueFuturesDesk';
import { BookColumn } from './PerpsChart';
import { useSettingsKey, useTradingKeys } from './trading-keys';
import { DeskViewProvider, type DeskEvents } from '../futures/desk-view';
import { recordedVenueAccount } from '../../../../shared/recorded-venue.testkit';
import { savePreferences } from '../../../../shared/preferences';
import { deskSounds } from './desk-sounds';
import type { DeskKeys as DeskKeyBindings, DeskOrderDefaults } from '@intafaced/contracts/desk-settings-preferences';
import { TestSessionProvider } from '../../../session';
import { TestVenueProvider } from '../../venue/venue.testkit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ASOF = '2026-11-25T00:00:00Z';
const mockState: {
  markets: VenueMarket[];
  bookRead: boolean;
  best: { bid: string | null; ask: string | null };
  unpolled: string[];
} = { markets: [], best: { bid: '89990', ask: '90000' }, unpolled: [], bookRead: true };
const preview = vi.fn();
const bestPrices = vi.fn();
const run = vi.fn();
const held = { positions: [] as unknown[], fills: [] as unknown[] };

const bestOf = (symbol: string) => (symbol === 'ETH-PERP' ? { bid: '2999', ask: '3000' } : mockState.best);
const emptyRead = { data: { asOf: ASOF, value: [] }, failure: null, reload: vi.fn() };
const venueApiProps = () => ({
  preview,
  bestPrices,
  markets: async () => ({ ok: true, data: { asOf: ASOF, value: mockState.markets } }),
  positions: async () => ({ ok: true, data: { asOf: ASOF, value: held.positions } }),
  openOrders: async () => ({ ok: true, data: { asOf: ASOF, value: [] } }),
  protections: async () => ({ ok: true, data: { protections: [] } }),
});
const venueAccountProps = () => ({
  balances: emptyRead,
  positions: { ...emptyRead, data: { asOf: ASOF, value: held.positions } },
  openOrders: emptyRead,
  fills: { ...emptyRead, data: { asOf: ASOF, value: held.fills } },
});

const STATUS: VenueUp = {
  enabled: true,
  available: true,
  venue: { id: 'hyperliquid', displayName: 'TEST Venue', proofLevel: 'simulator' },
  chainId: 84532,
  builder: null,
  test: true,
  routes: false,
};

const BTC: VenueMarket = {
  symbol: 'BTC-PERP',
  kind: 'perpetual',
  baseAsset: 'BTC',
  quoteAsset: 'USDC',
  orderTypes: ['market', 'limit'],
  timeInForce: ['GTC', 'IOC'],
  marginModes: ['isolated'],
  maxLeverageBps: 100000,
  tickSize: '1',
  lotSize: '0.001',
  makerFeeBps: { known: true, value: '1' },
  takerFeeBps: { known: true, value: '3' },
  listedBy: { known: true, value: { kind: 'venue', name: 'TEST Venue' } },
  oracleRule: { known: false },
  markRule: { known: false },
  tradingHours: { known: true, value: '24/7' },
  feed: { known: false },
  session: { known: false },
  contractSize: { known: true, value: '1' },
  mark: { known: true, value: '90000' },
  funding: { known: false },
};

let host: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  sessionStorage.clear();
  vi.setSystemTime(new Date(ASOF));
  host = document.createElement('div');
  document.body.append(host);
  mockState.markets = [BTC];
  mockState.best = { bid: '89990', ask: '90000' };
  mockState.unpolled = [];
  mockState.bookRead = true;
  held.positions = [];
  preview.mockReset();
  run.mockReset();
  bestPrices.mockReset();
  bestPrices.mockImplementation(async (symbol: string) => ({
    ok: true,
    data: { asOf: ASOF, value: { symbol, ...bestOf(symbol) }, slippageCapBps: { known: true, value: '50' } },
  }));
  preview.mockResolvedValue({
    ok: true,
    data: {
      asOf: ASOF,
      value: {
        symbol: 'BTC-PERP',
        kind: 'perpetual',
        lock: { asset: 'USDC', amount: '9.045' },
        role: 'taker',
        venueFee: { known: true, value: { asset: 'USDC', amount: '0.027' } },
        builderFee: { known: true, value: { asset: 'USDC', amount: '0' } },
        perpetual: {
          leverageBps: 100000,
          marginMode: 'isolated',
          initialMargin: { known: true, value: '9.045' },
          liquidationPrice: { known: false },
        },
      },
    },
  });
});

afterEach(() => {
  vi.useRealTimers();
  savePreferences({ deskKeys: true });
  if (root) {
    const mounted = root;
    root = null;
    act(() => mounted.unmount());
  }
  host.remove();
});

const [position] = (await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 3 })).positions;
if (position?.side !== 'long') throw new Error('Expected a recorded long position');
const LONG = {
  ...position,
  symbol: 'BTC-PERP',
  size: '0.01',
  entryPrice: '89000',
  markPrice: '90000',
  unrealisedPnl: '10',
  liquidationPrice: { known: false },
  leverageBps: 100000,
  marginMode: 'isolated',
};

function Frame({ parts, bound }: { parts: DeskParts; bound?: DeskKeyBindings }) {
  useTradingKeys(parts.keys, bound);
  return (
    <>
      {parts.totals}
      {parts.ticket}
      <WithLayers parts={parts} shown={parts.market}>
        {(layers) => <BookColumn id="book" market={parts.market} venueName="TEST Venue" layers={layers} />}
      </WithLayers>
    </>
  );
}

function render(events?: DeskEvents, orders: DeskOrderDefaults = {}, bound?: DeskKeyBindings) {
  root ??= createRoot(host);
  const mounted = root;
  const frame = (p: DeskParts) => <Frame parts={p} bound={bound} />;
  act(() =>
    mounted.render(
      <TestVenueProvider
        owner="0x1111111111111111111111111111111111111111"
        risk
        resource
        wallet={{}}
        account={venueAccountProps()}
        actions={{ run, resend: vi.fn() }}
        api={venueApiProps()}
        read={(_fn: unknown, key: string) => {
          if (key === 'venue-markets') return { data: { asOf: ASOF, value: mockState.markets }, failure: null, reload: vi.fn() };
          if (key.startsWith('venue-book:') && mockState.bookRead)
            return {
              data: {
                asOf: ASOF,
                value: {
                  symbol: key.slice('venue-book:'.length),
                  asks: [{ price: mockState.best.ask!, amount: '1' }],
                  bids: [{ price: mockState.best.bid!, amount: '1' }],
                },
              },
              failure: null,
              reload: vi.fn(),
            };
          if (key === 'venue-gated-list')
            return {
              data: { asOf: ASOF, value: [{ symbol: 'BTC-PERP', open: true, code: null, message: null, blockers: [] }] },
              failure: null,
              reload: vi.fn(),
            };
          if (key.startsWith('best:') && !mockState.unpolled.includes(key.slice('best:'.length)))
            return {
              data: {
                asOf: ASOF,
                value: { symbol: key.slice('best:'.length), ...bestOf(key.slice('best:'.length)) },
                slippageCapBps: { known: true, value: '50' },
              },
              failure: null,
              reload: vi.fn(),
            };
          return { data: null, failure: null, reload: vi.fn() };
        }}
      >
        <TestSessionProvider value={{ api: {}, userId: null }}>
          <DeskViewProvider value={{ hideBalances: false, orders, events }}>
            <VenueFuturesDesk mode={{ mode: 'on', status: STATUS, reload: vi.fn() }} symbol="BTC-PERP" frame={frame} />
          </DeskViewProvider>
        </TestSessionProvider>
      </TestVenueProvider>,
    ),
  );
}

const ticket = () => host.querySelector<HTMLElement>('[data-testid="venue-ticket"]')!;
const field = (label: string) => {
  const named = [...ticket().querySelectorAll('label')].find((l) => l.textContent?.trim() === label)!;
  return document.getElementById(named.htmlFor) as HTMLInputElement;
};
const size = () => field('Size (BTC)');
const button = (scope: ParentNode, text: string) =>
  [...scope.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text);
const review = () => document.querySelector<HTMLElement>('[data-testid="venue-review"]');
const typesGroup = () => ticket().querySelector<HTMLElement>('[data-testid="venue-order-types"]')!;
const flatten = () => button(host, 'Flatten everything')!;

async function type(value: string) {
  const input = size();
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function key(code: string, opts: { shift?: boolean; on?: EventTarget; up?: boolean } = {}) {
  await act(async () => {
    const e = new KeyboardEvent(opts.up ? 'keyup' : 'keydown', {
      code,
      key: code.slice(3).toLowerCase(),
      shiftKey: opts.shift ?? false,
      bubbles: true,
      cancelable: true,
    });
    (opts.on ?? document.body).dispatchEvent(e);
  });
}

async function confirm(label: string) {
  await act(async () => {
    button(review()!, label)!.click();
  });
}

describe('the perp desk’s trading keys fill the ticket and open its review, never send', () => {
  it('B fills a market buy at the size typed and opens its review; only the review’s confirm sends', async () => {
    render();
    await type('0.002');
    await key('KeyB');
    expect(preview).toHaveBeenCalledTimes(1);
    expect(preview.mock.calls[0]![1]).toMatchObject({ symbol: 'BTC-PERP', side: 'buy', type: 'market', amount: '0.002' });
    expect(typesGroup().dataset.value).toBe('market');
    expect(review()).not.toBeNull();
    expect(run).not.toHaveBeenCalled();
    run.mockResolvedValue({ kind: 'rejected', reason: 'TEST: not sent on' });
    await confirm('Open long');
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]![0]).toMatchObject({ kind: 'place_order', side: 'buy', type: 'market', amount: '0.002' });
  });

  it('S fills a market sell and opens its review; nothing is sent', async () => {
    render();
    await type('0.003');
    await key('KeyS');
    expect(preview).toHaveBeenCalledTimes(1);
    expect(preview.mock.calls[0]![1]).toMatchObject({ side: 'sell', type: 'market', amount: '0.003' });
    expect(review()).not.toBeNull();
    expect(run).not.toHaveBeenCalled();
  });

  it('Shift+B fills a limit buy at the ask and opens its review; nothing is sent', async () => {
    render();
    await type('0.002');
    await key('KeyB', { shift: true });
    expect(preview).toHaveBeenCalledTimes(1);
    expect(preview.mock.calls[0]![1]).toMatchObject({ side: 'buy', type: 'limit', price: '90000', amount: '0.002' });
    expect(field('Price').value).toBe('90000');
    expect(typesGroup().dataset.value).toBe('limit');
    expect(review()).not.toBeNull();
    expect(run).not.toHaveBeenCalled();
  });

  const limitKey = () => host.querySelector<HTMLButtonElement>('[data-testid="perps-book-long-limit"]')!;
  const bookSize = () => host.querySelector<HTMLInputElement>('[data-testid="perps-book-size"] input')!;

  it("the book's Long limit key fills a long limit at the price it shows with the book's size and opens its review; nothing is sent", async () => {
    render();
    const shown = host.querySelector('[data-testid="perps-book-long-limit-price"]')!.textContent;
    expect(shown).toBe('90,000');
    expect(limitKey().disabled).toBe(false);
    expect(limitKey().getAttribute('aria-label')).toBe('Set the ticket to a long limit on BTC-PERP at 90,000');
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(bookSize(), '0.005');
      bookSize().dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => limitKey().click());
    expect(preview).toHaveBeenCalledTimes(1);
    expect(preview.mock.calls[0]![1]).toMatchObject({ side: 'buy', type: 'limit', price: '90000', amount: '0.005' });
    expect(ticket().querySelector('[data-lit-part="sides"] button[aria-pressed="true"]')?.textContent).toBe('Long');
    expect(typesGroup().dataset.value).toBe('limit');
    expect(field('Price').value).toBe('90000');
    expect(size().value).toBe('0.005');
    expect(review()).not.toBeNull();
    expect(run).not.toHaveBeenCalled();
  });

  it("the book's Long limit key takes Shift+B's price under Post only: the bid it rests at", async () => {
    mockState.markets = [{ ...BTC, timeInForce: ['GTC', 'IOC', 'ALO'] }];
    render(undefined, { timeInForce: 'ALO' });
    expect(host.querySelector('[data-testid="perps-book-long-limit-price"]')!.textContent).toBe('89,990');
    await act(async () => limitKey().click());
    expect(preview.mock.calls[0]![1]).toMatchObject({ side: 'buy', type: 'limit', price: '89990', timeInForce: 'ALO' });
    expect(run).not.toHaveBeenCalled();
  });

  it("the book's Long limit key follows the time in force chosen on the ticket: Post only at the bid, Good till cancelled at the ask", async () => {
    mockState.markets = [{ ...BTC, timeInForce: ['GTC', 'IOC', 'ALO'] }];
    render(undefined, { timeInForce: 'GTC' });
    const shown = () => host.querySelector('[data-testid="perps-book-long-limit-price"]')!.textContent;
    const tif = () => ticket().querySelector<HTMLSelectElement>('[data-testid="venue-ticket-tif"] select')!;
    const choose = (value: string) =>
      act(() => {
        tif().value = value;
        tif().dispatchEvent(new Event('change', { bubbles: true }));
      });
    expect(shown()).toBe('90,000');
    choose('ALO');
    expect(shown()).toBe('89,990');
    expect(limitKey().getAttribute('aria-label')).toBe('Set the ticket to a long limit on BTC-PERP at 89,990');
    await act(async () => limitKey().click());
    expect(preview).toHaveBeenCalledTimes(1);
    expect(preview.mock.calls[0]![1]).toMatchObject({ side: 'buy', type: 'limit', price: '89990', timeInForce: 'ALO' });
    expect(field('Price').value).toBe('89990');
    expect(run).not.toHaveBeenCalled();
    choose('GTC');
    expect(shown()).toBe('90,000');
    await act(async () => limitKey().click());
    expect(preview).toHaveBeenCalledTimes(2);
    expect(preview.mock.calls[1]![1]).toMatchObject({ side: 'buy', type: 'limit', price: '90000', timeInForce: 'GTC' });
    expect(field('Price').value).toBe('90000');
    expect(run).not.toHaveBeenCalled();
  });

  it('with the book unread the Long limit key is disabled and its title says why; pressing it does nothing', async () => {
    mockState.bookRead = false;
    render();
    expect(limitKey().disabled).toBe(true);
    expect(limitKey().title).toBe('No limit price: the book is not read from the venue');
    await act(async () => limitKey().click());
    expect(preview).not.toHaveBeenCalled();
    expect(review()).toBeNull();
    expect(run).not.toHaveBeenCalled();
  });

  it('Shift+S fills a limit sell at the bid and opens its review; nothing is sent', async () => {
    render();
    await type('0.004');
    await key('KeyS', { shift: true });
    expect(preview).toHaveBeenCalledTimes(1);
    expect(preview.mock.calls[0]![1]).toMatchObject({ side: 'sell', type: 'limit', price: '89990', amount: '0.004' });
    expect(field('Price').value).toBe('89990');
    expect(review()).not.toBeNull();
    expect(run).not.toHaveBeenCalled();
  });

  it('Shift+B with no ask on the book names it and asks nothing of the venue', async () => {
    mockState.best = { bid: '89990', ask: null };
    render();
    await type('0.002');
    await key('KeyB', { shift: true });
    expect(ticket().textContent).toContain('There is no ask on the book to buy at. Enter a price.');
    expect(preview).not.toHaveBeenCalled();
    expect(review()).toBeNull();
    expect(run).not.toHaveBeenCalled();
  });

  it('Post only by default: Shift+B reviews and sends a limit buy at the bid with ALO', async () => {
    mockState.markets = [{ ...BTC, timeInForce: ['GTC', 'IOC', 'ALO'] }];
    render(undefined, { timeInForce: 'ALO' });
    await type('0.002');
    await key('KeyB', { shift: true });
    expect(preview).toHaveBeenCalledTimes(1);
    expect(preview.mock.calls[0]![1]).toMatchObject({ side: 'buy', type: 'limit', price: '89990', timeInForce: 'ALO' });
    expect(field('Price').value).toBe('89990');
    expect(run).not.toHaveBeenCalled();
    run.mockResolvedValue({ kind: 'rejected', reason: 'TEST: not sent on' });
    await confirm('Open long');
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]![0]).toMatchObject({ kind: 'place_order', side: 'buy', type: 'limit', price: '89990', timeInForce: 'ALO' });
  });

  it('Post only by default: Shift+S reviews and sends a limit sell at the ask with ALO', async () => {
    mockState.markets = [{ ...BTC, timeInForce: ['GTC', 'IOC', 'ALO'] }];
    render(undefined, { timeInForce: 'ALO' });
    await type('0.004');
    await key('KeyS', { shift: true });
    expect(preview).toHaveBeenCalledTimes(1);
    expect(preview.mock.calls[0]![1]).toMatchObject({ side: 'sell', type: 'limit', price: '90000', timeInForce: 'ALO' });
    expect(field('Price').value).toBe('90000');
    run.mockResolvedValue({ kind: 'rejected', reason: 'TEST: not sent on' });
    await confirm('Open short');
    expect(run.mock.calls[0]![0]).toMatchObject({ kind: 'place_order', side: 'sell', type: 'limit', price: '90000', timeInForce: 'ALO' });
  });

  it('Post only with no bid on the book: Shift+B names the missing bid and asks nothing of the venue', async () => {
    mockState.markets = [{ ...BTC, timeInForce: ['GTC', 'IOC', 'ALO'] }];
    mockState.best = { bid: null, ask: '90000' };
    render(undefined, { timeInForce: 'ALO' });
    await type('0.002');
    await key('KeyB', { shift: true });
    expect(ticket().textContent).toContain('There is no bid on the book for a post-only buy to rest at. Enter a price.');
    expect(preview).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it('Good till cancelled by default on a market that offers Post only: Shift+B and Shift+S keep the ask and the bid', async () => {
    mockState.markets = [{ ...BTC, timeInForce: ['GTC', 'IOC', 'ALO'] }];
    render(undefined, { timeInForce: 'GTC' });
    await type('0.002');
    await key('KeyB', { shift: true });
    expect(preview.mock.calls[0]![1]).toMatchObject({ side: 'buy', type: 'limit', price: '90000', timeInForce: 'GTC' });
    await act(async () => button(review()!, 'Back')!.click());
    await key('KeyS', { shift: true });
    expect(preview.mock.calls[1]![1]).toMatchObject({ side: 'sell', type: 'limit', price: '89990', timeInForce: 'GTC' });
  });

  it('B, S and F typed inside the size field change nothing', async () => {
    held.positions = [LONG];
    render();
    await type('0.002');
    vi.useFakeTimers();
    try {
      for (const code of ['KeyB', 'KeyS', 'KeyF']) {
        await key(code, { on: size() });
        await key(code, { on: size(), shift: true });
      }
      expect(flatten().hasAttribute('data-holding')).toBe(false);
      await act(async () => void vi.advanceTimersByTime(2000));
    } finally {
      vi.useRealTimers();
    }
    expect(size().value).toBe('0.002');
    expect(button(ticket(), 'Review long')).toBeTruthy();
    expect(preview).not.toHaveBeenCalled();
    expect(review()).toBeNull();
    expect(run).not.toHaveBeenCalled();
  });

  it('a letter that picks from an open menu or list trades nothing; a tick box or a slider in focus takes no letters, so B still trades', async () => {
    render();
    await type('0.002');
    const put = (html: string) => {
      const box = document.createElement('div');
      box.innerHTML = html;
      host.append(box);
      return box.querySelector<HTMLElement>('[data-at]')!;
    };
    const picking = [
      '<div role="menu"><button role="menuitem" data-at>Buy</button></div>',
      '<ul role="listbox"><li role="option" tabindex="0" data-at>BTC</li></ul>',
      '<button role="combobox" aria-expanded="true" data-at>Market</button>',
    ];
    for (const html of picking) {
      const at = put(html);
      await key('KeyB', { on: at });
      expect(preview, html).not.toHaveBeenCalled();
      at.closest('div')!.remove();
    }
    let trades = 0;
    for (const html of ['<input type="checkbox" data-at />', '<input type="range" data-at />']) {
      const at = put(html);
      await key('KeyB', { on: at });
      trades += 1;
      expect(preview, html).toHaveBeenCalledTimes(trades);
      expect(review()).not.toBeNull();
      await act(async () => review()!.querySelector<HTMLButtonElement>('button')!.click());
      if (review()) break;
    }
    expect(run).not.toHaveBeenCalled();
  });

  it('a key does nothing while a dialog is open', async () => {
    render();
    await type('0.002');
    await key('KeyB');
    expect(review()).not.toBeNull();
    await key('KeyS', { shift: true });
    expect(preview).toHaveBeenCalledTimes(1);
    expect(run).not.toHaveBeenCalled();
  });

  it('with the single keys turned off, B, S, Shift+B, Shift+S and F open no review, start no hold and send nothing', async () => {
    held.positions = [LONG];
    savePreferences({ deskKeys: false });
    render();
    await type('0.002');
    vi.useFakeTimers();
    try {
      for (const code of ['KeyB', 'KeyS', 'KeyF']) {
        await key(code);
        await key(code, { shift: true });
      }
      expect(flatten().hasAttribute('data-holding')).toBe(false);
      await act(async () => void vi.advanceTimersByTime(2000));
      await key('KeyF', { up: true });
    } finally {
      vi.useRealTimers();
    }
    expect(preview).not.toHaveBeenCalled();
    expect(review()).toBeNull();
    expect(run).not.toHaveBeenCalled();
    vi.setSystemTime(new Date(ASOF));
    savePreferences({ deskKeys: true });
    await key('KeyB');
    expect(preview).toHaveBeenCalledTimes(1);
    expect(review()).not.toBeNull();
    expect(run).not.toHaveBeenCalled();
  });

  it('with the single keys turned off, the comma opens no Settings', async () => {
    const open = vi.fn();
    function SettingsKey() {
      useSettingsKey(open);
      return null;
    }
    root ??= createRoot(host);
    const mounted = root;
    act(() =>
      mounted.render(
        <TestVenueProvider
          owner="0x1111111111111111111111111111111111111111"
          risk
          resource
          wallet={{}}
          account={venueAccountProps()}
          actions={{ run, resend: vi.fn() }}
          api={venueApiProps()}
          read={(_fn: unknown, key: string) => {
            if (key === 'venue-markets') return { data: { asOf: ASOF, value: mockState.markets }, failure: null, reload: vi.fn() };
            if (key.startsWith('venue-book:') && mockState.bookRead)
              return {
                data: {
                  asOf: ASOF,
                  value: {
                    symbol: key.slice('venue-book:'.length),
                    asks: [{ price: mockState.best.ask!, amount: '1' }],
                    bids: [{ price: mockState.best.bid!, amount: '1' }],
                  },
                },
                failure: null,
                reload: vi.fn(),
              };
            if (key === 'venue-gated-list')
              return {
                data: { asOf: ASOF, value: [{ symbol: 'BTC-PERP', open: true, code: null, message: null, blockers: [] }] },
                failure: null,
                reload: vi.fn(),
              };
            if (key.startsWith('best:') && !mockState.unpolled.includes(key.slice('best:'.length)))
              return {
                data: {
                  asOf: ASOF,
                  value: { symbol: key.slice('best:'.length), ...bestOf(key.slice('best:'.length)) },
                  slippageCapBps: { known: true, value: '50' },
                },
                failure: null,
                reload: vi.fn(),
              };
            return { data: null, failure: null, reload: vi.fn() };
          }}
        >
          <TestSessionProvider value={{ api: {}, userId: null }}>
            <SettingsKey />
          </TestSessionProvider>
        </TestVenueProvider>,
      ),
    );
    const comma = () =>
      act(
        () => void document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ',', code: 'Comma', bubbles: true, cancelable: true })),
      );
    savePreferences({ deskKeys: false });
    comma();
    expect(open).not.toHaveBeenCalled();
    savePreferences({ deskKeys: true });
    comma();
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('a changed key acts in place of its default: V buys at market, B does nothing, and still only the review sends', async () => {
    render(undefined, {}, { bound: { buyMarket: { code: 'KeyV', shift: false, alt: false } } });
    await type('0.002');
    await key('KeyB');
    expect(review()).toBeNull();
    expect(preview).not.toHaveBeenCalled();
    await key('KeyV');
    expect(preview).toHaveBeenCalledTimes(1);
    expect(review()).not.toBeNull();
    expect(run).not.toHaveBeenCalled();
  });

  it('letting go of the flatten key ends the hold by its code alone: Shift up first, the key changed or the keys switched off mid-hold', async () => {
    held.positions = [LONG];
    const flattenOn = (code: string) => ({ bound: { flatten: { code, shift: false, alt: false } } });
    vi.useFakeTimers();
    try {
      render(undefined, {}, flattenOn('KeyG'));
      await key('KeyF');
      expect(flatten().hasAttribute('data-holding')).toBe(false);
      await key('KeyG');
      expect(flatten().getAttribute('data-holding')).toBe('true');
      await key('ShiftLeft', { up: true, shift: false });
      expect(flatten().getAttribute('data-holding')).toBe('true');
      await key('KeyG', { up: true, shift: true });
      expect(flatten().hasAttribute('data-holding')).toBe(false);
      await key('KeyG');
      render(undefined, {}, flattenOn('KeyH'));
      await key('KeyG', { up: true });
      expect(flatten().hasAttribute('data-holding')).toBe(false);
      await key('KeyH');
      expect(flatten().getAttribute('data-holding')).toBe('true');
      savePreferences({ deskKeys: false });
      await key('KeyH', { up: true });
      expect(flatten().hasAttribute('data-holding')).toBe(false);
      await act(async () => void vi.advanceTimersByTime(2000));
    } finally {
      savePreferences({ deskKeys: true });
      vi.useRealTimers();
    }
    expect(run).not.toHaveBeenCalled();
  });

  it('F starts the Flatten button’s own hold; let go before 0.65 s and nothing is sent', async () => {
    held.positions = [LONG];
    render();
    vi.useFakeTimers();
    try {
      await key('KeyF');
      expect(flatten().getAttribute('data-holding')).toBe('true');
      await act(async () => void vi.advanceTimersByTime(600));
      await key('KeyF', { up: true });
      expect(flatten().hasAttribute('data-holding')).toBe(false);
      await act(async () => void vi.advanceTimersByTime(2000));
    } finally {
      vi.useRealTimers();
    }
    expect(run).not.toHaveBeenCalled();
    expect(preview).not.toHaveBeenCalled();
  });

  it('holding F past 0.65 s (including key repeats) opens the flatten review, which sends only once it is confirmed', async () => {
    held.positions = [LONG, { ...LONG, symbol: 'ETH-PERP', size: '2' }];
    run.mockResolvedValue({ kind: 'rejected', reason: 'TEST: not sent on' });
    render();
    vi.useFakeTimers();
    try {
      await key('KeyF');
      expect(flatten().getAttribute('data-holding')).toBe('true');
      await act(async () => {
        document.body.dispatchEvent(
          new KeyboardEvent('keydown', { code: 'KeyF', key: 'f', repeat: true, bubbles: true, cancelable: true }),
        );
        await vi.advanceTimersByTimeAsync(700);
      });
      await key('KeyF', { up: true });
      await act(async () => void (await vi.advanceTimersByTimeAsync(4_000)));
      const shown = document.querySelector('[data-testid="venue-flatten-review"]');
      expect(shown?.textContent).toContain('BTC-PERP');
      expect(shown?.textContent).not.toContain('ETH-PERP');
      expect(run).not.toHaveBeenCalled();
      await act(async () => {
        [...document.querySelectorAll('button')].find((b) => b.textContent === 'Confirm flatten')!.click();
        await vi.advanceTimersByTimeAsync(100);
      });
    } finally {
      vi.useRealTimers();
    }
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]![0]).toMatchObject({
      kind: 'place_order',
      symbol: 'BTC-PERP',
      side: 'sell',
      amount: LONG.size,
      type: 'market',
      reduceOnly: true,
    });
  });

  it('a hidden dialog or a closed <dialog role="alertdialog"> does not block trading keys, while a shown dialog does', async () => {
    held.positions = [LONG];
    render();
    const hiddenFly = document.createElement('div');
    hiddenFly.setAttribute('role', 'dialog');
    hiddenFly.hidden = true;
    const closedAlert = document.createElement('dialog');
    closedAlert.setAttribute('role', 'alertdialog');
    host.append(hiddenFly, closedAlert);

    await key('KeyQ', { shift: true });
    expect(document.activeElement).toBe(size());
    size().blur();

    await key('KeyF');
    expect(flatten().getAttribute('data-holding')).toBe('true');
    await key('KeyF', { up: true });
    expect(flatten().hasAttribute('data-holding')).toBe(false);

    hiddenFly.hidden = false;
    await key('KeyQ', { shift: true });
    expect(document.activeElement).not.toBe(size());
    await key('KeyF');
    expect(flatten().hasAttribute('data-holding')).toBe(false);
  });
});

describe('the perp desk’s sounds hear the desk’s own events', () => {
  it('plays when the desk is ready, when a fill arrives and when the order is refused, and nothing on the press', async () => {
    savePreferences({ soundLoading: true, soundTrading: true });
    const play = vi.fn();
    const events = deskSounds(play);
    held.fills = [];
    render(events);
    expect(play.mock.calls).toEqual([['ready']]);

    let answer: (result: unknown) => void = () => undefined;
    run.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await type('0.002');
    await key('KeyB');
    await confirm('Open long');
    expect(run).toHaveBeenCalledTimes(1);
    expect(play).toHaveBeenCalledTimes(1);
    await act(async () => answer({ kind: 'refused', code: 'trade.test', message: 'TEST refused', beforeWallet: true }));
    expect(play.mock.calls).toEqual([['ready'], ['refused']]);

    held.fills = [
      { fillId: '1', venueClientOrderId: '0xa', symbol: 'BTC-PERP', side: 'buy', price: '1', amount: '1', venueFee: '0', builderFee: '0' },
    ];
    render(events);
    render(events);
    expect(play.mock.calls).toEqual([['ready'], ['refused'], ['filled']]);
    held.fills = [];
    savePreferences({ soundLoading: false, soundTrading: false });
  });
});
