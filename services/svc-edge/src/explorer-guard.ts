const EXPLORER_HEADER = 'x-api-explorer';
export const EXPLORER_LIVE_WRITE_REFUSED = 'edge.explorer_live_write_refused';

const READS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function explorerLiveWrite(
  method: string,
  headers: Record<string, string | string[] | undefined>,
  principal: { kid?: string | undefined; key_env?: string | undefined } | null | undefined,
): boolean {
  if (headers[EXPLORER_HEADER] === undefined) return false;
  if (READS.has(method.toUpperCase())) return false;
  return Boolean(principal?.kid) && principal?.key_env !== 'sandbox';
}
