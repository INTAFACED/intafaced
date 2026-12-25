import {
  PROTOCOL_VENUE_WALLET_REFUSALS,
  type ProtocolVenueWalletConnection,
  type ProtocolVenueWalletMade,
  type VenueWalletAction,
} from '@intafaced/contracts/protocol-venue-wallet';
import {
  PROTOCOL_VENUE_WALLET_AUTHORIZE,
  PROTOCOL_VENUE_WALLET_CHALLENGE,
  PROTOCOL_VENUE_WALLET_DISCONNECT,
  PROTOCOL_VENUE_WALLET_OPEN,
  PROTOCOL_VENUE_WALLET_STATUS,
} from '@intafaced/contracts/protocol-wallet-procedures';
import type { ApiClient, ApiResult } from '../../../shared/api';

export type VenueConnection = ProtocolVenueWalletConnection;
export type VenueMadeWallet = ProtocolVenueWalletMade;
export type VenueWalletStatus = { connections: VenueConnection[]; made: VenueMadeWallet | null };

const keepSessionFor = PROTOCOL_VENUE_WALLET_REFUSALS;
const SHARED_STATUS_TTL_MS = 15_000;

interface SharedVenueStatusEntry {
  inFlight: Promise<ApiResult<VenueWalletStatus>> | null;
  status: VenueWalletStatus | null;
  at: number;
}

const sharedVenueStatuses = new WeakMap<Pick<ApiClient, 'call'>, SharedVenueStatusEntry>();

function awaitWithSignal<T>(flight: Promise<ApiResult<T>>, signal?: AbortSignal): Promise<ApiResult<T>> {
  if (!signal) return flight;
  if (signal.aborted) return Promise.resolve({ ok: false, reason: 'aborted', message: 'Request cancelled.' });
  return new Promise((resolve) => {
    const onAbort = () => resolve({ ok: false, reason: 'aborted', message: 'Request cancelled.' });
    signal.addEventListener('abort', onAbort, { once: true });
    void flight.then((result) => {
      signal.removeEventListener('abort', onAbort);
      if (!signal.aborted) resolve(result);
    });
  });
}

export function forgetVenueWalletStatus(api: Pick<ApiClient, 'call'>): void {
  sharedVenueStatuses.delete(api);
}

export function readSharedVenueWalletStatus(api: Pick<ApiClient, 'call'>, signal?: AbortSignal): Promise<ApiResult<VenueWalletStatus>> {
  const entry = sharedVenueStatuses.get(api);
  if (entry?.status && Date.now() - entry.at < SHARED_STATUS_TTL_MS) {
    return Promise.resolve({ ok: true, data: entry.status });
  }
  if (entry?.inFlight) return awaitWithSignal(entry.inFlight, signal);
  const next: SharedVenueStatusEntry = entry ?? { inFlight: null, status: null, at: 0 };
  const flight = api.call(PROTOCOL_VENUE_WALLET_STATUS, undefined, { keepSessionFor }).then((result) => {
    if (next.inFlight === flight) next.inFlight = null;
    if (result.ok && sharedVenueStatuses.get(api) === next) {
      next.status = result.data;
      next.at = Date.now();
    }
    return result;
  });
  next.inFlight = flight;
  sharedVenueStatuses.set(api, next);
  return awaitWithSignal(flight, signal);
}

export function createVenueWalletApi(api: ApiClient) {
  return {
    status: async (signal?: AbortSignal) => {
      const result = await api.call(PROTOCOL_VENUE_WALLET_STATUS, undefined, { keepSessionFor, signal });
      if (result.ok) sharedVenueStatuses.set(api, { inFlight: null, status: result.data, at: Date.now() });
      return result;
    },
    challenge: (input: { address: string; origin: string }) => api.call(PROTOCOL_VENUE_WALLET_CHALLENGE, input, { keepSessionFor }),
    open: async (input: { challenge: string; signature: string }) => {
      forgetVenueWalletStatus(api);
      const result = await api.call(PROTOCOL_VENUE_WALLET_OPEN, input, { keepSessionFor });
      forgetVenueWalletStatus(api);
      return result;
    },
    disconnect: async (address: string) => {
      forgetVenueWalletStatus(api);
      const result = await api.call(PROTOCOL_VENUE_WALLET_DISCONNECT, { address }, { keepSessionFor });
      forgetVenueWalletStatus(api);
      return result;
    },
    authorize: async (address: string, action: VenueWalletAction) => {
      forgetVenueWalletStatus(api);
      const result = await api.call(PROTOCOL_VENUE_WALLET_AUTHORIZE, { address, action }, { keepSessionFor });
      forgetVenueWalletStatus(api);
      return result;
    },
  };
}
export type VenueWalletApi = ReturnType<typeof createVenueWalletApi>;
