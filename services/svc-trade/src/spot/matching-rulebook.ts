import { MATCHING_FETCH_MS, MatchingUnavailableError } from './matching-client.js';

export function createMatchingRulebookReader(
  baseUrl: string,
  options: { timeoutMs?: number; fetchFn?: typeof fetch } = {},
): (which: 'current' | 'versions') => Promise<unknown> {
  const base = baseUrl.replace(/\/$/, '');
  const timeoutMs = options.timeoutMs ?? MATCHING_FETCH_MS;
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  return async (which) => {
    const path = which === 'current' ? '/rulebook' : '/rulebook/versions';
    let res: Response;
    try {
      res = await fetchFn(`${base}${path}`, { method: 'GET', signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
      throw new MatchingUnavailableError(
        `svc-matching ${path} is unreachable`,
        undefined,
        err instanceof Error ? err.message : String(err),
      );
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new MatchingUnavailableError(`svc-matching ${path} failed (${res.status})`, undefined, detail || undefined);
    }
    return (await res.json()) as unknown;
  };
}
