import { createHash, pbkdf2Sync } from 'node:crypto';
import { createPublicClient, createWalletClient, defineChain, getContract, http, toHex } from 'viem';
import type { Transport } from 'viem';
import { HDKey, hdKeyToAccount } from 'viem/accounts';
import type { Address, Chain, Hex, HDAccount, PublicClient, WalletClient } from 'viem';
import { loadArtifact } from '../src/chain/artifacts.js';

export const DEV_CHAIN_ID = 31337;

export const PUBLIC_ANVIL_DEV_MNEMONIC = 'test test test test test test test test test test test junk';

export const PUBLIC_ANVIL_DEV_ACCOUNT_0_ADDRESS: Address = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';

let devRoot: HDKey | undefined;
const devAccountByPath = new Map<string, HDAccount>();

const BIP39_ROUNDS = 2048;
const BIP39_SEED_BYTES = 64;

function devMnemonicSeed(mnemonic: string, passphrase = ''): Uint8Array {
  const password = Buffer.from(mnemonic.normalize('NFKD'), 'utf8');
  const salt = Buffer.from(`mnemonic${passphrase}`.normalize('NFKD'), 'utf8');
  return Uint8Array.from(pbkdf2Sync(password, salt, BIP39_ROUNDS, BIP39_SEED_BYTES, 'sha512'));
}

function devHdPath(accountIndex: number, addressIndex: number): string {
  return `m/44'/60'/${accountIndex}'/0/${addressIndex}`;
}

function devRootKey(): HDKey {
  if (!devRoot) {
    devRoot = HDKey.fromMasterSeed(devMnemonicSeed(PUBLIC_ANVIL_DEV_MNEMONIC));
  }
  return devRoot;
}

function accountAt(accountIndex: number, addressIndex: number): HDAccount {
  const path = devHdPath(accountIndex, addressIndex);
  const cached = devAccountByPath.get(path);
  if (cached) return cached;
  const child = devRootKey().derive(path);
  const account = hdKeyToAccount(child, { path: 'm' as `m/44'/60'/${string}` });
  devAccountByPath.set(path, account);
  return account;
}

export function devAccount(index = 0): HDAccount {
  return accountAt(0, index);
}

/**
 * External: Receipt polling for the dev chain. anvil mines each transaction the moment it arrives, but viem polls for a
 * receipt every 4 s by default (about a second per write in practice), which put long on-chain tests at their
 * 30 s timeout.
 */
export const DEV_RECEIPT_POLL_MS = 50;

/**
 * External: Wrap a transport so `eth_estimateGas` returns twice the estimate.
 *
 * The node estimates against a block stamped with the wall clock, but instant mining then stamps the real block a
 * second later whenever the clock ticks in between. Contracts that do more work once the timestamp has moved (the
 * lending market's `accrue()` runs only when the timestamp changed) then need more gas than the estimate, and
 * viem sends exactly the estimate, so the transaction runs out of gas and is mined as reverted. Headroom is
 * refunded, so it costs nothing on a disposable chain.
 */
export function withGasHeadroom(base: Transport): Transport {
  return (params) => {
    const transport = base(params);
    const request = (async (args: { method: string; params?: unknown }) => {
      const result = await transport.request(args as never);
      return args.method === 'eth_estimateGas' ? toHex(BigInt(result as string) * 2n) : result;
    }) as typeof transport.request;
    return { ...transport, request };
  };
}

export const devChain = (rpcUrl: string, chainId: number = DEV_CHAIN_ID): Chain =>
  defineChain({
    id: chainId,
    name: `intafaced-dev-${chainId}`,
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: { default: { http: [rpcUrl] } },
  });

export function devRpcUrl(): string {
  return process.env.PROTOCOL_RPC_URL ?? 'http://127.0.0.1:8545';
}

export async function assertDisposableChain(client: PublicClient, expectedChainId = DEV_CHAIN_ID): Promise<string> {
  const version = (await client.request({ method: 'web3_clientVersion' } as never)) as string;
  if (!/anvil|hardhat/i.test(version)) {
    throw new Error(
      `REFUSING to use the public dev key against "${version}". This script only ever signs on a throwaway ` +
        `anvil/hardhat node. Point PROTOCOL_RPC_URL at the compose \`evm\` service (docker compose up -d evm).`,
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

export function devChainClients(rpcUrl = devRpcUrl(), chainId = DEV_CHAIN_ID, accountIndex = 0): DevChainClients {
  const chain = devChain(rpcUrl, chainId);
  const account = devAccount(accountIndex);
  return {
    publicClient: createPublicClient({ chain, transport: http(rpcUrl), pollingInterval: DEV_RECEIPT_POLL_MS }) as PublicClient,
    walletClient: createWalletClient({ account, chain, transport: withGasHeadroom(http(rpcUrl)) }),
    deployer: account.address,
    rpcUrl,
  };
}

const SUITE_BRANCH_ACCOUNT_INDEX = 1;

export const SUITE_FUNDING_WEI = 10_000n * 10n ** 18n;

export function suiteId(suiteFileUrl: string): string {
  const withoutScheme = suiteFileUrl.replace(/^file:\/\//, '');
  const decoded = decodeURIComponent(withoutScheme).replace(/\\/g, '/');
  const anchor = decoded.lastIndexOf('/services/');
  return (anchor === -1 ? decoded : decoded.slice(anchor + 1)).toLowerCase();
}

/**
 * External: The HD address index this suite sends from.
 *
 * SHA-256 over the suite id, truncated to 31 bits because BIP-32 non-hardened
 * child indices stop at 2^31 - 1. Two suites collide only if their paths
 * collide in that space; with the order of ten on-chain suites in this repo
 * that is around one in 10^7, and `dev-chain.test.ts` checks the actual set
 * rather than trusting the estimate.
 */
export function suiteSenderIndex(suiteFileUrl: string): number {
  const digest = createHash('sha256').update(suiteId(suiteFileUrl)).digest();
  return digest.readUInt32BE(0) & 0x7fff_ffff;
}

export function suiteAccount(suiteFileUrl: string): HDAccount {
  return accountAt(SUITE_BRANCH_ACCOUNT_INDEX, suiteSenderIndex(suiteFileUrl));
}

export async function fundDevAccount(client: PublicClient, address: Address, wei: bigint = SUITE_FUNDING_WEI): Promise<void> {
  await client.request({ method: 'anvil_setBalance', params: [address, toHex(wei)] } as never);
}

export async function devSuiteClients(
  suiteFileUrl: string,
  rpcUrl = devRpcUrl(),
  chainId: number = DEV_CHAIN_ID,
): Promise<DevChainClients> {
  const chain = devChain(rpcUrl, chainId);
  const account = suiteAccount(suiteFileUrl);
  const publicClient = createPublicClient({ chain, transport: http(rpcUrl), pollingInterval: DEV_RECEIPT_POLL_MS }) as PublicClient;

  await assertDisposableChain(publicClient, chainId);
  await fundDevAccount(publicClient, account.address);

  return {
    publicClient,
    walletClient: createWalletClient({ account, chain, transport: withGasHeadroom(http(rpcUrl)) }),
    deployer: account.address,
    rpcUrl,
  };
}

export async function devChainReachable(rpcUrl = devRpcUrl()): Promise<boolean> {
  try {
    const client = createPublicClient({ chain: devChain(rpcUrl), transport: http(rpcUrl, { timeout: 2_000, retryCount: 0 }) });
    await client.getChainId();
    return true;
  } catch {
    return false;
  }
}

export function devChainRequired(): boolean {
  return process.env.REQUIRE_EVM_CHAIN === '1';
}

export interface DeployedSuite {
  readonly implementation: Address;
  readonly factory: Address;
  readonly entryPoint: Address;
  readonly implementationTx: Hex;
  readonly factoryTx: Hex;
}

export async function deployAccountSuite(clients: DevChainClients, entryPoint: Address): Promise<DeployedSuite> {
  const { publicClient, walletClient } = clients;
  const account = walletClient.account;
  if (!account) throw new Error('deployAccountSuite needs a wallet client with an account');

  const smartAccount = loadArtifact('SmartAccount');
  const factory = loadArtifact('AccountFactory');

  const implementationTx = await walletClient.deployContract({
    abi: smartAccount.abi,
    bytecode: smartAccount.bytecode,
    args: [entryPoint],
    account,
    chain: walletClient.chain,
  });
  const implReceipt = await publicClient.waitForTransactionReceipt({ hash: implementationTx });
  if (implReceipt.status !== 'success' || !implReceipt.contractAddress) {
    throw new Error(`SmartAccount deployment failed: ${implementationTx}`);
  }

  const factoryTx = await walletClient.deployContract({
    abi: factory.abi,
    bytecode: factory.bytecode,
    args: [implReceipt.contractAddress],
    account,
    chain: walletClient.chain,
  });
  const factoryReceipt = await publicClient.waitForTransactionReceipt({ hash: factoryTx });
  if (factoryReceipt.status !== 'success' || !factoryReceipt.contractAddress) {
    throw new Error(`AccountFactory deployment failed: ${factoryTx}`);
  }

  const onChainImplementation = await publicClient.readContract({
    address: factoryReceipt.contractAddress,
    abi: factory.abi,
    functionName: 'implementation',
  });
  if ((onChainImplementation as string).toLowerCase() !== implReceipt.contractAddress.toLowerCase()) {
    throw new Error(`AccountFactory.implementation is ${String(onChainImplementation)}, expected ${implReceipt.contractAddress}`);
  }

  return {
    implementation: implReceipt.contractAddress,
    factory: factoryReceipt.contractAddress,
    entryPoint,
    implementationTx,
    factoryTx,
  };
}

export function accountFactoryAt(clients: DevChainClients, address: Address) {
  return getContract({ address, abi: loadArtifact('AccountFactory').abi, client: clients.publicClient });
}

export async function deployTokenFactory(clients: DevChainClients): Promise<{ factory: Address; tx: Hex }> {
  const { publicClient, walletClient } = clients;
  const account = walletClient.account;
  if (!account) throw new Error('deployTokenFactory needs a wallet client with an account');

  const artifact = loadArtifact('TokenFactory');
  const tx = await walletClient.deployContract({
    abi: artifact.abi,
    bytecode: artifact.bytecode,
    account,
    chain: walletClient.chain,
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash: tx });
  if (receipt.status !== 'success' || !receipt.contractAddress) {
    throw new Error(`TokenFactory deployment failed: ${tx}`);
  }
  return { factory: receipt.contractAddress, tx };
}

export function tokenFactoryAt(clients: DevChainClients, address: Address) {
  return getContract({ address, abi: loadArtifact('TokenFactory').abi, client: clients.publicClient });
}

export async function deployPoolFactory(clients: DevChainClients): Promise<{ factory: Address; tx: Hex }> {
  const { publicClient, walletClient } = clients;
  const account = walletClient.account;
  if (!account) throw new Error('deployPoolFactory needs a wallet client with an account');

  const artifact = loadArtifact('PoolFactory');
  const tx = await walletClient.deployContract({
    abi: artifact.abi,
    bytecode: artifact.bytecode,
    account,
    chain: walletClient.chain,
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash: tx });
  if (receipt.status !== 'success' || !receipt.contractAddress) {
    throw new Error(`PoolFactory deployment failed: ${tx}`);
  }
  return { factory: receipt.contractAddress, tx };
}

export function poolFactoryAt(clients: DevChainClients, address: Address) {
  return getContract({ address, abi: loadArtifact('PoolFactory').abi, client: clients.publicClient });
}
