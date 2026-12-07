import { describe, expect, it } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { SealedHouseTenantRegistry } from '@intafaced/execution-house-tenant';
import type { VenueInstrumentType, VenueMarket } from '@intafaced/venue-contracts';
import { observeOmsMarkets, type OmsMarketsFn } from './oms-markets.js';
import { createExecutionRouter } from './router.js';

const SECRET = 'a-execution-oms-markets-test-edge-secret';
const OP = '33333333-3333-4333-8333-333333333333';
const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-execution' });

function principal(overrides: Partial<Principal> = {}): Principal {
  return {
    sub: OP,
    userId: OP,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: ['admin:read', 'admin:write'],
    tier: 'none',
    mfa: false,
    expiresAt: new Date(Date.now() + 60_000),
    ...overrides,
  } as Principal;
}

function signed(p: Principal = principal()) {
  const raw = encodePrincipal(p);
  return edgeContext({
    headers: {
      'x-intafaced-principal': raw,
      'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
      'x-intafaced-region': 'DE',
    },
    id: 'req-signed',
  });
}

function hmacSigned(p: Principal = principal()) {
  return { ...signed(p), service: 'svc-execution' as const };
}

function listed(over: Partial<VenueMarket> = {}): VenueMarket {
  return {
    venueId: 'street',
    symbol: 'BTC/USDT',
    venueSymbol: 'BTCUSDT',
    type: 'spot',
    base: 'BTC',
    quote: 'USDT',
    settle: null,
    active: false,
    contractSize: null,
    expiry: null,
    observedAt: new Date('2026-08-17T00:00:00.000Z'),
    ...over,
  } as VenueMarket;
}

class FakeMarkets {
  calls = 0;
  readonly types: (VenueInstrumentType | undefined)[] = [];
  readonly quotes: (string | undefined)[] = [];
  readonly bases: (string | undefined)[] = [];
  readonly actives: (boolean | undefined)[] = [];
  readonly settles: (string | undefined)[] = [];
  readonly symbols: (string | undefined)[] = [];
  readonly venueSymbols: (string | undefined)[] = [];
  readonly expiries: (Date | undefined)[] = [];
  constructor(private readonly next: readonly VenueMarket[] | Error) {}
  fn: OmsMarketsFn = async (type, quote, base, active, settle, symbol, venueSymbol, expiry) => {
    this.calls += 1;
    this.types.push(type);
    this.quotes.push(quote);
    this.bases.push(base);
    this.actives.push(active);
    this.settles.push(settle);
    this.symbols.push(symbol);
    this.venueSymbols.push(venueSymbol);
    this.expiries.push(expiry);
    if (this.next instanceof Error) throw this.next;
    return this.next;
  };
}

describe('observeOmsMarkets', () => {
  it('refuses internal venues and does not observe', async () => {
    const book = new FakeMarkets([listed()]);
    const result = await observeOmsMarkets({
      venueId: 'book',
      kind: 'internal',
      marketsByVenue: { book: book.fn },
    });
    expect(result).toMatchObject({ ok: false, reason: 'internal_venue' });
    expect(book.calls).toBe(0);
  });

  it('surfaces a thrown street as observe_failed, never an invented listing', async () => {
    const street = new FakeMarkets(new Error('markets is not wired on this market-data adapter'));
    const result = await observeOmsMarkets({
      venueId: 'street',
      marketsByVenue: { street: street.fn },
    });
    expect(result).toMatchObject({ ok: false, reason: 'observe_failed' });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect('markets' in result).toBe(false);
  });

  it('missing injection is observe_failed', async () => {
    const result = await observeOmsMarkets({ venueId: 'street' });
    expect(result).toMatchObject({
      ok: false,
      reason: 'observe_failed',
      detail: 'no markets observation injected for venue street',
    });
  });
});

describe('execution.oms.markets tRPC', () => {
  it('refuses anonymous observe', async () => {
    const router = createExecutionRouter(new SealedHouseTenantRegistry());
    const anon = edgeContext({ headers: { 'x-intafaced-region': 'DE' }, id: 'req-anon' });
    await expect(router.createCaller(anon).execution.oms.markets({ venueId: 'street' })).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
  });

  it('observes through the injected map', async () => {
    const street = new FakeMarkets([listed({ symbol: 'ETH/USDT', venueSymbol: 'ETHUSDT', base: 'ETH' })]);
    const caller = createExecutionRouter(
      new SealedHouseTenantRegistry(),
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      { street: street.fn },
    ).createCaller(hmacSigned());
    const out = await caller.execution.oms.markets({
      venueId: 'street',
      type: 'spot',
      quote: 'USDT',
      base: 'ETH',
      active: false,
      settle: 'USDT',
      symbol: 'ETH/USDT',
      venueSymbol: 'ETHUSDT',
      expiry: new Date('2026-12-26T08:00:00.000Z'),
    });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.markets[0]?.symbol).toBe('ETH/USDT');
    expect(street.types).toEqual(['spot']);
    expect(street.quotes).toEqual(['USDT']);
    expect(street.bases).toEqual(['ETH']);
    expect(street.actives).toEqual([false]);
    expect(street.settles).toEqual(['USDT']);
    expect(street.symbols).toEqual(['ETH/USDT']);
    expect(street.venueSymbols).toEqual(['ETHUSDT']);
    expect(street.expiries[0]?.getTime()).toBe(new Date('2026-12-26T08:00:00.000Z').getTime());
  });
});
