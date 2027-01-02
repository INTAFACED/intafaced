import { INDEXER_EXPLORER_ADDRESS_TXS, type ExplorerAddressTxsPage } from '@intafaced/contracts/indexer-procedures';
import type { ApiClient, ApiResult } from '../../../shared/api';

/** A reader that keeps up is some blocks behind between two of its looks. Further than this it is still reading what came before. */
const KEEPS_UP_BLOCKS = 30;
/** A service from before `networkHeight` doesn't say it, and one that has just begun doesn't know it yet. */
export const isBehind = ({ asOfHeight, networkHeight }: Pick<ExplorerAddressTxsPage, 'asOfHeight' | 'networkHeight'>): boolean =>
  networkHeight !== undefined && (networkHeight === null || asOfHeight === null || networkHeight - asOfHeight > KEEPS_UP_BLOCKS);

export function createExplorerApi(api: ApiClient) {
  const addressTxs = (
    chainId: number,
    address: string,
    signal?: AbortSignal,
    { cursor, pages }: { readonly cursor?: ExplorerAddressTxsPage['nextCursor']; readonly pages?: number } = {},
  ) => api.call(INDEXER_EXPLORER_ADDRESS_TXS, { chainId, address, ...(cursor ? { cursor } : {}), ...(pages ? { pages } : {}) }, { signal });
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
      for (let had = 0; ;) {
        const now = await addressTxs(chainId, address, signal, { cursor, pages: most - had });
        if (!now.ok) return now;
        rows.push(...now.data.rows);
        cursor = now.data.nextCursor;
        had += now.data.pages ?? 1;
        if (!cursor || had >= most) return { ok: true, data: { ...now.data, rows } };
      }
    },
  };
}
