/**
 * What a wallet may be asked to sign for money between people: for each act the one message it is, down to every field. Whatever isn't written here is
 * refused, also when our own service asks for it, so a wallet signs what the person read or nothing. Null: it is exactly that.
 */
import { TEST_NETWORKS, type Repeat, type ToSign } from '@intafaced/personal-pay-contract';
import type { Dec } from '../../plug';
import { dec, str } from '../../../data/decimal';

type Words = ToSign['typedData'];
type Fields = readonly (readonly [string, string])[];
const MOVES: Fields = [
  ['from', 'address'],
  ['to', 'address'],
  ['value', 'uint256'],
  ['validAfter', 'uint256'],
  ['validBefore', 'uint256'],
  ['nonce', 'bytes32'],
];
/** Every kind there is, with its fields in order. */
const KINDS = {
  TransferWithAuthorization: MOVES,
  ReceiveWithAuthorization: MOVES,
  CancelAuthorization: [
    ['authorizer', 'address'],
    ['nonce', 'bytes32'],
  ],
  TakeBack: [['link', 'bytes32']],
  Claim: [
    ['link', 'bytes32'],
    ['to', 'address'],
  ],
} as const satisfies Record<string, Fields>;
type Kind = keyof typeof KINDS;

const NUMBER = /^0x[0-9a-f]{64}$/i;
const same = (a: string | undefined, b: string): boolean => a?.toLowerCase() === b.toLowerCase();
export const units = (x: Dec): bigint => (dec(x) ?? 0n) / 10n ** 12n;
export const ofUnits = (x: bigint): Dec => str(x * 10n ** 12n);
const seconds = (ms: number): string => String(Math.floor(ms / 1000));

/** This kind and no other, for this contract on this network, with its fields and no more. */
function is(kind: Kind, { domain, types, primaryType, message }: Words, at: { chainId: number; contract: string }): boolean {
  const { EIP712Domain: _, ...own } = types,
    fields = KINDS[kind],
    declared = own[kind] ?? [];
  return (
    primaryType === kind &&
    Object.keys(own).length === 1 &&
    declared.length === fields.length &&
    fields.every(([name, type], i) => declared[i]?.name === name && declared[i].type === type && typeof message[name] === 'string') &&
    Object.keys(message).length === fields.length &&
    at.chainId in TEST_NETWORKS &&
    domain.chainId === at.chainId &&
    same(domain.verifyingContract, at.contract)
  );
}

export interface Paid {
  readonly amount: Dec;
  readonly times: number;
  readonly from: string;
  readonly chainId: number;
  readonly token: string;
  /** Whose wallet the service says it is, beside the name. */
  readonly to: string;
  /** For each time: from when and until when it can be taken, as the person read it. Null: at once. */
  readonly when: readonly { readonly from: number | null; readonly until: number }[];
}
export function wrongWith(all: readonly ToSign[], of: Paid): string | null {
  if (all.length !== of.times) return 'What has to be signed isn’t what you reviewed. Nothing was signed.';
  const numbers = new Set<string>();
  for (const [i, { typedData: t }] of all.entries()) {
    const m = t.message;
    if (!is('TransferWithAuthorization', t, { chainId: of.chainId, contract: of.token }))
      return 'What has to be signed isn’t a payment in dollars. Nothing was signed.';
    if (m['value'] !== String(units(of.amount))) return 'What has to be signed is another amount. Nothing was signed.';
    if (!same(m['from'], of.from))
      return 'This is paid from another wallet than the one that is open here. Open that one, and review it again.';
    if (!same(m['to'], of.to) || same(m['to'], of.from)) return 'What has to be signed pays somebody else. Nothing was signed.';
    const when = of.when[i];
    if (
      !when ||
      m['validAfter'] !== (when.from === null ? '0' : String(BigInt(seconds(when.from)) - 1n)) ||
      m['validBefore'] !== seconds(when.until)
    )
      return 'What has to be signed can be taken at another time than you read. Nothing was signed.';
    if (!NUMBER.test(m['nonce'] ?? '')) return 'What has to be signed isn’t a payment in dollars. Nothing was signed.';
    numbers.add(m['nonce']!.toLowerCase());
  }
  return numbers.size === all.length ? null : 'What has to be signed isn’t what you reviewed. Nothing was signed.';
}
const DAY = 86_400_000;
/** A repeat that came back as it was typed: this often, and each time a day, a week or a month after the last one. */
export function wrongRepeat(r: Repeat, typed: { readonly every: Repeat['every']; readonly times: number }): string | null {
  const starts = r.payments.map((p) => Date.parse(p.startsAt)),
    [least, most] = typed.every === 'day' ? [1, 1] : typed.every === 'week' ? [7, 7] : [28, 31];
  const fits =
    r.every === typed.every &&
    r.times === typed.times &&
    starts.length === typed.times &&
    starts.slice(1).every((at, i) => at - starts[i]! >= least * DAY && at - starts[i]! <= most * DAY);
  return fits ? null : 'The days that came back are other ones than you chose. Nothing was signed.';
}

export interface LinkPut {
  readonly amount: Dec;
  readonly from: string;
  readonly chainId: number;
  readonly token: string;
  /** The address that goes with the secret in the link. */
  readonly key: string;
  readonly openUntil: number;
  /** For how many days the person chose to leave it open. */
  readonly days: number;
}
/** How long the money may take to get into the contract, from the moment the link was made. */
const PUT_IN_SECONDS = 3_600n;
/** The contract for links can only be at one address, which follows from its code. So nobody has to be asked where it is. */
export async function linksAt(token: string): Promise<string> {
  const { LONGEST_LINK, vaultAddress } = await import('@intafaced/personal-pay-vault');
  return vaultAddress(token as `0x${string}`, LONGEST_LINK).toLowerCase();
}
export async function wrongWithLink(all: readonly ToSign[], of: LinkPut): Promise<string | null> {
  const [first, ...more] = all;
  if (!first || more.length) return 'What has to be signed isn’t what you reviewed. Nothing was signed.';
  const { typedData: t } = first,
    m = t.message,
    vault = await linksAt(of.token),
    { linkId } = await import('@intafaced/personal-pay-vault');
  if (!is('ReceiveWithAuthorization', t, { chainId: of.chainId, contract: of.token }))
    return 'What has to be signed isn’t a payment in dollars. Nothing was signed.';
  if (m['value'] !== String(units(of.amount))) return 'What has to be signed is another amount. Nothing was signed.';
  if (!same(m['from'], of.from))
    return 'This is paid from another wallet than the one that is open here. Open that one, and review it again.';
  if (!same(m['to'], vault)) return 'What has to be signed pays somebody else. Nothing was signed.';
  const until = BigInt(seconds(of.openUntil)),
    madeAt = until - BigInt(of.days) * 86_400n;
  if (m['validAfter'] !== '0' || m['validBefore'] !== String(madeAt + PUT_IN_SECONDS))
    return 'What has to be signed can be taken at another time than you read. Nothing was signed.';
  // Its number is made of the sender, the secret of this very link, the amount and the end. So it can open no other one.
  const id = linkId(
    { chainId: of.chainId, vault: vault as `0x${string}` },
    { sender: of.from as `0x${string}`, claimKey: of.key as `0x${string}`, amount: units(of.amount), expiresAt: until },
  );
  return same(m['nonce'], id) ? null : 'What has to be signed isn’t for this link. Nothing was signed.';
}

export interface Undone {
  readonly from: string;
  readonly chainId: number;
  readonly token: string;
}
const NOT_THAT = 'What has to be signed is something else than you pressed. Nothing was signed.';
/** Stopping takes numbers away from one's own wallet, one for each payment of it that can still be taken. */
export function wrongStop(all: readonly ToSign[], ids: ReadonlySet<string>, of: Undone): string | null {
  const fits = all.every(({ id, typedData: t }) => ids.has(id) && isCancel(t, of));
  return all.length > 0 && new Set(all.map((x) => x.id)).size === all.length && fits ? null : NOT_THAT;
}
const isCancel = (t: Words, of: Undone): boolean =>
  is('CancelAuthorization', t, { chainId: of.chainId, contract: of.token }) &&
  same(t.message['authorizer'], of.from) &&
  NUMBER.test(t.message['nonce'] ?? '');
/** A link comes back by two of them: one brings its money back, the other makes sure that nobody can put it in again. */
export async function wrongTakeBack(all: readonly ToSign[], of: Undone): Promise<string | null> {
  const [back, cancel, ...more] = all;
  if (!back || !cancel || more.length) return NOT_THAT;
  const at = { chainId: of.chainId, contract: await linksAt(of.token) },
    fits =
      is('TakeBack', back.typedData, at) &&
      NUMBER.test(back.typedData.message['link'] ?? '') &&
      isCancel(cancel.typedData, of) &&
      same(cancel.typedData.message['nonce'], back.typedData.message['link']!);
  return fits ? null : NOT_THAT;
}
/** The key of a link says one thing: its money goes to the wallet of whoever holds it here. */
export async function wrongClaim(t: Words, of: Undone): Promise<string | null> {
  const at = { chainId: of.chainId, contract: await linksAt(of.token) };
  return is('Claim', t, at) && NUMBER.test(t.message['link'] ?? '') && same(t.message['to'], of.from)
    ? null
    : 'It would go to another wallet than yours. Nothing was collected.';
}
