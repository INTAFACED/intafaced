/**
 * SEED THE LOCAL STACK'S TEST CHAIN, and fund a TEST wallet on it (J-dex-protocol-02, -04).
 *
 *   PROTOCOL_RPC_URL=http://127.0.0.1:14530 PROTOCOL_CHAIN_ID=84532 tsx scripts/seed-test-chain.ts seed <record.json>
 *   PROTOCOL_RPC_URL=... PROTOCOL_CHAIN_ID=84532 tsx scripts/seed-test-chain.ts fund <address>
 *
 * Run by tooling/scripts/local-test-chain.mjs, never by hand against anything else. The stack's chain is a throwaway
 * anvil node started with `--chain-id 84532`: a LOCAL TEST stand-in for Base Sepolia, so the app (APP_CHAIN_ID 84532)
 * treats it as its network. Nothing here reaches Base Sepolia: the node is anvil on loopback, started empty, no fork.
 * Every token is a TEST token anyone can mint; every reserve is TEST.
 *
 * Refuses unless the endpoint is loopback, answers `web3_clientVersion` as anvil, and reports the expected chain id.
 * The anvil check is what keeps the public dev key off a real Base Sepolia node, which would answer 84532 too.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import {
  createPublicClient,
  createWalletClient,
  defineChain,
  encodeAbiParameters,
  http,
  keccak256,
  parseUnits,
  toHex,
  getAddress,
  type Abi,
  type Address,
  type Hex,
} from 'viem';
import { mnemonicToAccount } from 'viem/accounts';

const PUBLIC_ANVIL_DEV_MNEMONIC = 'test test test test test test test test test test test junk';
// LOCAL TEST the two support judges: anvil's public dev accounts 1 and 2.
const TEST_ESCROW_JUDGES = [1, 2].map((addressIndex) => mnemonicToAccount(PUBLIC_ANVIL_DEV_MNEMONIC, { addressIndex }).address);

export const TEST_TOKENS = {
  A: { address: '0x00000000000000000000000000000000000a11ce', name: 'TEST Token A', symbol: 'TESTA', decimals: 6 },
  B: { address: '0x00000000000000000000000000000000000b0b00', name: 'TEST Token B', symbol: 'TESTB', decimals: 18 },
  THIN: { address: '0x00000000000000000000000000000000000071a0', name: 'TEST Thin', symbol: 'TESTTHIN', decimals: 18 },
  USD: { address: '0x000000000000000000000000000000000000d011', name: 'TEST USD', symbol: 'TESTUSD', decimals: 6 },
  EUR: { address: '0x00000000000000000000000000000000000e0e00', name: 'TEST EUR', symbol: 'TESTEUR', decimals: 6 },
  DROP: { address: '0x00000000000000000000000000000000000d7090', name: 'TEST Airdrop', symbol: 'TESTDROP', decimals: 18 },
  C: { address: '0x00000000000000000000000000000000000c0c00', name: 'TEST Token C', symbol: 'TESTC', decimals: 18 },
  WETH: { address: '0x0000000000000000000000000000000000e7e700', name: 'TEST Wrapped ETH', symbol: 'TESTWETH', decimals: 18 },
  RESET: { address: '0x0000000000000000000000000000000000007e57', name: 'TEST Reset', symbol: 'TESTRST', decimals: 6 },
  USDC: { address: '0x0000000000000000000000000000000000005dc0', name: 'TEST USDC', symbol: 'USDC', decimals: 6 },
} as const;
export const TEST_FEE_RELAYER: Address = '0x0000000000000000000000000000000000fee5e1';
export const TEST_ORACLE_REPORTERS: readonly [Address, Address] = [
  '0x00000000000000000000000000000000000a7e0a',
  '0x00000000000000000000000000000000000a7e0b',
];
export const TEST_FEE_MARKS = { USD: 400_000_000_000_000n, EUR: 440_000_000_000_000n } as const;
export const TEST_ORACLE_STALENESS_SECONDS = 86_400;
const TEST_ORACLE_MAX_DISAGREEMENT_BPS = 100;
export const TEST_FEE_MARKUP_BPS = 500;
export const TEST_CLAIM_EXPIRY_BOUNDS = { min: 60, max: 30 * 86_400 } as const;
const SPAM_FUNDING = '1000';
const STABLE_ONLY_FUNDING = '100';

export const TEST_CONTRACT: Address = '0x0000000000000000000000000000000000c0ffee';

export const TEST_ENTRYPOINT: Address = '0x0000000071727De22E5E9d8BAf0edAc6f37da032';

type Artifact = { abi: Abi; bytecode: Hex; deployedBytecode: Hex };
const artifact = (name: string): Artifact =>
  JSON.parse(readFileSync(new URL(`../contracts/out/${name}.json`, import.meta.url), 'utf8')) as Artifact;

const rpcUrl = process.env.PROTOCOL_RPC_URL ?? '';
const chainId = Number(process.env.PROTOCOL_CHAIN_ID ?? '');

function clients() {
  const url = new URL(rpcUrl);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) throw new Error(`REFUSING: ${rpcUrl} is not loopback`);
  const chain = defineChain({
    id: chainId,
    name: 'LOCAL TEST stand-in',
    nativeCurrency: { name: 'TEST ETH', symbol: 'TESTETH', decimals: 18 },
    rpcUrls: { default: { http: [rpcUrl] } },
  });
  const account = mnemonicToAccount(PUBLIC_ANVIL_DEV_MNEMONIC);
  const publicClient = createPublicClient({ chain, transport: http(rpcUrl), pollingInterval: 5 });
  const walletClient = createWalletClient({ chain, account, transport: http(rpcUrl) });
  return { publicClient, walletClient, account };
}

async function assertStandIn(publicClient: ReturnType<typeof clients>['publicClient']) {
  const version = (await publicClient.request({ method: 'web3_clientVersion' } as never)) as string;
  if (!/^anvil\//i.test(version)) throw new Error(`REFUSING: "${version}" is not a throwaway anvil node`);
  const observed = await publicClient.getChainId();
  if (observed !== chainId) throw new Error(`REFUSING: node reports chain ${observed}, expected ${chainId}`);
  return version;
}

const DEFAULT_CHAIN_BLOCK_SECONDS = 5;

function chainBlockSeconds(): number {
  const parsed = Number(process.env.LOCAL_STACK_CHAIN_BLOCK_SECONDS ?? DEFAULT_CHAIN_BLOCK_SECONDS);
  return Number.isInteger(parsed) && parsed >= 1 ? parsed : DEFAULT_CHAIN_BLOCK_SECONDS;
}

async function mineOnInterval(publicClient: ReturnType<typeof clients>['publicClient']) {
  await publicClient.request({ method: 'evm_setAutomine', params: [false] } as never);
  await publicClient.request({ method: 'evm_setIntervalMining', params: [chainBlockSeconds()] } as never);
}

type Clients = ReturnType<typeof clients>;

async function reportMark({ publicClient, walletClient }: Clients, oracle: Address, token: Address, mark: bigint) {
  const abi = artifact('FailClosedOracle').abi;
  for (const reporter of TEST_ORACLE_REPORTERS) {
    const hash = await walletClient.writeContract({
      account: reporter,
      chain: walletClient.chain,
      address: oracle,
      abi,
      functionName: 'report',
      args: [token, mark],
      gas: 100_000n,
    });
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    if (receipt.status !== 'success') throw new Error(`oracle report failed: ${hash}`);
  }
}

async function makeMarkStale({ publicClient }: Clients, oracle: Address, token: Address) {
  const block = await publicClient.getBlock();
  const old = block.timestamp - BigInt(TEST_ORACLE_STALENESS_SECONDS) - 3600n;
  for (const slot of [0n, 1n]) {
    const base = BigInt(keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [token, slot])));
    await publicClient.request({
      method: 'anvil_setStorageAt',
      params: [oracle, toHex(base + 1n, { size: 32 }), toHex(old, { size: 32 })],
    } as never);
  }
  const abi = artifact('FailClosedOracle').abi;
  const refused = await publicClient.readContract({ address: oracle, abi, functionName: 'getMark', args: [token] }).then(
    () => null,
    (err: Error) => err.message,
  );
  if (!refused || !/Stale/.test(refused)) throw new Error(`TEST EUR's oracle mark should read Stale, got: ${refused ?? 'a price'}`);
}

async function impersonate({ publicClient }: Clients, addresses: readonly Address[]) {
  for (const address of addresses) {
    await publicClient.request({ method: 'anvil_impersonateAccount', params: [address] } as never);
    await publicClient.request({ method: 'anvil_setBalance', params: [address, toHex(parseUnits('1000', 18))] } as never);
  }
}

async function seed(out: string) {
  const { publicClient, walletClient, account } = clients();
  const version = await assertStandIn(publicClient);
  await publicClient.request({ method: 'evm_setAutomine', params: [true] } as never);
  if (existsSync(out)) {
    const record = JSON.parse(readFileSync(out, 'utf8')) as {
      factory: Address;
      oracle?: Address;
      claimEscrow?: Address;
      liquidityRouter?: Address;
      tokens: typeof TEST_TOKENS;
      accountFactory?: Address;
    };
    const [factoryCode, tokenCode, oracleCode] = await Promise.all([
      publicClient.getCode({ address: record.factory }),
      publicClient.getCode({ address: TEST_TOKENS.USD.address }),
      record.oracle ? publicClient.getCode({ address: record.oracle }) : Promise.resolve(undefined),
    ]);
    if (factoryCode && factoryCode !== '0x' && tokenCode && tokenCode !== '0x' && oracleCode && oracleCode !== '0x') {
      await reportMark(clients(), record.oracle!, TEST_TOKENS.USD.address, TEST_FEE_MARKS.USD);
      const escrowCode = record.claimEscrow ? await publicClient.getCode({ address: record.claimEscrow }) : undefined;
      if (!escrowCode || escrowCode === '0x') {
        const claimEscrow = await seedClaimLinkParts(clients());
        writeFileSync(out, `${JSON.stringify({ ...record, tokens: TEST_TOKENS, claimEscrow }, null, 2)}\n`);
      }
      const accounts = await ensureAccountParts(clients(), out);
      if (accounts) console.log(`smart accounts: factory ${accounts.accountFactory}`);
      const venue = await ensureVenueParts(clients(), out);
      if (venue) console.log(`trading venue: ${venue}`);
      const p2pEscrow = await ensureP2pEscrow(clients(), out);
      if (p2pEscrow) console.log(`P2P escrow: ${p2pEscrow}`);
      const pqFactory = await ensurePqFactory(clients(), out);
      if (pqFactory) console.log(`post-quantum account factory: ${pqFactory}`);
      const lending = await ensureLendingParts(clients(), out);
      if (lending) console.log(`lending market: ${lending}`);
      const reset = await ensureResetTokenParts(clients(), out, record.factory);
      if (reset) console.log(`reset token: ${reset.resetToken}, pool ${reset.resetPool}`);
      const usdc = await ensureDollarCoinParts(clients(), out, record.factory);
      if (usdc) console.log(`TEST USDC: ${usdc.usdcToken}, pool ${usdc.usdcPool}`);
      const swapPaymaster = await ensureSwapPaymasterParts(clients(), out);
      if (swapPaymaster) console.log(`swap paymaster: ${swapPaymaster}`);
      const current = JSON.parse(readFileSync(out, 'utf8')) as { routerV2?: Address };
      const v2Code = current.routerV2 ? await publicClient.getCode({ address: current.routerV2 }) : undefined;
      if (!v2Code || v2Code === '0x') {
        const v2 = await seedRouterV2Parts(clients(), record.factory);
        writeFileSync(out, `${JSON.stringify({ ...current, tokens: TEST_TOKENS, ...v2 }, null, 2)}\n`);
      }
      if (!record.liquidityRouter)
        console.log('this TEST chain predates the liquidity contracts: stop the chain and start it again to reseed it');
      await mineOnInterval(publicClient);
      console.log(`already seeded: factory ${record.factory}`);
      return;
    }
  }
  const send = async (hash: Hex) => {
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    if (receipt.status !== 'success') throw new Error(`transaction failed: ${hash}`);
    return receipt;
  };
  const deploy = async (name: string, args: unknown[] = []) => {
    const a = artifact(name);
    const receipt = await send(await walletClient.deployContract({ abi: a.abi, bytecode: a.bytecode, args }));
    return receipt.contractAddress as Address;
  };

  const token = artifact('TestToken');
  for (const t of Object.values(TEST_TOKENS).filter(
    (entry) => !['TESTDROP', 'TESTC', 'TESTWETH', 'TESTRST', 'USDC'].includes(entry.symbol),
  )) {
    const deployed = await deploy('TestToken', [t.name, t.symbol, t.decimals]);
    const code = await publicClient.getCode({ address: deployed });
    await publicClient.request({ method: 'anvil_setCode', params: [t.address, code] } as never);
  }
  await publicClient.request({ method: 'anvil_setCode', params: [TEST_CONTRACT, '0x00'] } as never);

  const factory = await deploy('LiquidityFactory');
  const router = await deploy('SovereignRouter');
  const factoryAbi = artifact('LiquidityFactory').abi;
  const poolAbi = artifact('LiquidityPool').abi;
  const { A, B, THIN, USD, EUR } = TEST_TOKENS;
  const pools = [
    { label: 'TEST A/B deep 0.30%', a: A, b: B, feeBps: 30, amountA: '1000000', amountB: '1000000' },
    { label: 'TEST A/B shallow 1.00%', a: A, b: B, feeBps: 100, amountA: '50000', amountB: '50000' },
    { label: 'TEST A/B stale 0.50%', a: A, b: B, feeBps: 50, amountA: '10000', amountB: '10000', unsynced: '1000' },
    { label: 'TEST A/Thin thin 0.30%', a: A, b: THIN, feeBps: 30, amountA: '0.001', amountB: '0.001' },
    { label: 'TEST A/USD 0.30%', a: A, b: USD, feeBps: 30, amountA: '500000', amountB: '500000' },
    { label: 'TEST B/USD 0.30%', a: B, b: USD, feeBps: 30, amountA: '500000', amountB: '500000' },
  ];
  const seeded = [];
  for (const p of pools) {
    await send(
      await walletClient.writeContract({
        address: factory,
        abi: factoryAbi,
        functionName: 'createPool',
        args: [p.a.address, p.b.address, p.feeBps],
      }),
    );
    const pool = (await publicClient.readContract({
      address: factory,
      abi: factoryAbi,
      functionName: 'getPool',
      args: [p.a.address, p.b.address, p.feeBps],
    })) as Address;
    const token0 = (await publicClient.readContract({ address: pool, abi: poolAbi, functionName: 'token0' })) as Address;
    const units = {
      [getAddress(p.a.address)]: parseUnits(p.amountA, p.a.decimals),
      [getAddress(p.b.address)]: parseUnits(p.amountB, p.b.decimals),
    };
    for (const [addr, amount] of Object.entries(units)) {
      await send(
        await walletClient.writeContract({
          address: addr as Address,
          abi: token.abi,
          functionName: 'mint',
          args: [account.address, amount],
        }),
      );
      await send(
        await walletClient.writeContract({ address: addr as Address, abi: token.abi, functionName: 'approve', args: [pool, amount] }),
      );
    }
    const token1 = getAddress(token0) === getAddress(p.a.address) ? p.b.address : p.a.address;
    await send(
      await walletClient.writeContract({
        address: pool,
        abi: poolAbi,
        functionName: 'mint',
        args: [account.address, units[getAddress(token0)], units[getAddress(token1)]],
      }),
    );
    if ('unsynced' in p && p.unsynced) {
      await send(
        await walletClient.writeContract({
          address: p.a.address as Address,
          abi: token.abi,
          functionName: 'mint',
          args: [pool, parseUnits(p.unsynced, p.a.decimals)],
        }),
      );
    }
    seeded.push({ label: p.label, pool, feeBps: p.feeBps, token0, token1: getAddress(token1) });
  }
  const all = clients();
  await impersonate(all, [TEST_FEE_RELAYER, ...TEST_ORACLE_REPORTERS]);
  const oracle = await deploy('FailClosedOracle', [
    TEST_ORACLE_REPORTERS[0],
    TEST_ORACLE_REPORTERS[1],
    TEST_ORACLE_STALENESS_SECONDS,
    TEST_ORACLE_MAX_DISAGREEMENT_BPS,
  ]);
  await reportMark(all, oracle, EUR.address, TEST_FEE_MARKS.EUR);
  await makeMarkStale(all, oracle, EUR.address);
  await reportMark(all, oracle, USD.address, TEST_FEE_MARKS.USD);
  const feeRelay = await deploy('FeeTokenRelay', [oracle, account.address, TEST_FEE_MARKUP_BPS]);
  for (const t of [USD, EUR])
    await send(
      await walletClient.writeContract({
        address: feeRelay,
        abi: artifact('FeeTokenRelay').abi,
        functionName: 'setFeeToken',
        args: [t.address, true],
      }),
    );

  const claimEscrow = await seedClaimLinkParts(all);
  const v2 = await seedRouterV2Parts(all, factory);
  const liquidityRouter = await deploy('LiquidityRouter', [factory]);

  const record = {
    node: version,
    chainId,
    rpcUrl,
    tokens: TEST_TOKENS,
    contract: TEST_CONTRACT,
    factory,
    router,
    pools: seeded,
    oracle,
    feeRelay,
    feeRelayer: TEST_FEE_RELAYER,
    feeMarkupBps: TEST_FEE_MARKUP_BPS,
    claimEscrow,
    claimExpiryBounds: TEST_CLAIM_EXPIRY_BOUNDS,
    ...v2,
    liquidityRouter,
    test: true,
  };
  writeFileSync(out, `${JSON.stringify(record, null, 2)}\n`);
  await ensureAccountParts(all, out);
  await ensureVenueParts(all, out);
  await ensureLendingParts(all, out);
  await ensureP2pEscrow(all, out);
  await ensureResetTokenParts(all, out, factory);
  await ensureDollarCoinParts(all, out, factory);
  await ensureSwapPaymasterParts(all, out);
  await ensurePqFactory(all, out);
  await mineOnInterval(publicClient);
  console.log(`seeded: factory ${factory}, router ${router}, ${seeded.length} TEST pools, fee relay ${feeRelay}`);
}

async function ensureAccountParts(
  { publicClient, walletClient }: Clients,
  out: string,
): Promise<{ accountFactory: Address; accountImplementation: Address } | null> {
  const record = JSON.parse(readFileSync(out, 'utf8')) as { accountFactory?: Address; accountImplementation?: Address };
  if (record.accountFactory) {
    const code = await publicClient.getCode({ address: record.accountFactory });
    if (code && code !== '0x') return null;
  }
  const deployed = async (name: string, args: unknown[]) => {
    const a = artifact(name);
    const hash = await walletClient.deployContract({ abi: a.abi, bytecode: a.bytecode, args });
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    if (receipt.status !== 'success' || !receipt.contractAddress) throw new Error(`${name} deploy failed: ${hash}`);
    return receipt.contractAddress as Address;
  };
  const accountImplementation = await deployed('SmartAccount', [TEST_ENTRYPOINT]);
  const accountFactory = await deployed('AccountFactory', [accountImplementation]);
  writeFileSync(out, `${JSON.stringify({ ...record, accountFactory, accountImplementation }, null, 2)}\n`);
  return { accountFactory, accountImplementation };
}

async function ensureP2pEscrow({ publicClient, walletClient }: Clients, out: string): Promise<Address | null> {
  const escrowArtifact = artifact('SovereignEscrow');
  const record = JSON.parse(readFileSync(out, 'utf8')) as { p2pEscrow?: Address; p2pEscrowJudge?: Address };
  const coded = async (address: Address | undefined) => (address ? ((await publicClient.getCode({ address })) ?? '0x') : '0x');
  if ((await coded(record.p2pEscrow)) === escrowArtifact.deployedBytecode && (await coded(record.p2pEscrowJudge)) !== '0x') return null;
  const deployed = async (a: Artifact, args: unknown[]) => {
    const hash = await walletClient.deployContract({ abi: a.abi, bytecode: a.bytecode, args });
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    if (receipt.status !== 'success' || !receipt.contractAddress) throw new Error(`P2P escrow deploy failed: ${hash}`);
    return receipt.contractAddress;
  };
  const p2pEscrow = await deployed(escrowArtifact, []);
  const p2pEscrowJudge = await deployed(artifact('EscrowJudge'), [p2pEscrow, TEST_ESCROW_JUDGES]);
  for (const judge of TEST_ESCROW_JUDGES)
    await publicClient.request({ method: 'anvil_setBalance', params: [judge, toHex(parseUnits('10', 18))] } as never);
  writeFileSync(out, `${JSON.stringify({ ...JSON.parse(readFileSync(out, 'utf8')), p2pEscrow, p2pEscrowJudge }, null, 2)}\n`);
  return p2pEscrow;
}

export const CORE_WRITER = '0x3333333333333333333333333333333333333333' as Address;
export const TEST_PQ_ADDRESS_DELAY_SECONDS = 60n;
export const TEST_PQ_DAY_LIMIT_WEI = 50n * 10n ** 8n;

async function ensurePqFactory({ publicClient, walletClient }: Clients, out: string): Promise<Address | null> {
  const writer = artifact('TestCoreWriter');
  await publicClient.request({ method: 'anvil_setCode', params: [CORE_WRITER, writer.deployedBytecode] } as never);
  const record = JSON.parse(readFileSync(out, 'utf8')) as { pqFactory?: Address; pqVerifier?: Address };
  const factory = artifact('PqAccountFactory');
  if (record.pqFactory && record.pqVerifier) {
    const verifier = await publicClient
      .readContract({ address: record.pqFactory, abi: factory.abi, functionName: 'verifier' })
      .catch(() => null);
    const delay = await publicClient
      .readContract({ address: record.pqFactory, abi: factory.abi, functionName: 'addressDelay' })
      .catch(() => null);
    const limit = await publicClient
      .readContract({ address: record.pqFactory, abi: factory.abi, functionName: 'dayLimit' })
      .catch(() => null);
    const evmUsdc = await publicClient
      .readContract({ address: record.pqFactory, abi: factory.abi, functionName: 'evmUsdc' })
      .catch(() => null);
    if (
      typeof verifier === 'string' &&
      verifier.toLowerCase() === record.pqVerifier.toLowerCase() &&
      delay === TEST_PQ_ADDRESS_DELAY_SECONDS &&
      limit === TEST_PQ_DAY_LIMIT_WEI &&
      typeof evmUsdc === 'string' &&
      evmUsdc.toLowerCase() === TEST_TOKENS.USD.address.toLowerCase()
    )
      return null;
  }
  const deploy = async (name: string, a: Artifact, args: unknown[]): Promise<Address> => {
    const hash = await walletClient.deployContract({ abi: a.abi, bytecode: a.bytecode, args });
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    if (receipt.status !== 'success' || !receipt.contractAddress) throw new Error(`${name} deploy failed: ${hash}`);
    return receipt.contractAddress;
  };
  const pqVerifier = await deploy('PqSignatureVerifier', artifact('PqSignatureVerifier'), []);
  const pqFactory = await deploy('PqAccountFactory', factory, [
    pqVerifier,
    TEST_PQ_ADDRESS_DELAY_SECONDS,
    TEST_PQ_DAY_LIMIT_WEI,
    TEST_TOKENS.USD.address,
    TEST_TOKENS.USD.decimals,
  ]);
  writeFileSync(out, `${JSON.stringify({ ...record, pqVerifier, pqFactory }, null, 2)}\n`);
  return pqFactory;
}

export const TEST_VENUE_MARKET = { id: 'TEST-A/USD', base: 'A', quote: 'USD', takerFeeBps: 0 } as const;

async function ensureVenueParts({ publicClient, walletClient }: Clients, out: string): Promise<Address | null> {
  const record = JSON.parse(readFileSync(out, 'utf8')) as { venue?: Address };
  if (record.venue) {
    const code = await publicClient.getCode({ address: record.venue });
    if (code && code !== '0x') return null;
  }
  const a = artifact('SovereignVenue');
  const hash = await walletClient.deployContract({
    abi: a.abi,
    bytecode: a.bytecode,
    args: [
      toHex(TEST_VENUE_MARKET.id, { size: 32 }),
      TEST_TOKENS[TEST_VENUE_MARKET.base].address,
      TEST_TOKENS[TEST_VENUE_MARKET.quote].address,
      TEST_VENUE_MARKET.takerFeeBps,
      '0x0000000000000000000000000000000000000000',
    ],
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success' || !receipt.contractAddress) throw new Error(`trading venue deploy failed: ${hash}`);
  writeFileSync(out, `${JSON.stringify({ ...JSON.parse(readFileSync(out, 'utf8')), venue: receipt.contractAddress }, null, 2)}\n`);
  return receipt.contractAddress;
}

export const TEST_LENDING_MARKET = {
  collateral: 'A',
  borrow: 'USD',
  maxLtvBps: 7_000,
  liquidationThresholdBps: 8_000,
  liquidationBonusBps: 500,
  closeFactorBps: 5_000,
  reserveFactorBps: 1_000,
  baseRateBps: 200,
  slope1Bps: 400,
  slope2Bps: 6_000,
  kinkBps: 8_000,
} as const;
async function ensureLendingParts({ publicClient, walletClient }: Clients, out: string): Promise<Address | null> {
  const record = JSON.parse(readFileSync(out, 'utf8')) as { lendingMarket?: Address; oracle?: Address };
  if (record.lendingMarket) {
    const code = await publicClient.getCode({ address: record.lendingMarket });
    if (code && code !== '0x') return null;
  }
  if (!record.oracle) throw new Error("the TEST lending market needs the seed's oracle, which this record does not name");
  const { collateral, borrow, ...params } = TEST_LENDING_MARKET;
  const a = artifact('IsolatedLendingMarket');
  const hash = await walletClient.deployContract({
    abi: a.abi,
    bytecode: a.bytecode,
    args: [
      {
        collateralToken: TEST_TOKENS[collateral].address,
        borrowToken: TEST_TOKENS[borrow].address,
        oracle: record.oracle,
        collateralAssetForOracle: TEST_TOKENS[collateral].address,
        borrowAssetForOracle: TEST_TOKENS[borrow].address,
        ...params,
      },
    ],
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success' || !receipt.contractAddress) throw new Error(`lending market deploy failed: ${hash}`);
  writeFileSync(out, `${JSON.stringify({ ...JSON.parse(readFileSync(out, 'utf8')), lendingMarket: receipt.contractAddress }, null, 2)}\n`);
  return receipt.contractAddress;
}

async function seedClaimLinkParts({ publicClient, walletClient }: Clients): Promise<Address> {
  const drop = TEST_TOKENS.DROP;
  if ((await publicClient.getCode({ address: drop.address })) === undefined) {
    const a = artifact('TestToken');
    const hash = await walletClient.deployContract({ abi: a.abi, bytecode: a.bytecode, args: [drop.name, drop.symbol, drop.decimals] });
    const deployed = (await publicClient.waitForTransactionReceipt({ hash })).contractAddress as Address;
    const code = await publicClient.getCode({ address: deployed });
    await publicClient.request({ method: 'anvil_setCode', params: [drop.address, code] } as never);
  }
  const escrow = artifact('ClaimLinkEscrow');
  const hash = await walletClient.deployContract({
    abi: escrow.abi,
    bytecode: escrow.bytecode,
    args: [BigInt(TEST_CLAIM_EXPIRY_BOUNDS.min), BigInt(TEST_CLAIM_EXPIRY_BOUNDS.max)],
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success' || !receipt.contractAddress) throw new Error(`claim-link escrow deploy failed: ${hash}`);
  return receipt.contractAddress;
}

const V2_POOLS = [
  { label: 'TEST A/C 0.30%', a: 'A', b: 'C', amountA: '100000', amountB: '100000' },
  { label: 'TEST C/USD 0.30%', a: 'C', b: 'USD', amountA: '100000', amountB: '100000' },
  { label: 'TEST WETH/B 0.30%', a: 'WETH', b: 'B', amountA: '100', amountB: '100000' },
] as const;

async function seedRouterV2Parts({ publicClient, walletClient }: Clients, factory: Address) {
  const send = async (hash: Hex) => {
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    if (receipt.status !== 'success') throw new Error(`transaction failed: ${hash}`);
    return receipt;
  };
  const deploy = async (name: string, args: unknown[] = []) => {
    const a = artifact(name);
    const receipt = await send(await walletClient.deployContract({ abi: a.abi, bytecode: a.bytecode, args }));
    return receipt.contractAddress as Address;
  };
  const place = async (name: string, at: Address, args: unknown[]) => {
    const deployed = await deploy(name, args);
    const code = await publicClient.getCode({ address: deployed });
    await publicClient.request({ method: 'anvil_setCode', params: [at, code] } as never);
  };
  const { C, WETH } = TEST_TOKENS;
  await place('TestPlainToken', C.address, [C.name, C.symbol, C.decimals]);
  await place('TestWrappedNative', WETH.address, []);
  const sovereignPermit = await deploy('SovereignPermit');
  const routerV2 = await deploy('SovereignRouterV2', [WETH.address, sovereignPermit]);
  const account = walletClient.account!;
  const factoryAbi = artifact('PoolFactory').abi;
  const poolAbi = artifact('ConstantProductPool').abi;
  const tokenAbi = artifact('TestToken').abi;
  const pools = [];
  for (const p of V2_POOLS) {
    const a = TEST_TOKENS[p.a];
    const b = TEST_TOKENS[p.b];
    await send(
      await walletClient.writeContract({ address: factory, abi: factoryAbi, functionName: 'createPool', args: [a.address, b.address, 30] }),
    );
    const pool = (await publicClient.readContract({
      address: factory,
      abi: factoryAbi,
      functionName: 'getPool',
      args: [a.address, b.address, 30],
    })) as Address;
    const units = {
      [getAddress(a.address)]: parseUnits(p.amountA, a.decimals),
      [getAddress(b.address)]: parseUnits(p.amountB, b.decimals),
    };
    for (const [address, amount] of Object.entries(units)) {
      if (getAddress(address) === getAddress(WETH.address))
        await send(await walletClient.sendTransaction({ to: WETH.address, value: amount }));
      else
        await send(
          await walletClient.writeContract({
            address: address as Address,
            abi: tokenAbi,
            functionName: 'mint',
            args: [account.address, amount],
          }),
        );
      await send(
        await walletClient.writeContract({ address: address as Address, abi: tokenAbi, functionName: 'approve', args: [pool, amount] }),
      );
    }
    const token0 = getAddress((await publicClient.readContract({ address: pool, abi: poolAbi, functionName: 'token0' })) as Address);
    const token1 = token0 === getAddress(a.address) ? getAddress(b.address) : getAddress(a.address);
    await send(
      await walletClient.writeContract({
        address: pool,
        abi: poolAbi,
        functionName: 'mint',
        args: [account.address, units[token0], units[token1]],
      }),
    );
    pools.push({ label: p.label, pool, feeBps: 30, token0, token1 });
  }
  return { routerV2, sovereignPermit, wrappedNative: WETH.address, v2Pools: pools };
}

const PLAIN_FUNDING = '10000';

async function fundPlain(address: Address) {
  const { publicClient, walletClient } = clients();
  await assertStandIn(publicClient);
  const hash = await walletClient.writeContract({
    address: TEST_TOKENS.C.address,
    abi: artifact('TestPlainToken').abi,
    functionName: 'mint',
    args: [address, parseUnits(PLAIN_FUNDING, TEST_TOKENS.C.decimals)],
  });
  await publicClient.waitForTransactionReceipt({ hash });
  console.log(`funded ${address}: ${PLAIN_FUNDING} ${TEST_TOKENS.C.name}`);
}

async function fundSpam(address: Address) {
  const { publicClient, walletClient } = clients();
  await assertStandIn(publicClient);
  const hash = await walletClient.writeContract({
    address: TEST_TOKENS.DROP.address,
    abi: artifact('TestToken').abi,
    functionName: 'mint',
    args: [address, parseUnits(SPAM_FUNDING, TEST_TOKENS.DROP.decimals)],
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  console.log(`sent ${address}: ${SPAM_FUNDING} ${TEST_TOKENS.DROP.name}, unasked, in ${receipt.transactionHash}`);
}

async function fund(address: Address) {
  const { publicClient, walletClient } = clients();
  await assertStandIn(publicClient);
  await publicClient.request({ method: 'anvil_setBalance', params: [address, toHex(parseUnits('10', 18))] } as never);
  const abi = artifact('TestToken').abi;
  for (const t of [TEST_TOKENS.A, TEST_TOKENS.B]) {
    const hash = await walletClient.writeContract({
      address: t.address,
      abi,
      functionName: 'mint',
      args: [address, parseUnits('10000', t.decimals)],
    });
    await publicClient.waitForTransactionReceipt({ hash });
  }
  console.log(`funded ${address}: 10 TEST ETH, 10000 ${TEST_TOKENS.A.name}, 10000 ${TEST_TOKENS.B.name}`);
}

async function fundStable(address: Address) {
  const { publicClient, walletClient } = clients();
  await assertStandIn(publicClient);
  await publicClient.request({ method: 'anvil_setBalance', params: [address, '0x0'] } as never);
  const hash = await walletClient.writeContract({
    address: TEST_TOKENS.USD.address,
    abi: artifact('TestToken').abi,
    functionName: 'mint',
    args: [address, parseUnits(STABLE_ONLY_FUNDING, TEST_TOKENS.USD.decimals)],
  });
  await publicClient.waitForTransactionReceipt({ hash });
  console.log(`funded ${address}: ${STABLE_ONLY_FUNDING} ${TEST_TOKENS.USD.name} only, no TEST ETH`);
}

const VENUE_FUNDING = '100';
async function fundVenue(address: Address) {
  const { publicClient, walletClient } = clients();
  await assertStandIn(publicClient);
  await publicClient.request({ method: 'anvil_setBalance', params: [address, toHex(parseUnits('10', 18))] } as never);
  const hash = await walletClient.writeContract({
    address: TEST_TOKENS.USD.address,
    abi: artifact('TestToken').abi,
    functionName: 'mint',
    args: [address, parseUnits(VENUE_FUNDING, TEST_TOKENS.USD.decimals)],
  });
  await publicClient.waitForTransactionReceipt({ hash });
  console.log(`funded ${address}: 10 TEST ETH, ${VENUE_FUNDING} ${TEST_TOKENS.USD.name}`);
}

export const POSITIONS_FUNDING = { lendingCollateral: '25', venueQuote: '40' } as const;

async function fundPositions(address: Address, recordPath: string) {
  const { publicClient, walletClient } = clients();
  await assertStandIn(publicClient);
  const record = JSON.parse(readFileSync(recordPath, 'utf8')) as {
    lendingMarket?: Address;
    venue?: Address;
  };
  if (!record.lendingMarket || !record.venue)
    throw new Error('this TEST chain has no lending market or venue: stop the chain and start it again to reseed it');
  const tokenAbi = artifact('TestToken').abi;
  const sent = async (hash: Hex, what: string) => {
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    if (receipt.status !== 'success') throw new Error(`${what} failed: ${hash}`);
  };
  const gasBefore = await publicClient.getBalance({ address });
  await publicClient.request({ method: 'anvil_impersonateAccount', params: [address] } as never);
  await publicClient.request({ method: 'anvil_setBalance', params: [address, toHex(parseUnits('1', 18))] } as never);
  try {
    const as = { account: address, chain: walletClient.chain } as const;
    const A = TEST_TOKENS.A;
    const USD = TEST_TOKENS.USD;
    const collateral = parseUnits(POSITIONS_FUNDING.lendingCollateral, A.decimals);
    await sent(
      await walletClient.writeContract({ address: A.address, abi: tokenAbi, functionName: 'mint', args: [address, collateral] }),
      'mint TEST Token A',
    );
    await sent(
      await walletClient.writeContract({
        ...as,
        address: A.address,
        abi: tokenAbi,
        functionName: 'approve',
        args: [record.lendingMarket, collateral],
      }),
      'approve the lending market',
    );
    await sent(
      await walletClient.writeContract({
        ...as,
        address: record.lendingMarket,
        abi: artifact('IsolatedLendingMarket').abi,
        functionName: 'depositCollateral',
        args: [collateral],
      }),
      'deposit collateral',
    );
    const quoteUnits = parseUnits(POSITIONS_FUNDING.venueQuote, USD.decimals);
    await sent(
      await walletClient.writeContract({ address: USD.address, abi: tokenAbi, functionName: 'mint', args: [address, quoteUnits] }),
      'mint TEST USD',
    );
    await sent(
      await walletClient.writeContract({
        ...as,
        address: USD.address,
        abi: tokenAbi,
        functionName: 'approve',
        args: [record.venue, quoteUnits],
      }),
      'approve the venue',
    );
    await sent(
      await walletClient.writeContract({
        ...as,
        address: record.venue,
        abi: artifact('SovereignVenue').abi,
        functionName: 'deposit',
        args: [0n, parseUnits(POSITIONS_FUNDING.venueQuote, 18)],
      }),
      'deposit into the venue',
    );
  } finally {
    await publicClient.request({ method: 'anvil_stopImpersonatingAccount', params: [address] } as never);
    await publicClient.request({ method: 'anvil_setBalance', params: [address, toHex(gasBefore)] } as never);
  }
  console.log(
    `positions for ${address}: ${POSITIONS_FUNDING.lendingCollateral} ${TEST_TOKENS.A.name} as collateral in ${record.lendingMarket}, ${POSITIONS_FUNDING.venueQuote} ${TEST_TOKENS.USD.name} in the venue ${record.venue}`,
  );
}

async function ensureResetTokenParts(
  { publicClient, walletClient }: Clients,
  out: string,
  factory: Address,
): Promise<{ resetToken: Address; resetPool: Address } | null> {
  const record = JSON.parse(readFileSync(out, 'utf8')) as { resetToken?: Address; resetPool?: Address };
  if (record.resetToken && record.resetPool) {
    const code = await publicClient.getCode({ address: record.resetToken });
    if (code && code !== '0x') return null;
  }
  const send = async (hash: Hex) => {
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    if (receipt.status !== 'success') throw new Error(`transaction failed: ${hash}`);
    return receipt;
  };
  const reset = TEST_TOKENS.RESET;
  const b = TEST_TOKENS.B;
  const resetArtifact = artifact('TestResetToken');
  const deployed = (
    await send(
      await walletClient.deployContract({
        abi: resetArtifact.abi,
        bytecode: resetArtifact.bytecode,
        args: [reset.name, reset.symbol, reset.decimals],
      }),
    )
  ).contractAddress as Address;
  const code = await publicClient.getCode({ address: deployed });
  await publicClient.request({ method: 'anvil_setCode', params: [reset.address, code] } as never);
  const factoryAbi = artifact('LiquidityFactory').abi;
  const poolAbi = artifact('LiquidityPool').abi;
  const tokenAbi = artifact('TestToken').abi;
  const account = walletClient.account!;
  await send(
    await walletClient.writeContract({
      address: factory,
      abi: factoryAbi,
      functionName: 'createPool',
      args: [reset.address, b.address, 30],
    }),
  );
  const resetPool = (await publicClient.readContract({
    address: factory,
    abi: factoryAbi,
    functionName: 'getPool',
    args: [reset.address, b.address, 30],
  })) as Address;
  const units = {
    [getAddress(reset.address)]: parseUnits('100000', reset.decimals),
    [getAddress(b.address)]: parseUnits('100000', b.decimals),
  };
  for (const [address, amount] of Object.entries(units)) {
    const abi = getAddress(address) === getAddress(reset.address) ? resetArtifact.abi : tokenAbi;
    await send(
      await walletClient.writeContract({ address: address as Address, abi, functionName: 'mint', args: [account.address, amount] }),
    );
    await send(await walletClient.writeContract({ address: address as Address, abi, functionName: 'approve', args: [resetPool, amount] }));
  }
  const token0 = getAddress((await publicClient.readContract({ address: resetPool, abi: poolAbi, functionName: 'token0' })) as Address);
  const token1 = token0 === getAddress(reset.address) ? getAddress(b.address) : getAddress(reset.address);
  await send(
    await walletClient.writeContract({
      address: resetPool,
      abi: poolAbi,
      functionName: 'mint',
      args: [account.address, units[token0], units[token1]],
    }),
  );
  writeFileSync(
    out,
    `${JSON.stringify({ ...JSON.parse(readFileSync(out, 'utf8')), tokens: TEST_TOKENS, resetToken: reset.address, resetPool }, null, 2)}\n`,
  );
  return { resetToken: reset.address, resetPool };
}

async function ensureDollarCoinParts(
  { publicClient, walletClient }: Clients,
  out: string,
  factory: Address,
): Promise<{ usdcToken: Address; usdcPool: Address } | null> {
  const record = JSON.parse(readFileSync(out, 'utf8')) as { usdcToken?: Address; usdcPool?: Address };
  if (record.usdcToken && record.usdcPool) {
    const code = await publicClient.getCode({ address: record.usdcToken });
    if (code && code !== '0x') return null;
  }
  const send = async (hash: Hex) => {
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    if (receipt.status !== 'success') throw new Error(`transaction failed: ${hash}`);
    return receipt;
  };
  const usdc = TEST_TOKENS.USDC;
  const usd = TEST_TOKENS.USD;
  const tokenAbi = artifact('TestToken').abi;
  const token = artifact('TestToken');
  const deployed = (
    await send(
      await walletClient.deployContract({ abi: token.abi, bytecode: token.bytecode, args: [usdc.name, usdc.symbol, usdc.decimals] }),
    )
  ).contractAddress as Address;
  const code = await publicClient.getCode({ address: deployed });
  await publicClient.request({ method: 'anvil_setCode', params: [usdc.address, code] } as never);
  const factoryAbi = artifact('LiquidityFactory').abi;
  const poolAbi = artifact('LiquidityPool').abi;
  const account = walletClient.account!;
  await send(
    await walletClient.writeContract({
      address: factory,
      abi: factoryAbi,
      functionName: 'createPool',
      args: [usdc.address, usd.address, 30],
    }),
  );
  const usdcPool = (await publicClient.readContract({
    address: factory,
    abi: factoryAbi,
    functionName: 'getPool',
    args: [usdc.address, usd.address, 30],
  })) as Address;
  const units = {
    [getAddress(usdc.address)]: parseUnits('100000', usdc.decimals),
    [getAddress(usd.address)]: parseUnits('100000', usd.decimals),
  };
  for (const [address, amount] of Object.entries(units)) {
    await send(
      await walletClient.writeContract({
        address: address as Address,
        abi: tokenAbi,
        functionName: 'mint',
        args: [account.address, amount],
      }),
    );
    await send(
      await walletClient.writeContract({ address: address as Address, abi: tokenAbi, functionName: 'approve', args: [usdcPool, amount] }),
    );
  }
  const token0 = getAddress((await publicClient.readContract({ address: usdcPool, abi: poolAbi, functionName: 'token0' })) as Address);
  const token1 = token0 === getAddress(usdc.address) ? getAddress(usd.address) : getAddress(usdc.address);
  await send(
    await walletClient.writeContract({
      address: usdcPool,
      abi: poolAbi,
      functionName: 'mint',
      args: [account.address, units[token0], units[token1]],
    }),
  );
  writeFileSync(
    out,
    `${JSON.stringify({ ...JSON.parse(readFileSync(out, 'utf8')), tokens: TEST_TOKENS, usdcToken: usdc.address, usdcPool }, null, 2)}\n`,
  );
  return { usdcToken: usdc.address, usdcPool };
}

const USDC_FUNDING = '25';
async function fundUsdc(address: Address) {
  const { publicClient, walletClient } = clients();
  await assertStandIn(publicClient);
  const hash = await walletClient.writeContract({
    address: TEST_TOKENS.USDC.address,
    abi: artifact('TestToken').abi,
    functionName: 'mint',
    args: [address, parseUnits(USDC_FUNDING, TEST_TOKENS.USDC.decimals)],
  });
  await publicClient.waitForTransactionReceipt({ hash });
  console.log(`funded ${address}: ${USDC_FUNDING} ${TEST_TOKENS.USDC.name}`);
}

async function ensureSwapPaymasterParts({ publicClient, walletClient }: Clients, out: string): Promise<Address | null> {
  const record = JSON.parse(readFileSync(out, 'utf8')) as { swapPaymaster?: Address };
  if (record.swapPaymaster) {
    const code = await publicClient.getCode({ address: record.swapPaymaster });
    if (code && code !== '0x') return null;
  }
  const a = artifact('ScopedPaymaster');
  const hash = await walletClient.deployContract({
    abi: a.abi,
    bytecode: a.bytecode,
    args: [TEST_ENTRYPOINT, walletClient.account!.address],
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success' || !receipt.contractAddress) throw new Error(`swap paymaster deploy failed: ${hash}`);
  const fundHash = await walletClient.sendTransaction({ to: receipt.contractAddress, value: parseUnits('1', 18) });
  const fundReceipt = await publicClient.waitForTransactionReceipt({ hash: fundHash });
  if (fundReceipt.status !== 'success') throw new Error(`swap paymaster fund failed: ${fundHash}`);
  writeFileSync(out, `${JSON.stringify({ ...JSON.parse(readFileSync(out, 'utf8')), swapPaymaster: receipt.contractAddress }, null, 2)}\n`);
  return receipt.contractAddress;
}

async function fundReset(address: Address) {
  const { publicClient, walletClient } = clients();
  await assertStandIn(publicClient);
  await publicClient.request({ method: 'anvil_setBalance', params: [address, toHex(parseUnits('10', 18))] } as never);
  const hash = await walletClient.writeContract({
    address: TEST_TOKENS.RESET.address,
    abi: artifact('TestResetToken').abi,
    functionName: 'mint',
    args: [address, parseUnits('10000', TEST_TOKENS.RESET.decimals)],
  });
  await publicClient.waitForTransactionReceipt({ hash });
  console.log(`funded ${address}: 10 TEST ETH, 10000 ${TEST_TOKENS.RESET.name}`);
}

const [command, arg, kind, recordPath] = process.argv.slice(2);
if (command === 'seed' && arg) await seed(arg);
else if (command === 'fund' && arg && kind === 'stable') await fundStable(getAddress(arg));
else if (command === 'fund' && arg && kind === 'spam') await fundSpam(getAddress(arg));
else if (command === 'fund' && arg && kind === 'venue') await fundVenue(getAddress(arg));
else if (command === 'fund' && arg && kind === 'plain') await fundPlain(getAddress(arg));
else if (command === 'fund' && arg && kind === 'reset') await fundReset(getAddress(arg));
else if (command === 'fund' && arg && kind === 'usdc') await fundUsdc(getAddress(arg));
else if (command === 'fund' && arg && kind === 'positions' && recordPath) await fundPositions(getAddress(arg), recordPath);
else if (command === 'fund' && arg && kind === undefined) await fund(getAddress(arg));
else
  throw new Error(
    'usage: seed-test-chain.ts seed <record.json> | fund <address> [stable|spam|venue|plain|reset|usdc] | fund <address> positions <record.json>',
  );
