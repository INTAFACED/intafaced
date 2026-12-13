import type { Sql } from 'postgres';
import { compareDecimal } from './decimal.js';
import {
  decidePayout,
  isNetworkRoutable,
  isVenueRoutable,
  isWalletRouteRoutable,
  type NetworkState,
  type PayoutRefusalCode,
  type VenueState,
  type WalletRouteState,
} from './policy.js';
import * as store from './store.js';

export interface RegistryReader {
  listRoutableVenues(): Promise<VenueState[]>;
  venuesFor(request: { pair: string; amount: string }): Promise<VenueState[]>;
  listRoutableNetworks(): Promise<NetworkState[]>;
  listRoutableWalletRoutes(): Promise<WalletRouteState[]>;
  evaluatePayout(request: {
    assetCode: string;
    networkId: string;
    merchantId: string;
    amount: string;
  }): Promise<{ allowed: true; route: WalletRouteState; network: NetworkState } | { allowed: false; code: PayoutRefusalCode }>;
}

export function createRegistryReader(sql: Sql): RegistryReader {
  const strip = store.stateOf;
  const routableVenues = async (): Promise<VenueState[]> => (await store.listVenues(sql)).map(strip).filter(isVenueRoutable);
  const routableNetworks = async (): Promise<NetworkState[]> => (await store.listNetworks(sql)).map(strip).filter(isNetworkRoutable);

  return {
    listRoutableVenues: routableVenues,

    async venuesFor({ pair, amount }) {
      return (await routableVenues()).filter(
        (v) => v.supportedPairs.includes(pair) && compareDecimal(amount, v.minOrder!) >= 0 && compareDecimal(amount, v.maxOrder!) <= 0,
      );
    },

    listRoutableNetworks: routableNetworks,

    async listRoutableWalletRoutes() {
      const networks = new Map((await routableNetworks()).map((n) => [n.networkId, n]));
      return (await store.listWalletRoutes(sql))
        .map(store.walletRouteState)
        .filter((r) => isWalletRouteRoutable(r) && networks.get(r.networkId)?.assetCodes.includes(r.assetCode) === true);
    },

    async evaluatePayout({ assetCode, networkId, merchantId, amount }) {
      const [route, network] = await Promise.all([store.getWalletRoute(sql, assetCode, networkId), store.getNetwork(sql, networkId)]);
      const routeState = route === null ? null : store.walletRouteState(route);
      const networkState = network === null ? null : strip(network);
      const decision = decidePayout(routeState, networkState, { merchantId, amount });
      return decision.allowed ? { allowed: true, route: routeState!, network: networkState! } : decision;
    },
  };
}
