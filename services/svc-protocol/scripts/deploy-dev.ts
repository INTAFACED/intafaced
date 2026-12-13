import { getAddress as toChecksum, getContractAddress, isAddress, type Address, type Hex } from 'viem';
import { computeAccountAddress, DEFAULT_USER_SALT } from '../src/accounts/address.js';
import { computeTokenAddress, DEFAULT_TOKEN_SALT } from '../src/launch/address.js';
import { parseTokenParams } from '../src/launch/params.js';
import { loadArtifact } from '../src/chain/artifacts.js';
import {
  accountFactoryAt,
  assertDisposableChain,
  deployAccountSuite,
  deployPoolFactory,
  deployTokenFactory,
  devChainClients,
  DEV_CHAIN_ID,
  devRpcUrl,
  PUBLIC_ANVIL_DEV_ACCOUNT_0_ADDRESS,
} from './dev-chain.js';

const ENTRYPOINT_V07: Address = '0x0000000071727De22E5E9d8BAf0edAc6f37da032';

function envAddress(key: string, fallback: Address): Address {
  const value = process.env[key];
  if (!value) return fallback;
  if (!isAddress(value, { strict: false })) throw new Error(`${key} is not an address: ${value}`);
  return value as Address;
}

const rpcUrl = devRpcUrl();
const chainId = Number(process.env.PROTOCOL_CHAIN_ID ?? DEV_CHAIN_ID);
const entryPoint = envAddress('PROTOCOL_ENTRYPOINT_ADDRESS', ENTRYPOINT_V07);

const clients = devChainClients(rpcUrl, chainId);
const { publicClient } = clients;

const clientVersion = await assertDisposableChain(publicClient, chainId);
console.log(`chain    ${chainId} via ${rpcUrl}  (${clientVersion})`);
console.log(`deployer ${clients.deployer}  — public anvil dev account #0, worthless by design`);

if (clients.deployer.toLowerCase() !== PUBLIC_ANVIL_DEV_ACCOUNT_0_ADDRESS.toLowerCase()) {
  throw new Error('the dev key no longer derives the dev address — dev-chain.ts has been edited');
}

const expected = {
  implementation: getContractAddress({ from: clients.deployer, nonce: 0n }),
  factory: getContractAddress({ from: clients.deployer, nonce: 1n }),
  tokenFactory: getContractAddress({ from: clients.deployer, nonce: 2n }),
  poolFactory: getContractAddress({ from: clients.deployer, nonce: 3n }),
};

const factoryArtifact = loadArtifact('AccountFactory');
const existingFactoryCode = await publicClient.getCode({ address: expected.factory });

let deployed: { implementation: Address; factory: Address };

if (existingFactoryCode && existingFactoryCode !== '0x') {
  const linkedImplementation = (await publicClient.readContract({
    address: expected.factory,
    abi: factoryArtifact.abi,
    functionName: 'implementation',
  })) as Address;
  console.log('\nalready deployed at the deterministic addresses — reusing, not redeploying');
  deployed = { implementation: linkedImplementation, factory: expected.factory };
} else {
  const result = await deployAccountSuite(clients, entryPoint);
  console.log(`\nSmartAccount   ${result.implementation}  tx ${result.implementationTx}`);
  console.log(`AccountFactory ${result.factory}  tx ${result.factoryTx}`);
  deployed = { implementation: result.implementation, factory: result.factory };
}

const factory = accountFactoryAt(clients, deployed.factory);
const cases: Array<{ owner: Address; userSalt: Hex; note: string }> = [
  { owner: PUBLIC_ANVIL_DEV_ACCOUNT_0_ADDRESS, userSalt: DEFAULT_USER_SALT, note: 'dev account, default salt' },
  {
    owner: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
    userSalt: DEFAULT_USER_SALT,
    note: 'second dev account, default salt',
  },
  {
    owner: PUBLIC_ANVIL_DEV_ACCOUNT_0_ADDRESS,
    userSalt: `0x${'11'.repeat(32)}` as Hex,
    note: 'same owner, different userSalt (§23 named spaces)',
  },
  { owner: '0x0000000000000000000000000000000000000001', userSalt: DEFAULT_USER_SALT, note: 'low-byte owner' },
];

console.log('\nCREATE2 cross-check — TypeScript derivation vs the factory itself:');
let mismatches = 0;
for (const { owner, userSalt, note } of cases) {
  const offChain = computeAccountAddress({
    factory: deployed.factory,
    implementation: deployed.implementation,
    owner,
    userSalt,
  });
  const onChain = (await factory.read.getAddress([owner, userSalt])) as Address;
  const agree = offChain.toLowerCase() === onChain.toLowerCase();
  if (!agree) mismatches += 1;
  console.log(`  ${agree ? 'OK  ' : 'FAIL'} ${offChain}  ${agree ? '==' : '!='} ${onChain}   ${note}`);
}

if (mismatches > 0) {
  console.error(
    `\n${mismatches} MISMATCH(ES). Stop. An address shown to a user is not the address the factory would deploy to; ` +
      `anything funded there is unreachable. Do not wire these addresses anywhere.`,
  );
  process.exit(1);
}

const existingTokenFactoryCode = await publicClient.getCode({ address: expected.tokenFactory });
let tokenFactory: Address;

if (existingTokenFactoryCode && existingTokenFactoryCode !== '0x') {
  console.log('\nTokenFactory already deployed at the deterministic address — reusing, not redeploying');
  tokenFactory = expected.tokenFactory;
} else {
  const launch = await deployTokenFactory(clients);
  console.log(`\nTokenFactory   ${launch.factory}  tx ${launch.tx}`);
  tokenFactory = launch.factory;
}

const tokenCases = [
  { name: 'Sovereign One', symbol: 'SOV', decimals: 18, totalSupply: '1000000', note: '18dp, whole supply' },
  { name: 'Zero Decimals', symbol: 'ZED', decimals: 0, totalSupply: '21000000', note: '0dp' },
  { name: 'Ünïcödé Tökén', symbol: 'ÜNÏ', decimals: 8, totalSupply: '1234.5678', note: 'multi-byte name, fractional supply' },
].map((c) => ({
  note: c.note,
  params: parseTokenParams({
    name: c.name,
    symbol: c.symbol,
    decimals: c.decimals,
    totalSupply: c.totalSupply,
    recipient: PUBLIC_ANVIL_DEV_ACCOUNT_0_ADDRESS,
  }),
}));

console.log('\nCREATE2 cross-check — TypeScript derivation vs the TokenFactory itself:');
let tokenMismatches = 0;
for (const { params, note } of tokenCases) {
  const offChain = computeTokenAddress({ factory: tokenFactory, creator: clients.deployer, params });
  const onChain = (await publicClient.readContract({
    address: tokenFactory,
    abi: loadArtifact('TokenFactory').abi,
    functionName: 'getAddress',
    args: [clients.deployer, DEFAULT_TOKEN_SALT, params],
  })) as Address;
  const agree = offChain.toLowerCase() === onChain.toLowerCase();
  if (!agree) tokenMismatches += 1;
  console.log(`  ${agree ? 'OK  ' : 'FAIL'} ${offChain}  ${agree ? '==' : '!='} ${onChain}   ${note}`);
}

if (tokenMismatches > 0) {
  console.error(
    `\n${tokenMismatches} MISMATCH(ES) on the token factory. Stop. A token address shown to a creator is not where the ` +
      `factory would deploy; anything sent there by an early buyer is unreachable. Do not wire this address anywhere.`,
  );
  process.exit(1);
}

const existingPoolFactoryCode = await publicClient.getCode({ address: expected.poolFactory });
let poolFactory: Address;

if (existingPoolFactoryCode && existingPoolFactoryCode !== '0x') {
  console.log('\nPoolFactory already deployed at the deterministic address — reusing, not redeploying');
  poolFactory = expected.poolFactory;
} else {
  const amm = await deployPoolFactory(clients);
  console.log(`\nPoolFactory    ${amm.factory}  tx ${amm.tx}`);
  poolFactory = amm.factory;
  if (poolFactory.toLowerCase() !== expected.poolFactory.toLowerCase()) {
    console.error(
      `\nPoolFactory landed at ${poolFactory}, expected CREATE nonce-3 address ${expected.poolFactory}. ` +
        `Deployer nonce ordering drifted — do not wire this address into compose.`,
    );
    process.exit(1);
  }
}

const TOKEN_A: Address = '0x00000000000000000000000000000000000000a1';
const TOKEN_B: Address = '0x00000000000000000000000000000000000000b1';
const FEE_BPS = 30;
const poolFactoryAbi = loadArtifact('PoolFactory').abi;
const predictedPool = (await publicClient.readContract({
  address: poolFactory,
  abi: poolFactoryAbi,
  functionName: 'predictPoolAddress',
  args: [TOKEN_A, TOKEN_B, FEE_BPS],
})) as Address;
const existingPoolCode = await publicClient.getCode({ address: predictedPool });
if (!existingPoolCode || existingPoolCode === '0x') {
  const createTx = await clients.walletClient.writeContract({
    address: poolFactory,
    abi: poolFactoryAbi,
    functionName: 'createPool',
    args: [TOKEN_A, TOKEN_B, FEE_BPS],
    account: clients.walletClient.account!,
    chain: clients.walletClient.chain,
  });
  await publicClient.waitForTransactionReceipt({ hash: createTx });
}
const onFactory = (await publicClient.readContract({
  address: poolFactory,
  abi: poolFactoryAbi,
  functionName: 'getPool',
  args: [TOKEN_A, TOKEN_B, FEE_BPS],
})) as Address;
const poolCode = await publicClient.getCode({ address: predictedPool });
const poolOk = predictedPool.toLowerCase() === onFactory.toLowerCase() && !!poolCode && poolCode !== '0x';
console.log(`\nAMM createPool cross-check: ${poolOk ? 'OK' : 'FAIL'} predicted ${predictedPool} getPool ${onFactory}`);
if (!poolOk) {
  console.error('Pool address predict/create disagree or no code at pool — stop. Do not wire AMM factory.');
  process.exit(1);
}

console.log('\nAdd to .env (dev only — these are the deterministic anvil addresses):');
console.log(`PROTOCOL_CHAIN_ID=${chainId}`);
console.log(`PROTOCOL_RPC_URL=${rpcUrl}`);
console.log(`PROTOCOL_FACTORY_ADDRESS=${toChecksum(deployed.factory)}`);
console.log(`PROTOCOL_IMPLEMENTATION_ADDRESS=${toChecksum(deployed.implementation)}`);
console.log(`PROTOCOL_TOKEN_FACTORY_ADDRESS=${toChecksum(tokenFactory)}`);
console.log(`PROTOCOL_AMM_FACTORY_ADDRESS=${toChecksum(poolFactory)}`);
console.log(
  `\nNo EntryPoint and no bundler on this chain, so relayUserOperation still refuses. ` +
    `Reads, address prediction, deployment calldata, session state, and AMM factory createPool are live on anvil only.`,
);
