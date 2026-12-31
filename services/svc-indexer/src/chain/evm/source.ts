import { createPublicClient, defineChain, http } from 'viem';
import type { Address, Hex, PublicClient } from 'viem';
import { assertValidBlock, type BlockAtOptions, type ChainBlock, type ChainHead, type ChainSource, type ChainToken } from '../source.js';
import { decodeVenueLogs, type RawLog } from './decode.js';
import { ChainUnavailableError, classifyChainError, isBlockNotFound, isZeroAddress, rpcUrlForShow } from './availability.js';
import { localFeeReader, localHistory, type LocalFee } from './local-fee.js';
import { readBlockTransactions, transactionHashes } from './explorer-txs.js';
import { readBlockInternal, TraceAttempts } from './internal-txs.js';
import { readAccount } from './address-state.js';
import { TOKEN_READS_PER_BLOCK, TokenMetaReader } from './token-meta.js';
import { transferOf } from '../../explorer/address.js';
import { withSpan } from '../../tracing.js';

export interface EvmChainSourceConfig {
  readonly chainId: number;
  readonly rpcUrl: string;
  readonly venue: Address;
  readonly requestTimeoutMs?: number;
  readonly localTest?: boolean;
}

export interface EvmChainProbe {
  readonly kind: 'evm';
  readonly rpcUrl: string;
  readonly venue: string;
  readonly reachable: boolean;
  readonly observedChainId: number | null;
  readonly chainHeight: number | null;
  readonly venueDeployed: boolean;
  readonly refusalCode: string | null;
  readonly reason: string | null;
}

function assertLogsBoundToBlock(logs: readonly RawLog[], expected: { hash: Hex; venue: Address; height: number; rpcUrl: string }): void {
  const wantHash = expected.hash.toLowerCase();
  const wantVenue = expected.venue.toLowerCase();
  for (let i = 0; i < logs.length; i++) {
    const log = logs[i]!;
    if (log.removed === true) {
      throw new ChainUnavailableError(
        'indexer.malformed_block',
        `getLogs for ${wantHash} at ${expected.rpcUrl} returned a removed log at index ${i}. Refusing to project a log the node says is gone.`,
      );
    }
    const logHash = (log.blockHash ?? '').toLowerCase();
    if (logHash !== wantHash) {
      throw new ChainUnavailableError(
        'indexer.malformed_block',
        `getLogs asked for blockHash ${wantHash} but log[${i}] carries blockHash ${log.blockHash ?? 'null'}. ` +
          `Refusing: stapling foreign logs onto our header is exactly the reorg race the hash fetch exists to prevent.`,
      );
    }
    const logAddr = (log.address ?? '').toLowerCase();
    if (logAddr !== wantVenue) {
      throw new ChainUnavailableError(
        'indexer.malformed_block',
        `getLogs filtered address ${wantVenue} but log[${i}] is from ${log.address ?? 'null'}. Refusing to project another contract's log.`,
      );
    }
    if (log.blockNumber === null || log.blockNumber === undefined) {
      throw new ChainUnavailableError(
        'indexer.malformed_block',
        `getLogs for ${wantHash} at ${expected.rpcUrl} returned log[${i}] with no blockNumber. Refusing to project an unbound log.`,
      );
    }
    const n = typeof log.blockNumber === 'bigint' ? Number(log.blockNumber) : Number(log.blockNumber);
    if (!Number.isFinite(n) || n !== expected.height) {
      throw new ChainUnavailableError(
        'indexer.malformed_block',
        `getLogs for height ${expected.height} returned log[${i}] at height ${n}. Refusing to project it.`,
      );
    }
  }
}

const TRACE_TIMEOUT_MS = 30_000;

const TRACE_MAX_BYTES = 32 * 1024 * 1024;

const EMPTY_BLOOM_RE = /^0x0+$/;

function isEmptyBloom(bloom: string | null | undefined): boolean {
  return typeof bloom === 'string' && bloom.length === 514 && EMPTY_BLOOM_RE.test(bloom);
}

export class EvmChainSource implements ChainSource {
  readonly chainId: number;
  readonly rpcUrl: string;
  readonly venue: Address;
  readonly client: PublicClient;

  readonly #tokens: TokenMetaReader;

  readonly #traceClient: PublicClient;
  readonly #localFee?: LocalFee;
  readonly checkHistory?: ReturnType<typeof localHistory>;

  readonly #traceAttempts = new TraceAttempts();

  #lastHeadBlock: {
    readonly height: number;
    readonly header: Awaited<ReturnType<PublicClient['getBlock']>>;
  } | null = null;

  constructor(config: EvmChainSourceConfig) {
    if (!config.rpcUrl) {
      throw new ChainUnavailableError(
        'indexer.chain_not_configured',
        'EvmChainSource needs an RPC URL. Use NullChainSource when there is no chain — it reports one honestly.',
      );
    }
    if (isZeroAddress(config.venue)) {
      throw new ChainUnavailableError(
        'indexer.venue_unset',
        `INDEXER_VENUE_ADDRESS is the zero address. eth_getLogs against 0x0 succeeds and returns [] forever, ` +
          `which would fill this read model with a confident, permanent "no liquidity". Refusing to start on it.`,
      );
    }

    this.chainId = config.chainId;
    this.rpcUrl = rpcUrlForShow(config.rpcUrl);
    this.venue = config.venue;

    const chain = defineChain({
      id: config.chainId,
      name: `intafaced-indexer-${config.chainId}`,
      nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
      rpcUrls: { default: { http: [config.rpcUrl] } },
    });
    this.client = createPublicClient({
      chain,
      transport: http(config.rpcUrl, {
        timeout: config.requestTimeoutMs ?? 10_000,
        retryCount: 0,
        batch: { batchSize: 16, wait: 0 },
      }),
    }) as PublicClient;
    this.#tokens = new TokenMetaReader(this.client, this.rpcUrl);
    this.#traceClient = createPublicClient({
      chain,
      transport: http(config.rpcUrl, { timeout: TRACE_TIMEOUT_MS, retryCount: 0, maxResponseBodySize: TRACE_MAX_BYTES }),
    }) as PublicClient;
    if (config.localTest && config.chainId === 84532 && new URL(config.rpcUrl).hostname === '127.0.0.1') {
      this.#localFee = localFeeReader(this.#traceClient);
      this.checkHistory = localHistory(this.#traceClient, this.#localFee);
    }
  }

  async #read<T>(what: string, span: string, fn: () => Promise<T>): Promise<T> {
    try {
      return await withSpan(span, fn);
    } catch (err) {
      throw classifyChainError(err, what, this.rpcUrl);
    }
  }

  async assertChainId(): Promise<number> {
    const observed = await this.#read('chainId', 'indexer.chain.chainId', async () => this.client.getChainId());
    if (observed !== this.chainId) {
      throw new ChainUnavailableError(
        'indexer.chain_id_mismatch',
        `The RPC at ${this.rpcUrl} is chain ${observed}, but this projection stamps every row with chain ` +
          `${this.chainId}. Refusing: a read model labelled with the wrong chain cannot be detected afterwards.`,
      );
    }
    return observed;
  }

  async venueDeployed(): Promise<boolean> {
    const code = await this.#read('venueCode', 'indexer.chain.getCode', async () => this.client.getCode({ address: this.venue }));
    return code !== undefined && code !== '0x';
  }

  #venueMissingReason(): string {
    return (
      `No contract code at ${this.venue} on chain ${this.chainId} (${this.rpcUrl}). ` +
      `Refusing to index: eth_getLogs against an empty address returns [] rather than failing, so projecting ` +
      `it would publish an empty book as though the market were quiet. Deploy the venue, or point ` +
      `INDEXER_VENUE_ADDRESS at one.`
    );
  }

  async #verifyVenue(): Promise<void> {
    if (!(await this.venueDeployed())) {
      throw new ChainUnavailableError('indexer.venue_not_deployed', this.#venueMissingReason());
    }
  }

  async head(): Promise<ChainHead | null> {
    this.#lastHeadBlock = null;
    const [chainCheck, venueCheck, blockCheck] = await Promise.allSettled([
      this.assertChainId(),
      this.#verifyVenue(),
      this.#read('head', 'indexer.chain.head', async () => this.client.getBlock({ blockTag: 'latest' })),
    ]);
    if (chainCheck.status === 'rejected') throw chainCheck.reason;
    if (venueCheck.status === 'rejected') throw venueCheck.reason;
    if (blockCheck.status === 'rejected') throw blockCheck.reason;

    const block = blockCheck.value;
    if (block.hash === null) {
      throw new ChainUnavailableError(
        'indexer.malformed_block',
        `The node at ${this.rpcUrl} returned a head block with no hash. Nothing is projectable from that.`,
      );
    }
    const height = heightOf(block.number, this.rpcUrl);
    const hash = block.hash.toLowerCase();
    this.#lastHeadBlock = { height, header: block };
    return { height, hash };
  }

  async blockAt(height: number, options?: BlockAtOptions): Promise<ChainBlock | null> {
    if (!Number.isSafeInteger(height) || height < 0) {
      throw new ChainUnavailableError('indexer.malformed_block', `blockAt(${height}): height must be a non-negative integer`);
    }
    if (!options?.verified) {
      await this.assertChainId();
      await this.#verifyVenue();
    }

    let header: Awaited<ReturnType<PublicClient['getBlock']>>;
    if (options?.verified && this.#lastHeadBlock && this.#lastHeadBlock.height === height) {
      header = this.#lastHeadBlock.header;
      this.#lastHeadBlock = null;
    } else {
      try {
        header = await withSpan('indexer.chain.getBlock', async () =>
          this.client.getBlock({ blockNumber: BigInt(height), includeTransactions: false }),
        );
      } catch (err) {
        if (isBlockNotFound(err)) return null;
        throw classifyChainError(err, `blockAt(${height})`, this.rpcUrl);
      }
    }

    if (header.hash === null || header.number === null) return null;
    const hash = header.hash.toLowerCase() as Hex;

    const observedHeight = heightOf(header.number, this.rpcUrl);
    if (observedHeight !== height) {
      throw new ChainUnavailableError(
        'indexer.malformed_block',
        `Asked ${this.rpcUrl} for block ${height} and it returned block ${observedHeight}. Refusing to project it.`,
      );
    }

    const skipLogs = Boolean(options?.verified) && header.transactions.length === 0 && isEmptyBloom(header.logsBloom);
    const logs: readonly RawLog[] = skipLogs
      ? []
      : await this.#read(`logsFor(${hash})`, 'indexer.chain.getLogs', async () =>
          this.client.getLogs({ address: this.venue, blockHash: hash }),
        );
    if (logs.length > 0) assertLogsBoundToBlock(logs, { hash, venue: this.venue, height, rpcUrl: this.rpcUrl });

    const hashes = transactionHashes(header.transactions, hash, this.rpcUrl);
    const transactions = hashes.length === 0 ? [] : await readBlockTransactions(this.client, hashes, hash, this.rpcUrl, this.#localFee);
    const emitters = [
      ...new Set(transactions.flatMap((tx) => tx.logs.flatMap((log) => (transferOf(log) ? [log.address.toLowerCase()] : [])))),
    ];
    const tokens = emitters.length === 0 ? [] : await this.#tokens.read(emitters.slice(0, TOKEN_READS_PER_BLOCK), height);
    const internal = await readBlockInternal(
      this.#traceClient,
      { hash, height },
      transactions.map((tx) => tx.hash),
      this.rpcUrl,
      this.#traceAttempts,
    );

    const block: ChainBlock = {
      chainId: this.chainId,
      height,
      hash,
      parentHash: header.parentHash.toLowerCase(),
      timestamp: timestampOf(header.timestamp, height, this.rpcUrl),
      events: decodeVenueLogs(logs),
      header: {
        gasUsed: header.gasUsed,
        gasLimit: header.gasLimit,
        baseFeePerGas: header.baseFeePerGas ?? null,
        miner: header.miner.toLowerCase(),
        txCount: header.transactions.length,
        size: Number(header.size),
      },
      transactions,
      tokens,
      internal,
    };

    assertValidBlock(block);
    return block;
  }

  readAccountAt(address: string, height: number) {
    return readAccount(this.client, address, height, this.rpcUrl);
  }

  async readTokenMeta(addresses: readonly string[]): Promise<{ height: number; tokens: ChainToken[] }> {
    let height: number;
    try {
      height = Number(await this.client.getBlockNumber());
    } catch (err) {
      throw classifyChainError(err, 'tokenMeta(head)', this.rpcUrl);
    }
    return { height, tokens: await this.#tokens.read(addresses, height) };
  }

  async probe(): Promise<EvmChainProbe> {
    const base = { kind: 'evm' as const, rpcUrl: this.rpcUrl, venue: this.venue };
    try {
      const observedChainId = await this.assertChainId();
      // External: viem memoises `eth_blockNumber` for `client.cacheTime`, so `cacheTime: 0` is needed for a fresh tip.
      const chainHeight = await this.#read('blockNumber', 'indexer.chain.blockNumber', async () =>
        this.client.getBlockNumber({ cacheTime: 0 }),
      );
      const venueDeployed = await this.venueDeployed();
      if (!venueDeployed) {
        return {
          ...base,
          reachable: true,
          observedChainId,
          chainHeight: heightOf(chainHeight, this.rpcUrl),
          venueDeployed: false,
          refusalCode: 'indexer.venue_not_deployed',
          reason: this.#venueMissingReason(),
        };
      }
      return {
        ...base,
        reachable: true,
        observedChainId,
        chainHeight: heightOf(chainHeight, this.rpcUrl),
        venueDeployed: true,
        refusalCode: null,
        reason: null,
      };
    } catch (err) {
      const refusal = err instanceof ChainUnavailableError ? err : classifyChainError(err, 'probe', this.rpcUrl);
      return {
        ...base,
        reachable: false,
        observedChainId: null,
        chainHeight: null,
        venueDeployed: false,
        refusalCode: refusal.code,
        reason: refusal.message,
      };
    }
  }
}

function heightOf(value: bigint, rpcUrl: string): number {
  if (value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new ChainUnavailableError('indexer.malformed_block', `${rpcUrl} reported block number ${value}, which is not a usable height.`);
  }
  return Number(value);
}

function timestampOf(value: bigint, height: number, rpcUrl: string): number {
  if (value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new ChainUnavailableError(
      'indexer.malformed_block',
      `${rpcUrl} reported timestamp ${value} for block ${height}, which is not a usable date.`,
    );
  }
  return Number(value);
}
