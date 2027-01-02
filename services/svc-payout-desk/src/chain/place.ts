import { concatHex, getCreate2Address, hexToBigInt, keccak256, toHex, type Address, type Hex } from 'viem';
import { hexOf } from '@intafaced/feature-kit';
import { PAYOUT_DESK } from './artifact.js';
import { TOKEN } from './network.js';

/** How often the compiled code names its dollar. It was compiled for Circle's, and another count would be another contract. */
const NAMES_IT = 4;
function forDollar(code: Hex, dollar: Address): Hex {
  const parts = code.split(TOKEN.slice(2));
  if (parts.length !== NAMES_IT + 1) throw new Error(`payout_desk.code_unknown: the contract names its dollar ${parts.length - 1} times`);
  if (hexToBigInt(dollar) === 0n || dollar !== dollar.toLowerCase())
    throw new Error('payout_desk.token_invalid: no address in small letters');
  return hexOf(parts.join(dollar.slice(2)));
}
/** The contract as it is for these dollars: the same code, with their address where Circle's stands. */
export const deskCodeFor = (dollar: Address): { readonly creation: Hex; readonly runtime: Hex } => ({
  creation: forDollar(PAYOUT_DESK.creationCode, dollar),
  runtime: forDollar(PAYOUT_DESK.runtimeCode, dollar),
});

/** The public deployer that is at this address on every chain. What it makes has an address that depends on the code alone. */
export const DEPLOYER = '0x4e59b44847b379578588920cA78FbF26c0B4956C' as const;
const SALT = keccak256(toHex('intafaced/payout-desk/v1'));
/** The one address where our contract for these dollars can be, and what to send to `DEPLOYER` to make it. */
export function deskPlace(dollar: Address): { readonly address: Address; readonly deployment: Hex } {
  const { creation } = deskCodeFor(dollar);
  return {
    address: hexOf(getCreate2Address({ from: DEPLOYER, salt: SALT, bytecodeHash: keccak256(creation) }).toLowerCase()),
    deployment: concatHex([SALT, creation]),
  };
}
