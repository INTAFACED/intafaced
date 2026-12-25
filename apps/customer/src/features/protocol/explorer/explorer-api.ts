import { INDEXER_EXPLORER_ADDRESS_TXS, type ExplorerAddressTxsPage } from '@intafaced/contracts/indexer-procedures';
import type { ApiClient } from '../../../shared/api';

export function createExplorerApi(api: ApiClient) {
  return {
    addressTxs: (chainId: number, address: string, signal?: AbortSignal, cursor?: ExplorerAddressTxsPage['nextCursor']) =>
      api.call(INDEXER_EXPLORER_ADDRESS_TXS, { chainId, address, ...(cursor ? { cursor } : {}) }, { signal }),
  };
}
