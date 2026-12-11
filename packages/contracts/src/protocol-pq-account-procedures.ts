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

/** svc-protocol's `pqAccount.*` (J-wallet-27): the signed-in person's own post-quantum account. */

const base = {
  service: 'svc-protocol',
  module: 'protocol',
  transport: 'trpc',
  access: { caller: 'scope', scope: 'protocol:read', module: 'protocol', plane: 'protocol', person: true },
} as const;

const KEYS_REFUSED = {
  /** The owner's settings are blank, or the chain is a mainnet: no account is made there before an outside audit. */
  'protocol.pq_account_unset': 'PRECONDITION_FAILED',
  /** The person has no wallet of their own to own the account. */
  'protocol.pq_account_no_wallet': 'PRECONDITION_FAILED',
  /** Both keys came from one passkey: the account needs a backup passkey. */
  'protocol.pq_account_no_backup': 'BAD_REQUEST',
} as const satisfies Refusals;

/** The published Keccak-256 digests of '' and 'abc': public values, standing in for two public keys. */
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
    /** The signature is not the person's wallet's over these keys. Nothing was sent. */
    'protocol.pq_account_signature': 'FORBIDDEN',
    /** The signature's time has passed. Nothing was sent. */
    'protocol.pq_account_expired': 'PRECONDITION_FAILED',
    /** The relayer that pays the gas took nothing. */
    'protocol.pq_account_relay_down': 'SERVICE_UNAVAILABLE',
    /** Today's (UTC) relayer sends, the platform's or this person's share, are used up. Nothing was sent. */
    'protocol.pq_relay_spent': 'TOO_MANY_REQUESTS',
    /** Sent, and the chain has not reported it yet: `status` shows the account once it has. */
    'protocol.pq_account_pending': 'CONFLICT',
  },
  input: protocolPqAccountTurnOnInputSchema,
  output: protocolPqAccountSchema,
  samples: [
    { verdict: 'accept', input: { mainKey: MAIN, backupKey: BACKUP, deadline: '1800000000', signature: `0x${'ab'.repeat(65)}` } },
    { verdict: 'refuse', input: { mainKey: MAIN, backupKey: BACKUP, deadline: '0', signature: '0x' } },
  ],
});

/**
 * svc-trade asks, as an authenticated service, which post-quantum account a wallet owns: the venue door sends money only
 * to the person's own account (J-wallet-27 #3). The chain is the record; nothing is kept. A POST although it only reads:
 * a service caller's signature is checked against the request's body, and a GET has none.
 */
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
  /** The owner's settings are blank, or the chain is a mainnet. */
  'protocol.pq_account_unset': 'PRECONDITION_FAILED',
  /** The person has no wallet of their own. */
  'protocol.pq_account_no_wallet': 'PRECONDITION_FAILED',
  /** The person has not turned the account on. */
  'protocol.pq_account_off': 'PRECONDITION_FAILED',
} as const satisfies Refusals;

const KEY = '0x00000000000000000000000000000000000000b7';

/**
 * What the person's passkey signs to approve a trading key for their post-quantum account (J-wallet-27 #4): read from the
 * account itself (its next nonce), with a deadline. Nothing is sent or kept.
 */
export const PROTOCOL_PQ_TRADING_KEY_PREPARE = defineProcedure({
  ...base,
  name: 'protocol.pqAccount.tradingKeyPrepare',
  kind: 'mutation',
  path: 'pqAccount.tradingKeyPrepare',
  refusals: {
    ...NO_ACCOUNT_REFUSED,
    /** The approval's end is in the past, or more than 180 days ahead, which the venue refuses. */
    'protocol.pq_trading_key_expiry': 'BAD_REQUEST',
  },
  input: protocolPqTradingKeyPrepareInputSchema,
  output: protocolPqTradingKeyPrepareOutputSchema,
  samples: [
    { verdict: 'accept', input: { key: KEY, validUntil: '1800000000000' } },
    { verdict: 'refuse', input: { key: KEY, validUntil: 'soon' } },
  ],
});

/**
 * Hands the person's post-quantum signature to the relayer, which sends the account's approveTradingKey() and pays its
 * gas; the account checks the signature and tells the venue (CoreWriter). The chain's answer is returned; the venue's own
 * list of keys is read through svc-trade.
 */
export const PROTOCOL_PQ_TRADING_KEY_APPROVE = defineProcedure({
  ...base,
  name: 'protocol.pqAccount.tradingKeyApprove',
  kind: 'mutation',
  path: 'pqAccount.tradingKeyApprove',
  refusals: {
    ...NO_ACCOUNT_REFUSED,
    /** The passkey that signed was removed from the account: it approves nothing now. Nothing was sent. */
    'protocol.pq_passkey_removed': 'FORBIDDEN',
    /** The signature is not one of the account's two keys over this approval. Nothing was sent. */
    'protocol.pq_signature': 'FORBIDDEN',
    /** The signature's time has passed. Nothing was sent. */
    'protocol.pq_account_expired': 'PRECONDITION_FAILED',
    /** The relayer that pays the gas took nothing. */
    'protocol.pq_account_relay_down': 'SERVICE_UNAVAILABLE',
    /** Today's (UTC) relayer sends, the platform's or this person's share, are used up. Nothing was sent. */
    'protocol.pq_relay_spent': 'TOO_MANY_REQUESTS',
    /** Sent, and the chain has not reported it yet. */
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

/** The person's withdrawal addresses and when each becomes usable (J-wallet-27 #5), read from their account on the chain. */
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
  /** The address is already on the list: it is not added twice. */
  'protocol.pq_address_listed': 'CONFLICT',
  /** The address is not on the list, so there is nothing to cancel. */
  'protocol.pq_address_not_listed': 'PRECONDITION_FAILED',
  /** The zero address, or the account itself. */
  'protocol.pq_address_invalid': 'BAD_REQUEST',
} as const satisfies Refusals;

/**
 * What the person's passkey signs to add a withdrawal address, or to cancel one (J-wallet-27 #5): read from the account
 * itself (its next nonce and its wait), with a deadline. Nothing is sent or kept.
 */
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

/**
 * Hands the person's post-quantum signature to the relayer, which sends the account's addWithdrawalAddress() or
 * cancelWithdrawalAddress() and pays its gas; the account checks the signature. The list as the chain then reports it is
 * returned.
 */
export const PROTOCOL_PQ_WITHDRAWAL_ADDRESS_SEND = defineProcedure({
  ...base,
  name: 'protocol.pqAccount.withdrawalAddressSend',
  kind: 'mutation',
  path: 'pqAccount.withdrawalAddressSend',
  refusals: {
    ...ADDRESS_REFUSED,
    /** The passkey that signed was removed from the account: it approves nothing now. Nothing was sent. */
    'protocol.pq_passkey_removed': 'FORBIDDEN',
    /** The signature is not one of the account's two keys over this action. Nothing was sent. */
    'protocol.pq_signature': 'FORBIDDEN',
    /** The signature's time has passed. Nothing was sent. */
    'protocol.pq_account_expired': 'PRECONDITION_FAILED',
    /** The relayer that pays the gas took nothing. */
    'protocol.pq_account_relay_down': 'SERVICE_UNAVAILABLE',
    /** Today's (UTC) relayer sends, the platform's or this person's share, are used up. Nothing was sent. */
    'protocol.pq_relay_spent': 'TOO_MANY_REQUESTS',
    /** Sent, and the chain has not reported it yet. */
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
  /** The address is not on the account's list: money leaves only to a listed address. Nothing was prepared or sent. */
  'protocol.pq_address_not_listed': 'PRECONDITION_FAILED',
  /** The address is listed and its wait is not over yet. */
  'protocol.pq_address_waiting': 'PRECONDITION_FAILED',
  /** Not a positive amount the venue's 8 decimals can hold. */
  'protocol.pq_withdraw_amount': 'BAD_REQUEST',
  /** More than is left of the day's limit. */
  'protocol.pq_withdraw_over_limit': 'PRECONDITION_FAILED',
  /** From the HyperEVM side: an amount its token's decimals can't carry whole. Nothing was prepared or sent. */
  'protocol.pq_evm_units': 'BAD_REQUEST',
  /** From the HyperEVM side: more than it holds. Nothing was prepared or sent. */
  'protocol.pq_evm_short': 'PRECONDITION_FAILED',
} as const satisfies Refusals;

/**
 * What the person's passkey signs to send USDC from their account's venue account to one of their withdrawal addresses
 * (J-wallet-27 #6): read from the account itself (its next nonce and what is left of the day's limit), with a deadline.
 * Refused before anything is signed for an address not listed or still waiting, or over the day's limit. Nothing is sent.
 */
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

/**
 * Hands the person's post-quantum signature to the relayer, which sends the account's withdraw() and pays its gas; the
 * account checks the address, its wait, the day's limit and the signature, then asks the venue to send. What the chain
 * reports is returned; the venue's own record, read apart, says whether the money went.
 */
export const PROTOCOL_PQ_WITHDRAW_SEND = defineProcedure({
  ...base,
  name: 'protocol.pqAccount.withdrawSend',
  kind: 'mutation',
  path: 'pqAccount.withdrawSend',
  refusals: {
    ...WITHDRAW_REFUSED,
    /** The passkey that signed was removed from the account: it approves nothing now. Nothing was sent. */
    'protocol.pq_passkey_removed': 'FORBIDDEN',
    /** The signature is not one of the account's two keys over this withdrawal. Nothing was sent. */
    'protocol.pq_signature': 'FORBIDDEN',
    /** The signature's time has passed. Nothing was sent. */
    'protocol.pq_account_expired': 'PRECONDITION_FAILED',
    /** The relayer that pays the gas took nothing. */
    'protocol.pq_account_relay_down': 'SERVICE_UNAVAILABLE',
    /** Today's (UTC) relayer sends, the platform's or this person's share, are used up. Nothing was sent. */
    'protocol.pq_relay_spent': 'TOO_MANY_REQUESTS',
    /** Sent, and the chain has not reported it yet. */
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
  /** That passkey, or the other one that would sign its removal, was already removed: one key always stays. */
  'protocol.pq_passkey_removed': 'FORBIDDEN',
} as const satisfies Refusals;

/**
 * What the account's other passkey signs to remove one of its two passkeys (J-wallet-27 #8): read from the account itself
 * (the key and its next nonce), with a deadline. Refused before anything is signed when that passkey, or the other, is
 * already removed. Nothing is sent or kept.
 */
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

/**
 * Hands the other passkey's post-quantum signature to the relayer, which sends the account's removePasskey() and pays its
 * gas; the account checks the signature and takes the key off. The account's keys as the chain then reports them are
 * returned.
 */
export const PROTOCOL_PQ_PASSKEY_REMOVE_SEND = defineProcedure({
  ...base,
  name: 'protocol.pqAccount.passkeyRemoveSend',
  kind: 'mutation',
  path: 'pqAccount.passkeyRemoveSend',
  refusals: {
    ...PASSKEY_REFUSED,
    /** A passkey can't sign its own removal: the other one does. Nothing was sent. */
    'protocol.pq_passkey_self': 'BAD_REQUEST',
    /** The signature is not the other passkey's over this removal. Nothing was sent. */
    'protocol.pq_signature': 'FORBIDDEN',
    /** The signature's time has passed. Nothing was sent. */
    'protocol.pq_account_expired': 'PRECONDITION_FAILED',
    /** The relayer that pays the gas took nothing. */
    'protocol.pq_account_relay_down': 'SERVICE_UNAVAILABLE',
    /** Today's (UTC) relayer sends, the platform's or this person's share, are used up. Nothing was sent. */
    'protocol.pq_relay_spent': 'TOO_MANY_REQUESTS',
    /** Sent, and the chain has not reported it yet. */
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
  /** Not a positive amount the venue's 8 decimals can hold. */
  'protocol.pq_withdraw_amount': 'BAD_REQUEST',
  /** An amount the HyperEVM token's decimals can't carry whole. Nothing was prepared or sent. */
  'protocol.pq_evm_units': 'BAD_REQUEST',
} as const satisfies Refusals;

/**
 * What the person's passkey signs to move USDC from their account's venue account to its own HyperEVM side (J-wallet-27
 * #9): read from the account itself (its next nonce), with a deadline. Nothing is sent or kept.
 */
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

/**
 * Hands the person's post-quantum signature to the relayer, which sends the account's moveToEvm() and pays its gas; the
 * account checks the signature, then asks the venue to send to the USDC system address. What the chain reports is
 * returned; the venue's record and the HyperEVM side's balance, read apart, say whether the money went.
 */
export const PROTOCOL_PQ_EVM_MOVE_SEND = defineProcedure({
  ...base,
  name: 'protocol.pqAccount.evmMoveSend',
  kind: 'mutation',
  path: 'pqAccount.evmMoveSend',
  refusals: {
    ...EVM_MOVE_REFUSED,
    /** The passkey that signed was removed from the account: it approves nothing now. Nothing was sent. */
    'protocol.pq_passkey_removed': 'FORBIDDEN',
    /** The signature is not one of the account's two keys over this move. Nothing was sent. */
    'protocol.pq_signature': 'FORBIDDEN',
    /** The signature's time has passed. Nothing was sent. */
    'protocol.pq_account_expired': 'PRECONDITION_FAILED',
    /** The relayer that pays the gas took nothing. */
    'protocol.pq_account_relay_down': 'SERVICE_UNAVAILABLE',
    /** Today's (UTC) relayer sends, the platform's or this person's share, are used up. Nothing was sent. */
    'protocol.pq_relay_spent': 'TOO_MANY_REQUESTS',
    /** Sent, and the chain has not reported it yet. */
    'protocol.pq_account_pending': 'CONFLICT',
  },
  input: protocolPqEvmMoveSendInputSchema,
  output: protocolPqEvmMoveSendOutputSchema,
  samples: [
    { verdict: 'accept', input: { amount: '10', deadline: '1800000000', by: 'backup', signature: `0x${'ab'.repeat(7856)}` } },
    { verdict: 'refuse', input: { amount: '10', deadline: '1800000000', by: 'main', signature: '0xab' } },
  ],
});
