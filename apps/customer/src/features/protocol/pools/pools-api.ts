import { PROTOCOL_AMM_POOL_FEES, PROTOCOL_AMM_REQUEST_PROTOCOL_FEE } from '@intafaced/contracts/protocol-amm-procedures';
import {
  INDEXER_EXPLORER_POOLS_GET,
  INDEXER_EXPLORER_POOLS_LIST,
  INDEXER_EXPLORER_POOLS_SWAPS,
  type IndexerCandleInterval,
  type PoolCursor,
} from '@intafaced/contracts/indexer-procedures';
import type { ApiClient } from '../../../shared/api';

export type { Pool, PoolCandle, PoolCursor, PoolDay, PoolListRow, PoolSwapsPage, PoolToken } from '@intafaced/contracts/indexer-procedures';
export type CandleInterval = IndexerCandleInterval;

export const isNotAPool = (failure: { code?: string; message?: string }) =>
  failure.code === 'indexer.not_a_pool' || failure.message === 'indexer.not_a_pool';

const hasCode = (failure: { code?: string; message?: string }, code: string) =>
  failure.code === code || failure.message === code || (failure.message ?? '').startsWith(`${code}:`);
export const isFeePolicyUnset = (failure: { code?: string; message?: string }) => hasCode(failure, 'protocol.fee_policy_unset');
export const isNotFactoryPool = (failure: { code?: string; message?: string }) => hasCode(failure, 'protocol.not_factory_pool');

export function createPoolsApi(api: ApiClient) {
  return {
    fees: (pool: string, signal?: AbortSignal) => api.call(PROTOCOL_AMM_POOL_FEES, { pool }, { signal }),
    requestProtocolFee: (pool: string) => api.call(PROTOCOL_AMM_REQUEST_PROTOCOL_FEE, { pool }),
    list: (chainId: number, signal?: AbortSignal, cursor?: PoolCursor) =>
      api.call(INDEXER_EXPLORER_POOLS_LIST, { chainId, ...(cursor ? { cursor } : {}) }, { signal }),
    day: (chainId: number, address: string, interval: CandleInterval, signal?: AbortSignal) =>
      api.call(INDEXER_EXPLORER_POOLS_GET, { chainId, address, interval }, { signal }),
    swaps: (chainId: number, address: string, signal?: AbortSignal, cursor?: PoolCursor) =>
      api.call(INDEXER_EXPLORER_POOLS_SWAPS, { chainId, address, ...(cursor ? { cursor } : {}) }, { signal }),
  };
}
export type PoolsApi = ReturnType<typeof createPoolsApi>;
