import { encodeAbiParameters, getContractAddress, isAddress, keccak256, getAddress as toChecksum } from 'viem';
import type { Address, Hex } from 'viem';

export const MINIMAL_PROXY_PREFIX = '0x3d602d80600a3d3981f3363d3d373d3d3d363d73' as const;
export const MINIMAL_PROXY_SUFFIX = '5af43d82803e903d91602b57fd5bf3' as const;
export const MINIMAL_PROXY_LENGTH_BYTES = 55;

export const DEFAULT_USER_SALT: Hex = `0x${'00'.repeat(32)}`;

export class AddressDerivationError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = 'AddressDerivationError';
  }
}

function requireAddress(value: string, field: string): Address {
  if (!isAddress(value, { strict: false })) {
    throw new AddressDerivationError(`${field} is not an address: ${value}`, 'protocol.invalid_address');
  }
  return toChecksum(value);
}

export function minimalProxyInitCode(implementation: Address): Hex {
  const impl = requireAddress(implementation, 'implementation').slice(2).toLowerCase();
  return `${MINIMAL_PROXY_PREFIX}${impl}${MINIMAL_PROXY_SUFFIX}` as Hex;
}

/**
 * `keccak256(abi.encode(owner, userSalt))`.
 *
 * The owner is bound into the salt on purpose: it is what stops a relayer, or
 * anyone else, from deploying an account they control at an address a user has
 * already been shown and funded.
 */
export function accountSalt(owner: Address, userSalt: Hex = DEFAULT_USER_SALT): Hex {
  return keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'bytes32' }], [requireAddress(owner, 'owner'), userSalt]));
}

export interface AccountAddressInput {
  factory: Address;
  implementation: Address;
  owner: Address;
  userSalt?: Hex;
}

export function computeAccountAddress(input: AccountAddressInput): Address {
  const factory = requireAddress(input.factory, 'factory');
  const implementation = requireAddress(input.implementation, 'implementation');
  const owner = requireAddress(input.owner, 'owner');
  const userSalt = input.userSalt ?? DEFAULT_USER_SALT;

  if (!/^0x[0-9a-fA-F]{64}$/.test(userSalt)) {
    throw new AddressDerivationError(`userSalt must be 32 bytes: ${userSalt}`, 'protocol.invalid_salt');
  }

  return getContractAddress({
    opcode: 'CREATE2',
    from: factory,
    salt: accountSalt(owner, userSalt),
    bytecode: minimalProxyInitCode(implementation),
  });
}
