import { defineProcedure, NO_INPUT, type RefusalStatus, type Refusals } from './procedure.js';
import {
  protocolAddressBookAddContactInputSchema,
  protocolAddressBookCreateGroupInputSchema,
  protocolAddressBookGroupInputSchema,
  protocolAddressBookListInputSchema,
  protocolAddressBookListOutputSchema,
  protocolAddressBookRemoveContactInputSchema,
  protocolAddressBookRemovedOutputSchema,
  protocolAddressBookRemoveGroupInputSchema,
  protocolContactSchema,
  protocolWalletGroupSchema,
  protocolWalletSessionChallengeInputSchema,
  protocolWalletSessionChallengeOutputSchema,
  protocolWalletSessionOpenInputSchema,
  protocolWalletSessionOpenOutputSchema,
} from './protocol-address-book.js';
import {
  protocolEmbeddedWalletBackedUpOutputSchema,
  protocolEmbeddedWalletCreateInputSchema,
  protocolEmbeddedWalletOutcomeInputSchema,
  protocolEmbeddedWalletOutcomeOutputSchema,
  protocolEmbeddedWalletReadInputSchema,
  protocolEmbeddedWalletReadOutputSchema,
  protocolEmbeddedWalletSpendInputSchema,
  protocolEmbeddedWalletSpendOutputSchema,
  protocolEmbeddedWalletCreateOutputSchema,
  protocolEmbeddedWalletStatusOutputSchema,
  protocolTestGiftStatusOutputSchema,
  WALLET_NODE_DOWN,
  WALLET_NODE_NO_WALLET,
  WALLET_NODE_UNSET,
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

const JURISDICTION = { caller: 'jurisdiction', module: 'protocol', plane: 'protocol' } as const;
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
const SESSION = 'TEST-session';

const SESSION_UNSET = refuse('PRECONDITION_FAILED', 'protocol.wallet_session_unset');
const BOOK_SESSION = join(SESSION_UNSET, refuse('UNAUTHORIZED', 'protocol.wallet_session_invalid'));

export const PROTOCOL_WALLET_SESSION_CHALLENGE = defineProcedure({
  ...base,
  name: 'protocol.walletSession.challenge',
  kind: 'mutation',
  path: 'walletSession.challenge',
  access: JURISDICTION,
  refusals: join(SESSION_UNSET, refuse('BAD_REQUEST', 'protocol.wallet_session_origin_unlisted')),
  input: protocolWalletSessionChallengeInputSchema,
  output: protocolWalletSessionChallengeOutputSchema,
  samples: [
    { verdict: 'accept', input: { address: ADDRESS, origin: 'https://example.com' } },
    { verdict: 'refuse', input: { address: '0x12', origin: 'https://example.com' } },
    { verdict: 'refuse', input: { address: ADDRESS } },
  ],
});

export const PROTOCOL_WALLET_SESSION_OPEN = defineProcedure({
  ...base,
  name: 'protocol.walletSession.open',
  kind: 'mutation',
  path: 'walletSession.open',
  access: JURISDICTION,
  refusals: join(
    SESSION_UNSET,
    refuse('UNAUTHORIZED', 'protocol.wallet_challenge_invalid'),
    refuse('FORBIDDEN', 'protocol.wallet_signature_not_owner'),
  ),
  input: protocolWalletSessionOpenInputSchema,
  output: protocolWalletSessionOpenOutputSchema,
  samples: [
    { verdict: 'accept', input: { challenge: 'TEST-challenge', signature: SIGNATURE } },
    { verdict: 'refuse', input: { challenge: 'TEST-challenge', signature: '0xab' } },
    { verdict: 'refuse', input: { signature: SIGNATURE } },
  ],
});

export const PROTOCOL_ADDRESS_BOOK_LIST = defineProcedure({
  ...base,
  name: 'protocol.addressBook.list',
  kind: 'mutation',
  path: 'addressBook.list',
  access: JURISDICTION,
  refusals: BOOK_SESSION,
  input: protocolAddressBookListInputSchema,
  output: protocolAddressBookListOutputSchema,
  samples: [
    { verdict: 'accept', input: { session: SESSION } },
    { verdict: 'refuse', input: {} },
    { verdict: 'refuse', input: { session: '' } },
  ],
});

export const PROTOCOL_ADDRESS_BOOK_ADD_CONTACT = defineProcedure({
  ...base,
  name: 'protocol.addressBook.addContact',
  kind: 'mutation',
  path: 'addressBook.addContact',
  access: JURISDICTION,
  refusals: join(
    BOOK_SESSION,
    refuse('PRECONDITION_FAILED', 'protocol.address_book_max_contacts_unset'),
    refuse('CONFLICT', 'protocol.address_book_full', 'protocol.contact_duplicate'),
    refuse('BAD_REQUEST', 'protocol.contact_label_invalid', 'protocol.contact_address_invalid', 'protocol.contact_self'),
  ),
  input: protocolAddressBookAddContactInputSchema,
  output: protocolContactSchema,
  samples: [
    { verdict: 'accept', input: { session: SESSION, label: 'TEST', address: ADDRESS } },
    { verdict: 'accept', input: { session: SESSION, label: 'TEST', address: 'not-an-address' } },
    { verdict: 'refuse', input: { session: SESSION, label: 7, address: ADDRESS } },
    { verdict: 'refuse', input: { label: 'TEST', address: ADDRESS } },
  ],
});

export const PROTOCOL_ADDRESS_BOOK_REMOVE_CONTACT = defineProcedure({
  ...base,
  name: 'protocol.addressBook.removeContact',
  kind: 'mutation',
  path: 'addressBook.removeContact',
  access: JURISDICTION,
  refusals: join(BOOK_SESSION, refuse('NOT_FOUND', 'protocol.contact_not_found')),
  input: protocolAddressBookRemoveContactInputSchema,
  output: protocolAddressBookRemovedOutputSchema,
  samples: [
    { verdict: 'accept', input: { session: SESSION, id: ID } },
    { verdict: 'refuse', input: { session: SESSION, id: 'x' } },
  ],
});

export const PROTOCOL_ADDRESS_BOOK_CREATE_GROUP = defineProcedure({
  ...base,
  name: 'protocol.addressBook.createGroup',
  kind: 'mutation',
  path: 'addressBook.createGroup',
  access: JURISDICTION,
  refusals: join(
    BOOK_SESSION,
    refuse('PRECONDITION_FAILED', 'protocol.wallet_groups_max_unset'),
    refuse('CONFLICT', 'protocol.wallet_groups_full', 'protocol.group_name_duplicate'),
    refuse(
      'BAD_REQUEST',
      'protocol.group_name_invalid',
      'protocol.group_members_empty',
      'protocol.group_member_unknown',
      'protocol.contact_address_invalid',
    ),
  ),
  input: protocolAddressBookCreateGroupInputSchema,
  output: protocolWalletGroupSchema,
  samples: [
    { verdict: 'accept', input: { session: SESSION, name: 'TEST', members: [ADDRESS] } },
    { verdict: 'accept', input: { session: SESSION, name: 'TEST', members: [] } },
    { verdict: 'refuse', input: { session: SESSION, name: 'TEST', members: ADDRESS } },
  ],
});

export const PROTOCOL_ADDRESS_BOOK_GROUP = defineProcedure({
  ...base,
  name: 'protocol.addressBook.group',
  kind: 'mutation',
  path: 'addressBook.group',
  access: JURISDICTION,
  refusals: join(BOOK_SESSION, refuse('NOT_FOUND', 'protocol.group_not_found')),
  input: protocolAddressBookGroupInputSchema,
  output: protocolWalletGroupSchema,
  samples: [
    { verdict: 'accept', input: { session: SESSION, id: ID } },
    { verdict: 'refuse', input: { session: SESSION } },
  ],
});

export const PROTOCOL_ADDRESS_BOOK_REMOVE_GROUP = defineProcedure({
  ...base,
  name: 'protocol.addressBook.removeGroup',
  kind: 'mutation',
  path: 'addressBook.removeGroup',
  access: JURISDICTION,
  refusals: join(BOOK_SESSION, refuse('NOT_FOUND', 'protocol.group_not_found')),
  input: protocolAddressBookRemoveGroupInputSchema,
  output: protocolAddressBookRemovedOutputSchema,
  samples: [
    { verdict: 'accept', input: { session: SESSION, id: ID } },
    { verdict: 'refuse', input: { session: SESSION, id: 'x' } },
  ],
});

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
  PROTOCOL_WALLET_SESSION_CHALLENGE,
  PROTOCOL_WALLET_SESSION_OPEN,
  PROTOCOL_ADDRESS_BOOK_LIST,
  PROTOCOL_ADDRESS_BOOK_ADD_CONTACT,
  PROTOCOL_ADDRESS_BOOK_REMOVE_CONTACT,
  PROTOCOL_ADDRESS_BOOK_CREATE_GROUP,
  PROTOCOL_ADDRESS_BOOK_GROUP,
  PROTOCOL_ADDRESS_BOOK_REMOVE_GROUP,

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
  PROTOCOL_EMBEDDED_WALLET_CREATE,
  PROTOCOL_EMBEDDED_WALLET_BACKED_UP,
  PROTOCOL_EMBEDDED_WALLET_OUTCOME,
  PROTOCOL_EMBEDDED_WALLET_SPEND,
  PROTOCOL_TEST_GIFT_STATUS,
] as const;
