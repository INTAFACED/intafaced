import { readFileSync } from 'node:fs';
import { createPublicClient, createWalletClient, defineChain, http, pad, stringToHex, toHex } from 'viem';
import { mnemonicToAccount } from 'viem/accounts';
import type { Abi, Address, Chain, Hex, HDAccount, PublicClient, WalletClient } from 'viem';
import { describeError, recordInfraProbe } from '@intafaced/db';

export const DEV_CHAIN_ID = 31337;

const PUBLIC_ANVIL_DEV_MNEMONIC = 'test test test test test test test test test test test junk';

/**
 * One of anvil's ten pre-funded accounts.
 *
 * Test files take DIFFERENT indices on purpose. Vitest runs files in parallel
 * workers, each deploys its own venue, and a shared deployer means two workers
 * racing the same nonce — which surfaces as `nonce too low` in whichever one
 * loses, intermittently, on a chain that is behaving perfectly. svc-protocol
 * reserves index 0 for its deploy script and uses low indices in its suites, so
 * this service starts at 5 to stay clear of it.
 */
function devAccount(index = 5): HDAccount {
  return mnemonicToAccount(PUBLIC_ANVIL_DEV_MNEMONIC, { addressIndex: index });
}

const devChain = (rpcUrl: string, chainId: number = DEV_CHAIN_ID): Chain =>
  defineChain({
    id: chainId,
    name: `intafaced-dev-${chainId}`,
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: { default: { http: [rpcUrl] } },
  });

export function devRpcUrl(): string {
  return process.env.INDEXER_RPC_URL || process.env.PROTOCOL_RPC_URL || 'http://127.0.0.1:8545';
}

export function reorgRpcUrl(): string {
  return process.env.INDEXER_REORG_RPC_URL || 'http://127.0.0.1:8546';
}

export async function devChainReachable(rpcUrl = devRpcUrl()): Promise<boolean> {
  try {
    const client = createPublicClient({ chain: devChain(rpcUrl), transport: http(rpcUrl, { timeout: 2_000, retryCount: 0 }) });
    await client.getChainId();
    recordInfraProbe({ dependency: 'evm-chain', outcome: 'ran', target: rpcUrl });
    return true;
  } catch (err) {
    const reason = describeError(err);
    recordInfraProbe({
      dependency: 'evm-chain',
      outcome: devChainRequired() ? 'required-failed' : 'skipped',
      target: rpcUrl,
      reason,
    });
    return false;
  }
}

export function devChainRequired(): boolean {
  return process.env.REQUIRE_EVM_CHAIN === '1';
}

async function assertDisposableChain(client: PublicClient, expectedChainId = DEV_CHAIN_ID): Promise<string> {
  const version = (await client.request({ method: 'web3_clientVersion' } as never)) as string;
  if (!/anvil|hardhat/i.test(version)) {
    throw new Error(
      `REFUSING to use the public dev key against "${version}". DevVenue lets anyone publish any trade they like, ` +
        `and this script only ever signs on a throwaway anvil/hardhat node. Point INDEXER_RPC_URL at the compose ` +
        `\`evm\` service (docker compose up -d evm).`,
    );
  }
  const observed = await client.getChainId();
  if (observed !== expectedChainId) {
    throw new Error(
      `REFUSING: the node at this endpoint reports chain ${observed}, not the dev chain ${expectedChainId}. ` +
        `A dev key must never sign on a chain whose state somebody depends on.`,
    );
  }
  return version;
}

export interface DevChainClients {
  readonly publicClient: PublicClient;
  readonly walletClient: WalletClient;
  readonly deployer: Address;
  readonly rpcUrl: string;
}

export function devChainClients(rpcUrl = devRpcUrl(), chainId = DEV_CHAIN_ID, accountIndex = 5): DevChainClients {
  const chain = devChain(rpcUrl, chainId);
  const account = devAccount(accountIndex);
  return {
    publicClient: createPublicClient({ chain, transport: http(rpcUrl) }) as PublicClient,
    walletClient: createWalletClient({ account, chain, transport: http(rpcUrl) }),
    deployer: account.address,
    rpcUrl,
  };
}

export interface DevVenueArtifact {
  readonly contractName: string;
  readonly solcVersion: string;
  readonly sourceHash: Hex;
  readonly abi: Abi;
  readonly bytecode: Hex;
  readonly deployedBytecode: Hex;
}

class MissingArtifactError extends Error {
  constructor(name: string, cause: unknown) {
    super(
      `No compiled artefact for ${name}. Run \`pnpm --filter @intafaced/svc-indexer contracts:build\`. ` +
        `Artefacts are committed under contracts/out/ so tests and deploys do not each run a compiler.`,
      { cause },
    );
    this.name = 'MissingArtifactError';
  }
}

export function loadDevVenueArtifact(): DevVenueArtifact {
  const url = new URL('../contracts/out/DevVenue.json', import.meta.url);
  try {
    return JSON.parse(readFileSync(url, 'utf8')) as DevVenueArtifact;
  } catch (err) {
    throw new MissingArtifactError('DevVenue', err);
  }
}

export interface DeployedVenue {
  readonly address: Address;
  readonly deploymentBlock: number;
  readonly abi: Abi;
}

export async function deployDevVenue(clients: DevChainClients, chainId = DEV_CHAIN_ID): Promise<DeployedVenue> {
  await assertDisposableChain(clients.publicClient, chainId);

  const { publicClient, walletClient } = clients;
  const account = walletClient.account;
  if (!account) throw new Error('deployDevVenue needs a wallet client with an account');

  const artifact = loadDevVenueArtifact();
  const hash = await walletClient.deployContract({
    abi: artifact.abi,
    bytecode: artifact.bytecode,
    account,
    chain: walletClient.chain,
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success' || !receipt.contractAddress) {
    throw new Error(`DevVenue deployment failed: ${hash}`);
  }

  const onChain = await publicClient.getCode({ address: receipt.contractAddress });
  if (onChain?.toLowerCase() !== artifact.deployedBytecode.toLowerCase()) {
    throw new Error(
      `The code at ${receipt.contractAddress} is not the DevVenue this repo compiled. ` +
        `Expected ${artifact.deployedBytecode.length} chars of runtime, got ${onChain?.length ?? 0}.`,
    );
  }

  return {
    address: receipt.contractAddress,
    deploymentBlock: Number(receipt.blockNumber),
    abi: artifact.abi,
  };
}

/**
 * External: `"ETH-USD"` → the `bytes32` the contract expects.
 *
 * Left-aligned and zero-padded, which is how a Solidity `bytes32("…")` literal
 * lays out and what `decode.ts` unpacks.
 */
export function marketWord(symbol: string): Hex {
  if (symbol.length === 0 || symbol.length > 32) throw new Error(`market symbol must be 1..32 chars, got "${symbol}"`);
  return pad(stringToHex(symbol), { dir: 'right', size: 32 });
}

export function scaled(decimalString: string): bigint {
  const match = /^(-)?(\d+)(?:\.(\d+))?$/.exec(decimalString.trim());
  if (!match) throw new Error(`not a decimal string: "${decimalString}"`);
  const [, sign, whole, frac = ''] = match;
  if (frac.length > 18) throw new Error(`"${decimalString}" has more than 18 decimal places`);
  const value = BigInt(whole ?? '0') * 10n ** 18n + BigInt(frac.padEnd(18, '0') || '0');
  return sign === '-' ? -value : value;
}

export async function snapshot(client: PublicClient): Promise<Hex> {
  return (await client.request({ method: 'evm_snapshot', params: [] } as never)) as Hex;
}

export async function revertTo(client: PublicClient, id: Hex): Promise<boolean> {
  return (await client.request({ method: 'evm_revert', params: [id] } as never)) as boolean;
}

export async function mine(client: PublicClient, count = 1): Promise<void> {
  for (let i = 0; i < count; i += 1) {
    await client.request({ method: 'evm_mine', params: [] } as never);
  }
}

export async function bumpNextTimestamp(client: PublicClient, seconds: number): Promise<void> {
  await client.request({ method: 'evm_increaseTime', params: [toHex(seconds)] } as never);
}
