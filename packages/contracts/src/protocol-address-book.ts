import { z } from 'zod';

export const PROTOCOL_ADDRESS_BOOK_CONTRACT_VERSION = 1 as const;

export const PROTOCOL_WALLET_SESSION_REFUSALS = [
  'protocol.wallet_session_unset',
  'protocol.wallet_session_origin_unlisted',
  'protocol.wallet_challenge_invalid',
  'protocol.wallet_signature_not_owner',
  'protocol.wallet_session_invalid',
] as const;
export type ProtocolWalletSessionRefusal = (typeof PROTOCOL_WALLET_SESSION_REFUSALS)[number];

export const PROTOCOL_ADDRESS_BOOK_REFUSALS = [
  'protocol.address_book_max_contacts_unset',
  'protocol.wallet_groups_max_unset',
  'protocol.address_book_full',
  'protocol.wallet_groups_full',
  'protocol.contact_address_invalid',
  'protocol.contact_label_invalid',
  'protocol.contact_duplicate',
  'protocol.contact_self',
  'protocol.contact_not_found',
  'protocol.group_name_invalid',
  'protocol.group_name_duplicate',
  'protocol.group_members_empty',
  'protocol.group_member_unknown',
  'protocol.group_not_found',
] as const;
export type ProtocolAddressBookRefusal = (typeof PROTOCOL_ADDRESS_BOOK_REFUSALS)[number];

export const ADDRESS_BOOK_LABEL_MAX = 64;
export const WALLET_GROUP_NAME_MAX = 64;
export const WALLET_GROUP_MEMBERS_MAX = 256;

const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
/**
 * External: Text of 1 to `max` characters counted as code points, the way the service and the database CHECK (`char_length`)
 * count them. zod's `.max` counts UTF-16 units, so an emoji label the service stored would fail its own read. A
 * Unicode-mode pattern counts code points in every language the record is exported to, where a refinement would not travel.
 */
const codePoints = (max: number) => z.string().regex(new RegExp(`^[\\s\\S]{1,${max}}$`, 'u'));
const id = z.string().uuid();
const isoTime = z.string().datetime();
const session = z.string().min(1).max(2048);
const signature = z.string().regex(/^0x(?:[0-9a-fA-F]{128}|[0-9a-fA-F]{130})$/);

export const protocolWalletSessionChallengeInputSchema = z.object({
  address,
  origin: z.string().url().max(256),
});
export const protocolWalletSessionChallengeOutputSchema = z.object({
  message: z.string().min(1),
  challenge: z.string().min(1).max(2048),
  expiresAt: isoTime,
});
export type ProtocolWalletSessionChallenge = z.infer<typeof protocolWalletSessionChallengeOutputSchema>;

export const protocolWalletSessionOpenInputSchema = z.object({ challenge: z.string().min(1).max(2048), signature });
export const protocolWalletSessionOpenOutputSchema = z.object({
  session,
  address,
  expiresAt: isoTime,
});
export type ProtocolWalletSession = z.infer<typeof protocolWalletSessionOpenOutputSchema>;

export const protocolContactSchema = z.object({
  id,
  address,
  label: codePoints(ADDRESS_BOOK_LABEL_MAX),
  createdAt: isoTime,
  updatedAt: isoTime,
});
export type ProtocolContact = z.infer<typeof protocolContactSchema>;

export const protocolWalletGroupMemberSchema = z.object({
  address,
  self: z.boolean(),
  contactId: id.nullable(),
  label: z.string().nullable(),
});
export const protocolWalletGroupSchema = z.object({
  id,
  name: codePoints(WALLET_GROUP_NAME_MAX),
  members: z.array(protocolWalletGroupMemberSchema),
  createdAt: isoTime,
  updatedAt: isoTime,
});
export type ProtocolWalletGroup = z.infer<typeof protocolWalletGroupSchema>;

const sessionOnly = z.object({ session });

export const protocolAddressBookListInputSchema = sessionOnly;
export const protocolAddressBookListOutputSchema = z.object({
  owner: address,
  contacts: z.array(protocolContactSchema),
  groups: z.array(protocolWalletGroupSchema),
});
export type ProtocolAddressBook = z.infer<typeof protocolAddressBookListOutputSchema>;

export const protocolAddressBookAddContactInputSchema = z.object({
  session,
  label: z.string().max(1024),
  address: z.string().max(256),
});
export const protocolAddressBookRemoveContactInputSchema = z.object({ session, id });
export const protocolAddressBookRemovedOutputSchema = z.object({ id, removed: z.literal(true) });

export const protocolAddressBookCreateGroupInputSchema = z.object({
  session,
  name: z.string().max(1024),
  members: z.array(z.string().max(256)).max(WALLET_GROUP_MEMBERS_MAX),
});
export const protocolAddressBookGroupInputSchema = z.object({ session, id });
export const protocolAddressBookRemoveGroupInputSchema = protocolAddressBookGroupInputSchema;
