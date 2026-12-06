import { defineProcedure, NO_INPUT, type Refusals } from './procedure.js';
import {
  protocolPqAccountOfInputSchema,
  protocolPqAccountOfOutputSchema,
  protocolPqAccountPrepareInputSchema,
  protocolPqAccountPrepareOutputSchema,
  protocolPqAccountSchema,
  protocolPqAccountStatusOutputSchema,
  protocolPqAccountTurnOnInputSchema,
  protocolPqTradingKeyApproveInputSchema,
  protocolPqTradingKeyApproveOutputSchema,
  protocolPqTradingKeyPrepareInputSchema,
  protocolPqTradingKeyPrepareOutputSchema,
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
    /** The signature is not one of the account's two keys over this approval. Nothing was sent. */
    'protocol.pq_signature': 'FORBIDDEN',
    /** The signature's time has passed. Nothing was sent. */
    'protocol.pq_account_expired': 'PRECONDITION_FAILED',
    /** The relayer that pays the gas took nothing. */
    'protocol.pq_account_relay_down': 'SERVICE_UNAVAILABLE',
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
