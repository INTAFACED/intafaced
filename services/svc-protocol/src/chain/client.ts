import { createPublicClient, decodeFunctionResult, defineChain, encodeFunctionData, getAddress, getContractError, http } from 'viem';
import type { Abi, BaseError } from 'viem';
import type { Address, Hex, PublicClient } from 'viem';
import { accountFactoryAbi, smartAccountAbi } from './abi.js';
import { factoryAbi, poolAbi } from '../amm/abi.js';
import { erc20ApprovalAbi, erc20ApprovalEvent, erc20ReadAbi, tokenFactoryAbi } from './abi.js';
import {
  ChainUnavailableError,
  chainIdMismatchRefusal,
  classifyChainError,
  isZeroAddress,
  publicRefusalText,
  ZERO_ADDRESS,
} from './availability.js';
import type { TokenParams } from '../launch/params.js';
import { withSpan } from '../tracing.js';
import { isExecutionRevert } from './revert.js';
import { readGasPrice, type GasPercentileSetting, type GasPriceQuote } from './gas-price.js';

export interface ChainConfig {
  readonly chainId: number;
  readonly rpcUrl: string;
  readonly entryPoint: Address;
  readonly factory: Address;
  readonly implementation: Address;
  readonly tokenFactory?: Address;
  readonly bundlerUrl?: string;
}

export interface PoolReserves {
  readonly reserve0: bigint;
  readonly reserve1: bigint;
  readonly blockTimestampLast: number;
}

export interface ChainStatus {
  readonly reachable: boolean;
  readonly configuredChainId: number;
  readonly observedChainId: number | null;
  readonly blockNumber: string | null;
  readonly suiteConfigured: boolean;
  readonly suiteDeployed: boolean;
  readonly tokenFactoryConfigured: boolean;
  readonly tokenFactoryDeployed: boolean;
  readonly refusalCode: string | null;
  readonly reason: string | null;
  readonly expectedChainId: number | null;
  readonly actualChainId: number | null;
}

export const TOKEN_READ_GAS = 100_000n;

export class ProtocolChain {
  readonly client: PublicClient;

  /**
   * The launch factory, with absence spelled exactly one way.
   *
   * `env.ts` defaults it to the zero address on purpose — a loud zero rather
   * than a plausible-looking address — and an omitted config field means the
   * same thing. Collapsing both here means every caller below has one check to
   * make instead of two.
   */
  readonly tokenFactory: Address;

  constructor(readonly config: ChainConfig) {
    this.tokenFactory = config.tokenFactory ?? (ZERO_ADDRESS as Address);
    const chain = defineChain({
      id: config.chainId,
      name: `intafaced-protocol-${config.chainId}`,
      nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
      rpcUrls: { default: { http: [config.rpcUrl] } },
    });
    // External: The block number is never cached (viem keeps it for the polling interval, about 4 s, by default). Reads pin to it,
    // so a cached one made a contract, an approval or an owner change mined a moment ago read as absent, and /ready
    // answered from it with the node down (#7192).
    this.client = createPublicClient({ chain, transport: http(config.rpcUrl), cacheTime: 0 }) as PublicClient;
  }

  async #read<T>(what: string, span: string, fn: () => Promise<T>): Promise<T> {
    try {
      return await withSpan(span, fn);
    } catch (err) {
      throw classifyChainError(err, what, this.config.rpcUrl);
    }
  }

  async #tokenView<T>(token: Address, abi: Abi, functionName: string, args: readonly unknown[] = [], blockNumber?: bigint): Promise<T> {
    const request = { abi, functionName, args } as Parameters<typeof encodeFunctionData>[0];
    try {
      const { data } = await this.client.call({
        to: token,
        data: encodeFunctionData(request),
        gas: TOKEN_READ_GAS,
        ...(blockNumber === undefined ? {} : { blockNumber }),
      });
      return decodeFunctionResult({ abi, functionName, args, data: data ?? '0x' } as Parameters<typeof decodeFunctionResult>[0]) as T;
    } catch (err) {
      throw getContractError(err as BaseError, { abi, address: token, args: [...args], functionName });
    }
  }

  async isDeployed(address: Address): Promise<boolean> {
    return this.#read('isDeployed', 'chain.isDeployed', async () => {
      const code = await this.client.getCode({ address });
      return code !== undefined && code !== '0x';
    });
  }

  async predictAddressOnChain(owner: Address, userSalt: Hex): Promise<Address> {
    return this.#read('predictAddressOnChain', 'chain.getAddress', async () =>
      this.client.readContract({
        address: this.config.factory,
        abi: accountFactoryAbi,
        functionName: 'getAddress',
        args: [owner, userSalt],
      }),
    );
  }

  async sessionEpoch(account: Address): Promise<bigint> {
    return this.#read('sessionEpoch', 'chain.sessionEpoch', async () =>
      this.client.readContract({ address: account, abi: smartAccountAbi, functionName: 'sessionEpoch' }),
    );
  }

  async poolReserves(pool: Address): Promise<PoolReserves> {
    return this.#read('poolReserves', 'chain.getReserves', async () => {
      const [reserve0, reserve1, blockTimestampLast] = await this.client.readContract({
        address: pool,
        abi: poolAbi,
        functionName: 'getReserves',
      });
      return { reserve0, reserve1, blockTimestampLast: Number(blockTimestampLast) };
    });
  }

  async poolToken0(pool: Address): Promise<Address> {
    return this.#read('poolToken0', 'chain.token0', async () =>
      this.client.readContract({ address: pool, abi: poolAbi, functionName: 'token0' }),
    );
  }

  async poolToken1(pool: Address): Promise<Address> {
    return this.#read('poolToken1', 'chain.token1', async () =>
      this.client.readContract({ address: pool, abi: poolAbi, functionName: 'token1' }),
    );
  }

  async poolFeeBps(pool: Address): Promise<number> {
    return this.#read('poolFeeBps', 'chain.feeBps', async () =>
      this.client.readContract({ address: pool, abi: poolAbi, functionName: 'feeBps' }).then(Number),
    );
  }

  async blockTimestamp(blockNumber: bigint): Promise<Date> {
    return this.#read('blockTimestamp', 'chain.getBlock', async () => {
      const block = await this.client.getBlock({ blockNumber });
      return new Date(Number(block.timestamp) * 1000);
    });
  }

  async genesisHash(): Promise<Hex> {
    return this.#read('genesisHash', 'chain.getBlock', async () => {
      const block = await this.client.getBlock({ blockNumber: 0n });
      if (!block.hash) throw new Error('block 0 has no hash');
      return block.hash.toLowerCase() as Hex;
    });
  }

  async headBlock(): Promise<bigint> {
    return this.#read('headBlock', 'chain.blockNumber', async () => this.client.getBlockNumber());
  }

  async factoryPools(factory: Address, limit: number, blockNumber: bigint): Promise<Address[]> {
    return this.#read('factoryPools', 'chain.allPools', async () => {
      const length = await this.client.readContract({ address: factory, abi: factoryAbi, functionName: 'allPoolsLength', blockNumber });
      const count = Number(length < BigInt(limit) ? length : BigInt(limit));
      return Promise.all(
        Array.from({ length: count }, (_, index) =>
          this.client.readContract({ address: factory, abi: factoryAbi, functionName: 'allPools', args: [BigInt(index)], blockNumber }),
        ),
      );
    });
  }

  async poolSnapshot(
    pool: Address,
    blockNumber: bigint,
  ): Promise<{ token0: Address; token1: Address; feeBps: number; reserve0: bigint; reserve1: bigint; blockTimestampLast: number }> {
    return this.#read('poolSnapshot', 'chain.poolSnapshot', async () => {
      const [token0, token1, feeBps, [reserve0, reserve1, blockTimestampLast]] = await Promise.all([
        this.client.readContract({ address: pool, abi: poolAbi, functionName: 'token0', blockNumber }),
        this.client.readContract({ address: pool, abi: poolAbi, functionName: 'token1', blockNumber }),
        this.client.readContract({ address: pool, abi: poolAbi, functionName: 'feeBps', blockNumber }),
        this.client.readContract({ address: pool, abi: poolAbi, functionName: 'getReserves', blockNumber }),
      ]);
      return { token0, token1, feeBps: Number(feeBps), reserve0, reserve1, blockTimestampLast: Number(blockTimestampLast) };
    });
  }

  async tokenBasics(token: Address): Promise<{ name: string; symbol: string; decimals: number }> {
    return this.#read('tokenBasics', 'chain.tokenBasics', async () => {
      const [name, symbol, decimals] = await Promise.all([
        this.#tokenView<string>(token, erc20ReadAbi, 'name'),
        this.#tokenView<string>(token, erc20ReadAbi, 'symbol'),
        this.#tokenView<number>(token, erc20ReadAbi, 'decimals'),
      ]);
      return { name, symbol, decimals: Number(decimals) };
    });
  }

  async predictTokenAddressOnChain(creator: Address, userSalt: Hex, params: TokenParams): Promise<Address> {
    return this.#read('predictTokenAddressOnChain', 'chain.tokenGetAddress', async () =>
      this.client.readContract({
        address: this.tokenFactory,
        abi: tokenFactoryAbi,
        functionName: 'getAddress',
        args: [creator, userSalt, params],
      }),
    );
  }

  async tokenInitCodeOnChain(params: TokenParams): Promise<Hex> {
    return this.#read('tokenInitCodeOnChain', 'chain.tokenInitCode', async () =>
      this.client.readContract({ address: this.tokenFactory, abi: tokenFactoryAbi, functionName: 'initCode', args: [params] }),
    );
  }

  async tokenAllowance(token: Address, owner: Address, spender: Address): Promise<{ value: bigint; blockNumber: bigint }> {
    return this.#read('tokenAllowance', 'chain.tokenAllowance', async () => {
      const blockNumber = await this.client.getBlockNumber();
      const value = await this.#tokenView<bigint>(token, erc20ApprovalAbi, 'allowance', [owner, spender], blockNumber);
      return { value, blockNumber };
    });
  }

  async approvalSpenders(
    tokens: readonly Address[],
    owner: Address,
    fromBlock: bigint,
    toBlock: bigint,
  ): Promise<Array<{ token: Address; spender: Address }>> {
    return this.#read('approvalSpenders', 'chain.approvalLogs', async () => {
      const logs = await this.client.getLogs({
        address: [...tokens],
        event: erc20ApprovalEvent,
        args: { owner },
        fromBlock,
        toBlock,
      });
      const found = new Map<string, { token: Address; spender: Address }>();
      for (const log of logs) {
        const spender = log.args.spender;
        if (!spender) continue;
        found.set(`${log.address.toLowerCase()}:${spender.toLowerCase()}`, {
          token: getAddress(log.address),
          spender: getAddress(spender),
        });
      }
      return [...found.values()];
    });
  }

  async tokenBalanceAt(token: Address, holder: Address, blockNumber: bigint): Promise<bigint> {
    return this.#read('tokenBalanceAt', 'chain.tokenBalanceAt', async () =>
      this.#tokenView<bigint>(token, erc20ReadAbi, 'balanceOf', [holder], blockNumber),
    );
  }

  async allowanceAt(token: Address, owner: Address, spender: Address, blockNumber: bigint): Promise<bigint | null> {
    return this.#read('allowanceAt', 'chain.allowanceAt', async () => {
      try {
        return await this.#tokenView<bigint>(token, erc20ApprovalAbi, 'allowance', [owner, spender], blockNumber);
      } catch (err) {
        if (isExecutionRevert(err)) return null;
        throw err;
      }
    });
  }

  async directApproveReverts(token: Address, owner: Address, spender: Address, amount: bigint): Promise<boolean> {
    return this.#read('directApproveReverts', 'chain.directApproveReverts', async () => {
      try {
        const { result } = await this.client.simulateContract({
          address: token,
          abi: erc20ApprovalAbi,
          functionName: 'approve',
          args: [spender, amount],
          account: owner,
        });
        return result === false;
      } catch (err) {
        if (isExecutionRevert(err)) return true;
        throw err;
      }
    });
  }

  async paymasterFunded(address: Address): Promise<boolean> {
    return this.#read('paymasterFunded', 'chain.paymasterFunded', async () => {
      const [code, balance] = await Promise.all([this.client.getCode({ address }), this.client.getBalance({ address })]);
      return Boolean(code && code !== '0x' && balance > 0n);
    });
  }

  async probeCapabilities(timeoutMs: number | undefined): Promise<{
    pendingTag: boolean | null;
    bundlerReachable: boolean | null;
    paymasterFunded: null;
  }> {
    let pendingTag: boolean | null = null;
    try {
      const pending: unknown = await this.client.getBlock({ blockTag: 'pending' });
      const shaped = !!pending && typeof pending === 'object' && typeof (pending as { timestamp?: unknown }).timestamp === 'bigint';
      pendingTag = shaped ? true : null;
    } catch (err) {
      for (let link: unknown = err, depth = 0; link && typeof link === 'object' && depth < 8; depth += 1) {
        const code = (link as { code?: unknown }).code;
        if (code === -32601 || code === -32602) pendingTag = false;
        link = (link as { cause?: unknown }).cause;
      }
    }
    let bundlerReachable: boolean | null = null;
    const bundlerUrl = this.config.bundlerUrl;
    if (bundlerUrl && timeoutMs !== undefined) {
      try {
        const response = await fetch(bundlerUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_supportedEntryPoints', params: [] }),
          signal: AbortSignal.timeout(timeoutMs),
        });
        const body: unknown = response.ok ? await response.json().catch(() => null) : null;
        const result = body && typeof body === 'object' ? (body as { result?: unknown; error?: unknown }) : null;
        bundlerReachable = !!result && result.error === undefined && Array.isArray(result.result);
      } catch {
        bundlerReachable = false;
      }
    }
    return { pendingTag, bundlerReachable, paymasterFunded: null };
  }

  async assertChainId(): Promise<number> {
    const observed = await this.#read('assertChainId', 'chain.chainId', async () => this.client.getChainId());
    if (observed !== this.config.chainId) {
      throw chainIdMismatchRefusal(this.config.rpcUrl, this.config.chainId, observed);
    }
    return observed;
  }

  async gasPrice(setting: GasPercentileSetting, asOf: Date = new Date()): Promise<GasPriceQuote> {
    return readGasPrice(this.client, setting, asOf, this.config.chainId, this.config.rpcUrl);
  }

  async status(): Promise<ChainStatus> {
    const suiteConfigured = !isZeroAddress(this.config.factory) && !isZeroAddress(this.config.implementation);
    const tokenFactoryConfigured = !isZeroAddress(this.tokenFactory);

    try {
      const observedChainId = await this.assertChainId();
      const blockNumber = await this.#read('blockNumber', 'chain.blockNumber', async () => this.client.getBlockNumber());
      const suiteDeployed =
        suiteConfigured && (await this.isDeployed(this.config.factory)) && (await this.isDeployed(this.config.implementation));
      const tokenFactoryDeployed = tokenFactoryConfigured && (await this.isDeployed(this.tokenFactory));
      return {
        reachable: true,
        configuredChainId: this.config.chainId,
        observedChainId,
        blockNumber: blockNumber.toString(),
        suiteConfigured,
        suiteDeployed,
        tokenFactoryConfigured,
        tokenFactoryDeployed,
        refusalCode: null,
        reason: null,
        expectedChainId: null,
        actualChainId: null,
      };
    } catch (err) {
      const refusal = err instanceof ChainUnavailableError ? err : classifyChainError(err, 'status', this.config.rpcUrl);
      return {
        reachable: false,
        configuredChainId: this.config.chainId,
        observedChainId: null,
        blockNumber: null,
        suiteConfigured,
        suiteDeployed: false,
        tokenFactoryConfigured,
        tokenFactoryDeployed: false,
        refusalCode: refusal.code,
        reason: publicRefusalText(refusal),
        expectedChainId: refusal.expectedChainId,
        actualChainId: refusal.actualChainId,
      };
    }
  }
}
