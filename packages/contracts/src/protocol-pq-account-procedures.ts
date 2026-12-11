import { defineProcedure, NO_INPUT, type Refusals } from './procedure.js';
import {
  protocolPqAccountOfInputSchema,
  protocolPqAccountOfOutputSchema,
  protocolPqAccountPrepareInputSchema,
  protocolPqAccountPrepareOutputSchema,
  protocolPqAccountSchema,
  protocolPqAccountStatusOutputSchema,
  protocolPqAccountTurnOnInputSchema,
  protocolPqEvmMovePrepareInputSchema,
  protocolPqEvmMovePrepareOutputSchema,
  protocolPqEvmMoveSendInputSchema,
  protocolPqEvmMoveSendOutputSchema,
  protocolPqPasskeyRemovePrepareInputSchema,
  protocolPqPasskeyRemovePrepareOutputSchema,
  protocolPqPasskeyRemoveSendInputSchema,
  protocolPqTradingKeyApproveInputSchema,
  protocolPqTradingKeyApproveOutputSchema,
  protocolPqTradingKeyPrepareInputSchema,
  protocolPqTradingKeyPrepareOutputSchema,
  protocolPqWithdrawalAddressPrepareInputSchema,
  protocolPqWithdrawalAddressPrepareOutputSchema,
  protocolPqWithdrawalAddressesSchema,
  protocolPqWithdrawalAddressSendInputSchema,
  protocolPqWithdrawPrepareInputSchema,
  protocolPqWithdrawPrepareOutputSchema,
  protocolPqWithdrawSendInputSchema,
  protocolPqWithdrawSendOutputSchema,
} from './protocol-pq-account.js';

const base = {
  service: 'svc-protocol',
  module: 'protocol',
  transport: 'trpc',
  access: { caller: 'scope', scope: 'protocol:read', module: 'protocol', plane: 'protocol', person: true },
} as const;

const KEYS_REFUSED = {
  'protocol.pq_account_unset': 'PRECONDITION_FAILED',
  'protocol.pq_account_no_wallet': 'PRECONDITION_FAILED',
  'protocol.pq_account_no_backup': 'BAD_REQUEST',
} as const satisfies Refusals;

const MAIN = '0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470';
const BACKUP = '0x4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45';

export const PROTOCOL_PQ_ACCOUNT_STATUS = defineProcedure({
  ...base,
  name: 'protocol.pqAccount.status',
  kind: 'query',
  path: 'pqAccount.status',
  refusals: {},
  input: NO_INPUT,
  output: protocolPqAccountStatusOutputSchema,
  samples: [{ verdict: 'accept' }],
});

export const PROTOCOL_PQ_ACCOUNT_PREPARE = defineProcedure({
  ...base,
  name: 'protocol.pqAccount.prepare',
  kind: 'mutation',
  path: 'pqAccount.prepare',
  refusals: {
    ...KEYS_REFUSED,
    'wallet.paid_signatures_spent': 'TOO_MANY_REQUESTS',
    'wallet.paid_signature_ceiling_unset': 'PRECONDITION_FAILED',
  },
  input: protocolPqAccountPrepareInputSchema,
  output: protocolPqAccountPrepareOutputSchema,
  samples: [
    { verdict: 'accept', input: { mainKey: MAIN, backupKey: BACKUP } },
    { verdict: 'refuse', input: { mainKey: MAIN } },
  ],
});

export const PROTOCOL_PQ_ACCOUNT_TURN_ON = defineProcedure({
  ...base,
  name: 'protocol.pqAccount.turnOn',
  kind: 'mutation',
  path: 'pqAccount.turnOn',
  refusals: {
    ...KEYS_REFUSED,
    'protocol.pq_account_signature': 'FORBIDDEN',
    'protocol.pq_account_expired': 'PRECONDITION_FAILED',
    'protocol.pq_account_relay_down': 'SERVICE_UNAVAILABLE',
    'protocol.pq_relay_spent': 'TOO_MANY_REQUESTS',
    'protocol.pq_account_pending': 'CONFLICT',
  },
  input: protocolPqAccountTurnOnInputSchema,
  output: protocolPqAccountSchema,
  samples: [
    { verdict: 'accept', input: { mainKey: MAIN, backupKey: BACKUP, deadline: '1800000000', signature: `0x${'ab'.repeat(65)}` } },
    { verdict: 'refuse', input: { mainKey: MAIN, backupKey: BACKUP, deadline: '0', signature: '0x' } },
  ],
});

export const PROTOCOL_PQ_ACCOUNT_OF = defineProcedure({
  service: 'svc-protocol',
  transport: 'trpc',
  access: { caller: 'service', callers: ['svc-trade'] },
  name: 'protocol.pqAccount.of',
  kind: 'mutation',
  path: 'pqAccount.of',
  refusals: {},
  input: protocolPqAccountOfInputSchema,
  output: protocolPqAccountOfOutputSchema,
  samples: [
    { verdict: 'accept', input: { owner: '0x00000000000000000000000000000000000000a1' } },
    { verdict: 'refuse', input: { owner: '0x12' } },
  ],
});

const NO_ACCOUNT_REFUSED = {
  'protocol.pq_account_unset': 'PRECONDITION_FAILED',
  'protocol.pq_account_no_wallet': 'PRECONDITION_FAILED',
  'protocol.pq_account_off': 'PRECONDITION_FAILED',
} as const satisfies Refusals;

const KEY = '0x00000000000000000000000000000000000000b7';

export const PROTOCOL_PQ_TRADING_KEY_PREPARE = defineProcedure({
  ...base,
  name: 'protocol.pqAccount.tradingKeyPrepare',
  kind: 'mutation',
  path: 'pqAccount.tradingKeyPrepare',
  refusals: {
    ...NO_ACCOUNT_REFUSED,
    'protocol.pq_trading_key_expiry': 'BAD_REQUEST',
  },
  input: protocolPqTradingKeyPrepareInputSchema,
  output: protocolPqTradingKeyPrepareOutputSchema,
  samples: [
    { verdict: 'accept', input: { key: KEY, validUntil: '1800000000000' } },
    { verdict: 'refuse', input: { key: KEY, validUntil: 'soon' } },
  ],
});

export const PROTOCOL_PQ_TRADING_KEY_APPROVE = defineProcedure({
  ...base,
  name: 'protocol.pqAccount.tradingKeyApprove',
  kind: 'mutation',
  path: 'pqAccount.tradingKeyApprove',
  refusals: {
    ...NO_ACCOUNT_REFUSED,
    'protocol.pq_passkey_removed': 'FORBIDDEN',
    'protocol.pq_signature': 'FORBIDDEN',
    'protocol.pq_account_expired': 'PRECONDITION_FAILED',
    'protocol.pq_account_relay_down': 'SERVICE_UNAVAILABLE',
    'protocol.pq_relay_spent': 'TOO_MANY_REQUESTS',
    'protocol.pq_account_pending': 'CONFLICT',
  },
  input: protocolPqTradingKeyApproveInputSchema,
  output: protocolPqTradingKeyApproveOutputSchema,
  samples: [
    {
      verdict: 'accept',
      input: {
        key: KEY,
        name: 'pq-trading valid_until 1800000000000',
        deadline: '1800000000',
        by: 'main',
        signature: `0x${'ab'.repeat(7856)}`,
      },
    },
    { verdict: 'refuse', input: { key: KEY, name: 'pq-trading', deadline: '1800000000', by: 'main', signature: '0xab' } },
  ],
});

const TO = '0x00000000000000000000000000000000000000c8';

export const PROTOCOL_PQ_WITHDRAWAL_ADDRESSES = defineProcedure({
  ...base,
  name: 'protocol.pqAccount.withdrawalAddresses',
  kind: 'query',
  path: 'pqAccount.withdrawalAddresses',
  refusals: NO_ACCOUNT_REFUSED,
  input: NO_INPUT,
  output: protocolPqWithdrawalAddressesSchema,
  samples: [{ verdict: 'accept' }],
});

const ADDRESS_REFUSED = {
  ...NO_ACCOUNT_REFUSED,
  'protocol.pq_address_listed': 'CONFLICT',
  'protocol.pq_address_not_listed': 'PRECONDITION_FAILED',
  'protocol.pq_address_invalid': 'BAD_REQUEST',
} as const satisfies Refusals;

export const PROTOCOL_PQ_WITHDRAWAL_ADDRESS_PREPARE = defineProcedure({
  ...base,
  name: 'protocol.pqAccount.withdrawalAddressPrepare',
  kind: 'mutation',
  path: 'pqAccount.withdrawalAddressPrepare',
  refusals: ADDRESS_REFUSED,
  input: protocolPqWithdrawalAddressPrepareInputSchema,
  output: protocolPqWithdrawalAddressPrepareOutputSchema,
  samples: [
    { verdict: 'accept', input: { action: 'add', to: TO } },
    { verdict: 'refuse', input: { action: 'remove', to: TO } },
  ],
});

export const PROTOCOL_PQ_WITHDRAWAL_ADDRESS_SEND = defineProcedure({
  ...base,
  name: 'protocol.pqAccount.withdrawalAddressSend',
  kind: 'mutation',
  path: 'pqAccount.withdrawalAddressSend',
  refusals: {
    ...ADDRESS_REFUSED,
    'protocol.pq_passkey_removed': 'FORBIDDEN',
    'protocol.pq_signature': 'FORBIDDEN',
    'protocol.pq_account_expired': 'PRECONDITION_FAILED',
    'protocol.pq_account_relay_down': 'SERVICE_UNAVAILABLE',
    'protocol.pq_relay_spent': 'TOO_MANY_REQUESTS',
    'protocol.pq_account_pending': 'CONFLICT',
  },
  input: protocolPqWithdrawalAddressSendInputSchema,
  output: protocolPqWithdrawalAddressesSchema,
  samples: [
    {
      verdict: 'accept',
      input: { action: 'add', to: TO, deadline: '1800000000', by: 'backup', signature: `0x${'ab'.repeat(7856)}` },
    },
    { verdict: 'refuse', input: { action: 'add', to: TO, deadline: '1800000000', by: 'main', signature: '0xab' } },
  ],
});

const WITHDRAW_REFUSED = {
  ...NO_ACCOUNT_REFUSED,
  'protocol.pq_address_not_listed': 'PRECONDITION_FAILED',
  'protocol.pq_address_waiting': 'PRECONDITION_FAILED',
  'protocol.pq_withdraw_amount': 'BAD_REQUEST',
  'protocol.pq_withdraw_over_limit': 'PRECONDITION_FAILED',
  'protocol.pq_evm_units': 'BAD_REQUEST',
  'protocol.pq_evm_short': 'PRECONDITION_FAILED',
} as const satisfies Refusals;

export const PROTOCOL_PQ_WITHDRAW_PREPARE = defineProcedure({
  ...base,
  name: 'protocol.pqAccount.withdrawPrepare',
  kind: 'mutation',
  path: 'pqAccount.withdrawPrepare',
  refusals: WITHDRAW_REFUSED,
  input: protocolPqWithdrawPrepareInputSchema,
  output: protocolPqWithdrawPrepareOutputSchema,
  samples: [
    { verdict: 'accept', input: { to: TO, amount: '20' } },
    { verdict: 'accept', input: { to: TO, amount: '10', from: 'evm' } },
    { verdict: 'refuse', input: { to: TO, amount: '-20' } },
    { verdict: 'refuse', input: { to: TO, amount: '10', from: 'core' } },
  ],
});

export const PROTOCOL_PQ_WITHDRAW_SEND = defineProcedure({
  ...base,
  name: 'protocol.pqAccount.withdrawSend',
  kind: 'mutation',
  path: 'pqAccount.withdrawSend',
  refusals: {
    ...WITHDRAW_REFUSED,
    'protocol.pq_passkey_removed': 'FORBIDDEN',
    'protocol.pq_signature': 'FORBIDDEN',
    'protocol.pq_account_expired': 'PRECONDITION_FAILED',
    'protocol.pq_account_relay_down': 'SERVICE_UNAVAILABLE',
    'protocol.pq_relay_spent': 'TOO_MANY_REQUESTS',
    'protocol.pq_account_pending': 'CONFLICT',
  },
  input: protocolPqWithdrawSendInputSchema,
  output: protocolPqWithdrawSendOutputSchema,
  samples: [
    {
      verdict: 'accept',
      input: { to: TO, amount: '20', deadline: '1800000000', by: 'backup', signature: `0x${'ab'.repeat(7856)}` },
    },
    { verdict: 'refuse', input: { to: TO, amount: '20', deadline: '1800000000', by: 'main', signature: '0xab' } },
  ],
});

const PASSKEY_REFUSED = {
  ...NO_ACCOUNT_REFUSED,
  'protocol.pq_passkey_removed': 'FORBIDDEN',
} as const satisfies Refusals;

export const PROTOCOL_PQ_PASSKEY_REMOVE_PREPARE = defineProcedure({
  ...base,
  name: 'protocol.pqAccount.passkeyRemovePrepare',
  kind: 'mutation',
  path: 'pqAccount.passkeyRemovePrepare',
  refusals: PASSKEY_REFUSED,
  input: protocolPqPasskeyRemovePrepareInputSchema,
  output: protocolPqPasskeyRemovePrepareOutputSchema,
  samples: [
    { verdict: 'accept', input: { remove: 'main' } },
    { verdict: 'refuse', input: { remove: 'both' } },
  ],
});

export const PROTOCOL_PQ_PASSKEY_REMOVE_SEND = defineProcedure({
  ...base,
  name: 'protocol.pqAccount.passkeyRemoveSend',
  kind: 'mutation',
  path: 'pqAccount.passkeyRemoveSend',
  refusals: {
    ...PASSKEY_REFUSED,
    'protocol.pq_passkey_self': 'BAD_REQUEST',
    'protocol.pq_signature': 'FORBIDDEN',
    'protocol.pq_account_expired': 'PRECONDITION_FAILED',
    'protocol.pq_account_relay_down': 'SERVICE_UNAVAILABLE',
    'protocol.pq_relay_spent': 'TOO_MANY_REQUESTS',
    'protocol.pq_account_pending': 'CONFLICT',
  },
  input: protocolPqPasskeyRemoveSendInputSchema,
  output: protocolPqAccountSchema,
  samples: [
    { verdict: 'accept', input: { remove: 'main', deadline: '1800000000', by: 'backup', signature: `0x${'ab'.repeat(7856)}` } },
    { verdict: 'refuse', input: { remove: 'main', deadline: '1800000000', by: 'backup', signature: '0xab' } },
  ],
});

const EVM_MOVE_REFUSED = {
  ...NO_ACCOUNT_REFUSED,
  'protocol.pq_withdraw_amount': 'BAD_REQUEST',
  'protocol.pq_evm_units': 'BAD_REQUEST',
} as const satisfies Refusals;

export const PROTOCOL_PQ_EVM_MOVE_PREPARE = defineProcedure({
  ...base,
  name: 'protocol.pqAccount.evmMovePrepare',
  kind: 'mutation',
  path: 'pqAccount.evmMovePrepare',
  refusals: EVM_MOVE_REFUSED,
  input: protocolPqEvmMovePrepareInputSchema,
  output: protocolPqEvmMovePrepareOutputSchema,
  samples: [
    { verdict: 'accept', input: { amount: '10' } },
    { verdict: 'refuse', input: { amount: '-10' } },
  ],
});

export const PROTOCOL_PQ_EVM_MOVE_SEND = defineProcedure({
  ...base,
  name: 'protocol.pqAccount.evmMoveSend',
  kind: 'mutation',
  path: 'pqAccount.evmMoveSend',
  refusals: {
    ...EVM_MOVE_REFUSED,
    'protocol.pq_passkey_removed': 'FORBIDDEN',
    'protocol.pq_signature': 'FORBIDDEN',
    'protocol.pq_account_expired': 'PRECONDITION_FAILED',
    'protocol.pq_account_relay_down': 'SERVICE_UNAVAILABLE',
    'protocol.pq_relay_spent': 'TOO_MANY_REQUESTS',
    'protocol.pq_account_pending': 'CONFLICT',
  },
  input: protocolPqEvmMoveSendInputSchema,
  output: protocolPqEvmMoveSendOutputSchema,
  samples: [
    { verdict: 'accept', input: { amount: '10', deadline: '1800000000', by: 'backup', signature: `0x${'ab'.repeat(7856)}` } },
    { verdict: 'refuse', input: { amount: '10', deadline: '1800000000', by: 'main', signature: '0xab' } },
  ],
});
