import { PROTOCOL_EMBEDDED_WALLET_REFUSALS, type EmbeddedWalletPasskey } from '@intafaced/contracts/protocol-embedded-wallet';
import {
  PROTOCOL_EMBEDDED_WALLET_BACKED_UP,
  PROTOCOL_EMBEDDED_WALLET_CREATE,
  PROTOCOL_EMBEDDED_WALLET_STATUS,
} from '@intafaced/contracts/protocol-wallet-procedures';
import type { ApiClient } from '../../../shared/api';

const keepSessionFor = PROTOCOL_EMBEDDED_WALLET_REFUSALS;

export function createEmbeddedWalletApi(api: ApiClient) {
  return {
    status: (signal?: AbortSignal) => api.call(PROTOCOL_EMBEDDED_WALLET_STATUS, undefined, { keepSessionFor, signal }),
    create: (passkey: EmbeddedWalletPasskey) => api.call(PROTOCOL_EMBEDDED_WALLET_CREATE, { passkey }, { keepSessionFor }),
    backedUp: () => api.call(PROTOCOL_EMBEDDED_WALLET_BACKED_UP, undefined, { keepSessionFor }),
  };
}
export type EmbeddedWalletApi = ReturnType<typeof createEmbeddedWalletApi>;
