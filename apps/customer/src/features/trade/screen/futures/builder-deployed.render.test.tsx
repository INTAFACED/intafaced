// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { stamp } from '../../../../shared/time';
import { venueMarketSchema, type VenueMarket } from '../../venue-api';
import { ContractStrip, MarketRules } from './VenueContractRules';
import { TestSessionProvider } from '../../../session';

const sessionApi = { rest: () => new Promise(() => undefined), call: () => new Promise(() => undefined) };

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const base = {
  symbol: 'xyz:XSTK',
  kind: 'perpetual',
  baseAsset: 'xyz:XSTK',
  quoteAsset: 'USDC',
  orderTypes: ['limit', 'market'],
  timeInForce: ['GTC', 'IOC'],
  marginModes: ['isolated'],
  maxLeverageBps: 100000,
  tickSize: '0.01',
  lotSize: '0.001',
  makerFeeBps: { known: true, value: '1' },
  takerFeeBps: { known: true, value: '3' },
  listedBy: { known: true, value: { kind: 'hip3', name: 'TEST deployer' } },
  oracleRule: { known: false },
  markRule: { known: false },
  tradingHours: { known: false },
  feed: { known: false },
  session: { known: false },
  contractSize: { known: true, value: '1' },
  mark: { known: true, value: '250' },
  funding: { known: false },
};

const parse = (m: unknown): VenueMarket => venueMarketSchema.parse(m);

let host: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
});

afterEach(() => {
  if (root) {
    const mounted = root;
    root = null;
    act(() => mounted.unmount());
  }
  host.remove();
});

function render(market: VenueMarket) {
  root = createRoot(host);
  const mounted = root;
  act(() =>
    mounted.render(
      <TestSessionProvider value={{ api: sessionApi }}>
        <>
          <ContractStrip market={market} />
          <MarketRules market={market} venueName="TEST Venue" />
        </>
      </TestSessionProvider>,
    ),
  );
}

const text = (id: string) => host.querySelector(`[data-testid="${id}"]`)?.textContent ?? null;

describe('a builder-deployed market', () => {
  it('is named builder-deployed, never a plain perpetual', () => {
    render(parse(base));
    expect(text('venue-family')).toBe('Builder-deployed perpetual');
  });

  it('with no session from the venue, says its home-market session is not published and warns it may trade while that market is closed', () => {
    render(parse(base));
    const session = host.querySelector('[data-testid="venue-session"]');
    expect(session?.getAttribute('data-state')).toBe('unknown');
    expect(text('venue-home-market')).toBe('not published by this venue');
    expect(text('venue-session-unknown')).toBe(
      'TEST Venue publishes no home-market hours or session for xyz:XSTK, a market a HIP-3 deployer lists: it may trade while its home market is closed, priced under the deployer’s own rules.',
    );
  });

  it('a session the venue reports closed reads closed, with the off-hours notice', () => {
    render(
      parse({
        ...base,
        session: {
          known: true,
          value: {
            state: 'closed',
            homeMarket: 'TEST home exchange',
            offHoursMode: { known: false },
            offHoursBand: { known: false },
            offHoursMaxLeverageBps: null,
            reopensAt: '2026-12-03T14:30:00.000Z',
            offHoursRule: { known: true, value: 'TEST rule' },
          },
        },
      }),
    );
    expect(host.querySelector('[data-testid="venue-session"]')?.getAttribute('data-state')).toBe('closed');
    expect(text('venue-home-market')).toBe('TEST home exchange: closed, as the venue reports it');
    expect(text('venue-off-hours')).toBe(
      'TEST Venue reports TEST home exchange closed: xyz:XSTK is in the venue’s off-hours mode. The venue’s own rule: TEST rule',
    );
    expect(host.querySelector('[data-testid="venue-reopens"] time')?.getAttribute('datetime')).toBe('2026-12-03T14:30:00.000Z');
    expect(text('venue-reopens')).toBe(stamp('2026-12-03T14:30:00.000Z', 'device'));
    expect(host.querySelector('[data-testid="venue-session-unknown"]')).toBeNull();
  });

  // Catches: a HIP-3 market's cap is a value, not a size, so reading only the size cap says "No cap set by its deployer" (intafaced#16416).
  it.each([
    { cap: { known: true, value: '100000000' }, words: 'Open positions worth at most 100,000,000 USDC, set by its deployer' },
    { cap: { known: false }, words: 'not published by this venue' },
  ])('its open-interest cap reads "$words"', ({ cap, words }) => {
    render(parse({ ...base, openInterest: { known: true, value: { size: '53.454', capSize: null, capNotional: cap } } }));
    expect(text('venue-open-interest-cap')).toBe(words);
  });

  it('a market the venue itself lists keeps the plain family and shows no session block when none is published', () => {
    render(parse({ ...base, symbol: 'BTC', baseAsset: 'BTC', listedBy: { known: true, value: { kind: 'venue', name: 'TEST Venue' } } }));
    expect(text('venue-family')).toBe('Perpetual');
    expect(host.querySelector('[data-testid="venue-session"]')).toBeNull();
  });
});
