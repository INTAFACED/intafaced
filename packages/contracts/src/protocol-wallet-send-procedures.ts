import { defineProcedure } from './procedure.js';
import { WALLET_NODE_DOWN, WALLET_NODE_NO_WALLET, WALLET_NODE_UNSET } from './protocol-embedded-wallet.js';
import {
  WALLET_KEY_SIGN_IN_AGAIN,
  protocolEmbeddedWalletAgainInputSchema,
  protocolEmbeddedWalletAgainOutputSchema,
  protocolEmbeddedWalletCloseInputSchema,
  protocolEmbeddedWalletCloseOutputSchema,
  protocolEmbeddedWalletHandedInInputSchema,
  protocolEmbeddedWalletHandedInOutputSchema,
  protocolEmbeddedWalletMaySignInputSchema,
  protocolEmbeddedWalletMaySignOutputSchema,
  protocolEmbeddedWalletOpenInputSchema,
  protocolEmbeddedWalletSendInputSchema,
  protocolEmbeddedWalletSendOutputSchema,
  WALLET_SEND_CLOSED,
  WALLET_SEND_FEE,
  WALLET_SEND_FREEZE_UNREAD,
  WALLET_SEND_FROZEN,
  WALLET_SEND_LIMIT_UNREAD,
  WALLET_SEND_OFF,
  WALLET_SEND_OVER_DAY,
  WALLET_SEND_REAL_NETWORK,
  WALLET_SEND_REFUSED,
  WALLET_SEND_STOPPED,
  WALLET_SEND_TOO_MANY,
  WALLET_SEND_TWICE,
} from './protocol-embedded-wallet-send.js';
import { base, join, PAID_SIGNATURES, PERSON, refuse } from './protocol-wallet-procedures.js';

/**
 * Counts one signature at the paid provider for good, once its owner confirmed it and before the provider is asked for it: so none is made that isn't
 * counted. When a person's share is used up, what only takes something away still has room of its own.
 */
export const PROTOCOL_EMBEDDED_WALLET_MAY_SIGN = defineProcedure({
  ...base,
  name: 'protocol.embeddedWallet.maySign',
  kind: 'mutation',
  path: 'embeddedWallet.maySign',
  access: PERSON,
  refusals: join(
    PAID_SIGNATURES,
    refuse('TOO_MANY_REQUESTS', 'wallet.paid_signatures_gone'),
    refuse('FORBIDDEN', WALLET_SEND_REAL_NETWORK, WALLET_SEND_FROZEN, WALLET_SEND_STOPPED, WALLET_SEND_OFF, WALLET_KEY_SIGN_IN_AGAIN),
    refuse('BAD_REQUEST', WALLET_SEND_REFUSED),
    refuse('CONFLICT', WALLET_SEND_OVER_DAY),
    refuse('PRECONDITION_FAILED', WALLET_NODE_UNSET),
    refuse('NOT_FOUND', WALLET_NODE_NO_WALLET),
    refuse('SERVICE_UNAVAILABLE', WALLET_NODE_DOWN, WALLET_SEND_FREEZE_UNREAD, WALLET_SEND_LIMIT_UNREAD),
  ),
  input: protocolEmbeddedWalletMaySignInputSchema,
  output: protocolEmbeddedWalletMaySignOutputSchema,
  samples: [
    { verdict: 'accept', input: { what: 'transaction', chainId: 84532, unsigned: '0x02c0' } },
    { verdict: 'accept', input: { what: 'typed data', json: '{}' } },
    { verdict: 'accept', input: { what: 'message', message: 'Sign in' } },
    { verdict: 'accept', input: { what: 'key' } },
    { verdict: 'refuse', input: { what: 'transaction', chainId: 84532, unsigned: '0x12' } },
    { verdict: 'refuse', input: { what: 'transaction', chainId: 0, unsigned: '0x02c0' } },
    { verdict: 'refuse', input: { what: 'way out', chainId: 84532, unsigned: '0x02c0' } },
  ],
});

const ID = '7f3e1c52-4f0a-4b7e-9a51-0d2c8f6b1e77';
const PRESS = { id: ID, chainId: 84532, wallet: `0x${'11'.repeat(20)}`, nonce: 7, call: `0x${'ab'.repeat(32)}` };
/** Whoever is signed in has no such wallet. */
const NOT_THEIRS = refuse('NOT_FOUND', WALLET_NODE_NO_WALLET);

/** Where one without an answer is found again, after a sign-out or on another device. */
export const PROTOCOL_EMBEDDED_WALLET_HANDED_IN = defineProcedure({
  ...base,
  name: 'protocol.embeddedWallet.handedIn',
  kind: 'query',
  path: 'embeddedWallet.handedIn',
  access: PERSON,
  refusals: join(NOT_THEIRS),
  input: protocolEmbeddedWalletHandedInInputSchema,
  output: protocolEmbeddedWalletHandedInOutputSchema,
  samples: [
    { verdict: 'accept', input: { chainId: 84532, wallet: PRESS.wallet, from: 0 } },
    { verdict: 'refuse', input: { chainId: 0, wallet: PRESS.wallet, from: 0 } },
    { verdict: 'refuse', input: { chainId: 84532, from: 0 } },
  ],
});

/** One press begins, and it hears what went in before. Any other open one of its number is closed in the same step. */
export const PROTOCOL_EMBEDDED_WALLET_OPEN = defineProcedure({
  ...base,
  name: 'protocol.embeddedWallet.open',
  kind: 'mutation',
  path: 'embeddedWallet.open',
  access: PERSON,
  refusals: join(
    NOT_THEIRS,
    refuse('FORBIDDEN', WALLET_SEND_REAL_NETWORK),
    refuse('PRECONDITION_FAILED', WALLET_NODE_UNSET),
    refuse('CONFLICT', WALLET_SEND_CLOSED),
  ),
  input: protocolEmbeddedWalletOpenInputSchema,
  output: protocolEmbeddedWalletHandedInOutputSchema,
  samples: [
    { verdict: 'accept', input: { ...PRESS, from: 3 } },
    { verdict: 'refuse', input: { ...PRESS, call: null, from: 3 } },
    { verdict: 'refuse', input: { ...PRESS, id: 'mine', from: 3 } },
  ],
});

/** Its answer is the only proof that nothing was sent. */
export const PROTOCOL_EMBEDDED_WALLET_CLOSE = defineProcedure({
  ...base,
  name: 'protocol.embeddedWallet.close',
  kind: 'mutation',
  path: 'embeddedWallet.close',
  access: PERSON,
  refusals: join(NOT_THEIRS),
  input: protocolEmbeddedWalletCloseInputSchema,
  output: protocolEmbeddedWalletCloseOutputSchema,
  samples: [
    { verdict: 'accept', input: PRESS },
    { verdict: 'accept', input: { ...PRESS, call: null } },
    { verdict: 'refuse', input: { ...PRESS, nonce: -1 } },
    { verdict: 'refuse', input: { id: ID, chainId: 84532, nonce: 0, call: null } },
  ],
});

/**
 * Hands on what a made wallet signed in the page. A refusal is about this one request: what became of the press only `close` says. An answer without one of
 * these codes says nothing, so whoever asked looks for the hash and may hand in the very same one again.
 */
export const PROTOCOL_EMBEDDED_WALLET_SEND = defineProcedure({
  ...base,
  name: 'protocol.embeddedWallet.send',
  kind: 'mutation',
  path: 'embeddedWallet.send',
  access: PERSON,
  refusals: join(
    PAID_SIGNATURES,
    refuse('TOO_MANY_REQUESTS', 'wallet.paid_signatures_gone'),
    refuse('FORBIDDEN', WALLET_SEND_REAL_NETWORK, WALLET_SEND_FROZEN, WALLET_SEND_STOPPED, WALLET_SEND_OFF),
    refuse('BAD_REQUEST', WALLET_SEND_REFUSED, WALLET_SEND_FEE),
    refuse('CONFLICT', WALLET_SEND_CLOSED, WALLET_SEND_TWICE, WALLET_SEND_OVER_DAY),
    refuse('TOO_MANY_REQUESTS', WALLET_SEND_TOO_MANY),
    refuse('PRECONDITION_FAILED', WALLET_NODE_UNSET),
    refuse('NOT_FOUND', WALLET_NODE_NO_WALLET),
    refuse('SERVICE_UNAVAILABLE', WALLET_NODE_DOWN, WALLET_SEND_FREEZE_UNREAD, WALLET_SEND_LIMIT_UNREAD),
  ),
  input: protocolEmbeddedWalletSendInputSchema,
  output: protocolEmbeddedWalletSendOutputSchema,
  samples: [
    { verdict: 'accept', input: { id: ID, chainId: 84532, signed: '0x02c0' } },
    { verdict: 'refuse', input: { chainId: 84532, signed: '0x02c0' } },
    { verdict: 'refuse', input: { id: ID, chainId: 84532, signed: '0x01c0' } },
    { verdict: 'refuse', input: { id: ID, chainId: 84532, signed: `0x02${'00'.repeat(9_000)}` } },
  ],
});

/** The page asks for it while something of this wallet has no answer. The same bytes can't go through twice, so asking too often costs nothing. */
export const PROTOCOL_EMBEDDED_WALLET_AGAIN = defineProcedure({
  ...base,
  name: 'protocol.embeddedWallet.again',
  kind: 'mutation',
  path: 'embeddedWallet.again',
  access: PERSON,
  refusals: join(NOT_THEIRS, refuse('FORBIDDEN', WALLET_SEND_REAL_NETWORK), refuse('PRECONDITION_FAILED', WALLET_NODE_UNSET)),
  input: protocolEmbeddedWalletAgainInputSchema,
  output: protocolEmbeddedWalletAgainOutputSchema,
  samples: [
    { verdict: 'accept', input: { chainId: 84532, wallet: PRESS.wallet } },
    { verdict: 'refuse', input: { chainId: 84532 } },
    { verdict: 'refuse', input: { chainId: 0, wallet: PRESS.wallet } },
  ],
});
