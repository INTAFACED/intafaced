import { PROTOCOL_AMM_PAIRS } from '@intafaced/contracts/protocol-amm-procedures';
import type { ProtocolRepresentationStatus } from '@intafaced/contracts/protocol-representation';
import { PROTOCOL_REPRESENTATION_ACCEPT, PROTOCOL_REPRESENTATION_STATUS } from '@intafaced/contracts/protocol-procedures';
import type { ApiClient } from '../../shared/api';

export type RepresentationStatus = ProtocolRepresentationStatus;

export function createProtocolApi(api: ApiClient) {
  return {
    representationStatus: (address: string, signal?: AbortSignal) => api.call(PROTOCOL_REPRESENTATION_STATUS, { address }, { signal }),
    representationAccept: (input: { address: string; version: string; signature: string }) =>
      api.call(PROTOCOL_REPRESENTATION_ACCEPT, input),
    ammPairs: (signal?: AbortSignal) => api.call(PROTOCOL_AMM_PAIRS, undefined, { signal }),
  };
}
export type ProtocolApi = ReturnType<typeof createProtocolApi>;
