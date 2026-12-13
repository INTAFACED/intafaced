import type { IndexerCandleInterval } from '@intafaced/contracts/indexer-procedures';
import type { ChainTxLog } from '../chain/source.js';
import type { TokenFact } from './address.js';

export const POOL_CREATED_TOPIC = '0xa7fe820b1195583db141064eed24e76a61598a82b80a95d2915d14bb12758172';
export const POOL_SWAP_TOPIC = '0xd78ad95fa46c994b6551d0da85fc275fe613ce37657fb8d5e3d130840159d822';
export const POOL_SYNC_TOPIC = '0x1c411e9a96e071241c2f21f7726b17ae89e3cab4c78be50e062b03a9fffbbad1';

export const INDEXER_POOL_FACTORY_UNSET = 'indexer.pool_factory_unset' as const;
export const INDEXER_NOT_A_POOL = 'indexer.not_a_pool' as const;

const TOPIC_ADDRESS = /^0x0{24}([0-9a-f]{40})$/;
const WORD_ADDRESS = /^0{24}([0-9a-f]{40})$/;

function words(data: string, count: number): string[] | null {
  if (!new RegExp(`^0x[0-9a-fA-F]{${count * 64}}$`).test(data)) return null;
  const hex = data.slice(2).toLowerCase();
  return Array.from({ length: count }, (_, i) => hex.slice(i * 64, (i + 1) * 64));
}

export interface PoolCreatedFact {
  readonly logIndex: number;
  readonly factory: string;
  readonly pool: string;
  readonly token0: string;
  readonly token1: string;
  readonly feeBps: number;
}

export function poolCreatedOf(log: ChainTxLog): PoolCreatedFact | null {
  const topics = log.topics.map((topic) => topic.toLowerCase());
  if (topics.length !== 3 || topics[0] !== POOL_CREATED_TOPIC) return null;
  const token0 = TOPIC_ADDRESS.exec(topics[1] ?? '');
  const token1 = TOPIC_ADDRESS.exec(topics[2] ?? '');
  const data = words(log.data, 3);
  if (!token0 || !token1 || !data) return null;
  const fee = BigInt(`0x${data[0]}`);
  const pool = WORD_ADDRESS.exec(data[1]!);
  if (fee > 65535n || !pool) return null;
  return {
    logIndex: log.logIndex,
    factory: log.address.toLowerCase(),
    pool: `0x${pool[1]}`,
    token0: `0x${token0[1]}`,
    token1: `0x${token1[1]}`,
    feeBps: Number(fee),
  };
}

export interface SwapLogFact {
  readonly logIndex: number;
  readonly pool: string;
  readonly sender: string;
  readonly recipient: string;
  readonly amount0In: bigint;
  readonly amount1In: bigint;
  readonly amount0Out: bigint;
  readonly amount1Out: bigint;
}

export function swapOf(log: ChainTxLog): SwapLogFact | null {
  const topics = log.topics.map((topic) => topic.toLowerCase());
  if (topics.length !== 3 || topics[0] !== POOL_SWAP_TOPIC) return null;
  const sender = TOPIC_ADDRESS.exec(topics[1] ?? '');
  const recipient = TOPIC_ADDRESS.exec(topics[2] ?? '');
  const data = words(log.data, 4);
  if (!sender || !recipient || !data) return null;
  const [amount0In, amount1In, amount0Out, amount1Out] = data.map((word) => BigInt(`0x${word}`)) as [bigint, bigint, bigint, bigint];
  return {
    logIndex: log.logIndex,
    pool: log.address.toLowerCase(),
    sender: `0x${sender[1]}`,
    recipient: `0x${recipient[1]}`,
    amount0In,
    amount1In,
    amount0Out,
    amount1Out,
  };
}

export interface SyncLogFact {
  readonly logIndex: number;
  readonly pool: string;
  readonly reserve0: bigint;
  readonly reserve1: bigint;
}

export function syncOf(log: ChainTxLog): SyncLogFact | null {
  const topics = log.topics.map((topic) => topic.toLowerCase());
  if (topics.length !== 1 || topics[0] !== POOL_SYNC_TOPIC) return null;
  const data = words(log.data, 2);
  if (!data) return null;
  return { logIndex: log.logIndex, pool: log.address.toLowerCase(), reserve0: BigInt(`0x${data[0]}`), reserve1: BigInt(`0x${data[1]}`) };
}

export function swapSide(swap: { amount0In: bigint; amount0Out: bigint }): 'buy' | 'sell' | 'both' {
  if (swap.amount0Out > 0n && swap.amount0In === 0n) return 'buy';
  if (swap.amount0In > 0n && swap.amount0Out === 0n) return 'sell';
  return 'both';
}

export interface PoolCursor {
  readonly height: number;
  readonly index: number;
  readonly logIndex: number;
}

export interface ReservesFact {
  readonly reserve0: bigint;
  readonly reserve1: bigint;
  readonly height: number;
}

export interface PoolFact {
  readonly pool: string;
  readonly factory: string;
  readonly token0: TokenFact;
  readonly token1: TokenFact;
  readonly feeBps: number;
  readonly createdHeight: number;
  readonly createdTx: string;
  readonly cursor: PoolCursor;
  readonly reserves: ReservesFact | null;
}

export interface PoolSwapFact {
  readonly hash: string;
  readonly blockHeight: number;
  readonly index: number;
  readonly logIndex: number;
  readonly timestamp: number;
  readonly sender: string;
  readonly recipient: string;
  readonly amount0In: bigint;
  readonly amount1In: bigint;
  readonly amount0Out: bigint;
  readonly amount1Out: bigint;
}

export interface SwapCursor {
  readonly height: number;
  readonly index: number;
  readonly logIndex: number;
}

export interface CandleFact {
  readonly start: number;
  readonly open: string;
  readonly high: string;
  readonly low: string;
  readonly close: string;
  readonly volume1: bigint;
  readonly swaps: number;
}

export interface PoolVolumeFact {
  readonly volume1: bigint;
  readonly swaps: number;
}

export const CANDLE_SECONDS: Readonly<Record<IndexerCandleInterval, number>> = { '5m': 300, '1h': 3600 };
export type CandleInterval = IndexerCandleInterval;

export const POOL_WINDOW_SECONDS = 86_400;

export interface ExplorerPoolReads {
  readonly list: (q: { factory: string; cursor?: PoolCursor; limit: number }) => Promise<PoolFact[]>;
  readonly get: (q: { factory: string; pool: string }) => Promise<PoolFact | null>;
  readonly swaps: (q: { pool: string; cursor?: SwapCursor; limit: number }) => Promise<PoolSwapFact[]>;
  readonly volume: (q: { pool: string; since: Date }) => Promise<PoolVolumeFact>;
  readonly candles: (q: { pool: string; since: Date; seconds: number; scale: string }) => Promise<CandleFact[]>;
}

export function priceScale(decimals0: number | null, decimals1: number | null): string | null {
  if (decimals0 === null || decimals1 === null) return null;
  const exponent = decimals0 - decimals1;
  if (exponent >= 0) return `1${'0'.repeat(exponent)}`;
  return `0.${'0'.repeat(-exponent - 1)}1`;
}

export function parsePoolFactory(raw: string | undefined): string | null {
  const value = raw?.trim() ?? '';
  if (value === '') return null;
  if (!/^0x[0-9a-fA-F]{40}$/.test(value)) {
    throw new Error(
      'INDEXER_POOL_FACTORY_ADDRESS must be a 20-byte hex address (blank lists no pools and refuses indexer.pool_factory_unset)',
    );
  }
  return value.toLowerCase();
}
