import { ADDRESS_BOOK_LABEL_MAX, WALLET_GROUP_NAME_MAX } from '@intafaced/contracts/protocol-address-book';
import { getAddress as toChecksum, isAddress, type Address } from 'viem';

export const ADDRESS_BOOK_MAX_CONTACTS_UNSET = 'protocol.address_book_max_contacts_unset' as const;
export const WALLET_GROUPS_MAX_UNSET = 'protocol.wallet_groups_max_unset' as const;

export type AddressBookRefusalCode =
  | typeof ADDRESS_BOOK_MAX_CONTACTS_UNSET
  | typeof WALLET_GROUPS_MAX_UNSET
  | 'protocol.address_book_full'
  | 'protocol.wallet_groups_full'
  | 'protocol.contact_address_invalid'
  | 'protocol.contact_label_invalid'
  | 'protocol.contact_duplicate'
  | 'protocol.contact_self'
  | 'protocol.contact_not_found'
  | 'protocol.group_name_invalid'
  | 'protocol.group_name_duplicate'
  | 'protocol.group_members_empty'
  | 'protocol.group_member_unknown'
  | 'protocol.group_not_found';

export class AddressBookRefusedError extends Error {
  constructor(
    readonly code: AddressBookRefusalCode,
    message: string,
  ) {
    super(message);
    this.name = 'AddressBookRefusedError';
  }
}

export interface ContactRecord {
  readonly id: string;
  readonly owner: Address;
  readonly address: Address;
  readonly label: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface GroupMemberRecord {
  readonly address: Address;
  readonly self: boolean;
  readonly contactId: string | null;
  readonly label: string | null;
}

export interface GroupRecord {
  readonly id: string;
  readonly owner: Address;
  readonly name: string;
  readonly members: readonly GroupMemberRecord[];
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export type AddContactOutcome = { kind: 'added'; contact: ContactRecord } | { kind: 'full' } | { kind: 'duplicate' };
export type CreateGroupOutcome =
  { kind: 'created'; group: GroupRecord } | { kind: 'full' } | { kind: 'duplicate' } | { kind: 'unknown_member'; address: Address };

export interface AddressBookStore {
  contacts(owner: Address): Promise<ContactRecord[]>;
  groups(owner: Address): Promise<GroupRecord[]>;
  group(owner: Address, id: string): Promise<GroupRecord | null>;
  addContact(owner: Address, contact: { address: Address; label: string }, max: number): Promise<AddContactOutcome>;
  removeContact(owner: Address, id: string): Promise<boolean>;
  createGroup(owner: Address, group: { name: string; members: readonly Address[] }, max: number): Promise<CreateGroupOutcome>;
  removeGroup(owner: Address, id: string): Promise<boolean>;
}

const HIDDEN = /[\p{Cc}\p{Cf}]/u;

function cleanText(raw: string, max: number): string | null {
  const text = raw.normalize('NFC').trim();
  if (text.length === 0 || [...text].length > max || HIDDEN.test(text)) return null;
  return text;
}

function contactLabel(raw: string): string {
  const label = cleanText(raw, ADDRESS_BOOK_LABEL_MAX);
  if (label === null)
    throw new AddressBookRefusedError(
      'protocol.contact_label_invalid',
      `A label is 1 to ${ADDRESS_BOOK_LABEL_MAX} characters with no hidden characters.`,
    );
  return label;
}

function groupName(raw: string): string {
  const name = cleanText(raw, WALLET_GROUP_NAME_MAX);
  if (name === null)
    throw new AddressBookRefusedError(
      'protocol.group_name_invalid',
      `A group name is 1 to ${WALLET_GROUP_NAME_MAX} characters with no hidden characters.`,
    );
  return name;
}

function walletAddress(raw: string): Address {
  const text = raw.trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(text) || !isAddress(text, { strict: true }))
    throw new AddressBookRefusedError('protocol.contact_address_invalid', 'This is not a wallet address (0x and 40 hex characters).');
  return toChecksum(text);
}

function requireMax(value: number | undefined, code: typeof ADDRESS_BOOK_MAX_CONTACTS_UNSET | typeof WALLET_GROUPS_MAX_UNSET): number {
  if (value === undefined || !Number.isInteger(value) || value < 1)
    throw new AddressBookRefusedError(
      code,
      code === ADDRESS_BOOK_MAX_CONTACTS_UNSET
        ? 'The owner has not published how many contacts one wallet may keep.'
        : 'The owner has not published how many groups one wallet may keep.',
    );
  return value;
}

export async function addContact(
  store: AddressBookStore,
  owner: Address,
  input: { label: string; address: string },
  maxContacts: number | undefined,
): Promise<ContactRecord> {
  const max = requireMax(maxContacts, ADDRESS_BOOK_MAX_CONTACTS_UNSET);
  const label = contactLabel(input.label);
  const address = walletAddress(input.address);
  if (address === toChecksum(owner))
    throw new AddressBookRefusedError('protocol.contact_self', 'This is your own wallet. It is already in every group as This wallet.');
  const outcome = await store.addContact(owner, { address, label }, max);
  if (outcome.kind === 'full')
    throw new AddressBookRefusedError('protocol.address_book_full', `Your address book holds its maximum of ${max} contacts.`);
  if (outcome.kind === 'duplicate')
    throw new AddressBookRefusedError('protocol.contact_duplicate', 'This address is already in your address book.');
  return outcome.contact;
}

export async function removeContact(store: AddressBookStore, owner: Address, id: string): Promise<void> {
  if (!(await store.removeContact(owner, id)))
    throw new AddressBookRefusedError('protocol.contact_not_found', 'There is no such contact in your address book.');
}

export async function createGroup(
  store: AddressBookStore,
  owner: Address,
  input: { name: string; members: readonly string[] },
  maxGroups: number | undefined,
): Promise<GroupRecord> {
  const max = requireMax(maxGroups, WALLET_GROUPS_MAX_UNSET);
  const name = groupName(input.name);
  const members = [...new Set(input.members.map(walletAddress))];
  if (members.length === 0) throw new AddressBookRefusedError('protocol.group_members_empty', 'Choose at least one wallet for the group.');
  const outcome = await store.createGroup(owner, { name, members }, max);
  if (outcome.kind === 'full') throw new AddressBookRefusedError('protocol.wallet_groups_full', `You have the maximum of ${max} groups.`);
  if (outcome.kind === 'duplicate')
    throw new AddressBookRefusedError('protocol.group_name_duplicate', 'You already have a group with this name.');
  if (outcome.kind === 'unknown_member')
    throw new AddressBookRefusedError(
      'protocol.group_member_unknown',
      `${outcome.address} is not this wallet or one of its contacts. Add it to the address book first.`,
    );
  return outcome.group;
}

export async function readGroup(store: AddressBookStore, owner: Address, id: string): Promise<GroupRecord> {
  const group = await store.group(owner, id);
  if (!group) throw new AddressBookRefusedError('protocol.group_not_found', 'There is no such group in your address book.');
  return group;
}

export async function removeGroup(store: AddressBookStore, owner: Address, id: string): Promise<void> {
  if (!(await store.removeGroup(owner, id)))
    throw new AddressBookRefusedError('protocol.group_not_found', 'There is no such group in your address book.');
}

export function resolveMembers(owner: Address, addresses: readonly Address[], contacts: readonly ContactRecord[]): GroupMemberRecord[] {
  const byAddress = new Map(contacts.map((c) => [c.address, c]));
  return addresses
    .map((address): GroupMemberRecord => {
      if (address === owner) return { address, self: true, contactId: null, label: null };
      const contact = byAddress.get(address);
      return { address, self: false, contactId: contact?.id ?? null, label: contact?.label ?? null };
    })
    .sort((a, b) => Number(b.self) - Number(a.self) || (a.label ?? '').localeCompare(b.label ?? '') || a.address.localeCompare(b.address));
}
