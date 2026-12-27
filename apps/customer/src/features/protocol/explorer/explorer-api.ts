import { INDEXER_EXPLORER_ADDRESS_TXS, type ExplorerAddressTxsPage } from '@intafaced/contracts/indexer-procedures';
import type { ApiClient, ApiResult } from '../../../shared/api';

export function createExplorerApi(api: ApiClient) {
  const addressTxs = (
    chainId: number,
    address: string,
    signal?: AbortSignal,
    { cursor, pages }: { readonly cursor?: ExplorerAddressTxsPage['nextCursor']; readonly pages?: number } = {},
  ) =>
    api.call(INDEXER_EXPLORER_ADDRESS_TXS, { chainId, address, ...(cursor ? { cursor } : {}), ...(pages ? { pages } : {}) }, { signal });
  return {
    addressTxs,
    /** A wallet's newest `most` pages in one question. A service that doesn't know that yet gives one page, and is asked for the rest. */
    addressTxsUpTo: async (
      most: number,
      chainId: number,
      address: string,
      signal?: AbortSignal,
    ): Promise<ApiResult<ExplorerAddressTxsPage>> => {
      const rows: ExplorerAddressTxsPage['rows'] = [];
      let cursor: ExplorerAddressTxsPage['nextCursor'] = null;
      for (let had = 0; ; ) {
        const now = await addressTxs(chainId, address, signal, { cursor, pages: most - had });
        if (!now.ok) return now;
        rows.push(...now.data.rows);
        cursor = now.data.nextCursor;
        had += now.data.pages ?? most;
        if (!cursor || had >= most) return { ok: true, data: { ...now.data, rows } };
      }
    },
  };
}
