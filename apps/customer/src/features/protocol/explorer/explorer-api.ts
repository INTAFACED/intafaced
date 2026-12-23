import {
  INDEXER_EXPLORER_ADDRESS_TXS,
  INDEXER_EXPLORER_BLOCKS_GET,
  INDEXER_EXPLORER_TX_GET,
  type ExplorerAddressTxsPage,
} from '@intafaced/contracts/indexer-procedures';
import type { ApiClient } from '../../../shared/api';

export function createExplorerApi(api: ApiClient) {
  return {
    block: (chainId: number, at: { height: number } | { hash: string }, signal?: AbortSignal) =>
      api.call(INDEXER_EXPLORER_BLOCKS_GET, { chainId, ...at }, { signal }),
    tx: (chainId: number, hash: string, signal?: AbortSignal) => api.call(INDEXER_EXPLORER_TX_GET, { chainId, hash }, { signal }),
    addressTxs: (chainId: number, address: string, signal?: AbortSignal, cursor?: ExplorerAddressTxsPage['nextCursor']) =>
      api.call(INDEXER_EXPLORER_ADDRESS_TXS, { chainId, address, ...(cursor ? { cursor } : {}) }, { signal }),
  };
}
