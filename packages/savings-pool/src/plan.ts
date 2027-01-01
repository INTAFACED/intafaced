import { encodeFunctionData, getAddress, maxUint256, parseSignature, type Address, type Hex } from 'viem';
import { SAVINGS_ABI } from './artifact.js';

/** What a wallet signs (EIP-712), in the shape `eth_signTypedData_v4` takes. */
export interface TypedData {
  domain: { name: string; version: string; chainId: number; verifyingContract: Address };
  types: Record<string, Array<{ name: string; type: string }>>;
  primaryType: string;
  message: Record<string, string>;
}
/** Where our contract is. */
export interface SavingsAt {
  readonly chainId: number;
  readonly savings: Address;
}
/** What a person signs once. Amounts are in the dollars' smallest units, times in unix seconds. */
export interface Plan {
  readonly person: Address;
  /** Who may move it. Nobody else can, and this one only between the person's wallet and their savings. */
  readonly runner: Address;
  readonly pool: Address;
  /** Putting money in never leaves less than this in the wallet. */
  readonly keep: bigint;
  /** Nothing goes in that would make the savings worth more than this. */
  readonly most: bigint;
  /** A higher one takes the place of all that are lower. */
  readonly number: bigint;
  readonly endsAt: bigint;
}
export interface TokenDomain {
  readonly name: string;
  readonly version: string;
  readonly chainId: number;
  readonly verifyingContract: Address;
}

const DOMAIN_TYPES = [
  { name: 'name', type: 'string' },
  { name: 'version', type: 'string' },
  { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' },
];
export const SAVINGS_DOMAIN = { name: 'INTAFACED Savings', version: '1' } as const;
const domainAt = (at: SavingsAt) => ({ ...SAVINGS_DOMAIN, chainId: at.chainId, verifyingContract: getAddress(at.savings) });

export const planTypedData = (at: SavingsAt, plan: Plan): TypedData => ({
  domain: domainAt(at),
  types: {
    EIP712Domain: DOMAIN_TYPES,
    SavingsPlan: [
      { name: 'person', type: 'address' },
      { name: 'runner', type: 'address' },
      { name: 'pool', type: 'address' },
      { name: 'keep', type: 'uint256' },
      { name: 'most', type: 'uint256' },
      { name: 'number', type: 'uint256' },
      { name: 'endsAt', type: 'uint256' },
    ],
  },
  primaryType: 'SavingsPlan',
  message: {
    person: getAddress(plan.person),
    runner: getAddress(plan.runner),
    pool: getAddress(plan.pool),
    keep: plan.keep.toString(),
    most: plan.most.toString(),
    number: plan.number.toString(),
    endsAt: plan.endsAt.toString(),
  },
});

/** From here on no plan up to this number puts money in. What is inside stays theirs. */
export const stopTypedData = (at: SavingsAt, person: Address, number: bigint): TypedData => ({
  domain: domainAt(at),
  types: {
    EIP712Domain: DOMAIN_TYPES,
    StopSavings: [
      { name: 'person', type: 'address' },
      { name: 'number', type: 'uint256' },
    ],
  },
  primaryType: 'StopSavings',
  message: { person: getAddress(person), number: number.toString() },
});

/**
 * What lets our contract move a token of theirs, by ERC-2612. The amount is without a limit because their plan is the limit: without one that they
 * signed, our contract moves nothing at all.
 */
export const permitTypedData = (
  token: TokenDomain,
  { owner, savings, nonce, deadline }: { owner: Address; savings: Address; nonce: bigint; deadline: bigint },
): TypedData => ({
  domain: { ...token, verifyingContract: getAddress(token.verifyingContract) },
  types: {
    EIP712Domain: DOMAIN_TYPES,
    Permit: [
      { name: 'owner', type: 'address' },
      { name: 'spender', type: 'address' },
      { name: 'value', type: 'uint256' },
      { name: 'nonce', type: 'uint256' },
      { name: 'deadline', type: 'uint256' },
    ],
  },
  primaryType: 'Permit',
  message: {
    owner: getAddress(owner),
    spender: getAddress(savings),
    value: maxUint256.toString(),
    nonce: nonce.toString(),
    deadline: deadline.toString(),
  },
});

function parts(signature: Hex): { v: number; r: Hex; s: Hex } {
  const { r, s, yParity } = parseSignature(signature);
  return { v: 27 + yParity, r, s };
}
export const allowCall = (a: { person: Address; pool: Address; deadline: bigint; forDollars: Hex; forShares: Hex }): Hex =>
  encodeFunctionData({
    abi: SAVINGS_ABI,
    functionName: 'allow',
    args: [a.person, a.pool, a.deadline, parts(a.forDollars), parts(a.forShares)],
  });

/** One move. It happens once under `run`, and before the second `before` or never. */
export interface Move {
  readonly plan: Plan;
  readonly signature: Hex;
  readonly run: Hex;
  readonly amount: bigint;
  readonly before: bigint;
}
const wordsOf = (m: Move) => [m.plan, m.signature, m.run, m.amount, m.before] as const;
/** From their wallet into their savings. */
export const putInCall = (move: Move): Hex => encodeFunctionData({ abi: SAVINGS_ABI, functionName: 'putIn', args: wordsOf(move) });
/** Exactly this much, back into their wallet. */
export const bringBackCall = (move: Move): Hex => encodeFunctionData({ abi: SAVINGS_ABI, functionName: 'bringBack', args: wordsOf(move) });
/** All that the pool pays out right now, and at least `amount`. */
export const bringAllCall = (move: Move): Hex => encodeFunctionData({ abi: SAVINGS_ABI, functionName: 'bringAll', args: wordsOf(move) });
/** What a person signs at the dollars for anybody they pay, by ERC-3009. Times in unix seconds. */
export interface SignedPayment {
  readonly to: Address;
  readonly value: bigint;
  readonly validAfter: bigint;
  readonly validBefore: bigint;
  readonly nonce: Hex;
}
/** Brings `amount` out of savings and pays with it at once: both, or neither. The signature is the payment's own. */
export const payWithCall = (a: { person: Address; pool: Address; amount: bigint; payment: SignedPayment; signature: Hex }): Hex =>
  encodeFunctionData({ abi: SAVINGS_ABI, functionName: 'payWith', args: [a.person, a.pool, a.amount, a.payment, a.signature] });
export const stopCall = (person: Address, number: bigint, signature: Hex): Hex =>
  encodeFunctionData({ abi: SAVINGS_ABI, functionName: 'stopSigned', args: [person, number, signature] });
/** What a practice pool calls itself in a permit. The network it is on and its address belong to it as well. */
export const PRACTICE_POOL_DOMAIN = { name: 'Practice savings', version: '1' } as const;
