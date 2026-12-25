export const INDEXER_EXPLORER_LIST_LIMIT_UNSET = 'indexer.explorer_list_limit_unset' as const;
export const INDEXER_EXPLORER_UNWIRED = 'indexer.explorer_unwired' as const;
const INDEXER_EXPLORER_LIST_LIMIT_MAX = 200;

export type ListLimit = { ok: true; limit: number } | { ok: false; code: typeof INDEXER_EXPLORER_LIST_LIMIT_UNSET };

export function parseExplorerListLimit(raw: string | undefined): ListLimit {
  const t = raw?.trim() ?? '';
  if (!/^\d+$/.test(t)) return { ok: false, code: INDEXER_EXPLORER_LIST_LIMIT_UNSET };
  const n = Number(t);
  if (n < 1 || n > INDEXER_EXPLORER_LIST_LIMIT_MAX) return { ok: false, code: INDEXER_EXPLORER_LIST_LIMIT_UNSET };
  return { ok: true, limit: n };
}

export interface ExplorerSource {
  readonly listLimit: ListLimit;
}
