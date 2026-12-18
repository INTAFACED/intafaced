import { UPSTREAMS } from './routes.js';

const NOTIFY_PREFIX = UPSTREAMS.find((u) => u.module === 'notify')?.prefix ?? '/api/notify';
export const STATUS_BADGE_PATH = `${NOTIFY_PREFIX}/status/badge.svg`;

const BADGE_HEADERS = ['cache-control', 'content-security-policy'] as const;

export function statusBadgeHeaders(pathname: string, upstream: { get(name: string): string | null }): Record<string, string> {
  if (pathname !== STATUS_BADGE_PATH) return {};
  const out: Record<string, string> = {};
  for (const name of BADGE_HEADERS) {
    const value = upstream.get(name);
    if (value !== null) out[name] = value;
  }
  return out;
}
