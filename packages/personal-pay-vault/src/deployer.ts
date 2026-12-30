import { concatHex, getCreate2Address, keccak256, type Address, type Hex } from 'viem';

/** The public deployer that is at this address on every chain. What it makes has an address that depends on the code alone. */
export const DEPLOYER = '0x4e59b44847b379578588920cA78FbF26c0B4956C' as const;

export const deployment = (salt: Hex, creation: Hex): Hex => concatHex([salt, creation]);
export const placeOf = (salt: Hex, creation: Hex): Address =>
  getCreate2Address({ from: DEPLOYER, salt, bytecodeHash: keccak256(creation) });
