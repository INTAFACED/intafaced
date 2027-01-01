import {
  decodeAbiParameters,
  encodeAbiParameters,
  encodeDeployData,
  encodeFunctionData,
  getAddress,
  keccak256,
  maxUint256,
  parseAbi,
  parseSignature,
  toHex,
  type Address,
  type Hex,
} from 'viem';
import { MORE_CARDS_ABI, MORE_CARDS_BYTECODE } from './artifact.js';
import { deployment, placeOf } from './deployer.js';
import type { TokenDomain, TypedData } from './link.js';
import type { SpendTerms } from './pay-once.js';

/** A card for one purchase, and one that somebody else holds. See `contracts/MoreCards.sol`. The everyday card is in `wallet-card.ts`. */
const salt = keccak256(toHex('intafaced/personal-pay/more-cards/v1'));
const creation = (payments: Address) => encodeDeployData({ abi: MORE_CARDS_ABI, bytecode: MORE_CARDS_BYTECODE, args: [payments] });
export const moreCardsAddress = (payments: Address): Address => placeOf(salt, creation(payments));
export const moreCardsDeployment = (payments: Address): Hex => deployment(salt, creation(payments));

export interface CardsPlace {
  readonly chainId: number;
  /** The contract of these cards. */
  readonly guard: Address;
}
export interface HeldCard {
  readonly owner: Address;
  readonly slot: Hex;
  /** The owner: for one purchase. Anybody else: shared with them. */
  readonly holder: Address;
  /** The most the one purchase may cost, or the most a day without asking. */
  readonly limit: bigint;
  readonly version: bigint;
  readonly deadline: bigint;
}
export interface HeldCardPayment {
  readonly cardId: Hex;
  readonly paymentId: Hex;
  readonly to: Address;
  readonly amount: bigint;
  readonly deadline: bigint;
}
const EIP712Domain = [
  { name: 'name', type: 'string' },
  { name: 'version', type: 'string' },
  { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' },
];
const words = (
  { chainId, guard }: CardsPlace,
  primaryType: string,
  fields: readonly (readonly [string, string])[],
  message: Record<string, string>,
): TypedData => ({
  domain: { name: 'MoreCards', version: '1', chainId, verifyingContract: getAddress(guard) },
  primaryType,
  types: { EIP712Domain, [primaryType]: fields.map(([name, type]) => ({ name, type })) },
  message,
});

export const heldCardTypedData = (at: CardsPlace, t: HeldCard): TypedData =>
  words(
    at,
    'CardTerms',
    [
      ['owner', 'address'],
      ['slot', 'bytes32'],
      ['holder', 'address'],
      ['limit', 'uint128'],
      ['version', 'uint64'],
      ['deadline', 'uint64'],
    ],
    {
      owner: getAddress(t.owner),
      slot: t.slot,
      holder: getAddress(t.holder),
      limit: String(t.limit),
      version: String(t.version),
      deadline: String(t.deadline),
    },
  );
/** Ends that one card for good, whenever it is brought, and can do nothing else. */
export const endCardTypedData = (at: CardsPlace, cardId: Hex): TypedData => words(at, 'EndCard', [['cardId', 'bytes32']], { cardId });

const PAYMENT = [
  ['cardId', 'bytes32'],
  ['paymentId', 'bytes32'],
  ['to', 'address'],
  ['amount', 'uint256'],
  ['deadline', 'uint64'],
] as const;
const paymentWords = (p: HeldCardPayment) => ({
  cardId: p.cardId,
  paymentId: p.paymentId,
  to: getAddress(p.to),
  amount: String(p.amount),
  deadline: String(p.deadline),
});
/** What whoever holds the card signs for a payment. */
export const heldCardPaymentTypedData = (at: CardsPlace, p: HeldCardPayment): TypedData =>
  words(at, 'CardPayment', PAYMENT, paymentWords(p));
/** The owner's yes to one payment above the limit. */
export const approveCardTypedData = (at: CardsPlace, p: HeldCardPayment): TypedData =>
  words(at, 'ApproveCardPayment', PAYMENT, paymentWords(p));

/** What the leave is for. The contract takes dollars only in `pay`, for a card that their owner signed, so the cards' own limits are what holds. */
export const SHARED_LEAVE = maxUint256;
/** The owner's leave in USDC itself, for what their shared cards pay. With a value of nothing it takes that back. */
export const leaveTypedData = (
  { name, version, chainId, verifyingContract }: TokenDomain,
  p: { owner: Address; guard: Address; value: bigint; nonce: bigint; deadline: bigint },
): TypedData => ({
  domain: { name, version, chainId, verifyingContract },
  primaryType: 'Permit',
  types: {
    EIP712Domain,
    Permit: [
      { name: 'owner', type: 'address' },
      { name: 'spender', type: 'address' },
      { name: 'value', type: 'uint256' },
      { name: 'nonce', type: 'uint256' },
      { name: 'deadline', type: 'uint256' },
    ],
  },
  message: {
    owner: getAddress(p.owner),
    spender: getAddress(p.guard),
    value: String(p.value),
    nonce: String(p.nonce),
    deadline: String(p.deadline),
  },
});

const call = { abi: MORE_CARDS_ABI } as const;
export const setCardCall = (terms: HeldCard, signature: Hex): Hex =>
  encodeFunctionData({ ...call, functionName: 'set', args: [terms, signature] });
export const shareCardCall = (terms: HeldCard, signature: Hex, leave: { value: bigint; until: bigint; signature: Hex }): Hex =>
  encodeFunctionData({ ...call, functionName: 'share', args: [terms, signature, leave.value, leave.until, leave.signature] });
export const endCardCall = (owner: Address, slot: Hex, signature: Hex): Hex =>
  encodeFunctionData({ ...call, functionName: 'end', args: [owner, slot, signature] });
/** With a shared card: the owner's dollars come through the holder's wallet, all in one transaction. */
export const sharedPayCall = (t: SpendTerms, { validBefore, signature, proof }: { validBefore: bigint; signature: Hex; proof: Hex }): Hex =>
  encodeFunctionData({ ...call, functionName: 'pay', args: [t, validBefore, signature, proof] });

export const LEAVE_ABI = parseAbi([
  'function allowance(address owner, address spender) view returns (uint256)',
  'function nonces(address owner) view returns (uint256)',
  'function permit(address owner, address spender, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s)',
]);
/** Hands the owner's word to the dollars themselves. Any USDC reads it in these three parts, also the test ones. */
export function leaveCall(
  { owner, guard, value, deadline }: { owner: Address; guard: Address; value: bigint; deadline: bigint },
  signature: Hex,
): Hex {
  const { r, s, yParity } = parseSignature(signature);
  return encodeFunctionData({ abi: LEAVE_ABI, functionName: 'permit', args: [owner, guard, value, deadline, 27 + yParity, r, s] });
}

const PROOF = [
  {
    type: 'tuple',
    components: [
      { name: 'cardId', type: 'bytes32' },
      { name: 'deadline', type: 'uint64' },
      { name: 'signature', type: 'bytes' },
      { name: 'approval', type: 'bytes' },
    ],
  },
] as const;
export const heldCardProof = (
  { cardId, deadline }: Pick<HeldCardPayment, 'cardId' | 'deadline'>,
  signature: Hex,
  approval: Hex = '0x',
): Hex => encodeAbiParameters(PROOF, [{ cardId, deadline, signature, approval }]);
/** Null: it is no such proof. */
export function readCardProof(proof: Hex): { cardId: Hex; deadline: bigint; signature: Hex; approval: Hex } | null {
  try {
    return decodeAbiParameters(PROOF, proof)[0];
  } catch {
    return null;
  }
}
