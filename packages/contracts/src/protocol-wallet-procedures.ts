import { defineProcedure, NO_INPUT, type RefusalStatus, type Refusals } from './procedure.js';
import {
  protocolEmbeddedWalletBackedUpOutputSchema,
  protocolEmbeddedWalletCreateInputSchema,
  protocolEmbeddedWalletOutcomeInputSchema,
  protocolEmbeddedWalletOutcomeOutputSchema,
  protocolEmbeddedWalletReadInputSchema,
  protocolEmbeddedWalletReadOutputSchema,
  protocolEmbeddedWalletMaySignInputSchema,
  protocolEmbeddedWalletSendInputSchema,
  protocolEmbeddedWalletSendOutputSchema,
  protocolEmbeddedWalletSpendInputSchema,
  protocolEmbeddedWalletSpendOutputSchema,
  protocolEmbeddedWalletCreateOutputSchema,
  protocolEmbeddedWalletStatusOutputSchema,
  protocolTestGiftStatusOutputSchema,
  WALLET_NODE_DOWN,
  WALLET_NODE_NO_WALLET,
  WALLET_NODE_UNSET,
  WALLET_SEND_REAL_NETWORK,
  WALLET_SEND_REFUSED,
  WALLET_SEND_TOO_MANY,
} from './protocol-embedded-wallet.js';
import {
  protocolVenueWalletAddressInputSchema,
  protocolVenueWalletAuthorizedOutputSchema,
  protocolVenueWalletAuthorizeInputSchema,
  protocolVenueWalletChallengeInputSchema,
  protocolVenueWalletChallengeOutputSchema,
  protocolVenueWalletCheckInputSchema,
  protocolVenueWalletCheckOutputSchema,
  protocolVenueWalletConnectionSchema,
  protocolVenueWalletDisconnectedOutputSchema,
  protocolVenueWalletOpenInputSchema,
  protocolVenueWalletScreenInputSchema,
  protocolVenueWalletScreenOutputSchema,
  protocolVenueWalletsOfInputSchema,
  protocolVenueWalletsOfOutputSchema,
  protocolVenueWalletStatusOutputSchema,
} from './protocol-venue-wallet.js';

const base = { service: 'svc-protocol', module: 'protocol', transport: 'trpc' } as const;
const serviceBase = { service: 'svc-protocol', transport: 'trpc' } as const;
const SIGNATURE_PREPARE_SERVICES = { caller: 'service', callers: ['svc-trade'] } as const;

const SIGNED_IN = { caller: 'scope', scope: 'protocol:read', module: 'protocol', plane: 'protocol' } as const;
const PERSON = { ...SIGNED_IN, person: true } as const;

const refuse = (status: RefusalStatus, ...codes: string[]): Refusals => Object.fromEntries(codes.map((c) => [c, status]));
const join = (...parts: Refusals[]): Refusals => Object.freeze(Object.assign({}, ...parts) as Refusals);

const ADDRESS = '0x00000000000000000000000000000000000a11ce';

const PAID_SIGNATURES = join(
  refuse('TOO_MANY_REQUESTS', 'wallet.paid_signatures_spent'),
  refuse('PRECONDITION_FAILED', 'wallet.paid_signature_ceiling_unset'),
);
const ID = '00000000-0000-4000-8000-000000000001';
const SIGNATURE = `0x${'ab'.repeat(65)}`;

const VENUE_SANCTIONS = join(
  refuse('PRECONDITION_FAILED', 'protocol.wallet_sanctions_unset'),
  refuse('FORBIDDEN', 'protocol.wallet_sanctioned'),
);

export const PROTOCOL_VENUE_WALLET_CHALLENGE = defineProcedure({
  ...base,
  name: 'protocol.venueWallet.challenge',
  kind: 'mutation',
  path: 'venueWallet.challenge',
  access: PERSON,
  refusals: join(
    VENUE_SANCTIONS,
    refuse('PRECONDITION_FAILED', 'protocol.wallet_session_unset', 'protocol.venue_connection_ttl_unset'),
    refuse('BAD_REQUEST', 'protocol.wallet_session_origin_unlisted'),
    PAID_SIGNATURES,
  ),
  input: protocolVenueWalletChallengeInputSchema,
  output: protocolVenueWalletChallengeOutputSchema,
  samples: [
    { verdict: 'accept', input: { address: ADDRESS, origin: 'https://example.com' } },
    { verdict: 'refuse', input: { address: '0x12', origin: 'https://example.com' } },
  ],
});

export const PROTOCOL_VENUE_WALLET_OPEN = defineProcedure({
  ...base,
  name: 'protocol.venueWallet.open',
  kind: 'mutation',
  path: 'venueWallet.open',
  access: PERSON,
  refusals: join(
    VENUE_SANCTIONS,
    refuse('PRECONDITION_FAILED', 'protocol.wallet_session_unset'),
    refuse('BAD_REQUEST', 'protocol.wallet_challenge_invalid'),
    refuse('FORBIDDEN', 'protocol.wallet_signature_not_owner'),
    refuse('CONFLICT', 'protocol.venue_challenge_used'),
  ),
  input: protocolVenueWalletOpenInputSchema,
  output: protocolVenueWalletConnectionSchema,
  samples: [
    { verdict: 'accept', input: { challenge: 'TEST-challenge', signature: SIGNATURE } },
    { verdict: 'refuse', input: { challenge: 'TEST-challenge' } },
  ],
});

export const PROTOCOL_VENUE_WALLET_STATUS = defineProcedure({
  ...base,
  name: 'protocol.venueWallet.status',
  kind: 'query',
  path: 'venueWallet.status',
  access: PERSON,
  refusals: join(),
  input: NO_INPUT,
  output: protocolVenueWalletStatusOutputSchema,
  samples: [{ verdict: 'accept' }],
});

export const PROTOCOL_VENUE_WALLET_DISCONNECT = defineProcedure({
  ...base,
  name: 'protocol.venueWallet.disconnect',
  kind: 'mutation',
  path: 'venueWallet.disconnect',
  access: PERSON,
  refusals: join(),
  input: protocolVenueWalletAddressInputSchema,
  output: protocolVenueWalletDisconnectedOutputSchema,
  samples: [
    { verdict: 'accept', input: { address: ADDRESS } },
    { verdict: 'refuse', input: {} },
  ],
});

export const PROTOCOL_VENUE_WALLET_AUTHORIZE = defineProcedure({
  ...base,
  name: 'protocol.venueWallet.authorize',
  kind: 'mutation',
  path: 'venueWallet.authorize',
  access: PERSON,
  refusals: join(VENUE_SANCTIONS, refuse('PRECONDITION_FAILED', 'protocol.venue_connection_none', 'protocol.venue_connection_expired')),
  input: protocolVenueWalletAuthorizeInputSchema,
  output: protocolVenueWalletAuthorizedOutputSchema,
  samples: [
    { verdict: 'accept', input: { address: ADDRESS, action: 'deposit' } },
    { verdict: 'refuse', input: { address: ADDRESS, action: 'trade' } },
  ],
});

export const PROTOCOL_VENUE_WALLET_CHECK = defineProcedure({
  ...serviceBase,
  name: 'protocol.venueWallet.check',
  kind: 'mutation',
  path: 'venueWallet.check',
  access: SIGNATURE_PREPARE_SERVICES,
  refusals: join(VENUE_SANCTIONS, refuse('PRECONDITION_FAILED', 'protocol.venue_connection_none', 'protocol.venue_connection_expired')),
  input: protocolVenueWalletCheckInputSchema,
  output: protocolVenueWalletCheckOutputSchema,
  samples: [
    { verdict: 'accept', input: { userId: ID, address: ADDRESS } },
    { verdict: 'refuse', input: { userId: 'not-a-uuid', address: ADDRESS } },
    { verdict: 'refuse', input: { userId: ID, address: '0x12' } },
  ],
});

export const PROTOCOL_VENUE_WALLET_SCREEN = defineProcedure({
  ...serviceBase,
  name: 'protocol.venueWallet.screen',
  kind: 'mutation',
  path: 'venueWallet.screen',
  access: SIGNATURE_PREPARE_SERVICES,
  refusals: VENUE_SANCTIONS,
  input: protocolVenueWalletScreenInputSchema,
  output: protocolVenueWalletScreenOutputSchema,
  samples: [
    { verdict: 'accept', input: { address: ADDRESS } },
    { verdict: 'refuse', input: { address: '0x12' } },
  ],
});

export const PROTOCOL_VENUE_WALLETS_OF = defineProcedure({
  ...serviceBase,
  name: 'protocol.venueWallet.walletsOf',
  kind: 'mutation',
  path: 'venueWallet.walletsOf',
  access: SIGNATURE_PREPARE_SERVICES,
  refusals: join(),
  input: protocolVenueWalletsOfInputSchema,
  output: protocolVenueWalletsOfOutputSchema,
  samples: [
    { verdict: 'accept', input: { userId: ID } },
    { verdict: 'refuse', input: { userId: 'not-a-uuid' } },
  ],
});

export const PROTOCOL_EMBEDDED_WALLET_STATUS = defineProcedure({
  ...base,
  name: 'protocol.embeddedWallet.status',
  kind: 'query',
  path: 'embeddedWallet.status',
  access: PERSON,
  refusals: join(),
  input: NO_INPUT,
  output: protocolEmbeddedWalletStatusOutputSchema,
  samples: [{ verdict: 'accept' }],
});

export const PROTOCOL_EMBEDDED_WALLET_READ = defineProcedure({
  ...base,
  name: 'protocol.embeddedWallet.read',
  kind: 'query',
  path: 'embeddedWallet.read',
  access: PERSON,
  refusals: join(
    refuse('PRECONDITION_FAILED', WALLET_NODE_UNSET),
    refuse('NOT_FOUND', WALLET_NODE_NO_WALLET),
    refuse('SERVICE_UNAVAILABLE', WALLET_NODE_DOWN),
  ),
  input: protocolEmbeddedWalletReadInputSchema,
  output: protocolEmbeddedWalletReadOutputSchema,
  samples: [
    { verdict: 'accept', input: { chainId: 421614, method: 'eth_getBalance', params: [ADDRESS, 'latest'] } },
    { verdict: 'refuse', input: { chainId: 421614, method: 'eth_sendRawTransaction', params: ['0x00'] } },
    { verdict: 'refuse', input: { chainId: 0, method: 'eth_chainId', params: [] } },
  ],
});

/** Counts one signature at the paid provider for a transaction, before the person's passkey is asked. The same transaction again counts once. */
export const PROTOCOL_EMBEDDED_WALLET_MAY_SIGN = defineProcedure({
  ...base,
  name: 'protocol.embeddedWallet.maySign',
  kind: 'mutation',
  path: 'embeddedWallet.maySign',
  access: PERSON,
  refusals: join(
    PAID_SIGNATURES,
    refuse('FORBIDDEN', WALLET_SEND_REAL_NETWORK),
    refuse('PRECONDITION_FAILED', WALLET_NODE_UNSET),
    refuse('NOT_FOUND', WALLET_NODE_NO_WALLET),
  ),
  input: protocolEmbeddedWalletMaySignInputSchema,
  output: protocolEmbeddedWalletSpendOutputSchema,
  samples: [
    { verdict: 'accept', input: { chainId: 84532, unsigned: `0x${'ab'.repeat(32)}` } },
    { verdict: 'refuse', input: { chainId: 84532, unsigned: '0x12' } },
    { verdict: 'refuse', input: { chainId: 0, unsigned: `0x${'ab'.repeat(32)}` } },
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
    refuse('FORBIDDEN', WALLET_SEND_REAL_NETWORK),
    refuse('BAD_REQUEST', WALLET_SEND_REFUSED),
    refuse('TOO_MANY_REQUESTS', WALLET_SEND_TOO_MANY),
    refuse('PRECONDITION_FAILED', WALLET_NODE_UNSET),
    refuse('NOT_FOUND', WALLET_NODE_NO_WALLET),
    refuse('SERVICE_UNAVAILABLE', WALLET_NODE_DOWN),
  ),
  input: protocolEmbeddedWalletSendInputSchema,
  output: protocolEmbeddedWalletSendOutputSchema,
  samples: [
    { verdict: 'accept', input: { chainId: 84532, signed: '0x02c0' } },
    { verdict: 'refuse', input: { chainId: 84532, signed: '0x01c0' } },
    { verdict: 'refuse', input: { chainId: 84532, signed: `0x02${'00'.repeat(9_000)}` } },
  ],
});

export const PROTOCOL_EMBEDDED_WALLET_CREATE = defineProcedure({
  ...base,
  name: 'protocol.embeddedWallet.create',
  kind: 'mutation',
  path: 'embeddedWallet.create',
  access: PERSON,
  refusals: join(
    refuse('PRECONDITION_FAILED', 'wallet.embedded_provider_unset', 'wallet.embedded_provider_unwired'),
    refuse('SERVICE_UNAVAILABLE', 'wallet.embedded_provider_down'),
    refuse('CONFLICT', 'wallet.embedded_wallet_mismatch'),
  ),
  input: protocolEmbeddedWalletCreateInputSchema,
  output: protocolEmbeddedWalletCreateOutputSchema,
  samples: [
    { verdict: 'accept', input: { passkey: { credentialId: 'TEST-credential', publicKey: 'TEST-key', algorithm: -7 } } },
    { verdict: 'accept', input: { second: true } },
    { verdict: 'refuse', input: { passkey: { credentialId: 'TEST-credential', publicKey: 'TEST-key', algorithm: -8 } } },
    { verdict: 'refuse', input: {} },
  ],
});

export const PROTOCOL_EMBEDDED_WALLET_BACKED_UP = defineProcedure({
  ...base,
  name: 'protocol.embeddedWallet.backedUp',
  kind: 'mutation',
  path: 'embeddedWallet.backedUp',
  access: PERSON,
  refusals: join(),
  input: NO_INPUT,
  output: protocolEmbeddedWalletBackedUpOutputSchema,
  samples: [{ verdict: 'accept' }],
});

export const PROTOCOL_EMBEDDED_WALLET_OUTCOME = defineProcedure({
  ...serviceBase,
  name: 'protocol.embeddedWallet.outcome',
  kind: 'mutation',
  path: 'embeddedWallet.outcome',
  access: SIGNATURE_PREPARE_SERVICES,
  refusals: join(),
  input: protocolEmbeddedWalletOutcomeInputSchema,
  output: protocolEmbeddedWalletOutcomeOutputSchema,
  samples: [
    { verdict: 'accept', input: { userId: ID, outcome: 'quota', status: 429 } },
    { verdict: 'accept', input: { userId: ID, outcome: 'down', status: null } },
    { verdict: 'refuse', input: { userId: 'not-a-uuid', outcome: 'quota', status: 429 } },
    { verdict: 'refuse', input: { userId: ID, outcome: 'busy', status: 429 } },
    { verdict: 'refuse', input: { userId: ID, outcome: 'signed', status: 42 } },
  ],
});

export const PROTOCOL_EMBEDDED_WALLET_SPEND = defineProcedure({
  ...serviceBase,
  name: 'protocol.embeddedWallet.spend',
  kind: 'mutation',
  path: 'embeddedWallet.spend',
  access: SIGNATURE_PREPARE_SERVICES,
  refusals: PAID_SIGNATURES,
  input: protocolEmbeddedWalletSpendInputSchema,
  output: protocolEmbeddedWalletSpendOutputSchema,
  samples: [
    { verdict: 'accept', input: { userId: ID, address: ADDRESS, actionKey: 'venue:owner:approve-agent:1' } },
    { verdict: 'refuse', input: { userId: 'not-a-uuid', address: ADDRESS, actionKey: 'venue:owner:approve-agent:1' } },
    { verdict: 'refuse', input: { userId: ID, address: '0x12', actionKey: 'venue:owner:approve-agent:1' } },
    { verdict: 'refuse', input: { userId: ID, address: ADDRESS, actionKey: '' } },
  ],
});

export const PROTOCOL_TEST_GIFT_STATUS = defineProcedure({
  ...base,
  name: 'protocol.testGift.status',
  kind: 'query',
  path: 'testGift.status',
  access: PERSON,
  refusals: join(),
  input: NO_INPUT,
  output: protocolTestGiftStatusOutputSchema,
  samples: [{ verdict: 'accept' }],
});

export const PROTOCOL_WALLET_PROCEDURES = [
  PROTOCOL_VENUE_WALLET_CHALLENGE,
  PROTOCOL_VENUE_WALLET_OPEN,
  PROTOCOL_VENUE_WALLET_STATUS,
  PROTOCOL_VENUE_WALLET_DISCONNECT,
  PROTOCOL_VENUE_WALLET_AUTHORIZE,
  PROTOCOL_VENUE_WALLET_CHECK,
  PROTOCOL_VENUE_WALLET_SCREEN,
  PROTOCOL_VENUE_WALLETS_OF,
  PROTOCOL_EMBEDDED_WALLET_STATUS,
  PROTOCOL_EMBEDDED_WALLET_READ,
  PROTOCOL_EMBEDDED_WALLET_MAY_SIGN,
  PROTOCOL_EMBEDDED_WALLET_SEND,
  PROTOCOL_EMBEDDED_WALLET_CREATE,
  PROTOCOL_EMBEDDED_WALLET_BACKED_UP,
  PROTOCOL_EMBEDDED_WALLET_OUTCOME,
  PROTOCOL_EMBEDDED_WALLET_SPEND,
  PROTOCOL_TEST_GIFT_STATUS,
] as const;
