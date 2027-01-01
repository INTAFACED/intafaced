import { encodeAbiParameters, encodeDeployData, encodeFunctionData, getAddress, keccak256, toHex, type Address, type Hex } from 'viem';
import { PAY_ONCE_ABI, PAY_ONCE_BYTECODE } from './artifact.js';
import { deployment, placeOf } from './deployer.js';
import { receiveTypedData, type TokenDomain, type TypedData } from './link.js';

/**
 * One payment out of somebody's own wallet to a partner who makes it: the dollars wait in our contract until the partner says, signed, that it is made, or go
 * back to the same wallet. See `contracts/PayOnce.sol`.
 */
export interface SpendTerms {
  readonly payer: Address;
  /** Gets `amount - ours`. */
  readonly partner: Address;
  /** A contract that has to agree in the same transaction, or `NO_GUARD`. */
  readonly guard: Address;
  /** Amounts are in the token's smallest units, times in unix seconds. */
  readonly amount: bigint;
  readonly ours: bigint;
  readonly purpose: Hex;
  readonly until: bigint;
}
/** Where the contract is. */
export interface PayPlace {
  readonly chainId: number;
  readonly pay: Address;
}
export const NO_GUARD: Address = '0x0000000000000000000000000000000000000000';

/**
 * What somebody agreed to, as one number: which payment it is, and every word of its terms. The partner works it out from the same two, and refuses what doesn't
 * fit. With the payment's own id in it, the same coffee twice in one second is two payments.
 */
export const purposeOf = (payment: string, agreed: string): Hex => keccak256(toHex(`${payment}\n${agreed}`));

const hash = (text: string): Hex => keccak256(toHex(text));
const PAYMENT_TYPEHASH = hash(
  'Payment(uint256 chainId,address at,address payer,address partner,address guard,uint256 amount,uint256 ours,bytes32 purpose,uint256 until)',
);
const REFUND_TYPEHASH = hash('Refund(bytes32 payment,uint256 before,uint256 back)');
const [bytes32, uint256, address] = [{ type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }] as const;

/** The same id the contract works out, and the number that the payer signs. */
export const spendId = (at: PayPlace, t: SpendTerms): Hex =>
  keccak256(
    encodeAbiParameters(
      [bytes32, uint256, address, address, address, address, uint256, uint256, bytes32, uint256],
      [PAYMENT_TYPEHASH, BigInt(at.chainId), at.pay, t.payer, t.partner, t.guard, t.amount, t.ours, t.purpose, t.until],
    ),
  );
/** What the payer signs. The token accepts it only from the contract, and only for exactly this payment. */
export const spendTypedData = (
  token: TokenDomain,
  pay: Address,
  { terms: t, validBefore }: { terms: SpendTerms; validBefore: bigint },
): TypedData =>
  receiveTypedData(token, {
    from: t.payer,
    to: pay,
    value: t.amount,
    validBefore,
    nonce: spendId({ chainId: token.chainId, pay }, t),
  });

const words = (at: PayPlace, primaryType: 'Paid' | 'NotPaid', id: Hex): TypedData => ({
  domain: { name: 'Pay once', version: '1', chainId: at.chainId, verifyingContract: getAddress(at.pay) },
  types: {
    EIP712Domain: [
      { name: 'name', type: 'string' },
      { name: 'version', type: 'string' },
      { name: 'chainId', type: 'uint256' },
      { name: 'verifyingContract', type: 'address' },
    ],
    [primaryType]: [{ name: 'payment', type: 'bytes32' }],
  },
  primaryType,
  message: { payment: id },
});
/** What the partner signs once they have made the payment. From then on its dollars are theirs. */
export const paidTypedData = (at: PayPlace, id: Hex): TypedData => words(at, 'Paid', id);
/** What the partner signs when they will never make it. */
export const notPaidTypedData = (at: PayPlace, id: Hex): TypedData => words(at, 'NotPaid', id);

/** A refund of a payment that was made, after `before` has come back already. */
export interface SpendRefund {
  readonly id: Hex;
  readonly partner: Address;
  readonly amount: bigint;
  readonly ours: bigint;
  readonly before: bigint;
  readonly back: bigint;
}
/** What of it is our part: of all that has come back, the same share as of the payment. */
export const oursIn = ({ amount, ours, before, back }: Pick<SpendRefund, 'amount' | 'ours' | 'before' | 'back'>): bigint =>
  (ours * (before + back)) / amount - (ours * before) / amount;
export const refundId = ({ id, before, back }: Pick<SpendRefund, 'id' | 'before' | 'back'>): Hex =>
  keccak256(encodeAbiParameters([bytes32, bytes32, uint256, uint256], [REFUND_TYPEHASH, id, before, back]));
/** What the partner signs to give `back` to the payer: their own part of it. Ours lies in the contract. */
export const refundTypedData = (token: TokenDomain, pay: Address, r: SpendRefund, validBefore: bigint): TypedData =>
  receiveTypedData(token, { from: r.partner, to: pay, value: r.back - oursIn(r), validBefore, nonce: refundId(r) });

const call = { abi: PAY_ONCE_ABI } as const;
export const spendCall = (
  t: SpendTerms,
  { validBefore, signature, proof = '0x' }: { validBefore: bigint; signature: Hex; proof?: Hex },
): Hex => encodeFunctionData({ ...call, functionName: 'open', args: [t, validBefore, signature, proof] });
export const paidCall = (id: Hex, signature: Hex): Hex => encodeFunctionData({ ...call, functionName: 'take', args: [id, signature] });
/** Without a signature once its time is over. */
export const notPaidCall = (id: Hex, signature: Hex = '0x'): Hex =>
  encodeFunctionData({ ...call, functionName: 'giveBack', args: [id, signature] });
export const refundCall = (id: Hex, back: bigint, validBefore: bigint, signature: Hex): Hex =>
  encodeFunctionData({ ...call, functionName: 'refund', args: [id, back, validBefore, signature] });

/** The longest a payment may wait for its partner, and how long it can be refunded afterwards, in seconds. */
export const LONGEST_SPEND = 31n * 86_400n;
export const REFUND_TIME = 180n * 86_400n;
/** Where our part goes on a practice network. Nobody has a key for it. Real money needs an address of the founders' instead. */
export const PRACTICE_HOUSE: Address = getAddress(`0x${keccak256(toHex('intafaced/pay-once/practice-house')).slice(-40)}`);
const SALT = hash('intafaced/personal-pay/pay-once/v1');
const creation = (token: Address, house: Address): Hex =>
  encodeDeployData({ abi: PAY_ONCE_ABI, bytecode: PAY_ONCE_BYTECODE, args: [token, house, LONGEST_SPEND, REFUND_TIME] });
/** What to send to `DEPLOYER` to make the contract. */
export const payOnceDeployment = (token: Address, house: Address = PRACTICE_HOUSE): Hex => deployment(SALT, creation(token, house));
/** The one address where ours can be. */
export const payOnceAddress = (token: Address, house: Address = PRACTICE_HOUSE): Address => placeOf(SALT, creation(token, house));
