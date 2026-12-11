const HISTORY_DOWNLOAD_RE = /^\/api\/v1\/history\/datasets\/[^/]+\/download$/;
const DOWNLOAD_HEADERS = ['content-disposition', 'x-content-sha256', 'cache-control'] as const;

function isHistoryDownloadPath(pathname: string): boolean {
  return HISTORY_DOWNLOAD_RE.test(pathname);
}

export function isBinaryHistoryReply(pathname: string, contentType: string | null): boolean {
  if (!isHistoryDownloadPath(pathname)) return false;
  const ct = (contentType ?? '').toLowerCase();
  return ct.includes('application/gzip') || ct.includes('application/octet-stream');
}

export function historyDownloadHeaders(pathname: string, upstream: { get(name: string): string | null }): Record<string, string> {
  if (!isHistoryDownloadPath(pathname)) return {};
  const out: Record<string, string> = {};
  for (const name of DOWNLOAD_HEADERS) {
    const value = upstream.get(name);
    if (value !== null) out[name] = value;
  }
  return out;
}
