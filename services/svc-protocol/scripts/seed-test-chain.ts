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

/** PUBLIC, WELL-KNOWN, WORTHLESS: anvil's own default mnemonic (account #0 is the TEST deployer). */
const PUBLIC_ANVIL_DEV_MNEMONIC = 'test test test test test test test test test test test junk';

/** Fixed TEST token addresses the journeys read rows by (apps/customer/tests/real-app/dex.mjs). */
export const TEST_TOKENS = {
  A: { address: '0x00000000000000000000000000000000000a11ce', name: 'TEST Token A', symbol: 'TESTA', decimals: 6 },
  B: { address: '0x00000000000000000000000000000000000b0b00', name: 'TEST Token B', symbol: 'TESTB', decimals: 18 },
  THIN: { address: '0x00000000000000000000000000000000000071a0', name: 'TEST Thin', symbol: 'TESTTHIN', decimals: 18 },
  /** The TEST stand-in for a dollar stable token: the stack's reference for USD prices (PROTOCOL_PRICE_USD_TOKENS). */
  USD: { address: '0x000000000000000000000000000000000000d011', name: 'TEST USD', symbol: 'TESTUSD', decimals: 6 },
  /**
   * A second TEST stable token, allowlisted to pay network fees but with an oracle mark that is stale on purpose
   * (J-dex-protocol-02 #11): it trades in no pool, so it is never offered to swap, only to pay a fee and be refused.
   */
  EUR: { address: '0x00000000000000000000000000000000000e0e00', name: 'TEST EUR', symbol: 'TESTEUR', decimals: 6 },
  /**
   * An airdropped TEST token that trades in no pool (J-dex-protocol-04 #7): `fund <address> spam` sends some to a wallet
   * unasked, from the TEST deployer, so the wallet's Activity has a spam row to hide and show.
   */
  DROP: { address: '0x00000000000000000000000000000000000d7090', name: 'TEST Airdrop', symbol: 'TESTDROP', decimals: 18 },
  /**
   * A TEST token with no permit (J-dex-protocol-03 #2, #8): TestPlainToken, which has no EIP-2612 `permit` and no EIP-5267
   * domain, so it needs an approve transaction. It trades against TEST Token A and TEST USD, which gives the journey a
   * three-hop route from TEST Token A to TEST Token B (A, C, USD, B).
   */
  C: { address: '0x00000000000000000000000000000000000c0c00', name: 'TEST Token C', symbol: 'TESTC', decimals: 18 },
  /** TEST wrapped native currency (D-swap-03): router v2 wraps TEST ETH into it around a swap. */
  WETH: { address: '0x0000000000000000000000000000000000e7e700', name: 'TEST Wrapped ETH', symbol: 'TESTWETH', decimals: 18 },
  /**
   * A TEST token whose `approve(spender, nonZero)` reverts when a non-zero allowance already exists (USDT-style reset
   * guard, J-dex-protocol-02 #6): `checkApproval` plans `[approve(0), approve(amount)]` with `resetFirst: true`.
   */
  RESET: { address: '0x0000000000000000000000000000000000007e57', name: 'TEST Reset', symbol: 'TESTRST', decimals: 6 },
} as const;
/**
 * The TEST network-fee relay's parts (RC-dex-protocol-02, J-dex-protocol-02 #11). The relayer submits a person's signed
 * swap and pays its gas in TEST ETH; the two oracle reporters push the fee tokens' marks. All three are addresses with
 * no key, impersonated on this anvil only (anvil_impersonateAccount), so nothing can sign for them anywhere else.
 */
export const TEST_FEE_RELAYER: Address = '0x0000000000000000000000000000000000fee5e1';
export const TEST_ORACLE_REPORTERS: readonly [Address, Address] = [
  '0x00000000000000000000000000000000000a7e0a',
  '0x00000000000000000000000000000000000a7e0b',
];
/**
 * TEST oracle marks, native wei per whole token (1 TEST USD = 0.0004 TEST ETH; 1 TEST EUR = 0.00044 TEST ETH). Labelled
 * TEST: illustrative magnitudes for a stand-in chain, never a live rate.
 */
export const TEST_FEE_MARKS = { USD: 400_000_000_000_000n, EUR: 440_000_000_000_000n } as const;
/** TEST oracle settings: a mark older than a day is stale; the two reporters may differ by at most 1%. */
export const TEST_ORACLE_STALENESS_SECONDS = 86_400;
const TEST_ORACLE_MAX_DISAGREEMENT_BPS = 100;
/** The TEST relay's published markup on the oracle rate: 5% (500 bps), immutable in the deployed relay. */
export const TEST_FEE_MARKUP_BPS = 500;
/**
 * The TEST claim-link escrow's published expiry bounds (D-swap-12, J-dex-protocol-04 #6): a link lasts at least one
 * minute and at most 30 days. Immutable in the deployed escrow. TEST values: one minute keeps a journey's wait short.
 */
export const TEST_CLAIM_EXPIRY_BOUNDS = { min: 60, max: 30 * 86_400 } as const;
/** What `fund <address> spam` sends: an amount of TEST Airdrop nobody asked for. */
const SPAM_FUNDING = '1000';
/** What `fund <address> stable` gives: TEST USD only, and no TEST ETH. */
const STABLE_ONLY_FUNDING = '100';

/** J-dex-protocol-04's "contract address on the TEST chain": any code there makes it a contract. */
export const TEST_CONTRACT: Address = '0x0000000000000000000000000000000000c0ffee';

/**
 * The ERC-4337 v0.7 EntryPoint address the smart account implementation is built for (the Base Sepolia address, as
 * PROTOCOL_ENTRYPOINT_ADDRESS on the stack). The TEST chain has no code there: owner-signed calls go straight to the
 * account, which is all the session-key journeys use (J-dex-protocol-08).
 */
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
  const publicClient = createPublicClient({ chain, transport: http(rpcUrl), pollingInterval: 50 });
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

/**
 * After the seed, blocks come once a second, as on a real network, instead of one per transaction: a swap then reads
 * submitted, confirming and filled in turn. Seeding itself runs on automine so it takes about a second.
 */
async function mineOnInterval(publicClient: ReturnType<typeof clients>['publicClient']) {
  await publicClient.request({ method: 'evm_setAutomine', params: [false] } as never);
  await publicClient.request({ method: 'evm_setIntervalMining', params: [1] } as never);
}

type Clients = ReturnType<typeof clients>;

/** Both TEST reporters push `mark` for `token`, so the fail-closed oracle has two fresh, agreeing reports. */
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
      // A fixed limit, not an estimate: estimated in one block, a report can be mined in the next, where writing the new
      // timestamp costs more than the estimate allowed (seen: OutOfGas on a re-seed). 100,000 covers both writes.
      gas: 100_000n,
    });
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    if (receipt.status !== 'success') throw new Error(`oracle report failed: ${hash}`);
  }
}

/**
 * Makes TEST EUR's two reports stale: their `updatedAt` is set to an hour past the staleness bound before the latest
 * block, written into the oracle's storage on this anvil (feedA is slot 0, feedB slot 1; a Report's `updatedAt` is the
 * word after its price). Then checks the oracle itself now refuses the mark as Stale, so the seed never claims a stale
 * feed the contract would still price.
 */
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

/** TEST ETH for the impersonated relayer and reporters, so they can pay gas on this anvil. */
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
  // Seeded already (the chain kept running across a stack restart): the record still names what is on the node.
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
      // The live fee token's mark is pushed again, so a chain that outlived the staleness bound still prices it.
      await reportMark(clients(), record.oracle!, TEST_TOKENS.USD.address, TEST_FEE_MARKS.USD);
      // A chain seeded before the claim-link escrow existed gets it (and the TEST Airdrop token) now.
      const escrowCode = record.claimEscrow ? await publicClient.getCode({ address: record.claimEscrow }) : undefined;
      if (!escrowCode || escrowCode === '0x') {
        const claimEscrow = await seedClaimLinkParts(clients());
        writeFileSync(out, `${JSON.stringify({ ...record, tokens: TEST_TOKENS, claimEscrow }, null, 2)}\n`);
      }
      // A chain seeded before the smart account factory existed gets it now (J-dex-protocol-08).
      const accounts = await ensureAccountParts(clients(), out);
      if (accounts) console.log(`smart accounts: factory ${accounts.accountFactory}`);
      // A chain seeded before the TEST trading venue existed gets it now (J-dex-protocol-05 #9).
      const venue = await ensureVenueParts(clients(), out);
      if (venue) console.log(`trading venue: ${venue}`);
      // A chain seeded before the P2P escrow existed gets it now (J-p2p-21).
      const p2pEscrow = await ensureP2pEscrow(clients(), out);
      if (p2pEscrow) console.log(`P2P escrow: ${p2pEscrow}`);
      const pqFactory = await ensurePqFactory(clients(), out);
      if (pqFactory) console.log(`post-quantum account factory: ${pqFactory}`);
      // A chain seeded before the TEST lending market existed gets it now (J-dex-protocol-06 #4).
      const lending = await ensureLendingParts(clients(), out);
      if (lending) console.log(`lending market: ${lending}`);
      // A chain seeded before the reset-approval token or swap paymaster existed gets them now (J-dex-protocol-02 #6, #7).
      const reset = await ensureResetTokenParts(clients(), out, record.factory);
      if (reset) console.log(`reset token: ${reset.resetToken}, pool ${reset.resetPool}`);
      const swapPaymaster = await ensureSwapPaymasterParts(clients(), out);
      if (swapPaymaster) console.log(`swap paymaster: ${swapPaymaster}`);
      // A chain seeded before router v2 existed gets it (TEST Token C, TEST Wrapped ETH, their pools) now.
      const current = JSON.parse(readFileSync(out, 'utf8')) as { routerV2?: Address };
      const v2Code = current.routerV2 ? await publicClient.getCode({ address: current.routerV2 }) : undefined;
      if (!v2Code || v2Code === '0x') {
        const v2 = await seedRouterV2Parts(clients(), record.factory);
        writeFileSync(out, `${JSON.stringify({ ...current, tokens: TEST_TOKENS, ...v2 }, null, 2)}\n`);
      }
      // A chain seeded before the liquidity v2 contracts has a v1 factory, whose pools' shares cannot be moved, so no
      // liquidity router is added to it: the liquidity rooms refuse protocol.liquidity_router_unset until it is reseeded.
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

  // TEST tokens at their fixed addresses. A CREATE address cannot be chosen, so each TestToken is deployed once and its
  // runtime code copied to the fixed address. TestToken keeps name, symbol and decimals as immutables, so that code is
  // the whole token: nothing in storage to copy, and the copy answers exactly as the deployment does.
  const token = artifact('TestToken');
  // TEST Airdrop, TEST Token C, TEST Wrapped ETH and TEST Reset are deployed later, so every address seeded before them stays where it was.
  for (const t of Object.values(TEST_TOKENS).filter((entry) => !['TESTDROP', 'TESTC', 'TESTWETH', 'TESTRST'].includes(entry.symbol))) {
    const deployed = await deploy('TestToken', [t.name, t.symbol, t.decimals]);
    const code = await publicClient.getCode({ address: deployed });
    await publicClient.request({ method: 'anvil_setCode', params: [t.address, code] } as never);
  }
  await publicClient.request({ method: 'anvil_setCode', params: [TEST_CONTRACT, '0x00'] } as never);

  // Factory and router: deterministic by the deployer's nonce on a fresh node; the pools by CREATE2 from the factory.
  // The factory is the liquidity v2 one (D-liquidity-01, J-dex-protocol-12): its pools keep the v1 pool's swap, mint,
  // burn and event signatures, so every swap journey reads them as before, and their shares are ERC-20 tokens.
  const factory = await deploy('LiquidityFactory');
  const router = await deploy('SovereignRouter');
  const factoryAbi = artifact('LiquidityFactory').abi;
  const poolAbi = artifact('LiquidityPool').abi;
  const { A, B, THIN, USD, EUR } = TEST_TOKENS;
  const pools = [
    // Two A/B pools, one better: deeper reserves and the lower fee win any quote.
    { label: 'TEST A/B deep 0.30%', a: A, b: B, feeBps: 30, amountA: '1000000', amountB: '1000000' },
    { label: 'TEST A/B shallow 1.00%', a: A, b: B, feeBps: 100, amountA: '50000', amountB: '50000' },
    // A third A/B pool left unsynced on purpose (below): its recorded reserves differ from what it holds, so route options
    // list it "unavailable: stale" (J-dex-protocol-02 #4). Small, so its recorded reserves would never win a quote anyway.
    { label: 'TEST A/B stale 0.50%', a: A, b: B, feeBps: 50, amountA: '10000', amountB: '10000', unsynced: '1000' },
    // A thin token: so little reserve that a price is not honest to show.
    { label: 'TEST A/Thin thin 0.30%', a: A, b: THIN, feeBps: 30, amountA: '0.001', amountB: '0.001' },
    // TEST USD pools, so each TEST token has a USD price on the stack: TEST Token A and TEST Token B each at 1 TEST USD.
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
      // Tokens sent straight to the pool without sync(): its reserves no longer match its holdings. TEST only.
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
  // The network-fee relay (RC-dex-protocol-02): a fail-closed oracle with two TEST reporters, TEST USD freshly marked
  // and TEST EUR marked then made stale, and the relay with its published TEST markup and both tokens allowlisted.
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
  // Last, so every address seeded before it stays where it was.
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
  // Deployed after everything above, so no address seeded before it moves.
  await ensureAccountParts(all, out);
  // After the smart accounts, for the same reason.
  await ensureVenueParts(all, out);
  // After the venue, for the same reason.
  await ensureLendingParts(all, out);
  // After the lending market, for the same reason.
  await ensureP2pEscrow(all, out);
  // After P2P escrow, for the same reason (J-dex-protocol-02 #6, #7).
  await ensureResetTokenParts(all, out, factory);
  await ensureSwapPaymasterParts(all, out);
  await ensurePqFactory(all, out);
  await mineOnInterval(publicClient);
  console.log(`seeded: factory ${factory}, router ${router}, ${seeded.length} TEST pools, fee relay ${feeRelay}`);
}

/**
 * The smart account implementation and its AccountFactory (D-portfolio-wallet-02, J-dex-protocol-08): the accounts whose
 * session keys the Session keys panel lists, grants and revokes. Deployed once per chain and added to the record as
 * `accountFactory` and `accountImplementation`; a chain that already has them keeps them. Returns them, or null when they
 * were there already. Runs on automine, inside the seed.
 */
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

/**
 * The sovereign P2P escrow (RC-p2p-01, J-p2p-21): one SovereignEscrow that holds a TEST seller's TEST USD for one P2P
 * order. It has no owner and no constructor arguments. Deployed once per chain and added to the record as `p2pEscrow`; a
 * chain that already has it keeps it. Returns it, or null when it was there already. Runs on automine.
 */
async function ensureP2pEscrow({ publicClient, walletClient }: Clients, out: string): Promise<Address | null> {
  const record = JSON.parse(readFileSync(out, 'utf8')) as { p2pEscrow?: Address };
  if (record.p2pEscrow) {
    const code = await publicClient.getCode({ address: record.p2pEscrow });
    if (code && code !== '0x') return null;
  }
  const a = artifact('SovereignEscrow');
  const hash = await walletClient.deployContract({ abi: a.abi, bytecode: a.bytecode, args: [] });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success' || !receipt.contractAddress) throw new Error(`P2P escrow deploy failed: ${hash}`);
  writeFileSync(out, `${JSON.stringify({ ...JSON.parse(readFileSync(out, 'utf8')), p2pEscrow: receipt.contractAddress }, null, 2)}\n`);
  return receipt.contractAddress;
}

/** Hyperliquid's CoreWriter address (PqAccount.CORE_WRITER): the TEST stand-in's code is put there. */
export const CORE_WRITER = '0x3333333333333333333333333333333333333333' as Address;
/**
 * How long a new withdrawal address of a post-quantum account waits on this TEST chain (J-wallet-27 #5's "TEST clock"):
 * one minute, the factory's least, so a journey sees the wait end. On any network a person uses it is 48 hours.
 */
export const TEST_PQ_ADDRESS_DELAY_SECONDS = 60n;
/**
 * TEST: the most USDC a post-quantum account on this TEST chain sends out in one UTC day (J-wallet-27 #6, #7): 50 USDC in
 * the venue's 8-decimal wei, small enough for a journey to reach with TEST funds. The deploy of any network a person uses
 * is the owner's, with the owner's limit; the factory refuses none (0).
 */
export const TEST_PQ_DAY_LIMIT_WEI = 50n * 10n ** 8n;

/**
 * The post-quantum account's parts (J-wallet-27): the SLH-DSA verifier and the factory that names it, deployed once per
 * chain and added to the record as `pqVerifier` and `pqFactory`; and the TEST CoreWriter, put at CoreWriter's own address
 * every time, so an account's venue action is logged as on a HyperEVM. A chain whose factory came before the verifier, or
 * before withdrawal addresses, the day's limit or the HyperEVM side (it answers no `verifier()`, `addressDelay()`,
 * `dayLimit()` or `evmUsdc()`), gets a new one. Returns the factory, or null when it was there already. Runs on automine.
 */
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
  // The account's HyperEVM side holds TEST USD, the TEST chain's USDC, which the TEST venue pays a move there in
  // (packages/venue-sim src/core-writer.ts).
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

/** The TEST trading venue's one market: TEST Token A priced in TEST USD (both 6 decimals), no taker fee. */
export const TEST_VENUE_MARKET = { id: 'TEST-A/USD', base: 'A', quote: 'USD', takerFeeBps: 0 } as const;

/**
 * The TEST trading venue (D-bridge-chain-04, J-dex-protocol-05 #9): one SovereignVenue for TEST_VENUE_MARKET, that a TEST
 * wallet deposits its own TEST tokens into and withdraws them from. Deployed once per chain and added to the record as
 * `venue`; a chain that already has it keeps it. Returns it, or null when it was there already. Runs on automine.
 */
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

/**
 * The TEST lending market (D-portfolio-wallet-04, J-dex-protocol-06 #4): one IsolatedLendingMarket, TEST Token A as
 * collateral and TEST USD to borrow, priced by the seed's fail-closed oracle. TEST parameters, illustrative only: 70%
 * maximum loan to value, liquidation at 80% with a 5% bonus, half a loan closable at once, 10% reserve, and a 2% base
 * rate rising 4% to an 80% kink, then 60%. Deployed once per chain and added to the record as `lendingMarket`; a chain
 * that already has it keeps it. Returns it, or null when it was there already. Runs on automine.
 */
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

/**
 * The claim-link escrow (D-swap-12) with its TEST expiry bounds, and the TEST Airdrop token at its fixed address (in no
 * pool). Returns the escrow's address. Runs on automine, inside the seed.
 */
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

/** TEST reserves of router v2's pools (J-dex-protocol-03): 1 TEST Wrapped ETH trades at about 1,000 TEST Token B. */
const V2_POOLS = [
  { label: 'TEST A/C 0.30%', a: 'A', b: 'C', amountA: '100000', amountB: '100000' },
  { label: 'TEST C/USD 0.30%', a: 'C', b: 'USD', amountA: '100000', amountB: '100000' },
  { label: 'TEST WETH/B 0.30%', a: 'WETH', b: 'B', amountA: '100', amountB: '100000' },
] as const;

/**
 * Router v2's TEST parts (D-swap-03, D-swap-intents-01, -02): TEST Token C (no permit) and TEST Wrapped ETH at their
 * fixed addresses, SovereignPermit, SovereignRouterV2 and three TEST pools. Runs on automine, inside the seed. Returns
 * what the record names.
 */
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
  // TestWrappedNative keeps nothing but balances in storage, so its runtime code alone is the whole token.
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

/** What `fund <address> plain` gives: TEST Token C, the token with no permit (J-dex-protocol-03). */
const PLAIN_FUNDING = '10000';

/** TEST Token C for one TEST wallet (J-dex-protocol-03 #2, #8, and the TEST price mover of #4). */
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

/**
 * Sends TEST Airdrop to `address` from the TEST deployer, unasked (J-dex-protocol-04 #7): a token in no pool arriving in a
 * transaction the wallet did not send, which the wallet's Activity counts as spam.
 */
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

/** TEST funding for one TEST wallet: TEST ETH for gas, and TEST Token A and B. Anyone may mint a TestToken. */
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

/**
 * TEST funding for a wallet that holds only a stable token (J-dex-protocol-02 #11): TEST USD and nothing else, its TEST
 * ETH set to zero, so any gas it needs must be paid some other way.
 */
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

/** What `fund <address> venue` gives (J-wallet-09 #3): TEST ETH for gas and TEST USD to deposit into the TEST venue. */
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

/** What `fund <address> positions` puts in place: TEST collateral in the lending market and TEST USD in the venue. */
export const POSITIONS_FUNDING = { lendingCollateral: '25', venueQuote: '40' } as const;

/**
 * A TEST lending position and a TEST venue position for one TEST wallet (J-dex-protocol-06 #4), made as that wallet on
 * this anvil only (anvil_impersonateAccount): TEST Token A minted to it and deposited as collateral in the TEST lending
 * market, and TEST USD minted to it and deposited into the TEST venue. Its TEST ETH is lent for the gas and set back
 * after, so the wallet ends holding exactly what it held, plus the two positions.
 */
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
    // The venue keeps every amount in 18 decimals and pulls the token's own units.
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

/**
 * The TEST reset-approval token (TestResetToken) and its pool with TEST Token B (J-dex-protocol-02 #6). Deployed once
 * per chain and recorded as `resetToken` and `resetPool`; a chain that already has them keeps them. Runs on automine.
 */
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

/**
 * The TEST swap gas paymaster (ScopedPaymaster, J-dex-protocol-02 #7): deployed with a 1 TEST ETH native float so
 * `PROTOCOL_SWAP_PAYMASTER_ADDRESS` (set only when `LOCAL_STACK_PROTOCOL_SWAP_PAYMASTER=on`) reads `sponsored: true`
 * from a real funded contract on the TEST chain. Runs on automine.
 */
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

/** TEST Reset token + TEST ETH for a wallet testing the reset-pair approval branch (J-dex-protocol-02 #6). */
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
else if (command === 'fund' && arg && kind === 'positions' && recordPath) await fundPositions(getAddress(arg), recordPath);
else if (command === 'fund' && arg && kind === undefined) await fund(getAddress(arg));
else
  throw new Error(
    'usage: seed-test-chain.ts seed <record.json> | fund <address> [stable|spam|venue|plain|reset] | fund <address> positions <record.json>',
  );
