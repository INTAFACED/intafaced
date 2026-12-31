import { concatHex, encodeDeployData, getCreate2Address, keccak256, toHex, type Address, type Hex } from 'viem';
import { privateKeyToAddress } from 'viem/accounts';
import { PRACTICE_POOL_ABI, PRACTICE_POOL_BYTECODE, SAVINGS_ABI, SAVINGS_BYTECODE } from './artifact.js';

/** The public deployer that is at this address on every chain. What it makes has an address that depends on the code alone. */
export const DEPLOYER = '0x4e59b44847b379578588920cA78FbF26c0B4956C' as const;

/** Where a contract is, and what to send to `DEPLOYER` to make it. Only the address proves how it was made: anybody can copy the code. */
export interface Place {
  readonly address: Address;
  readonly deployment: Hex;
}
const placeOf = (name: string, creation: Hex): Place => {
  const salt = keccak256(toHex(name));
  return {
    address: getCreate2Address({ from: DEPLOYER, salt, bytecodeHash: keccak256(creation) }),
    deployment: concatHex([salt, creation]),
  };
};

/** The one address where our contract for these dollars can be. */
export const savingsPlace = (dollars: Address): Place =>
  placeOf('intafaced/savings/v1', encodeDeployData({ abi: SAVINGS_ABI, bytecode: SAVINGS_BYTECODE, args: [dollars] }));

/** A practice pool, whose only borrower is this address. `called` tells one from another. */
export const practicePoolPlace = (dollars: Address, borrower: Address, called = 'house'): Place =>
  placeOf(
    `intafaced/savings/practice-pool/v1/${called}`,
    encodeDeployData({ abi: PRACTICE_POOL_ABI, bytecode: PRACTICE_POOL_BYTECODE, args: [dollars, borrower] }),
  );

/** In practice nobody keeps a key for this: it follows from a secret that the machine has already, and what it can do there is worth nothing. */
export const practiceKey = (what: 'runner' | 'borrower', secret: string): Hex =>
  keccak256(toHex(`intafaced/savings/practice/${what}/${secret}`));
/** Who moves what people signed, in practice. */
export const practiceRunner = (secret: string): Address => privateKeyToAddress(practiceKey('runner', secret));
