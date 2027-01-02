import {
  encodeDeployData,
  encodeFunctionData,
  getAddress,
  keccak256,
  maxUint256,
  parseSignature,
  toHex,
  type Address,
  type Hex,
} from 'viem';
import { PAY_TOGETHER_ABI, PAY_TOGETHER_BYTECODE } from './artifact.js';
import { deployment, placeOf } from './deployer.js';
import type { TokenDomain, TypedData } from './link.js';
import type { SpendTerms } from './pay-once.js';

/** One payment out of somebody's wallet and their savings: both parts go in one transaction, or neither does. See `contracts/PayTogether.sol`. */
export interface FromSavings {
  readonly pool: Address;
  /** Comes out of savings for it. The rest of the payment is in the wallet. In the token's smallest units. */
  readonly amount: bigint;
  /** The most shares it may cost. */
  readonly mostShares: bigint;
}
/** Where the contract is. */
export interface TogetherPlace {
  readonly chainId: number;
  readonly together: Address;
}
const DOMAIN_TYPES = [
  { name: 'name', type: 'string' },
  { name: 'version', type: 'string' },
  { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' },
];
/** What the person signs beside the payment. With the payment's number in it, it is good for no other. */
export const fromSavingsTypedData = (
  at: TogetherPlace,
  { payment, person, from }: { payment: Hex; person: Address; from: FromSavings },
): TypedData => ({
  domain: { name: 'Pay together', version: '1', chainId: at.chainId, verifyingContract: getAddress(at.together) },
  types: {
    EIP712Domain: DOMAIN_TYPES,
    FromSavings: [
      { name: 'payment', type: 'bytes32' },
      { name: 'person', type: 'address' },
      { name: 'pool', type: 'address' },
      { name: 'amount', type: 'uint256' },
      { name: 'mostShares', type: 'uint256' },
    ],
  },
  primaryType: 'FromSavings',
  message: {
    payment,
    person: getAddress(person),
    pool: getAddress(from.pool),
    amount: from.amount.toString(),
    mostShares: from.mostShares.toString(),
  },
});
/**
 * Lets the contract take shares of their savings, by ERC-2612, once for all such payments. It has no limit because each payment is one: without what the
 * person signs for it the contract takes nothing.
 */
export const sharesTypedData = (
  pool: TokenDomain,
  { person, together, nonce, deadline }: { person: Address; together: Address; nonce: bigint; deadline: bigint },
): TypedData => ({
  domain: { name: pool.name, version: pool.version, chainId: pool.chainId, verifyingContract: getAddress(pool.verifyingContract) },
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
    owner: getAddress(person),
    spender: getAddress(together),
    value: maxUint256.toString(),
    nonce: nonce.toString(),
    deadline: deadline.toString(),
  },
});
const NO_PERMIT = { deadline: 0n, v: 0, r: toHex(0, { size: 32 }), s: toHex(0, { size: 32 }) };
/** Puts both in. `shares`: what they signed so that the contract may take shares, unless it may already. */
export const togetherCall = (
  t: SpendTerms,
  one: {
    validBefore: bigint;
    signature: Hex;
    from: FromSavings;
    fromSignature: Hex;
    shares: { deadline: bigint; signature: Hex } | null;
  },
): Hex => {
  const permit = (given: { deadline: bigint; signature: Hex }) => {
    const { r, s, yParity } = parseSignature(given.signature);
    return { deadline: given.deadline, v: 27 + yParity, r, s };
  };
  return encodeFunctionData({
    abi: PAY_TOGETHER_ABI,
    functionName: 'open',
    args: [t, one.validBefore, one.signature, one.from, one.fromSignature, one.shares === null ? NO_PERMIT : permit(one.shares)],
  });
};

const SALT = keccak256(toHex('intafaced/personal-pay/pay-together/v1'));
const creation = (pay: Address): Hex => encodeDeployData({ abi: PAY_TOGETHER_ABI, bytecode: PAY_TOGETHER_BYTECODE, args: [pay] });
/** What to send to `DEPLOYER` to make the contract. */
export const payTogetherDeployment = (pay: Address): Hex => deployment(SALT, creation(pay));
/** The one address where ours can be. */
export const payTogetherAddress = (pay: Address): Address => placeOf(SALT, creation(pay));
