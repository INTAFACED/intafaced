const VENUE_DOOR_PREFIX = '/api/v1/venue/';

export function idempotencyHeaders(pathname: string, upstream: { get(name: string): string | null }): Record<string, string> {
  if (!pathname.startsWith(VENUE_DOOR_PREFIX)) return {};
  const out: Record<string, string> = {};
  if (upstream.get('idempotent-replayed') === 'true') out['idempotent-replayed'] = 'true';
  const retry = upstream.get('retry-after');
  if (retry !== null && /^\d{1,4}$/.test(retry)) out['retry-after'] = retry;
  return out;
}
