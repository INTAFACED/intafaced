import { isIP } from 'node:net';
import type { IncomingMessage } from 'node:http';

export function normalizeIp(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const mapped = trimmed.startsWith('::ffff:') ? trimmed.slice(7) : trimmed;
  return isIP(mapped) === 0 ? null : mapped;
}

export function apiKeyIpAllowed(allowlist: readonly string[], requestIp: string | null | undefined): boolean {
  if (allowlist.length === 0) return true;
  const ip = normalizeIp(requestIp);
  if (!ip) return false;
  for (const entry of allowlist) {
    const allowed = normalizeIp(entry);
    if (!allowed) continue;
    if (ip === allowed) return true;
  }
  return false;
}

export function callerIpFromUpgrade(req: IncomingMessage): string | null {
  return normalizeIp(req.socket.remoteAddress);
}

export function publicCallerIp(req: IncomingMessage, trustedProxies: readonly string[]): string | null {
  const peer = callerIpFromUpgrade(req);
  if (peer === null || trustedProxies.length === 0) return peer;
  const trusted = new Set(trustedProxies.map((t) => normalizeIp(t)).filter((t): t is string => t !== null));
  if (!trusted.has(peer)) return peer;
  const raw = req.headers['x-forwarded-for'];
  const hops = (Array.isArray(raw) ? raw.join(',') : (raw ?? '')).split(',').filter((h) => h.trim() !== '');
  let caller = peer;
  for (let i = hops.length - 1; i >= 0; i -= 1) {
    const hop = normalizeIp(hops[i]);
    if (hop === null) return caller;
    caller = hop;
    if (!trusted.has(hop)) return hop;
  }
  return caller;
}
