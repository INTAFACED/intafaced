// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const AS_OF = '2026-11-30T10:00:00.000Z';
const unknown = { known: false } as const;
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
const venue = new Proxy({} as Record<string, unknown>, {
  get: (_, name) => (name === 'publicFees' ? publicFees : typeof name === 'string' && name !== 'then' ? refused : undefined),
});

const SESSION = { userId: 'u-fees', api: { rest: refused, call: refused } };
vi.mock('./VenueChartOrders', () => ({ VenueChartOrders: () => null }));

let spotTif: 'GTC' | 'IOC' | 'ALO' | undefined;

import { venueStatusSchema, type VenueMarket } from '../../venue-api';
import { TestVenueProvider } from '../../venue/venue.testkit';
import { DeskSettingsProvider } from '../perps/desk-settings';
import { VenueSpotDesk } from './VenueSpotDesk';
import { TestSessionProvider } from '../../../session';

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
  it('one read states the rates in the header and behind the ticket’s more options', async () => {
    if (!STATUS.enabled || !STATUS.available) throw new Error('the TEST status is an enabled venue');
    const status = STATUS;
    root = createRoot(host);
    const mounted = root;
    await act(async () =>
      mounted.render(
        <TestVenueProvider owner={null} api={venue} wallet={{ status: 'disconnected', address: null, guard: null, wallets: [] }}>
          <TestSessionProvider value={SESSION}>
            <DeskSettingsProvider
              value={{
                record: { status: 'ready', value: { orders: { spot: { timeInForce: spotTif } } } },
                change: async () => ({ ok: true }),
              }}
            >
              <VenueSpotDesk
                status={status}
                market={MARKET}
                frame={(parts) => (
                  <>
                    {parts.header}
                    {parts.ticket}
                  </>
                )}
              />
            </DeskSettingsProvider>
          </TestSessionProvider>
        </TestVenueProvider>,
      ),
    );
    const line = 'Venue fees: maker 0.04%, taker 0.07%, a new account’s rate. Your own tier’s rate shows at review.';
    await vi.waitFor(() => expect(host.querySelectorAll('[data-testid="dk-form"]')).toHaveLength(1));
    const more = [...host.querySelectorAll<HTMLButtonElement>('[data-testid="dk-form"] button')].find(
      (key) => key.textContent === 'More order options',
    )!;
    await act(async () => more.click());
    await vi.waitFor(() => expect(host.querySelector('[data-testid="venue-ticket-more"]')?.textContent).toContain(line));
    expect(host.textContent).toContain(
      'Fees on PURR-USDC: maker 4 bps, taker 7 bps (the venue’s); our builder fee on a sell: not published, so no sell can be placed',
    );
    expect(publicFees).toHaveBeenCalledTimes(1);
  });
});
