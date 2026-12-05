import {
  PROTOCOL_PQ_ACCOUNT_PREPARE,
  PROTOCOL_PQ_ACCOUNT_STATUS,
  PROTOCOL_PQ_ACCOUNT_TURN_ON,
} from '@intafaced/contracts/protocol-pq-account-procedures';
import type { ApiClient } from '../../../shared/api';
import type { PqKeys } from './signing-link';

/** A refusal here is this call's own answer, never proof that the exchange sign-in ended. */
const keepSessionFor = ['protocol.pq_account_signature'];

/** svc-protocol's post-quantum account (J-wallet-27), for the signed-in person. Only public keys are sent. */
export function createPostQuantumApi(api: ApiClient) {
  return {
    status: (signal?: AbortSignal) => api.call(PROTOCOL_PQ_ACCOUNT_STATUS, undefined, { signal }),
    prepare: (keys: PqKeys) => api.call(PROTOCOL_PQ_ACCOUNT_PREPARE, keys),
    turnOn: (signed: PqKeys & { deadline: string; signature: string }) => api.call(PROTOCOL_PQ_ACCOUNT_TURN_ON, signed, { keepSessionFor }),
  };
}
