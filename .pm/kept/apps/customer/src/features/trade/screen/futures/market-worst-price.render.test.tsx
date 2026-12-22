// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chooseType, ticketField } from './ticket.test-util';
import type { VenueMarket, VenueUp } from '../../venue-api';
import { VenueFuturesDesk } from './VenueFuturesDesk';
import { flatFrame } from './flat-frame.test-util';
import { TestSessionProvider } from '../../../session';
import { TestVenueProvider } from '../../venue/venue.testkit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ASOF = '2026-11-25T00:00:00Z';
const mockState: {
  markets: VenueMarket[];
  best: { bid: string | null; ask: string | null };
  unpolled: string[];
  feeTier: { data: unknown; failure: unknown } | null;
} = { markets: [], best: { bid: '89990', ask: '90000' }, unpolled: [], feeTier: null };
const preview = vi.fn();
const bestPrices = vi.fn();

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
  vi.setSystemTime(new Date(ASOF));
  host = document.createElement('div');
  document.body.append(host);
  mockState.markets = [BTC];
  mockState.best = { bid: '89990', ask: '90000' };
  mockState.unpolled = [];
  mockState.feeTier = null;
  preview.mockReset();
  bestPrices.mockReset();
  bestPrices.mockImplementation(async (symbol: string) => ({
    ok: true,
    data: { asOf: ASOF, value: { symbol, ...bestOf(symbol) }, slippageCapBps: { known: true, value: '50' } },
  }));
  preview.mockImplementation(async (_owner, intent) => ({
    ok: true,
    data: {
      asOf: ASOF,
      value: {
        symbol: intent.symbol,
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
  }));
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

function deskTree(status: VenueUp = STATUS) {
  return (
    <TestVenueProvider
      owner="0x1111111111111111111111111111111111111111"
      risk
      resource
      wallet={{}}
      account={{ balances: emptyRead, positions: emptyRead, openOrders: emptyRead, fills: emptyRead }}
      actions={{ run: vi.fn(), resend: vi.fn() }}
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
        if (key.startsWith('acct-tier:') && mockState.feeTier) return { ...mockState.feeTier, reload: vi.fn() };
        return { data: null, failure: null, reload: vi.fn() };
      }}
    >
      <TestSessionProvider value={{ api: {}, userId: null }}>
        <VenueFuturesDesk mode={{ mode: 'on', status, reload: vi.fn() }} symbol="BTC-PERP" frame={flatFrame} />
      </TestSessionProvider>
    </TestVenueProvider>
  );
}

function render(status: VenueUp = STATUS) {
  root = createRoot(host);
  const mounted = root;
  act(() => mounted.render(deskTree(status)));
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
async function press(b: HTMLButtonElement) {
  await act(async () => {
    b.click();
  });
}

describe('the futures ticket never sends a worst price left over from a limit order', () => {
  it('re-fills the worst price from the best ask plus the 50 bps cap when the ticket switches from Limit to Market', async () => {
    render();
    await chooseType('Limit');
    type(ticketField('Price'), '20000');
    await chooseType('Market');
    expect(ticketField('Worst price (slippage limit)').value).toBe('90450');
  });

  it('refuses a market buy whose worst price sits below the best ask, and sends nothing', async () => {
    render();
    await chooseType('Market');
    type(ticketField('Size (BTC)'), '0.001');
    type(ticketField('Worst price (slippage limit)'), '20000');
    await press(button(ticket(), 'Review long'));
    const refusal = ticket().querySelector('[role="alert"][data-code="trade.venue.worst_price_wrong_side"]');
    expect(refusal?.textContent).toBe(
      'A market buy’s worst price, 20,000 USDC, is below the best ask of 90,000 USDC, so it cannot fill. Raise it, or use a limit order. Nothing was sent.',
    );
    expect(preview).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="venue-review"]')).toBeNull();
  });

  it('states the slippage the typed worst price allows, never the 50 bps cap beside a worst price 498 bps away (issue 14397)', async () => {
    mockState.best = { bid: '60000', ask: '60010' };
    render();
    await chooseType('Market');
    type(ticketField('Size (BTC)'), '0.001');
    type(ticketField('Worst price (slippage limit)'), '63000');
    await press(button(ticket(), 'Review long'));
    expect(preview.mock.calls[0]![1]).toMatchObject({ type: 'market', price: '63000' });
    const review = document.querySelector<HTMLElement>('[data-testid="venue-review"]')!;
    expect(review.querySelector('[data-line="worst-price"]')?.textContent).toBe('63,000 USDC');
    expect(review.querySelector('[data-line="slippage-cap"]')?.textContent).toBe('498.26 bps, wider than the desk’s 50 bps');
  });

  it('re-fills the worst price from the best bid less the cap when a market order turns to Short, and refuses one above the bid', async () => {
    render();
    await chooseType('Market');
    await press(button(ticket(), 'Short'));
    expect(ticketField('Worst price (slippage limit)').value).toBe('89541');
    type(ticketField('Size (BTC)'), '0.001');
    type(ticketField('Worst price (slippage limit)'), '95000');
    await press(button(ticket(), 'Review short'));
    const refusal = ticket().querySelector('[role="alert"][data-code="trade.venue.worst_price_wrong_side"]');
    expect(refusal?.textContent).toBe(
      'A market sell’s worst price, 95,000 USDC, is above the best bid of 89,990 USDC, so it cannot fill. Lower it, or use a limit order. Nothing was sent.',
    );
    expect(preview).not.toHaveBeenCalled();
  });
});

const ETH: VenueMarket = {
  ...BTC,
  symbol: 'ETH-PERP',
  baseAsset: 'ETH',
  tickSize: '0.1',
  lotSize: '0.01',
  mark: { known: true, value: '3000' },
};

async function choose(symbol: string) {
  const tile = host.querySelector<HTMLButtonElement>(`[data-testid="venue-contract-list"] button[aria-label^="${symbol} "]`)!;
  await press(tile);
}

describe('a market ticket on a newly chosen contract has its worst price from that contract', () => {
  it('reviews a market order there at that worst price, never "Enter a price."', async () => {
    mockState.markets = [BTC, ETH];
    render();
    await choose('ETH-PERP');
    await chooseType('Market');
    type(ticketField('Size (ETH)'), '0.01');
    await press(button(ticket(), 'Review long'));
    expect(ticket().textContent).not.toContain('Enter a price.');
    expect(preview).toHaveBeenCalledTimes(1);
    expect(preview.mock.calls[0]![1]).toMatchObject({ symbol: 'ETH-PERP', type: 'market', price: '3015', timeInForce: 'IOC' });
    const review = document.querySelector<HTMLElement>('[data-testid="venue-review"]')!;
    expect(review.querySelector('[data-line="worst-price"]')?.textContent).toBe('3,015 USDC');
  });
});

describe('the ticket refuses an exit on the wrong side of the mark before it sends the entry', () => {
  const EXITS: VenueMarket = { ...BTC, triggerSources: ['mark'] };

  it('refuses a long’s stop above the mark, and sends nothing', async () => {
    mockState.markets = [EXITS];
    render();
    await chooseType('Market');
    type(ticketField('Size (BTC)'), '0.001');
    type(ticketField('Stop loss (optional)'), '91000');
    await press(button(ticket(), 'Review long'));
    const refusal = ticket().querySelector('[role="alert"][data-code="trade.protection_wrong_side"]');
    expect(refusal?.textContent).toBe(
      'Refused: a long’s stop loss must sit below the mark, 90,000 USDC, or it could never arm. Nothing was sent.',
    );
    expect(preview).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="venue-review"]')).toBeNull();
  });
});

describe('a resting limit order’s exits are judged on its own limit price', () => {
  async function reviewAt(side: 'long' | 'short', price: string, exits: { takeProfit?: string; stopLoss?: string }) {
    mockState.markets = [{ ...BTC, triggerSources: ['mark'], mark: { known: true, value: '1563.5' } }];
    mockState.best = { bid: '1563', ask: '1564' };
    render();
    await chooseType('Limit');
    if (side === 'short') await press(button(ticket(), 'Short'));
    type(ticketField('Price'), price);
    type(ticketField('Size (BTC)'), '0.01');
    if (exits.takeProfit) type(ticketField('Take profit (optional)'), exits.takeProfit);
    if (exits.stopLoss) type(ticketField('Stop loss (optional)'), exits.stopLoss);
    await press(button(ticket(), `Review ${side}`));
    return ticket().querySelector('[role="alert"][data-code="trade.protection_wrong_side"]')?.textContent ?? null;
  }

  it.each([
    ['long', '1500', { takeProfit: '1545', stopLoss: '1450' }],
    ['long', '1200', { takeProfit: '1400' }],
    ['short', '1650', { takeProfit: '1600', stopLoss: '1700' }],
  ] as const)('accepts a %s at %s with %o', async (side, price, exits) => {
    expect(await reviewAt(side, price, exits)).toBeNull();
    expect(preview).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['long', '1500', { stopLoss: '1540' }, 'a long’s stop loss must sit below the order’s limit price, 1,500 USDC'],
    ['short', '1650', { stopLoss: '1600' }, 'a short’s stop loss must sit above the order’s limit price, 1,650 USDC'],
    ['long', '1600', { stopLoss: '1580' }, 'a long’s stop loss must sit below the mark, 1,563.5 USDC, or it could never arm'],
  ] as const)('refuses a %s at %s with %o, and sends nothing', async (side, price, exits, words) => {
    expect(await reviewAt(side, price, exits)).toBe(`Refused: ${words}. Nothing was sent.`);
    expect(preview).not.toHaveBeenCalled();
  });
});
