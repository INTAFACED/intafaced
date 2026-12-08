import {
  PROTOCOL_PQ_ACCOUNT_PREPARE,
  PROTOCOL_PQ_ACCOUNT_STATUS,
  PROTOCOL_PQ_ACCOUNT_TURN_ON,
  PROTOCOL_PQ_PASSKEY_REMOVE_PREPARE,
  PROTOCOL_PQ_PASSKEY_REMOVE_SEND,
  PROTOCOL_PQ_TRADING_KEY_APPROVE,
  PROTOCOL_PQ_TRADING_KEY_PREPARE,
  PROTOCOL_PQ_WITHDRAWAL_ADDRESS_PREPARE,
  PROTOCOL_PQ_WITHDRAWAL_ADDRESS_SEND,
  PROTOCOL_PQ_WITHDRAWAL_ADDRESSES,
  PROTOCOL_PQ_WITHDRAW_PREPARE,
  PROTOCOL_PQ_WITHDRAW_SEND,
} from '@intafaced/contracts/protocol-pq-account-procedures';
import { venueArrivalsSchema, venueBalancesSchema } from '@intafaced/contracts/protocol-venue-account';
import type { ApiClient } from '../../../shared/api';
import type { PqKeys } from './signing-link';

/** A refusal here is this call's own answer, never proof that the exchange sign-in ended. */
const keepSessionFor = [
  'protocol.pq_account_signature',
  'protocol.pq_signature',
  'protocol.pq_passkey_removed',
  'protocol.pq_passkey_self',
];

/** svc-protocol's post-quantum account (J-wallet-27), for the signed-in person. Only public keys are sent. */
export function createPostQuantumApi(api: ApiClient) {
  return {
    status: (signal?: AbortSignal) => api.call(PROTOCOL_PQ_ACCOUNT_STATUS, undefined, { signal }),
    prepare: (keys: PqKeys) => api.call(PROTOCOL_PQ_ACCOUNT_PREPARE, keys),
    turnOn: (signed: PqKeys & { deadline: string; signature: string }) => api.call(PROTOCOL_PQ_ACCOUNT_TURN_ON, signed, { keepSessionFor }),
    /** What a passkey signs to approve a trading key (J-wallet-27 #4): the key's address only. */
    tradingKeyPrepare: (key: string, validUntil: number) =>
      api.call(PROTOCOL_PQ_TRADING_KEY_PREPARE, { key, validUntil: String(validUntil) }),
    tradingKeyApprove: (signed: { key: string; name: string; deadline: string; by: 'main' | 'backup'; signature: string }) =>
      api.call(PROTOCOL_PQ_TRADING_KEY_APPROVE, signed, { keepSessionFor }),
    /** The account's withdrawal addresses and when each becomes usable (J-wallet-27 #5), as the chain reports them. */
    withdrawalAddresses: (signal?: AbortSignal) => api.call(PROTOCOL_PQ_WITHDRAWAL_ADDRESSES, undefined, { signal }),
    /** What a passkey signs to add or cancel a withdrawal address. */
    withdrawalAddressPrepare: (action: 'add' | 'cancel', to: string) => api.call(PROTOCOL_PQ_WITHDRAWAL_ADDRESS_PREPARE, { action, to }),
    withdrawalAddressSend: (signed: { action: 'add' | 'cancel'; to: string; deadline: string; by: 'main' | 'backup'; signature: string }) =>
      api.call(PROTOCOL_PQ_WITHDRAWAL_ADDRESS_SEND, signed, { keepSessionFor }),
    /** What a passkey signs to send USDC to a waited withdrawal address (J-wallet-27 #6). */
    withdrawPrepare: (to: string, amount: string) => api.call(PROTOCOL_PQ_WITHDRAW_PREPARE, { to, amount }),
    withdrawSend: (signed: { to: string; amount: string; deadline: string; by: 'main' | 'backup'; signature: string }) =>
      api.call(PROTOCOL_PQ_WITHDRAW_SEND, signed, { keepSessionFor }),
    /** What the other passkey signs to remove one of the account's two passkeys (J-wallet-27 #8). */
    passkeyRemovePrepare: (remove: 'main' | 'backup') => api.call(PROTOCOL_PQ_PASSKEY_REMOVE_PREPARE, { remove }),
    passkeyRemoveSend: (signed: { remove: 'main' | 'backup'; deadline: string; by: 'main' | 'backup'; signature: string }) =>
      api.call(PROTOCOL_PQ_PASSKEY_REMOVE_SEND, signed, { keepSessionFor }),
  };
}

/**
 * The post-quantum account's money on the venue (J-wallet-27 #3), through svc-trade's user-venue door: the account's
 * balance and the credits into it as the venue reports them, the transfer in that opened it with the venue's one-time
 * fee. Nothing here moves money.
 */
export function createPqMoneyApi(api: ApiClient) {
  return {
    balances: (address: string, signal?: AbortSignal) =>
      api.rest('/venue/balances', venueBalancesSchema, { query: { owner: address.toLowerCase() }, signal }),
    arrivals: (address: string, signal?: AbortSignal) =>
      api.rest('/venue/arrivals', venueArrivalsSchema, { query: { owner: address.toLowerCase() }, signal }),
  };
}

/** A send's business key: the wallet and the moment it was asked for, kept until the venue answers it definitely. */
export function pqSendKey(owner: string, askedAt: number): string {
  return `pq-send:${owner.toLowerCase()}:${askedAt}`;
}
