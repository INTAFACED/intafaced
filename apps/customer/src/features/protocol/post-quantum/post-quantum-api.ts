import {
  PROTOCOL_PQ_ACCOUNT_PREPARE,
  PROTOCOL_PQ_ACCOUNT_STATUS,
  PROTOCOL_PQ_ACCOUNT_TURN_ON,
  PROTOCOL_PQ_EVM_MOVE_PREPARE,
  PROTOCOL_PQ_EVM_MOVE_SEND,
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

const keepSessionFor = [
  'protocol.pq_account_signature',
  'protocol.pq_signature',
  'protocol.pq_passkey_removed',
  'protocol.pq_passkey_self',
];

export function createPostQuantumApi(api: ApiClient) {
  return {
    status: (signal?: AbortSignal) => api.call(PROTOCOL_PQ_ACCOUNT_STATUS, undefined, { signal }),
    prepare: (keys: PqKeys) => api.call(PROTOCOL_PQ_ACCOUNT_PREPARE, keys),
    turnOn: (signed: PqKeys & { deadline: string; signature: string }) => api.call(PROTOCOL_PQ_ACCOUNT_TURN_ON, signed, { keepSessionFor }),
    tradingKeyPrepare: (key: string, validUntil: number) =>
      api.call(PROTOCOL_PQ_TRADING_KEY_PREPARE, { key, validUntil: String(validUntil) }),
    tradingKeyApprove: (signed: { key: string; name: string; deadline: string; by: 'main' | 'backup'; signature: string }) =>
      api.call(PROTOCOL_PQ_TRADING_KEY_APPROVE, signed, { keepSessionFor }),
    withdrawalAddresses: (signal?: AbortSignal) => api.call(PROTOCOL_PQ_WITHDRAWAL_ADDRESSES, undefined, { signal }),
    withdrawalAddressPrepare: (action: 'add' | 'cancel', to: string) => api.call(PROTOCOL_PQ_WITHDRAWAL_ADDRESS_PREPARE, { action, to }),
    withdrawalAddressSend: (signed: { action: 'add' | 'cancel'; to: string; deadline: string; by: 'main' | 'backup'; signature: string }) =>
      api.call(PROTOCOL_PQ_WITHDRAWAL_ADDRESS_SEND, signed, { keepSessionFor }),
    withdrawPrepare: (to: string, amount: string, from: 'venue' | 'evm' = 'venue') =>
      api.call(PROTOCOL_PQ_WITHDRAW_PREPARE, { to, amount, from }),
    withdrawSend: (signed: {
      to: string;
      amount: string;
      from?: 'venue' | 'evm';
      deadline: string;
      by: 'main' | 'backup';
      signature: string;
    }) => api.call(PROTOCOL_PQ_WITHDRAW_SEND, { from: 'venue', ...signed }, { keepSessionFor }),
    evmMovePrepare: (amount: string) => api.call(PROTOCOL_PQ_EVM_MOVE_PREPARE, { amount }),
    evmMoveSend: (signed: { amount: string; deadline: string; by: 'main' | 'backup'; signature: string }) =>
      api.call(PROTOCOL_PQ_EVM_MOVE_SEND, signed, { keepSessionFor }),
    passkeyRemovePrepare: (remove: 'main' | 'backup') => api.call(PROTOCOL_PQ_PASSKEY_REMOVE_PREPARE, { remove }),
    passkeyRemoveSend: (signed: { remove: 'main' | 'backup'; deadline: string; by: 'main' | 'backup'; signature: string }) =>
      api.call(PROTOCOL_PQ_PASSKEY_REMOVE_SEND, signed, { keepSessionFor }),
  };
}

export function createPqMoneyApi(api: ApiClient) {
  return {
    balances: (address: string, signal?: AbortSignal) =>
      api.rest('/venue/balances', venueBalancesSchema, { query: { owner: address.toLowerCase() }, signal }),
    arrivals: (address: string, signal?: AbortSignal) =>
      api.rest('/venue/arrivals', venueArrivalsSchema, { query: { owner: address.toLowerCase() }, signal }),
  };
}

export function pqSendKey(owner: string, askedAt: number): string {
  return `pq-send:${owner.toLowerCase()}:${askedAt}`;
}
