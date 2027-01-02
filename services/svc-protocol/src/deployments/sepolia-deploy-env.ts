import { getContractAddress, isAddress, type Address, type Hex } from 'viem';
import { KNOWN_DEV_PRIVATE_KEYS } from '@intafaced/config';

export const SEPOLIA_CHAIN_ID = 84532;

const DEV_KEYS = new Set<string>(KNOWN_DEV_PRIVATE_KEYS.map((k) => k.toLowerCase()));

export function assertNotDevKey(key: Hex): void {
  if (DEV_KEYS.has(key.toLowerCase())) {
    throw new Error('deploy refused: PROTOCOL_DEPLOYER_KEY is a public Anvil/Hardhat key; deploy with a fresh key');
  }
}

const TEST_NETWORK_ONLY_DEPLOYERS = new Set<string>(['0xedc808aacf685c713c50dfdfa0888420c59b9d2d']);
const TEST_NETWORK_CHAIN_IDS = new Set<number>([SEPOLIA_CHAIN_ID, 31337]);

/** Until an outside audit, our own contracts go to test networks only, whoever deploys them. */
export function assertTestNetwork(chainId: number): void {
  if (!TEST_NETWORK_CHAIN_IDS.has(chainId)) {
    throw new Error(`deploy refused: these contracts go to test networks only, and chain ${chainId} is not one`);
  }
}

export function assertDeployerForChain(deployer: Address, chainId: number): void {
  if (TEST_NETWORK_ONLY_DEPLOYERS.has(deployer.toLowerCase()) && !TEST_NETWORK_CHAIN_IDS.has(chainId)) {
    throw new Error(`deploy refused: ${deployer} deploys to test networks only, and chain ${chainId} is not one; use a fresh deployer`);
  }
}

export const CIRCLE_USDC_BASE_SEPOLIA = '0x036CbD53842c5426634e7929541eC2318f3dCF7e' as Address;
export const ENTRYPOINT_V07 = '0x0000000071727De22E5E9d8BAf0edAc6f37da032' as Address;
const BANNED_LIVE_CHAIN_IDS = [5042, 31337, 8453] as const;

export type SepoliaDeployEnv = {
  chainId: typeof SEPOLIA_CHAIN_ID;
  rpcUrl: string;
  deployerKey: Hex;
  entryPoint: Address;
  usdc: Address;
};

function requireNonEmpty(env: NodeJS.ProcessEnv, key: string): string {
  const v = env[key];
  if (v === undefined || v.trim() === '') {
    throw new Error(`${key} is unset`);
  }
  return v.trim();
}

export function parseSepoliaDeployEnv(env: NodeJS.ProcessEnv = process.env): SepoliaDeployEnv {
  const chainRaw = requireNonEmpty(env, 'PROTOCOL_CHAIN_ID');
  const chainId = Number(chainRaw);
  if (!Number.isInteger(chainId) || chainId <= 0) {
    throw new Error(`PROTOCOL_CHAIN_ID must be a positive integer, got ${chainRaw}`);
  }
  if (chainId !== SEPOLIA_CHAIN_ID) {
    throw new Error(
      `PROTOCOL_CHAIN_ID must be ${SEPOLIA_CHAIN_ID} (Base Sepolia). Refusing ${chainId}` +
        (BANNED_LIVE_CHAIN_IDS.includes(chainId as (typeof BANNED_LIVE_CHAIN_IDS)[number])
          ? ' (Arc/anvil/Base-mainnet are not this deploy).'
          : '.'),
    );
  }

  const rpcUrl = requireNonEmpty(env, 'PROTOCOL_RPC_URL');
  let protocol: string;
  try {
    protocol = new URL(rpcUrl).protocol;
  } catch (cause) {
    throw new Error('PROTOCOL_RPC_URL must be a URL', { cause });
  }
  if (protocol !== 'https:' && protocol !== 'http:') {
    throw new Error('PROTOCOL_RPC_URL must be an http(s) URL');
  }

  const keyRaw = requireNonEmpty(env, 'PROTOCOL_DEPLOYER_KEY');
  const deployerKey = (keyRaw.startsWith('0x') ? keyRaw : `0x${keyRaw}`) as Hex;
  if (!/^0x[0-9a-fA-F]{64}$/.test(deployerKey)) {
    throw new Error('PROTOCOL_DEPLOYER_KEY must be a 32-byte hex key');
  }
  assertNotDevKey(deployerKey);

  const entryPoint = requireNonEmpty(env, 'PROTOCOL_ENTRYPOINT_ADDRESS') as Address;
  if (!isAddress(entryPoint, { strict: true })) {
    throw new Error('PROTOCOL_ENTRYPOINT_ADDRESS must be a 20-byte hex address');
  }
  if (entryPoint.toLowerCase() !== ENTRYPOINT_V07.toLowerCase()) {
    throw new Error(`PROTOCOL_ENTRYPOINT_ADDRESS must be canonical v0.7 ${ENTRYPOINT_V07}`);
  }

  const usdc = requireNonEmpty(env, 'PROTOCOL_USDC_ADDRESS') as Address;
  if (!isAddress(usdc, { strict: true })) {
    throw new Error('PROTOCOL_USDC_ADDRESS must be a 20-byte hex address');
  }
  if (usdc.toLowerCase() !== CIRCLE_USDC_BASE_SEPOLIA.toLowerCase()) {
    throw new Error(`PROTOCOL_USDC_ADDRESS must be Circle native USDC ${CIRCLE_USDC_BASE_SEPOLIA} (refuse USDbC / IFC)`);
  }

  return { chainId: SEPOLIA_CHAIN_ID, rpcUrl, deployerKey, entryPoint, usdc };
}

export function createAddressAfterOneTx(from: Address, currentNonce: bigint | number): Address {
  return getContractAddress({ from, nonce: BigInt(currentNonce) + 1n });
}

export function namedAddress(contracts: readonly { name: string; address: string }[], name: string): Address | undefined {
  const row = contracts.find((c) => c.name === name);
  return row ? (row.address as Address) : undefined;
}
