import { concatHex, encodeAbiParameters, encodeDeployData, getCreate2Address, keccak256, toHex, type Address, type Hex } from 'viem';
import { privateKeyToAddress } from 'viem/accounts';
import { PRACTICE_POOL_ABI, PRACTICE_POOL_BYTECODE, PRACTICE_PRICE_BYTECODE, SAVINGS_ABI, SAVINGS_BYTECODE } from './artifact.js';
import { FIRST_SAVINGS_BYTECODE, SECOND_SAVINGS_BYTECODE } from './first.js';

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

/** Where somebody says what a dollar trades at, on a practice network. A real one needs a real price there before savings go to it. */
export const PRICE_PLACE: Place = placeOf('intafaced/savings/practice-price/v1', PRACTICE_PRICE_BYTECODE);
/** The one address where our contract for these dollars can be. */
export const savingsPlace = (dollars: Address): Place =>
  placeOf('intafaced/savings/v3', encodeDeployData({ abi: SAVINGS_ABI, bytecode: SAVINGS_BYTECODE, args: [dollars, PRICE_PLACE.address] }));
/** The same of our first one. Nobody signs a new plan for it. What was signed for it goes on, and can be switched off. */
export const firstSavingsPlace = (dollars: Address): Place =>
  placeOf('intafaced/savings/v1', concatHex([FIRST_SAVINGS_BYTECODE, encodeAbiParameters([{ type: 'address' }], [dollars])]));
/** And of our second one. */
export const secondSavingsPlace = (dollars: Address): Place =>
  placeOf(
    'intafaced/savings/v2',
    concatHex([SECOND_SAVINGS_BYTECODE, encodeAbiParameters([{ type: 'address' }, { type: 'address' }], [dollars, PRICE_PLACE.address])]),
  );
/** Each of them, the one that new plans are signed for first. Whoever asks whether an address is ours asks here, so that none is forgotten. */
export const allSavingsPlaces = (dollars: Address): readonly [now: Place, ...before: Place[]] => [
  savingsPlace(dollars),
  secondSavingsPlace(dollars),
  firstSavingsPlace(dollars),
];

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
