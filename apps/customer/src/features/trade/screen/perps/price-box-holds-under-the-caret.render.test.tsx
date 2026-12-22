// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { DeskOrderDefaults } from '@intafaced/contracts/desk-settings-preferences';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket, VenueUp } from '../../venue-api';
import { VenueFuturesDesk, type DeskParts } from '../futures/VenueFuturesDesk';
import { DeskViewProvider } from '../futures/desk-view';
import { TestSessionProvider } from '../../../session';
import { TestVenueProvider } from '../../venue/venue.testkit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ASOF = '2026-11-25T00:00:00Z';
const mockState: {
  markets: VenueMarket[];
  best: { bid: string | null; ask: string | null };
  unpolled: string[];
} = { markets: [], best: { bid: '89990', ask: '90000' }, unpolled: [] };
const preview = vi.fn();
const bestPrices = vi.fn();
const run = vi.fn();
const held = { positions: [] as unknown[] };

const bestOf = (symbol: string) => (symbol === 'ETH-PERP' ? { bid: '2999', ask: '3000' } : mockState.best);
const emptyRead = { data: { asOf: ASOF, value: [] }, failure: null, reload: vi.fn() };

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
  timeInForce: ['GTC', 'IOC', 'ALO'],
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
let deskStatus: VenueUp = STATUS;
let root: Root | null = null;

beforeEach(() => {
  sessionStorage.clear();
  vi.setSystemTime(new Date(ASOF));
  host = document.createElement('div');
  document.body.append(host);
  mockState.markets = [BTC];
  mockState.best = { bid: '89990', ask: '90000' };
  mockState.unpolled = [];
  deskStatus = STATUS;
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
  if (root) {
    const mounted = root;
    root = null;
    act(() => mounted.unmount());
  }
  host.remove();
});

function render(orders: DeskOrderDefaults = {}) {
  const mounted = (root ??= createRoot(host));
  const frame = (p: DeskParts) => p.ticket;
  act(() =>
    mounted.render(
      <TestVenueProvider
        owner="0x1111111111111111111111111111111111111111"
        risk
        resource
        wallet={{}}
        account={{
          balances: emptyRead,
          positions: { ...emptyRead, data: { asOf: ASOF, value: held.positions } },
          openOrders: emptyRead,
          fills: emptyRead,
        }}
        actions={{ run, resend: vi.fn() }}
        api={{
          preview,
          bestPrices,
          markets: async () => ({ ok: true, data: { asOf: ASOF, value: mockState.markets } }),
          positions: async () => ({ ok: true, data: { asOf: ASOF, value: held.positions } }),
          openOrders: async () => ({ ok: true, data: { asOf: ASOF, value: [] } }),
          protections: async () => ({ ok: true, data: { protections: [] } }),
        }}
        read={(_fn: unknown, key: string) => {
          if (key === 'venue-markets') return { data: { asOf: ASOF, value: mockState.markets }, failure: null, reload: vi.fn() };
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
          <DeskViewProvider value={{ hideBalances: false, orders }}>
            <VenueFuturesDesk mode={{ mode: 'on', status: deskStatus, reload: vi.fn() }} symbol="BTC-PERP" frame={frame} />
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
const button = (scope: ParentNode, text: string) =>
  [...scope.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text);

async function type(label: string, value: string) {
  const input = field(label);
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function press(scope: ParentNode, text: string) {
  await act(async () => button(scope, text)!.click());
}

const priceBox = (label: 'Price' | 'Worst price (slippage limit)') => field(label);
function bookAt(bid: string, ask: string) {
  mockState.best = { bid, ask };
  render();
}
const previewed = (n: number) => preview.mock.calls[n]![1] as { side: string; type: string; price: string };

async function pickType(kind: 'limit' | 'market') {
  const types = host.querySelector<HTMLElement>('[data-testid="venue-order-types"]')!;
  if (types.dataset.value === kind) return;
  await act(async () => types.querySelector<HTMLButtonElement>('[role="combobox"]')!.click());
  await act(async () => types.querySelector<HTMLElement>(`[data-type="${kind}"]`)!.click());
  expect(types.dataset.value).toBe(kind);
}

async function stepInto(input: HTMLInputElement) {
  await act(async () => {
    input.focus();
    input.select();
  });
}
async function typeOver(input: HTMLInputElement, text: string) {
  await act(async () => {
    const at = input.selectionStart ?? input.value.length;
    const to = input.selectionEnd ?? at;
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    set.call(input, input.value.slice(0, at) + text + input.value.slice(to));
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('a price box the person is in holds what it showed while the book moves', () => {
  it('a limit: the best ask moves between stepping in and typing, and the order goes at the price typed', async () => {
    render();
    await type('Size (BTC)', '1');
    await pickType('limit');
    const box = priceBox('Price');
    expect(box.value).toBe('90000');
    await stepInto(box);
    bookAt('90990', '91000');
    expect(box.value).toBe('90000');
    await typeOver(box, '89000');
    expect(box.value).toBe('89000');
    await press(ticket(), 'Review long');
    expect(previewed(0)).toMatchObject({ side: 'buy', type: 'limit', price: '89000' });
  });

  it('a Market worst price: the book moves between stepping in and typing, and the order goes at the worst price typed', async () => {
    render();
    await type('Size (BTC)', '1');
    await pickType('market');
    const box = priceBox('Worst price (slippage limit)');
    expect(box.value).toBe('90450');
    await stepInto(box);
    bookAt('90990', '91000');
    expect(box.value).toBe('90450');
    await typeOver(box, '95000');
    await press(ticket(), 'Review long');
    expect(previewed(0)).toMatchObject({ side: 'buy', type: 'market', price: '95000' });
  });

  it('a Market worst price stepped into before the book is read: the first read lands outside the box, and the order goes at the worst price typed', async () => {
    mockState.unpolled = ['BTC-PERP'];
    render();
    await type('Size (BTC)', '1');
    await pickType('market');
    const box = priceBox('Worst price (slippage limit)');
    expect(box.value).toBe('');
    await stepInto(box);
    mockState.unpolled = [];
    render();
    expect(box.value).toBe('');
    await typeOver(box, '95000');
    expect(box.value).toBe('95000');
    await press(ticket(), 'Review long');
    expect(previewed(0)).toMatchObject({ side: 'buy', type: 'market', price: '95000' });
  });

  it('a box stepped into before the book is read and left empty follows the book again', async () => {
    mockState.unpolled = ['BTC-PERP'];
    render();
    await pickType('market');
    const box = priceBox('Worst price (slippage limit)');
    await stepInto(box);
    mockState.unpolled = [];
    render();
    expect(box.value).toBe('');
    await act(async () => box.blur());
    expect(box.value).toBe('90450');
  });

  it('a box never stepped into still follows the book', async () => {
    render();
    await type('Size (BTC)', '1');
    await pickType('limit');
    bookAt('90990', '91000');
    expect(priceBox('Price').value).toBe('91000');
  });
});
