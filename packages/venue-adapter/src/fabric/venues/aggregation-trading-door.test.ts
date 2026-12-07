/**
 * D27-P4 venue.aggregation trading half — factory door through the package
 * surface (`@intafaced/venue-adapter` index), not deep fabric imports alone.
 *
 * Promise: market-data, trade, and account factories share
 * PUBLIC_MARKET_DATA_VENUE_IDS; unknown ids return null; signed ops refuse
 * without credentials or wired HTTP port.
 */
import { describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client';
import { VenueCredentialsMissingError } from '@intafaced/venue-contracts';
import {
  PUBLIC_MARKET_DATA_VENUE_IDS,
  createVenueAccountAdapter,
  createVenueAccountAdapterFromOperatorEnv,
  createVenueMarketDataAdapter,
  createVenueTradeAdapter,
  createVenueTradeAdapterFromOperatorEnv,
  describeOperatorVenueAccountMaps,
  loadVenueOperatorCredentials,
  buildOperatorVenueAccountMaps,
  buildOperatorVenueTradeMaps,
  buildOperatorVenueAccountAdapters,
  buildOperatorVenueTradeAdapters,
  describeOperatorVenueTradeMaps,
  describeVenueOperatorCredentials,
  venueOperatorCredentialEnvPrefix,
} from '../../index.js';
import { shouldRefuseTradeAdapterConstruction } from './trading-half-policy.js';
import type { HttpPort, HttpResponse } from '../transport.js';

function snapshotBody(url: string): unknown {
  if (url.includes('/api/v3/depth')) {
    return { lastUpdateId: 1, bids: [['30000.00', '2.00']], asks: [['30002.00', '1.00']] };
  }
  if (url.includes('/v5/market/orderbook')) {
    return {
      retCode: 0,
      retMsg: 'OK',
      result: { s: 'BTCUSDT', b: [['30000.00', '2.00']], a: [['30002.00', '1.00']], ts: 1, u: 1, seq: 9, cts: 1 },
    };
  }
  if (url.includes('/api/v5/market/books')) {
    return {
      code: '0',
      msg: '',
      data: [{ asks: [['30002.10', '1.5', '0', '1']], bids: [['30000.00', '2.0', '0', '1']], ts: '1', seqId: 1 }],
    };
  }
  return {};
}

class GetOnlyHttp implements HttpPort {
  async get(url: string): Promise<HttpResponse> {
    return { status: 200, body: snapshotBody(url), header: () => null };
  }
}

const tradeOnlyCreds = (venueId: string) => ({
  venueId,
  apiKey: 'k',
  apiSecret: 's',
  scopes: ['read', 'trade'] as const,
  ...(venueId === 'okx-spot' ? { passphrase: 'p' } : {}),
});

const LIMIT_ORDER = {
  symbol: 'BTC/USDT',
  side: 'buy' as const,
  type: 'limit' as const,
  amount: parseAmount('1'),
  price: parseAmount('100'),
  clientOrderId: 'door-test',
};

describe('D27-P4 aggregation trading door — package export + factory trio', () => {
  it('shouldRefuseTradeAdapterConstruction refuses unknown and blank venue ids on door (D59)', () => {
    expect(shouldRefuseTradeAdapterConstruction('')).toBe(true);
    expect(shouldRefuseTradeAdapterConstruction('off')).toBe(true);
    expect(shouldRefuseTradeAdapterConstruction('kraken-spot')).toBe(true);
    for (const id of PUBLIC_MARKET_DATA_VENUE_IDS) {
      expect(shouldRefuseTradeAdapterConstruction(id)).toBe(false);
    }
  });

  it('buildOperatorVenueTradeMaps wires place cancel fetch openOrders for operator env (D61)', () => {
    const env = {
      VENUE_AGGREGATION_OKX_SPOT_API_KEY: 'k',
      VENUE_AGGREGATION_OKX_SPOT_API_SECRET: 's',
      VENUE_AGGREGATION_OKX_SPOT_PASSPHRASE: 'p',
    };
    const maps = buildOperatorVenueTradeMaps(env);
    expect(maps.wiredVenueIds).toEqual(['okx-spot']);
    expect(Object.keys(maps.placeByVenue)).toEqual(['okx-spot']);
    expect(Object.keys(maps.cancelByVenue)).toEqual(['okx-spot']);
    expect(Object.keys(maps.fetchByVenue)).toEqual(['okx-spot']);
    expect(Object.keys(maps.openOrdersByVenue)).toEqual(['okx-spot']);
    const accountMaps = buildOperatorVenueAccountMaps(env);
    expect(accountMaps.wiredVenueIds).toEqual(['okx-spot']);
    expect(Object.keys(accountMaps.balancesByVenue)).toEqual(['okx-spot']);
    expect(Object.keys(accountMaps.positionsByVenue)).toEqual(['okx-spot']);
    expect(Object.keys(accountMaps.transferRailsByVenue)).toEqual(['okx-spot']);
  });

  it('describeOperatorVenueTradeMaps account maps and credentials align for every public venue (D65)', () => {
    for (const id of PUBLIC_MARKET_DATA_VENUE_IDS) {
      const prefix = venueOperatorCredentialEnvPrefix(id);
      const env = {
        [`${prefix}_API_KEY`]: 'k',
        [`${prefix}_API_SECRET`]: 's',
        ...(id === 'okx-spot' ? { [`${prefix}_PASSPHRASE`]: 'p' } : {}),
      };
      const tradeBoard = describeOperatorVenueTradeMaps(env);
      const accountBoard = describeOperatorVenueAccountMaps(env);
      const creds = describeVenueOperatorCredentials(env);
      expect(tradeBoard.wiredVenueIds).toEqual([id]);
      expect(accountBoard.wiredVenueIds).toEqual([id]);
      expect(creds.wiredVenueIds).toEqual([id]);
      expect(tradeBoard.inventsAdapters).toBe(false);
      expect(accountBoard.inventsAdapters).toBe(false);
    }
  });

  it('describeVenueOperatorCredentials wires every public venue when operator env is complete (D70)', () => {
    for (const id of PUBLIC_MARKET_DATA_VENUE_IDS) {
      const prefix = venueOperatorCredentialEnvPrefix(id);
      const env = {
        [`${prefix}_API_KEY`]: 'k',
        [`${prefix}_API_SECRET`]: 's',
        ...(id === 'okx-spot' ? { [`${prefix}_PASSPHRASE`]: 'p' } : {}),
      };
      const board = describeVenueOperatorCredentials(env);
      expect(board.wiredVenueIds).toEqual([id]);
      expect(board.inventsCredentials).toBe(false);
      expect(loadVenueOperatorCredentials(id, env)).toMatchObject({ venueId: id });
    }
    expect(describeVenueOperatorCredentials({})).toMatchObject({
      wiredVenueIds: [],
      inventsCredentials: false,
    });
  });

  it('buildOperatorVenueTradeAdapters and buildOperatorVenueAccountAdapters wire every public venue (D72)', () => {
    for (const id of PUBLIC_MARKET_DATA_VENUE_IDS) {
      const prefix = venueOperatorCredentialEnvPrefix(id);
      const env = {
        [`${prefix}_API_KEY`]: 'k',
        [`${prefix}_API_SECRET`]: 's',
        ...(id === 'okx-spot' ? { [`${prefix}_PASSPHRASE`]: 'p' } : {}),
      };
      expect(buildOperatorVenueTradeAdapters(env).wiredVenueIds).toEqual([id]);
      expect(buildOperatorVenueAccountAdapters(env).wiredVenueIds).toEqual([id]);
    }
    expect(buildOperatorVenueTradeAdapters({}).wiredVenueIds).toEqual([]);
    expect(buildOperatorVenueAccountAdapters({}).wiredVenueIds).toEqual([]);
  });

  it('createVenueTradeAdapterFromOperatorEnv and createVenueAccountAdapterFromOperatorEnv wire when operator env is complete (D44)', () => {
    const env = {
      VENUE_AGGREGATION_OKX_SPOT_API_KEY: 'k',
      VENUE_AGGREGATION_OKX_SPOT_API_SECRET: 's',
      VENUE_AGGREGATION_OKX_SPOT_PASSPHRASE: 'p',
    };
    expect(createVenueTradeAdapterFromOperatorEnv('okx-spot', env)).not.toBeNull();
    expect(createVenueAccountAdapterFromOperatorEnv('okx-spot', env)).not.toBeNull();
    expect(createVenueTradeAdapterFromOperatorEnv('okx-spot', {})).toBeNull();
    expect(createVenueAccountAdapterFromOperatorEnv('binance-spot', {})).toBeNull();
  });

  it('loadVenueOperatorCredentials wires when operator env is complete (D45)', () => {
    const env = {
      VENUE_AGGREGATION_BYBIT_SPOT_API_KEY: 'k',
      VENUE_AGGREGATION_BYBIT_SPOT_API_SECRET: 's',
    };
    expect(loadVenueOperatorCredentials('bybit-spot', env)).toMatchObject({
      venueId: 'bybit-spot',
      scopes: ['read', 'trade'],
    });
    expect(loadVenueOperatorCredentials('bybit-spot', {})).toBeNull();
    expect(loadVenueOperatorCredentials('kraken-spot', env)).toBeNull();
  });

  it('describeVenueOperatorCredentials exposes full public MD venue board (D51)', () => {
    const board = describeVenueOperatorCredentials({});
    expect(board.venueIds).toEqual(PUBLIC_MARKET_DATA_VENUE_IDS);
    expect(board.wiredVenueIds).toEqual([]);
    expect(board.unsetVenueIds).toEqual([...PUBLIC_MARKET_DATA_VENUE_IDS]);
    expect(board.liveCredentialsOperatorIssued).toBe(true);
    expect(board.inventsCredentials).toBe(false);
  });

  it('operator trade and account boards align with credential board wired venues (D53)', () => {
    const env = {
      VENUE_AGGREGATION_BINANCE_SPOT_API_KEY: 'k',
      VENUE_AGGREGATION_BINANCE_SPOT_API_SECRET: 's',
      VENUE_AGGREGATION_OKX_SPOT_API_KEY: 'k2',
      VENUE_AGGREGATION_OKX_SPOT_API_SECRET: 's2',
      VENUE_AGGREGATION_OKX_SPOT_PASSPHRASE: 'p',
    };
    const creds = describeVenueOperatorCredentials(env);
    expect(describeOperatorVenueTradeMaps(env).wiredVenueIds).toEqual(creds.wiredVenueIds);
    expect(describeOperatorVenueAccountMaps(env).wiredVenueIds).toEqual(creds.wiredVenueIds);
    expect(buildOperatorVenueTradeMaps(env).wiredVenueIds).toEqual(creds.wiredVenueIds);
    expect(buildOperatorVenueAccountMaps(env).wiredVenueIds).toEqual(creds.wiredVenueIds);
    expect(creds.wiredVenueIds).toEqual(['binance-spot', 'okx-spot']);
    expect(creds.unsetVenueIds).toEqual(['bybit-spot']);
  });

  it('buildOperatorVenueTradeAdapters and buildOperatorVenueAccountAdapters expose matching adapter keys (D55)', () => {
    const env = {
      VENUE_AGGREGATION_BYBIT_SPOT_API_KEY: 'k',
      VENUE_AGGREGATION_BYBIT_SPOT_API_SECRET: 's',
    };
    const trade = buildOperatorVenueTradeAdapters(env);
    const account = buildOperatorVenueAccountAdapters(env);
    expect(Object.keys(trade.adapters).sort()).toEqual([...trade.wiredVenueIds].sort());
    expect(Object.keys(account.adapters).sort()).toEqual([...account.wiredVenueIds].sort());
    expect(trade.wiredVenueIds).toEqual(['bybit-spot']);
    expect(account.wiredVenueIds).toEqual(['bybit-spot']);
    expect(trade.adapters['bybit-spot']?.venue.id).toBe('bybit-spot');
    expect(account.adapters['bybit-spot']?.venue.id).toBe('bybit-spot');
  });

  it('venueOperatorCredentialEnvPrefix maps venue ids to operator env keys (D49)', () => {
    expect(venueOperatorCredentialEnvPrefix('binance-spot')).toBe('VENUE_AGGREGATION_BINANCE_SPOT');
    expect(venueOperatorCredentialEnvPrefix('okx-spot')).toBe('VENUE_AGGREGATION_OKX_SPOT');
    const env = {
      [`${venueOperatorCredentialEnvPrefix('bybit-spot')}_API_KEY`]: 'k',
      [`${venueOperatorCredentialEnvPrefix('bybit-spot')}_API_SECRET`]: 's',
    };
    expect(loadVenueOperatorCredentials('bybit-spot', env)).toMatchObject({ venueId: 'bybit-spot' });
  });
});

describe('aggregation trading door — factory integration', () => {
  for (const id of PUBLIC_MARKET_DATA_VENUE_IDS) {
    it(`${id}: MD + trade + account adapters exist; null creds probe`, () => {
      const md = createVenueMarketDataAdapter(id);
      const trade = createVenueTradeAdapter(id, null);
      const account = createVenueAccountAdapter(id, null);
      expect(md).not.toBeNull();
      expect(trade).not.toBeNull();
      expect(account).not.toBeNull();
      expect(md!.venue.id).toBe(id);
      expect(trade!.venue.id).toBe(id);
      expect(account!.venue.id).toBe(id);
    });

    it(`${id}: place refuses not_ready without HTTP port`, async () => {
      const adapter = createVenueTradeAdapter(id, tradeOnlyCreds(id), {
        http: new GetOnlyHttp(),
        restBase: 'https://rest.test',
        clock: () => 1,
        snapshotLimit: 5,
      });
      expect(adapter).not.toBeNull();
      await expect(adapter!.placeOrder(LIMIT_ORDER)).rejects.toMatchObject({ reason: 'not_ready' });
    });
  }

  it('unknown venue id returns null for all factories', () => {
    for (const bad of ['', 'off', 'none', 'false', 'not-a-venue', 'ccxt', 'kraken-spot']) {
      expect(createVenueMarketDataAdapter(bad)).toBeNull();
      expect(createVenueTradeAdapter(bad, null)).toBeNull();
      expect(createVenueAccountAdapter(bad, null)).toBeNull();
    }
  });

  it('trade/account refuse without credentials — never silent success', async () => {
    const trade = createVenueTradeAdapter('binance-spot', null);
    const account = createVenueAccountAdapter('binance-spot', null);
    expect(trade).not.toBeNull();
    expect(account).not.toBeNull();
    await expect(trade!.placeOrder(LIMIT_ORDER)).rejects.toThrow(VenueCredentialsMissingError);
    await expect(account!.balances()).rejects.toThrow(VenueCredentialsMissingError);
  });
});
