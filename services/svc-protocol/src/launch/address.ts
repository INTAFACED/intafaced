import { concatHex, encodeAbiParameters, getContractAddress, isAddress, keccak256, getAddress as toChecksum } from 'viem';
import type { Address, Hex } from 'viem';
import { loadArtifact } from '../chain/artifacts.js';
import type { TokenParams } from './params.js';

const TEMPLATE = loadArtifact('SovereignToken');

export const DEFAULT_TOKEN_SALT: Hex = `0x${'00'.repeat(32)}`;

class TokenAddressError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = 'TokenAddressError';
  }
}

function requireAddress(value: string, field: string): Address {
  if (!isAddress(value, { strict: false })) {
    throw new TokenAddressError(`${field} is not an address: ${value}`, 'launch.invalid_address');
  }
  return toChecksum(value);
}

function tokenSalt(creator: Address, userSalt: Hex = DEFAULT_TOKEN_SALT): Hex {
  return keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'bytes32' }], [requireAddress(creator, 'creator'), userSalt]));
}

export function tokenInitCode(params: TokenParams): Hex {
  const args = encodeAbiParameters(
    [{ type: 'string' }, { type: 'string' }, { type: 'uint8' }, { type: 'uint256' }, { type: 'address' }],
    [params.name, params.symbol, params.decimals, params.totalSupply, requireAddress(params.recipient, 'recipient')],
  );
  return concatHex([TEMPLATE.bytecode, args]);
}

export function templateArtifact(): typeof TEMPLATE {
  return TEMPLATE;
}

export interface TokenAddressInput {
  factory: Address;
  creator: Address;
  userSalt?: Hex;
  params: TokenParams;
}

export function computeTokenAddress(input: TokenAddressInput): Address {
  const factory = requireAddress(input.factory, 'factory');
  const creator = requireAddress(input.creator, 'creator');
  const userSalt = input.userSalt ?? DEFAULT_TOKEN_SALT;

  if (!/^0x[0-9a-fA-F]{64}$/.test(userSalt)) {
    throw new TokenAddressError(`userSalt must be 32 bytes: ${userSalt}`, 'launch.invalid_salt');
  }

  return getContractAddress({
    opcode: 'CREATE2',
    from: factory,
    salt: tokenSalt(creator, userSalt),
    bytecode: tokenInitCode(input.params),
  });
}
