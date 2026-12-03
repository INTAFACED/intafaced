// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The spot desk reads the venue's public fee page once, under one poll, and hands the rates to its header and to both
// side tickets (buy, sell), which state them as each read alone would.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const AS_OF = '2026-11-30T10:00:00.000Z';
const unknown = { known: false } as const;
// TEST: a tiered venue's first spot tier, as its public fee page lists it for a market with no rate of its own.
let publishedMaker: { known: true; value: string } | typeof unknown = { known: true, value: '4' };
let publishedTaker: { known: true; value: string } | typeof unknown = { known: true, value: '7' };
const refused = () => Promise.resolve({ ok: false, reason: 'refused', code: 'test.not_answered', message: 'TEST: not answered here' });
const publicFees = vi.fn(() =>
  Promise.resolve({
    ok: true,
    data: {
      venueId: 'test-hl',
      asOf: AS_OF,
      value: {
        venue: { id: 'test-hl', displayName: 'TEST venue' },
        schedule: { tiers: null, volumeAsset: 'USDC', volumeDays: 14 },
        markets: [
          {
            symbol: 'PURR-USDC',
            kind: 'spot',
            makerFeeBps: publishedMaker,
            takerFeeBps: publishedTaker,
            builderFeeCapBps: unknown,
            builderFeeBps: unknown,
          },
        ],
        test: true,
      },
    },
  }),
);
// Every other venue read is refused: the desk shows what it has, and none of it is under test.
const venue = new Proxy({} as Record<string, unknown>, {
  get: (_, name) => (name === 'publicFees' ? publicFees : typeof name === 'string' && name !== 'then' ? refused : undefined),
});

vi.mock('../../../features/trade/venue/VenueKit', async (original) => {
  const real = await original<typeof import('../../../features/trade/venue/VenueKit')>();
  return { ...real, useOwner: () => null, useVenueApi: () => venue };
});
vi.mock('../../../features/trade/venue/venue-words', async (original) => {
  const real = await original<typeof import('../../../features/trade/venue/venue-words')>();
  return { ...real, useVenueApi: () => venue };
});
vi.mock('../../../features/protocol', async (original) => {
  const real = await original<typeof import('../../../features/protocol')>();
  return { ...real, useWallet: () => ({ status: 'disconnected', address: null, guard: null }) };
});
vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
// One session and one data env for the whole render, as the app's providers give them.
const SESSION = { userId: 'u-fees', api: { rest: refused, call: refused } };
vi.mock('../../../features/session/session', () => ({ useSession: () => SESSION }));
const ENV = { poller: { recordExternalRequest: () => undefined } };
vi.mock('../../../data/hooks', () => ({ useDataEnv: () => ENV }));
// The desk's chart orders read the chart's own owner values, not the fee page.
vi.mock('./VenueChartOrders', () => ({ VenueChartOrders: () => null }));

// The account's desk settings (`trade.desk.settings`), with the spot time in force each test keeps.
let spotTif: 'GTC' | 'IOC' | 'ALO' | undefined;
vi.mock('../perps/desk-settings', () => ({
  useDeskSettings: () => ({ record: { status: 'ready', value: { orders: { spot: { timeInForce: spotTif } } } } }),
}));

import { venueStatusSchema, type VenueMarket } from '../../../features/trade/venue-api';
import { VenueSpotDesk } from './VenueSpotDesk';

const MARKET: VenueMarket = {
  symbol: 'PURR-USDC',
  kind: 'spot',
  baseAsset: 'PURR',
  quoteAsset: 'USDC',
  orderTypes: ['limit', 'market'],
  timeInForce: ['GTC', 'IOC', 'ALO'],
  marginModes: [],
  maxLeverageBps: null,
  tickSize: '0.0001',
  lotSize: '1',
  minOrderNotional: '10',
  priceBandBps: null,
  maxOpenOrders: 1000,
  makerFeeBps: unknown,
  takerFeeBps: unknown,
  listedBy: unknown,
  oracleRule: unknown,
  markRule: unknown,
  tradingHours: unknown,
  feed: unknown,
  session: unknown,
  contractSize: unknown,
  mark: unknown,
  funding: unknown,
};
const STATUS = venueStatusSchema.parse({
  enabled: true,
  available: true,
  venue: { id: 'test-hl', displayName: 'TEST venue', proofLevel: 'partner-sandbox' },
  test: true,
  chainId: 421614,
  deposit: null,
  builder: null,
  cancelsPerAction: 1,
  tradesSignedBy: 'session_key',
});

let host: HTMLDivElement;
let root: Root | null = null;
beforeEach(() => {
  sessionStorage.clear();
  host = document.createElement('div');
  document.body.append(host);
  publishedMaker = { known: true, value: '4' };
  publishedTaker = { known: true, value: '7' };
  publicFees.mockClear();
  spotTif = undefined;
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});

describe('the spot desk reads the venue’s fee page once', () => {
  it('one read states the rates in the header and on both tickets', async () => {
    if (!STATUS.enabled || !STATUS.available) throw new Error('the TEST status is an enabled venue');
    const status = STATUS;
    root = createRoot(host);
    const mounted = root;
    await act(async () => mounted.render(<VenueSpotDesk status={status} market={MARKET} />));
    const line = 'Venue fees: maker 0.04%, taker 0.07%, a new account’s rate. Your own tier’s rate shows at review.';
    await vi.waitFor(() => expect(host.querySelectorAll('[data-testid="dk-form"]')).toHaveLength(2));
    await vi.waitFor(() => {
      for (const form of host.querySelectorAll('[data-testid="dk-form"]')) expect(form.textContent).toContain(line);
    });
    expect(host.textContent).toContain(
      'Fees on PURR-USDC: maker 4 bps, taker 7 bps (the venue’s); our builder fee on a sell: not published, so no sell can be placed',
    );
    expect(publicFees).toHaveBeenCalledTimes(1);
  });
});

describe('the spot ticket’s time in force', () => {
  const opened = async (market: VenueMarket) => {
    if (!STATUS.enabled || !STATUS.available) throw new Error('the TEST status is an enabled venue');
    const status = STATUS;
    root = createRoot(host);
    const mounted = root;
    await act(async () => mounted.render(<VenueSpotDesk status={status} market={market} />));
    return host.querySelector('[data-testid="venue-tif"] [role="combobox"]')!.textContent;
  };

  it('starts on the account’s own default where the venue offers it', async () => {
    spotTif = 'ALO';
    expect(await opened(MARKET)).toContain('Post only');
  });

  it('starts good till cancelled where the venue does not offer it, or none was chosen', async () => {
    spotTif = 'ALO';
    const without = await opened({ ...MARKET, timeInForce: ['GTC', 'IOC'] });
    act(() => root?.unmount());
    spotTif = undefined;
    const unset = await opened(MARKET);
    expect([without, unset]).toEqual(['Good till cancelled', 'Good till cancelled']);
  });
});
