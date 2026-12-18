import {
  PROTOCOL_EMBEDDED_WALLET_REFUSALS,
  protocolEmbeddedWalletReadInputSchema,
  type EmbeddedWalletPasskey,
} from '@intafaced/contracts/protocol-embedded-wallet';
import {
  PROTOCOL_EMBEDDED_WALLET_BACKED_UP,
  PROTOCOL_EMBEDDED_WALLET_CREATE,
  PROTOCOL_EMBEDDED_WALLET_READ,
  PROTOCOL_EMBEDDED_WALLET_STATUS,
} from '@intafaced/contracts/protocol-wallet-procedures';
import type { ApiClient } from '../../../shared/api';
import type { NodeRead } from './provider-client';

const keepSessionFor = PROTOCOL_EMBEDDED_WALLET_REFUSALS;

export function createEmbeddedWalletApi(api: Pick<ApiClient, 'call'>) {
  const read: NodeRead = async (method, params, chainId) => {
    const ask = protocolEmbeddedWalletReadInputSchema.safeParse({ chainId, method, params });
    if (!ask.success) return null;
    const answer = await api.call(PROTOCOL_EMBEDDED_WALLET_READ, ask.data, { keepSessionFor }).catch(() => null);
    return answer?.ok && answer.data.error === null ? (answer.data.result ?? null) : null;
  };
  return {
    read,
    status: (signal?: AbortSignal) => api.call(PROTOCOL_EMBEDDED_WALLET_STATUS, undefined, { keepSessionFor, signal }),
    create: (passkey: EmbeddedWalletPasskey) => api.call(PROTOCOL_EMBEDDED_WALLET_CREATE, { passkey }, { keepSessionFor }),
    backedUp: () => api.call(PROTOCOL_EMBEDDED_WALLET_BACKED_UP, undefined, { keepSessionFor }),
  };
}
export type EmbeddedWalletApi = ReturnType<typeof createEmbeddedWalletApi>;
