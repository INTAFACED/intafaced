import { assertTradeOnly, type VenueCredentials } from '@intafaced/venue-contracts';
import {
  createVenueAccountAdapter,
  createVenueTradeAdapter,
  PUBLIC_MARKET_DATA_VENUE_IDS,
  type VenueAccountAdapterOptions,
  type VenueTradeAdapter,
  type VenueTradeAdapterOptions,
} from './factory.js';

export function venueOperatorCredentialEnvPrefix(venueId: string): string {
  return `VENUE_AGGREGATION_${venueId.trim().toUpperCase().replace(/-/g, '_')}`;
}

export function loadVenueOperatorCredentials(venueId: string, env: NodeJS.ProcessEnv = process.env): VenueCredentials | null {
  const id = venueId.trim().toLowerCase();
  const prefix = venueOperatorCredentialEnvPrefix(id);
  const apiKey = env[`${prefix}_API_KEY`]?.trim() ?? '';
  const apiSecret = env[`${prefix}_API_SECRET`]?.trim() ?? '';
  if (!apiKey || !apiSecret) return null;

  const passphrase = env[`${prefix}_PASSPHRASE`]?.trim();
  const credentials: VenueCredentials = {
    venueId: id,
    apiKey,
    apiSecret,
    ...(passphrase ? { passphrase } : {}),
    scopes: ['read', 'trade'],
  };
  assertTradeOnly(credentials);
  return credentials;
}

export function createVenueTradeAdapterFromOperatorEnv(
  venueId: string,
  env: NodeJS.ProcessEnv = process.env,
  options?: VenueTradeAdapterOptions,
): VenueTradeAdapter | null {
  const credentials = loadVenueOperatorCredentials(venueId, env);
  if (!credentials) return null;
  return createVenueTradeAdapter(venueId, credentials, options);
}

export function createVenueAccountAdapterFromOperatorEnv(
  venueId: string,
  env: NodeJS.ProcessEnv = process.env,
  options?: VenueAccountAdapterOptions,
) {
  const credentials = loadVenueOperatorCredentials(venueId, env);
  if (!credentials) return null;
  return createVenueAccountAdapter(venueId, credentials, options);
}

export type OperatorVenueTradeWire = {
  readonly adapters: Readonly<Record<string, VenueTradeAdapter>>;
  readonly wiredVenueIds: readonly string[];
};

export function buildOperatorVenueTradeAdapters(
  env: NodeJS.ProcessEnv = process.env,
  options?: VenueTradeAdapterOptions,
): OperatorVenueTradeWire {
  const adapters: Record<string, VenueTradeAdapter> = {};
  const wiredVenueIds: string[] = [];
  for (const id of PUBLIC_MARKET_DATA_VENUE_IDS) {
    const adapter = createVenueTradeAdapterFromOperatorEnv(id, env, options);
    if (!adapter) continue;
    adapters[id] = adapter;
    wiredVenueIds.push(id);
  }
  return { adapters, wiredVenueIds };
}

export type OperatorVenueAccountWire = {
  readonly adapters: Readonly<Record<string, NonNullable<ReturnType<typeof createVenueAccountAdapter>>>>;
  readonly wiredVenueIds: readonly string[];
};

export function buildOperatorVenueAccountAdapters(
  env: NodeJS.ProcessEnv = process.env,
  options?: VenueAccountAdapterOptions,
): OperatorVenueAccountWire {
  const adapters: Record<string, NonNullable<ReturnType<typeof createVenueAccountAdapter>>> = {};
  const wiredVenueIds: string[] = [];
  for (const id of PUBLIC_MARKET_DATA_VENUE_IDS) {
    const adapter = createVenueAccountAdapterFromOperatorEnv(id, env, options);
    if (!adapter) continue;
    adapters[id] = adapter;
    wiredVenueIds.push(id);
  }
  return { adapters, wiredVenueIds };
}

export function describeVenueOperatorCredentials(env: NodeJS.ProcessEnv = process.env) {
  const wiredVenueIds: string[] = [];
  const unsetVenueIds: string[] = [];
  for (const id of PUBLIC_MARKET_DATA_VENUE_IDS) {
    if (loadVenueOperatorCredentials(id, env)) wiredVenueIds.push(id);
    else unsetVenueIds.push(id);
  }
  return {
    venueIds: [...PUBLIC_MARKET_DATA_VENUE_IDS],
    wiredVenueIds,
    unsetVenueIds,
    inventsCredentials: false as const,
    liveCredentialsOperatorIssued: true as const,
  };
}
