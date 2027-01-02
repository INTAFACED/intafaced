/**
 * What a wallet may be asked to sign for a payout: the owner's yes to this total for this list, and the second person's yes to the same one. The number that
 * both sign is a hash of every address and amount, and it is worked out here from the list they read. So a list that differs by one cent can't be signed, also
 * when our own service sends it. Null: it is exactly that.
 */
import { DESK_CHAIN, DESK_PLACES } from '@intafaced/payout-desk-contract/places';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import type { RoomPayout } from '../../../plug/rooms/payouts';
import { units } from '../../pay/may-sign';

type Words = NonNullable<RoomPayout['toSign']>;
type Fields = readonly (readonly [string, string])[];
const KINDS = {
  ReceiveWithAuthorization: [
    ['from', 'address'],
    ['to', 'address'],
    ['value', 'uint256'],
    ['validAfter', 'uint256'],
    ['validBefore', 'uint256'],
    ['nonce', 'bytes32'],
  ],
  SecondApproval: [
    ['firm', 'address'],
    ['payout', 'bytes32'],
    ['people', 'uint256'],
    ['total', 'uint256'],
    ['validBefore', 'uint256'],
    ['authorization', 'bytes32'],
  ],
  CancelAuthorization: [
    ['authorizer', 'address'],
    ['nonce', 'bytes32'],
  ],
} as const satisfies Record<string, Fields>;
const FITS: Readonly<Record<string, RegExp>> = { address: /^0x[\da-f]{40}$/i, uint256: /^\d{1,78}$/, bytes32: /^0x[\da-f]{64}$/i };

/** A yes lasts a day. Nobody signs one that lasts longer, whatever this device's clock lags behind. */
const LONGEST_S = 25 * 3_600;
const NOBODY = `0x${'0'.repeat(40)}`;
const OTHER = 'The request doesn’t match the list you reviewed. Nothing was signed.';
const same = (a: string | undefined, b: string | null | undefined): boolean => !!a && a.toLowerCase() === b?.toLowerCase();

function is(kind: keyof typeof KINDS, { domain, types, primaryType, message }: Words): boolean {
  const { EIP712Domain: _, ...own } = types,
    fields: Fields = KINDS[kind],
    declared = own[kind] ?? [];
  return (
    domain.chainId === DESK_CHAIN &&
    primaryType === kind &&
    Object.keys(own).length === 1 &&
    declared.length === fields.length &&
    fields.every(([name, type], i) => declared[i]?.name === name && declared[i].type === type) &&
    Object.keys(message).length === fields.length &&
    fields.every(([name, type]) => FITS[type]!.test(message[name] ?? ''))
  );
}
/** One word of 32 bytes, as the contract hashes them. */
const word = (of: string | bigint): string => (typeof of === 'bigint' ? of.toString(16) : of.slice(2).toLowerCase()).padStart(64, '0');
const hash = (...words: readonly (string | bigint)[]): string => `0x${bytesToHex(keccak_256(hexToBytes(words.map(word).join(''))))}`;
const KIND = `0x${bytesToHex(keccak_256(utf8ToBytes('intafaced/payout-desk/authorization/v1')))}`;

const listOf = (lines: RoomPayout['lines']): string => hash(...lines.map((one) => (units(one.amount) << 160n) | BigInt(one.address)));
/** The dollars' own word that this payout is never paid. The number has to be one of this desk's, or it could end another payment of theirs. */
export function wrongStop(one: RoomPayout['held'][number], seen: RoomPayout, person: string): string | null {
  const { toStop, terms } = one,
    contract = toStop && DESK_PLACES[toStop.domain.verifyingContract.toLowerCase()];
  return contract &&
    is('CancelAuthorization', toStop) &&
    same(toStop.message['authorizer'], person) &&
    (one.version !== seen.version || terms.list === listOf(seen.lines)) &&
    same(
      toStop.message['nonce'],
      hash(KIND, BigInt(DESK_CHAIN), contract, person, terms.payout, terms.second, BigInt(terms.ends), terms.list),
    )
    ? null
    : 'The request doesn’t match the payout you cancelled. Nothing was signed.';
}

/** `person`: the wallet that is open here, and that is asked. */
export function wrongPayout(seen: RoomPayout, person: string): string | null {
  const { toSign, terms, lines, people, total, role } = seen;
  if (!toSign || !terms || total === null || lines.length === 0 || lines.length !== people) return OTHER;
  const mine = role === 'owner' ? terms.firm : terms.second;
  if (!same(person, mine)) return 'This payout is approved with another wallet of yours. Open that wallet and try again.';
  const contract =
      role === 'owner'
        ? DESK_PLACES[toSign.domain.verifyingContract.toLowerCase()]
        : Object.values(DESK_PLACES).find((at) => same(toSign.domain.verifyingContract, at)),
    paid = lines.map(({ address, amount }) => ({ address, units: units(amount) })),
    sum = paid.reduce((all, one) => all + one.units, 0n);
  if (
    !contract ||
    sum !== units(total) ||
    paid.some((one) => !FITS['address']!.test(one.address) || one.units <= 0n || one.units >> 96n > 0n)
  )
    return OTHER;
  const m = toSign.message,
    ends = BigInt(m['validBefore'] ?? '0'),
    number = hash(
      KIND,
      BigInt(DESK_CHAIN),
      contract,
      terms.firm,
      terms.payout,
      terms.second ?? NOBODY,
      ends,
      hash(...paid.map((one) => (one.units << 160n) | BigInt(one.address))),
    );
  if (ends > BigInt(Math.floor(Date.now() / 1000) + LONGEST_S))
    return 'This approval lasts longer than a day. Nothing was signed. If this device’s clock is wrong, set it first.';
  const fits =
    role === 'owner'
      ? is('ReceiveWithAuthorization', toSign) &&
        same(m['from'], person) &&
        same(m['to'], contract) &&
        m['value'] === String(sum) &&
        m['validAfter'] === '0' &&
        same(m['nonce'], number)
      : is('SecondApproval', toSign) &&
        same(m['firm'], terms.firm) &&
        same(m['payout'], terms.payout) &&
        m['people'] === String(people) &&
        m['total'] === String(sum) &&
        same(m['authorization'], number);
  return fits ? null : OTHER;
}
