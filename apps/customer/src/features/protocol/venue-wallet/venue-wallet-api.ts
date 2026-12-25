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

interface SharedVenueStatusEntry {
  inFlight: Promise<ApiResult<VenueWalletStatus>> | null;
  status: VenueWalletStatus | null;
  at: number;
}

const sharedVenueStatuses = new WeakMap<Pick<ApiClient, 'call'>, SharedVenueStatusEntry>();

export function forgetVenueWalletStatus(api: Pick<ApiClient, 'call'>): void {
  sharedVenueStatuses.delete(api);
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
