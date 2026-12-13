import {
  INDEXER_EXPLORER_ADDRESS_BALANCE_AT,
  INDEXER_EXPLORER_ADDRESS_HOLDINGS,
  INDEXER_EXPLORER_ADDRESS_INTERNAL,
  INDEXER_EXPLORER_ADDRESS_SUMMARY,
  INDEXER_EXPLORER_ADDRESS_TXS,
  INDEXER_EXPLORER_BLOCKS_GET,
  INDEXER_EXPLORER_BLOCKS_LIST,
  INDEXER_EXPLORER_TOKENS_BY_SYMBOL,
  INDEXER_EXPLORER_TX_GET,
  INDEXER_EXPLORER_TX_NETWORKS,
  INDEXER_EXPLORER_TXS_LIST,
  type ExplorerAddressInternalPage,
  type ExplorerAddressTxsPage,
  type ExplorerTxsPage,
} from '@intafaced/contracts/indexer-procedures';
import type { ApiClient } from '../../../shared/api';

export type {
  ExplorerAddressHoldings,
  ExplorerAddressInternalPage,
  ExplorerAddressSummary,
  ExplorerAddressTxsPage,
  ExplorerBalanceAt,
  ExplorerBlockRow,
  ExplorerBlocksPage,
  ExplorerToken,
  ExplorerTx,
  ExplorerTxNetworks,
  ExplorerTxRow,
  ExplorerTxsPage,
} from '@intafaced/contracts/indexer-procedures';

export const isNotFound = (code: string | undefined) => code === 'NOT_FOUND' || code === 'protocol.not_found';

export function createExplorerApi(api: ApiClient) {
  return {
    latestBlocks: (chainId: number, signal?: AbortSignal, cursor?: number) =>
      api.call(INDEXER_EXPLORER_BLOCKS_LIST, { chainId, ...(cursor === undefined ? {} : { cursor }) }, { signal }),
    block: (chainId: number, at: { height: number } | { hash: string }, signal?: AbortSignal) =>
      api.call(INDEXER_EXPLORER_BLOCKS_GET, { chainId, ...at }, { signal }),
    latestTxs: (chainId: number, signal?: AbortSignal, blockHash?: string, cursor?: ExplorerTxsPage['nextCursor']) =>
      api.call(INDEXER_EXPLORER_TXS_LIST, { chainId, ...(blockHash ? { blockHash } : {}), ...(cursor ? { cursor } : {}) }, { signal }),
    tx: (chainId: number, hash: string, signal?: AbortSignal) => api.call(INDEXER_EXPLORER_TX_GET, { chainId, hash }, { signal }),
    addressTxs: (chainId: number, address: string, signal?: AbortSignal, cursor?: ExplorerAddressTxsPage['nextCursor']) =>
      api.call(INDEXER_EXPLORER_ADDRESS_TXS, { chainId, address, ...(cursor ? { cursor } : {}) }, { signal }),
    addressSummary: (chainId: number, address: string, signal?: AbortSignal) =>
      api.call(INDEXER_EXPLORER_ADDRESS_SUMMARY, { chainId, address }, { signal }),
    addressHoldings: (chainId: number, address: string, signal?: AbortSignal) =>
      api.call(INDEXER_EXPLORER_ADDRESS_HOLDINGS, { chainId, address }, { signal }),
    addressInternal: (chainId: number, address: string, signal?: AbortSignal, cursor?: ExplorerAddressInternalPage['nextCursor']) =>
      api.call(INDEXER_EXPLORER_ADDRESS_INTERNAL, { chainId, address, ...(cursor ? { cursor } : {}) }, { signal }),
    balanceAt: (chainId: number, address: string, at: { height: number } | { date: string }, signal?: AbortSignal) =>
      api.call(INDEXER_EXPLORER_ADDRESS_BALANCE_AT, { chainId, address, at }, { signal }),
    tokensBySymbol: (chainId: number, symbol: string, signal?: AbortSignal) =>
      api.call(INDEXER_EXPLORER_TOKENS_BY_SYMBOL, { chainId, symbol }, { signal }),
    txNetworks: (hash: string, signal?: AbortSignal) => api.call(INDEXER_EXPLORER_TX_NETWORKS, { hash }, { signal }),
  };
}
export type ExplorerApi = ReturnType<typeof createExplorerApi>;
