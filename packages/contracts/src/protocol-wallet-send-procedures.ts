import { defineProcedure } from './procedure.js';
import { WALLET_NODE_DOWN, WALLET_NODE_NO_WALLET, WALLET_NODE_UNSET } from './protocol-embedded-wallet.js';
import {
  protocolEmbeddedWalletCloseInputSchema,
  protocolEmbeddedWalletHandedInInputSchema,
  protocolEmbeddedWalletHandedInOutputSchema,
  protocolEmbeddedWalletMaySignInputSchema,
  protocolEmbeddedWalletMaySignOutputSchema,
  protocolEmbeddedWalletSendInputSchema,
  protocolEmbeddedWalletSendOutputSchema,
  WALLET_SEND_FEE,
  WALLET_SEND_REAL_NETWORK,
  WALLET_SEND_REFUSED,
  WALLET_SEND_TOO_MANY,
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
    refuse('FORBIDDEN', WALLET_SEND_REAL_NETWORK),
    refuse('BAD_REQUEST', WALLET_SEND_REFUSED),
    refuse('PRECONDITION_FAILED', WALLET_NODE_UNSET),
    refuse('NOT_FOUND', WALLET_NODE_NO_WALLET),
    refuse('SERVICE_UNAVAILABLE', WALLET_NODE_DOWN),
  ),
  input: protocolEmbeddedWalletMaySignInputSchema,
  output: protocolEmbeddedWalletMaySignOutputSchema,
  samples: [
    { verdict: 'accept', input: { what: 'transaction', chainId: 84532, unsigned: '0x02c0' } },
    { verdict: 'accept', input: { what: 'typed data', json: '{}' } },
    { verdict: 'accept', input: { what: 'message', hash: `0x${'ab'.repeat(32)}` } },
    { verdict: 'refuse', input: { what: 'transaction', chainId: 84532, unsigned: '0x12' } },
    { verdict: 'refuse', input: { what: 'transaction', chainId: 0, unsigned: '0x02c0' } },
    { verdict: 'refuse', input: { what: 'way out', chainId: 84532, unsigned: '0x02c0' } },
  ],
});

/** Where one without an answer is found again, after a sign-out or on another device. */
export const PROTOCOL_EMBEDDED_WALLET_HANDED_IN = defineProcedure({
  ...base,
  name: 'protocol.embeddedWallet.handedIn',
  kind: 'query',
  path: 'embeddedWallet.handedIn',
  access: PERSON,
  refusals: join(),
  input: protocolEmbeddedWalletHandedInInputSchema,
  output: protocolEmbeddedWalletHandedInOutputSchema,
  samples: [
    { verdict: 'accept', input: { chainId: 84532 } },
    { verdict: 'refuse', input: { chainId: 0 } },
  ],
});

/** Answers like `handedIn`, once the one that is asked for is closed or found there. */
export const PROTOCOL_EMBEDDED_WALLET_CLOSE = defineProcedure({
  ...base,
  name: 'protocol.embeddedWallet.close',
  kind: 'mutation',
  path: 'embeddedWallet.close',
  access: PERSON,
  refusals: join(),
  input: protocolEmbeddedWalletCloseInputSchema,
  output: protocolEmbeddedWalletHandedInOutputSchema,
  samples: [
    { verdict: 'accept', input: { chainId: 84532, nonce: 0, call: null } },
    { verdict: 'accept', input: { chainId: 84532, nonce: 7, call: `0x${'ab'.repeat(32)}` } },
    { verdict: 'refuse', input: { chainId: 84532, nonce: -1, call: null } },
    { verdict: 'refuse', input: { chainId: 84532, nonce: 0 } },
  ],
});

/**
 * Hands on what a made wallet signed in the page. Each refusal is certain: this transaction isn't on its way through us. An answer without one of these
 * codes says nothing, so whoever asked looks for the hash and may hand in the very same one again.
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
    refuse('FORBIDDEN', WALLET_SEND_REAL_NETWORK),
    refuse('BAD_REQUEST', WALLET_SEND_REFUSED, WALLET_SEND_FEE),
    refuse('TOO_MANY_REQUESTS', WALLET_SEND_TOO_MANY),
    refuse('PRECONDITION_FAILED', WALLET_NODE_UNSET),
    refuse('NOT_FOUND', WALLET_NODE_NO_WALLET),
    refuse('SERVICE_UNAVAILABLE', WALLET_NODE_DOWN),
  ),
  input: protocolEmbeddedWalletSendInputSchema,
  output: protocolEmbeddedWalletSendOutputSchema,
  samples: [
    { verdict: 'accept', input: { chainId: 84532, signed: '0x02c0', closed: 0 } },
    { verdict: 'refuse', input: { chainId: 84532, signed: '0x02c0' } },
    { verdict: 'refuse', input: { chainId: 84532, signed: '0x01c0', closed: 0 } },
    { verdict: 'refuse', input: { chainId: 84532, signed: `0x02${'00'.repeat(9_000)}`, closed: 0 } },
  ],
});
