import type { TypedData } from '@intafaced/payout-desk-contract';
import { concat, encodeAbiParameters, encodeFunctionData, getAddress, keccak256, pad, parseAbi, toHex, type Address, type Hex } from 'viem';
import { CHAIN, CIRCLE, type Dollar } from './network.js';

/** The contract's side of a payout: the exact bytes that are hashed, signed and sent. Must agree with contracts/PayoutDesk.sol. */

export const DESK_ABI = parseAbi([
  'struct Payout { address firm; bytes32 id; address secondApprover; uint256 validBefore; }',
  'function pay(Payout p, uint256[] lines, bytes firmSignature, bytes secondSignature) returns (uint256 paid, uint256 returned)',
  'function authorizationOf(Payout p, uint256[] lines) view returns (bytes32 authorization, uint256 total)',
  'function paidOut(address firm, bytes32 id) view returns (bool)',
  'event LineReturned(bytes32 indexed id, uint256 indexed index, address to, uint256 amount)',
  'event PaidOut(address indexed firm, bytes32 indexed id, bytes32 indexed authorization, uint256 people, uint256 paid, uint256 returned)',
  'error AlreadyPaidOut()',
  'error EmptyList()',
  'error BadLine(uint256 index)',
  'error SecondApprovalInvalid()',
  'error NotEnoughGas()',
  'error ReturnFailed()',
]);
export const TOKEN_ABI = parseAbi([
  'event Transfer(address indexed from, address indexed to, uint256 value)',
  'event AuthorizationUsed(address indexed authorizer, bytes32 indexed nonce)',
  'function DOMAIN_SEPARATOR() view returns (bytes32)',
  'function RECEIVE_WITH_AUTHORIZATION_TYPEHASH() view returns (bytes32)',
  'function decimals() view returns (uint8)',
  'function name() view returns (string)',
  'function version() view returns (string)',
  'function balanceOf(address account) view returns (uint256)',
]);
export const SAFE_ABI = parseAbi(['function getOwners() view returns (address[])', 'function getThreshold() view returns (uint256)']);

export const NOBODY = '0x0000000000000000000000000000000000000000' as const;

export interface PayLine {
  readonly address: Address;
  /** In the token's smallest units. */
  readonly units: bigint;
}
export interface PayoutTerms {
  readonly contract: Address;
  readonly firm: Address;
  readonly chainPayoutId: Hex;
  readonly secondApprover: Address | null;
  readonly validBefore: bigint;
  /** Left out: Circle's USDC. */
  readonly dollar?: Dollar;
}

export const RECEIVE_TYPES = [
  { name: 'from', type: 'address' },
  { name: 'to', type: 'address' },
  { name: 'value', type: 'uint256' },
  { name: 'validAfter', type: 'uint256' },
  { name: 'validBefore', type: 'uint256' },
  { name: 'nonce', type: 'bytes32' },
];
const SECOND_TYPES = [
  { name: 'firm', type: 'address' },
  { name: 'payout', type: 'bytes32' },
  { name: 'people', type: 'uint256' },
  { name: 'total', type: 'uint256' },
  { name: 'validBefore', type: 'uint256' },
  { name: 'authorization', type: 'bytes32' },
];
const CHAIN_AND_CONTRACT = [
  { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' },
];
const FULL_DOMAIN = [{ name: 'name', type: 'string' }, { name: 'version', type: 'string' }, ...CHAIN_AND_CONTRACT];

const word = (line: PayLine): bigint => {
  if (line.units <= 0n || line.units >= 1n << 96n) throw new Error('an amount does not fit in a payout line');
  return (line.units << 160n) | BigInt(line.address);
};

/** The fingerprint of the addresses and amounts, in their order. */
export const listHash = (lines: readonly PayLine[]): Hex => keccak256(concat(lines.map((l) => pad(toHex(word(l)), { size: 32 }))));

const AUTHORIZATION = keccak256(toHex('intafaced/payout-desk/authorization/v1'));
const PARTS = [
  { type: 'bytes32' },
  { type: 'uint256' },
  { type: 'address' },
  { type: 'address' },
  { type: 'bytes32' },
  { type: 'address' },
  { type: 'uint256' },
  { type: 'bytes32' },
] as const;

/** The token's nonce for this payout. It is a hash of everything, so a signature on it fits no other list. */
export function authorizationNonce(terms: PayoutTerms, hashOfList: Hex): Hex {
  return keccak256(
    encodeAbiParameters(PARTS, [
      AUTHORIZATION,
      BigInt(CHAIN.id),
      terms.contract,
      terms.firm,
      terms.chainPayoutId,
      terms.secondApprover ?? NOBODY,
      terms.validBefore,
      hashOfList,
    ]),
  );
}

/** What the firm's wallet signs: "this contract may take exactly this total, once, before this time". */
export function firmTypedData(terms: PayoutTerms, nonce: Hex, total: bigint): TypedData {
  const { domain } = terms.dollar ?? CIRCLE;
  return {
    domain: { ...domain, verifyingContract: getAddress(domain.verifyingContract) },
    types: { EIP712Domain: FULL_DOMAIN, ReceiveWithAuthorization: RECEIVE_TYPES },
    primaryType: 'ReceiveWithAuthorization',
    message: {
      from: getAddress(terms.firm),
      to: getAddress(terms.contract),
      value: total.toString(),
      validAfter: '0',
      validBefore: terms.validBefore.toString(),
      nonce,
    },
  };
}

/** What the second approver signs. The contract asks for it. */
export function secondTypedData(terms: PayoutTerms, { nonce, total, people }: { nonce: Hex; total: bigint; people: number }): TypedData {
  return {
    domain: { name: 'INTAFACED payout desk', version: '1', chainId: CHAIN.id, verifyingContract: getAddress(terms.contract) },
    types: { EIP712Domain: FULL_DOMAIN, SecondApproval: SECOND_TYPES },
    primaryType: 'SecondApproval',
    message: {
      firm: getAddress(terms.firm),
      payout: terms.chainPayoutId,
      people: String(people),
      total: total.toString(),
      validBefore: terms.validBefore.toString(),
      authorization: nonce,
    },
  };
}

/** What each owner of a Safe signs, so that the Safe itself says yes to `digest` (Safe's own off-chain messages, EIP-1271). */
export function safeTypedData(safe: Address, digest: Hex): TypedData {
  return {
    domain: { chainId: CHAIN.id, verifyingContract: getAddress(safe) },
    types: { EIP712Domain: CHAIN_AND_CONTRACT, SafeMessage: [{ name: 'message', type: 'bytes' }] },
    primaryType: 'SafeMessage',
    message: { message: digest },
  };
}

/** A Safe takes its owners' signatures in one piece, ordered by address. */
export const joinOwnerSignatures = (list: ReadonlyArray<{ approver: Address; signature: Hex }>): Hex =>
  concat([...list].sort((a, b) => (BigInt(a.approver) < BigInt(b.approver) ? -1 : 1)).map((s) => s.signature));

export const payCall = (
  terms: PayoutTerms,
  { lines, firmSignature, secondSignature }: { lines: readonly PayLine[]; firmSignature: Hex; secondSignature: Hex },
): Hex =>
  encodeFunctionData({
    abi: DESK_ABI,
    functionName: 'pay',
    args: [
      { firm: terms.firm, id: terms.chainPayoutId, secondApprover: terms.secondApprover ?? NOBODY, validBefore: terms.validBefore },
      lines.map(word),
      firmSignature,
      secondSignature,
    ],
  });
