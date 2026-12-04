// @vitest-environment happy-dom
// The scanner's asset summary: under the price and its change, the venue's best bid and ask from the desk's one read of
// every market; a side the venue doesn't publish shows a dash, never a figure of ours.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket } from '../../../features/trade/venue-api';
import { DeskAsset } from './DeskAsset';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const tickers = vi.hoisted(() => ({ value: {} as Record<string, { bid: string | null; ask: string | null }> }));
vi.mock('../../../data', async (original) => ({
  ...(await original<typeof import('../../../data')>()),
  useVenueTickers: () => ({ status: 'ready' }),
  venuePrices: () => ({ status: 'ready', data: tickers.value }),
  useVenueDays: () => ({ status: 'empty' }),
  useVenueYear: () => ({ status: 'empty' }),
}));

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
  mark: { known: true, value: '60000' },
  funding: { known: false },
};

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const quote = () => {
  act(() => root.render(<DeskAsset test={false} market={BTC} toTicket={vi.fn()} />));
  return host.querySelector('[data-testid="perps-asset-quote"]')?.textContent;
};

describe("the scanner's asset summary", () => {
  it("shows the venue's best bid and ask under the price", () => {
    tickers.value = { 'BTC-PERP': { bid: '59990', ask: '60010' } };
    expect(quote()).toBe('Bid 59,990 · Ask 60,010');
  });

  it("shows a dash for a side the venue doesn't publish", () => {
    tickers.value = { 'BTC-PERP': { bid: null, ask: '60010' } };
    expect(quote()).toBe('Bid — · Ask 60,010');
    tickers.value = {};
    expect(quote()).toBe('Bid — · Ask —');
  });
});
