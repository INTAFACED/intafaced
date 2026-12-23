// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chooseType, chosenType, ticketField } from './ticket.test-util';
import type { VenueMarket, VenueUp } from '../../venue-api';
import { VenueFuturesDesk, type DeskParts } from './VenueFuturesDesk';
import type { ChartLayers } from './VenueFuturesDesk';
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
  host = document.createElement('div');
  document.body.append(host);
  mockState.markets = [BTC];
  mockState.best = { bid: '89990', ask: '90000' };
  mockState.unpolled = [];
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
  if (root) {
    const mounted = root;
    root = null;
    act(() => mounted.unmount());
  }
  host.remove();
});

let parts: DeskParts | null = null;
function render() {
  root = createRoot(host);
  const mounted = root;
  const frame = (p: DeskParts) => {
    parts = p;
    return p.ticket;
  };
  act(() =>
    mounted.render(
      <TestVenueProvider
        owner="0x1111111111111111111111111111111111111111"
        risk
        resource
        wallet={{}}
        account={{ balances: emptyRead, positions: emptyRead, openOrders: emptyRead, fills: emptyRead }}
        actions={{ run, resend: vi.fn() }}
        api={{ preview, bestPrices, markets: async () => ({ ok: true, data: { asOf: ASOF, value: mockState.markets } }) }}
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
          if (key === 'venue-book:BTC-PERP')
            return {
              data: {
                asOf: ASOF,
                value: {
                  asks: [
                    { price: '62500', amount: '1' },
                    { price: '62600', amount: '1' },
                  ],
                  bids: [
                    { price: '62499', amount: '1' },
                    { price: '58000', amount: '1' },
                  ],
                },
              },
              failure: null,
              reload: vi.fn(),
            };
          return { data: null, failure: null, reload: vi.fn() };
        }}
      >
        <TestSessionProvider value={{ api: {}, userId: null }}>
          <VenueFuturesDesk mode={{ mode: 'on', status: STATUS, reload: vi.fn() }} symbol="BTC-PERP" frame={frame} />
        </TestSessionProvider>
      </TestVenueProvider>,
    ),
  );
}

const ticket = () => host.querySelector<HTMLElement>('[data-testid="venue-ticket"]')!;
const button = (scope: HTMLElement, text: string) =>
  [...scope.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)!;

function type(input: HTMLInputElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const toTicket = async (...args: Parameters<ChartLayers['toTicket']>) => {
  await act(async () => {
    parts!.toTicketOn(parts!.market)(...args);
  });
};
const review = () => document.querySelector<HTMLElement>('[data-testid="venue-review"]');

describe('a price picked on the perp desk’s book ladder', () => {
  // Catches: a click on a ladder price opening the order review over the desk, or losing the price or size on the way; the flag that stops it is optional, so leaving it out still compiles.

  it('Short from a limit ticket with a typed price turns the ticket to a market short at its worst price, not the old limit price', async () => {
    render();
    await chooseType('Limit');
    type(ticketField('Price'), '61000');
    await toTicket('sell', { size: '0.003' });
    expect(chosenType()).toBe('market');
    expect(ticketField('Price')).toBeNull();
    expect(ticketField('Worst price (slippage limit)').value).toBe('89541');
    expect(ticketField('Size (BTC)').value).toBe('0.003');
    expect(button(ticket(), 'Review short')).toBeTruthy();
    expect(preview).not.toHaveBeenCalled();
    expect(review()).toBeNull();
    expect(run).not.toHaveBeenCalled();
  });
});

describe('Long and Short on a second chart’s book, on another market', () => {
  const ETH: VenueMarket = { ...BTC, symbol: 'ETH-PERP', baseAsset: 'ETH', mark: { known: true, value: '3000' } };
  const layersOn = (market: VenueMarket) => ({ toTicket: parts!.toTicketOn(market) });

  it('a price picked on ETH-PERP’s ladder reviews a limit order on ETH-PERP, not on the desk’s BTC-PERP', async () => {
    mockState.markets = [BTC, ETH];
    render();
    await act(async () => {
      layersOn(ETH).toTicket('buy', { price: '3001', size: '0.05' });
    });
    expect(preview).toHaveBeenCalledTimes(1);
    expect(preview.mock.calls[0]![1]).toMatchObject({ symbol: 'ETH-PERP', side: 'buy', type: 'limit', price: '3001', amount: '0.05' });
    expect(ticketField('Size (ETH)').value).toBe('0.05');
    expect(run).not.toHaveBeenCalled();
  });
});
