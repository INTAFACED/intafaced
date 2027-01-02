import { encodeAbiParameters, getAddress, keccak256, recoverTypedDataAddress, toHex, type Address, type Hex } from 'viem';
import { purposeOf } from './pay-once.js';
import { DOMAIN_TYPES, type TokenDomain, type TypedData } from './link.js';

/**
 * A payment that goes straight from somebody's own wallet to a partner who pays the shop, with no contract of ours in between. The partner gives an address for
 * this one payment. Nothing can call the dollars back from there, so the address counts only with the partner's signature under it: for this payment, this
 * wallet, this amount and this end. Whoever stands between the partner and the wallet can then change nothing, and nor can we.
 */
export interface StraightPlace {
  readonly chainId: number;
  readonly token: Address;
  /** Our number for the payment, which the partner knows it by. */
  readonly payment: string;
  /** The wallet that pays. What doesn't fit goes back there and nowhere else. */
  readonly from: Address;
  readonly to: Address;
  /** In the token's smallest units. */
  readonly amount: bigint;
  /** In unix seconds. What comes later goes back. */
  readonly until: bigint;
}
/**
 * Who may give such an address, by network. A partner's key gets in here by a change that the owner has agreed to, and nowhere else: no setting and no
 * service can add one. This one is the pretend partner's, whose key anybody can work out, and it stands only for networks whose money is worth nothing.
 */
const PRETEND: Address = '0xCb3f40773645d791c9702f5E7721f1119801e542';
export const GIVES_ADDRESSES: Readonly<Record<number, readonly Address[]>> = { 84532: [PRETEND], 31337: [PRETEND] };

/** What the partner signs (EIP-712). */
export const placeTypedData = (p: StraightPlace): TypedData => ({
  domain: { name: 'Address for one payment', version: '1', chainId: p.chainId, verifyingContract: getAddress(p.token) },
  types: {
    EIP712Domain: DOMAIN_TYPES,
    Address: [
      { name: 'payment', type: 'string' },
      { name: 'from', type: 'address' },
      { name: 'to', type: 'address' },
      { name: 'amount', type: 'uint256' },
      { name: 'until', type: 'uint256' },
    ],
  },
  primaryType: 'Address',
  message: {
    payment: p.payment,
    from: getAddress(p.from),
    to: getAddress(p.to),
    amount: p.amount.toString(),
    until: p.until.toString(),
  },
});
/** Whether a partner that we know gave this very address, for this very payment. Anything that can't be read is a no. */
export async function isGiven(place: StraightPlace, signature: Hex): Promise<boolean> {
  const { domain, types, primaryType, message } = placeTypedData(place);
  const { EIP712Domain: _, ...own } = types;
  try {
    const by = await recoverTypedDataAddress({ domain, types: own, primaryType, message, signature });
    return (GIVES_ADDRESSES[place.chainId] ?? []).includes(by);
  } catch {
    return false;
  }
}

const STRAIGHT_TYPEHASH = keccak256(
  toHex('Straight(uint256 chainId,address token,address payer,address to,uint256 amount,uint256 until,bytes32 purpose)'),
);
const [bytes32, uint256, address] = [{ type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }] as const;
/**
 * The number that the wallet signs its transfer under. The token takes a number once, so however often it is handed in, the dollars leave once. It follows from
 * the payment and from every word that the person agreed to, so it can't stand for another one.
 */
export const straightId = (p: StraightPlace, agreed: string): Hex =>
  keccak256(
    encodeAbiParameters(
      [bytes32, uint256, address, address, address, uint256, uint256, bytes32],
      [STRAIGHT_TYPEHASH, BigInt(p.chainId), p.token, p.from, p.to, p.amount, p.until, purposeOf(p.payment, agreed)],
    ),
  );
/** The one transfer that the wallet signs: this amount, to that address, and nobody can hand it in after the end. */
export const straightTypedData = (token: TokenDomain, p: StraightPlace, agreed: string, validBefore: bigint): TypedData => ({
  domain: { ...token, verifyingContract: getAddress(token.verifyingContract) },
  types: {
    EIP712Domain: DOMAIN_TYPES,
    TransferWithAuthorization: [
      { name: 'from', type: 'address' },
      { name: 'to', type: 'address' },
      { name: 'value', type: 'uint256' },
      { name: 'validAfter', type: 'uint256' },
      { name: 'validBefore', type: 'uint256' },
      { name: 'nonce', type: 'bytes32' },
    ],
  },
  primaryType: 'TransferWithAuthorization',
  message: {
    from: getAddress(p.from),
    to: getAddress(p.to),
    value: p.amount.toString(),
    validAfter: '0',
    validBefore: validBefore.toString(),
    nonce: straightId(p, agreed),
  },
});
