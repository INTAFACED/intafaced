import { describe, expect, it } from 'vitest';
import { parseAmount, ZERO } from '@intafaced/ledger-client';
import { createVenueTradeAdapter } from '@intafaced/venue-adapter';
import { type TradeAdapter, type VenueCredentials, type VenueOrder } from '@intafaced/venue-contracts';
import { buildExecutionVenueTradeMaps } from './venue-adapters.js';

const now = new Date('2026-08-17T12:00:00.000Z');

function order(over: Partial<VenueOrder> = {}): VenueOrder {
  return {
    venueId: 'binance-spot',
    venueOrderId: 'v-1',
    clientOrderId: 'oms-street',
    symbol: 'BTC/USDT',
    side: 'buy',
    type: 'limit',
    price: parseAmount('100'),
    amount: parseAmount('1'),
    filled: parseAmount('1'),
    remaining: ZERO,
    averagePrice: parseAmount('100'),
    status: 'filled',
    feePaid: ZERO,
    feeAsset: 'USDT',
    createdAt: now,
    observedAt: now,
    ...over,
  };
}

function fakeTradeAdapter(id = 'binance-spot'): TradeAdapter {
  return {
    venue: { id, displayName: id, kind: 'external-cex', sequencedDepth: true },
    placeOrder: async () => order({ venueId: id }),
    cancelOrder: async () => order({ venueId: id, status: 'canceled', filled: ZERO, remaining: parseAmount('1') }),
    fetchOrder: async () => order({ venueId: id }),
    openOrders: async () => [order({ venueId: id, status: 'open', filled: ZERO, remaining: parseAmount('1') })],
  };
}

const tradeOnly = (venueId: string): VenueCredentials => ({
  venueId,
  apiKey: 'k',
  apiSecret: 's',
  scopes: ['read', 'trade'],
});

const knownBinanceSpot = ((id: string) => (id === 'binance-spot' ? fakeTradeAdapter(id) : null)) as typeof createVenueTradeAdapter;

const BINANCE_SPOT_CREDENTIAL_ENV_KEYS = [
  'EXECUTION_VENUE_BINANCE_SPOT_API_KEY',
  'EXECUTION_VENUE_BINANCE_SPOT_API_SECRET',
  'EXECUTION_VENUE_BINANCE_SPOT_PASSPHRASE',
  'VENUE_AGGREGATION_BINANCE_SPOT_API_KEY',
  'VENUE_AGGREGATION_BINANCE_SPOT_API_SECRET',
  'VENUE_AGGREGATION_BINANCE_SPOT_PASSPHRASE',
] as const;

function withClearedBinanceSpotProcessEnv(run: () => void): void {
  const saved = new Map<string, string | undefined>();
  for (const key of BINANCE_SPOT_CREDENTIAL_ENV_KEYS) {
    saved.set(key, process.env[key]);
    delete process.env[key];
  }
  try {
    run();
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

describe('buildExecutionVenueTradeMaps', () => {
  it('loads credentials from options.env when credentialsFor is absent', () => {
    withClearedBinanceSpotProcessEnv(() => {
      const fromSuppliedEnv = buildExecutionVenueTradeMaps(['binance-spot'], {
        env: {
          EXECUTION_VENUE_BINANCE_SPOT_API_KEY: 'supplied-fake-key',
          EXECUTION_VENUE_BINANCE_SPOT_API_SECRET: 'supplied-fake-secret',
        },
        createAdapter: knownBinanceSpot,
      });
      expect(fromSuppliedEnv.wiredVenueIds).toEqual(['binance-spot']);

      process.env.EXECUTION_VENUE_BINANCE_SPOT_API_KEY = 'process-fake-key';
      process.env.EXECUTION_VENUE_BINANCE_SPOT_API_SECRET = 'process-fake-secret';
      const ignoresProcessEnv = buildExecutionVenueTradeMaps(['binance-spot'], {
        env: {},
        createAdapter: knownBinanceSpot,
      });
      expect(ignoresProcessEnv.wiredVenueIds).toEqual([]);
      expect(ignoresProcessEnv.submitByVenue['binance-spot']).toBeUndefined();
    });
  });

  it('loads credentials from process.env when options.env is absent', () => {
    withClearedBinanceSpotProcessEnv(() => {
      process.env.EXECUTION_VENUE_BINANCE_SPOT_API_KEY = 'process-fake-key';
      process.env.EXECUTION_VENUE_BINANCE_SPOT_API_SECRET = 'process-fake-secret';
      const maps = buildExecutionVenueTradeMaps(['binance-spot'], {
        createAdapter: knownBinanceSpot,
      });
      expect(maps.wiredVenueIds).toEqual(['binance-spot']);
    });
  });

  it('uses a supplied credentialsFor as given and does not consult options.env', () => {
    const unwired = buildExecutionVenueTradeMaps(['binance-spot'], {
      env: {
        EXECUTION_VENUE_BINANCE_SPOT_API_KEY: 'supplied-fake-key',
        EXECUTION_VENUE_BINANCE_SPOT_API_SECRET: 'supplied-fake-secret',
      },
      credentialsFor: () => null,
      createAdapter: knownBinanceSpot,
    });
    expect(unwired.wiredVenueIds).toEqual([]);
    expect(unwired.submitByVenue['binance-spot']).toBeUndefined();

    const wired = buildExecutionVenueTradeMaps(['binance-spot'], {
      env: {},
      credentialsFor: () => tradeOnly('binance-spot'),
      createAdapter: knownBinanceSpot,
    });
    expect(wired.wiredVenueIds).toEqual(['binance-spot']);
  });
});
