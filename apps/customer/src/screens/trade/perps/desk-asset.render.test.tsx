// @vitest-environment happy-dom
// The scanner's asset summary: under the price and its change, the venue's best bid and ask from the desk's best-price
// read of the market; a side the venue doesn't publish shows a dash, never a figure of ours.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket } from '../../../features/trade/venue-api';
import { DeskAsset } from './DeskAsset';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const best = vi.hoisted(() => ({ value: null as { bid: string | null; ask: string | null } | null, reads: [] as string[] }));
vi.mock('../../../data', async (original) => ({
  ...(await original<typeof import('../../../data')>()),
  useVenueTickers: () => ({ status: 'empty' }),
  useVenueDays: () => ({ status: 'empty' }),
  useVenueYear: () => ({ status: 'empty' }),
}));
// The desk's shared read of a market's best prices, the one its ticket uses (a perpetual's ticker carries no bid or ask).
vi.mock('../../../features/trade/venue/shared-read', async (original) => ({
  ...(await original<typeof import('../../../features/trade/venue/shared-read')>()),
  useVenueRead: (_fn: unknown, key: string) => {
    best.reads.push(key);
    return key === 'best:BTC-PERP' && best.value
      ? { data: { asOf: '2026-12-04T00:00:00Z', value: { symbol: 'BTC-PERP', ...best.value } }, failure: null, reload: vi.fn() }
      : { data: null, failure: null, reload: vi.fn() };
  },
}));
vi.mock('../../../features/trade/venue/VenueKit', async (original) => ({
  ...(await original<typeof import('../../../features/trade/venue/VenueKit')>()),
  useVenueApi: () => ({}),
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
    best.value = { bid: '59990', ask: '60010' };
    expect(quote()).toBe('Bid 59,990 · Ask 60,010');
    expect(best.reads).toContain('best:BTC-PERP');
  });

  it("shows a dash for a side the venue doesn't publish", () => {
    best.value = { bid: null, ask: '60010' };
    expect(quote()).toBe('Bid — · Ask 60,010');
    best.value = null;
    expect(quote()).toBe('Bid — · Ask —');
  });
});
