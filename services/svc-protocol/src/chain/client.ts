import { createPublicClient, decodeFunctionResult, defineChain, encodeFunctionData, getContractError, http } from 'viem';
import type { Abi, BaseError } from 'viem';
import type { Address, Hex, PublicClient } from 'viem';
import { accountFactoryAbi, smartAccountAbi } from './abi.js';
import { factoryAbi, poolAbi } from '../amm/abi.js';
import { erc20ReadAbi, tokenFactoryAbi } from './abi.js';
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

export interface ChainConfig {
  readonly chainId: number;
  readonly rpcUrl: string;
  readonly entryPoint: Address;
  readonly factory: Address;
  readonly implementation: Address;
  readonly tokenFactory?: Address;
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

  async assertChainId(): Promise<number> {
    const observed = await this.#read('assertChainId', 'chain.chainId', async () => this.client.getChainId());
    if (observed !== this.config.chainId) {
      throw chainIdMismatchRefusal(this.config.rpcUrl, this.config.chainId, observed);
    }
    return observed;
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
