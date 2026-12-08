// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The spot ticket states the venue's maker and taker rates before review, with no wallet connected. A venue that charges
// by tier gives a market no rate of its own; the rate a new account pays there is its public fee page's, and it is the
// figure the order form states, each rate a percent, never a zero for one not stated.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const AS_OF = '2026-11-30T10:00:00.000Z';
const unknown = { known: false } as const;
// TEST: a tiered venue's first spot tier, as its public fee page lists it for a market with no rate of its own.
let publishedMaker: { known: true; value: string } | typeof unknown = { known: true, value: '4' };
let publishedTaker: { known: true; value: string } | typeof unknown = { known: true, value: '7' };
const refused = () => Promise.resolve({ ok: false, reason: 'refused', code: 'test.not_answered', message: 'TEST: not answered here' });
const publicFees = () =>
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
  });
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
vi.mock('../../../data/hooks', () => ({ useDataEnv: () => ({ poller: { recordExternalRequest: () => undefined } }) }));
vi.mock('../../../features/session/session', () => ({ useSession: () => ({ userId: 'u-fees', api: { rest: refused, call: refused } }) }));

import { venueStatusSchema, type VenueMarket, type VenueUp } from '../../../features/trade/venue-api';
import type { VenueAccount } from '../../../features/trade/venue/VenueKit';
import { VenueSideForm } from './VenueSideForm';
import { useTicketRates } from './use-ticket-rates';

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
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});

const polled = { data: null, failure: null, reload: () => undefined } as const;
const ACCOUNT: VenueAccount = {
  balances: polled,
  openOrders: polled,
  fills: polled,
  positions: polled,
  approval: polled,
  reload: () => undefined,
};

// The buy ticket with the rates the desk reads for it, as the spot desk hands them down.
function BuyTicket({ status }: { status: VenueUp }) {
  const { rates } = useTicketRates(MARKET, status);
  return (
    <VenueSideForm
      side="buy"
      type="limit"
      tif="GTC"
      protectionBps={null}
      market={MARKET}
      status={status}
      owner={null}
      access="verified"
      account={ACCOUNT}
      worst={null}
      bid={null}
      ask={null}
      sizeUnit="base"
      capSet={false}
      run={() => Promise.reject(new Error('TEST: nothing is sent'))}
      onPlaced={() => undefined}
      waiting={false}
      settledKeys={[]}
      rates={rates}
    />
  );
}

async function ticket() {
  if (!STATUS.enabled || !STATUS.available) throw new Error('the TEST status is an enabled venue');
  const status = STATUS;
  root = createRoot(host);
  const mounted = root;
  await act(async () => mounted.render(<BuyTicket status={status} />));
  return () => document.querySelector('[data-testid="dk-form"]')?.textContent ?? '';
}

describe('the rates the spot ticket states before review, with no wallet', () => {
  it('a market with no rate of its own: the order form states the venue’s rate for a new account, as percents', async () => {
    const form = await ticket();
    await vi.waitFor(() =>
      expect(form()).toContain('Venue fees: maker 0.04%, taker 0.07%, a new account’s rate. Your own tier’s rate shows at review.'),
    );
  });

  it('a maker rate below zero reads as the venue’s rebate', async () => {
    publishedMaker = { known: true, value: '-0.2' };
    const form = await ticket();
    await vi.waitFor(() => expect(form()).toContain('Venue fees: maker rebate 0.002%, taker 0.07%'));
  });

  it('no rate on the fee page either: said in words, never a zero', async () => {
    publishedTaker = unknown;
    const form = await ticket();
    await vi.waitFor(() =>
      expect(form()).toContain('Venue fees: not stated for this market. The review shows the venue’s rate for your order.'),
    );
    expect(form()).not.toMatch(/maker 0%|taker 0%/);
  });
});
