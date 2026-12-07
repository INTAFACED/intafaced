/**
 * Trusted reverse-proxy parsing and peer matching for `EDGE_TRUST_PROXY`.
 *
 * Accepts comma-separated IPv4/IPv6 addresses or CIDRs (prefix >= 1). Rejects
 * `"true"`, `"false"`, bare hop counts (`"1"`), `/0` wildcards, and malformed
 * entries: Fastify's raw string parser throws on `"true"`, treats `"1"` as
 * `0.0.0.1`, and fails closed on numeric hop counts because hop-count-only
 * trust cannot verify the immediate peer.
 *
 * Unset or blank/whitespace disables proxy trust everywhere — Fastify `req.ip`,
 * readiness reporting, and geo-header trust — so an empty `EDGE_TRUST_PROXY`
 * never falls through to trusting caller headers.
 *
 * Both Fastify's `trustProxy` callback and per-request geo-header checks call
 * the same `isTrustedPeer` matcher against `req.socket.remoteAddress`, so an
 * untrusted peer can neither spoof `X-Forwarded-For` nor claim a country via
 * `EDGE_GEO_COUNTRY_HEADER`.
 */
import { BlockList, isIP } from 'node:net';

export interface EdgeTrustProxy {
  readonly enabled: boolean;
  readonly entries: readonly string[];
  /** Pass to `Fastify({ trustProxy })`. `false` when disabled. */
  readonly fastifyTrustProxy: false | ((address: string, hop: number) => boolean);
  /** True iff `remoteAddress` matches a configured proxy address or CIDR. */
  isTrustedPeer(remoteAddress: string | null | undefined): boolean;
}

const DISABLED: EdgeTrustProxy = {
  enabled: false,
  entries: [],
  fastifyTrustProxy: false,
  isTrustedPeer: () => false,
};

function addEntry(blockList: BlockList, entry: string): boolean {
  if (!entry) return false;
  if (entry.includes('/')) {
    const parts = entry.split('/');
    if (parts.length !== 2) return false;
    const [addr, prefixRaw] = parts;
    if (!addr || !prefixRaw || !/^\d+$/.test(prefixRaw)) return false;
    const prefix = Number(prefixRaw);
    const v = isIP(addr);
    if (v === 4) {
      if (prefix < 1 || prefix > 32) return false;
      blockList.addSubnet(addr, prefix, 'ipv4');
      return true;
    }
    if (v === 6) {
      if (prefix < 1 || prefix > 128) return false;
      blockList.addSubnet(addr, prefix, 'ipv6');
      return true;
    }
    return false;
  }
  const v = isIP(entry);
  if (v === 4) {
    blockList.addAddress(entry, 'ipv4');
    return true;
  }
  if (v === 6) {
    const lower = entry.toLowerCase();
    if (lower.startsWith('::ffff:')) {
      const v4 = entry.slice(7);
      if (isIP(v4) === 4) {
        blockList.addAddress(v4, 'ipv4');
        return true;
      }
    }
    blockList.addAddress(entry, 'ipv6');
    return true;
  }
  return false;
}

/**
 * Parse `EDGE_TRUST_PROXY`. Undefined or whitespace-only returns a disabled
 * policy; any other invalid string throws.
 */
export function parseEdgeTrustProxy(raw: string | undefined): EdgeTrustProxy {
  if (raw === undefined) return DISABLED;
  const trimmed = raw.trim();
  if (trimmed === '') return DISABLED;

  const entries = trimmed.split(',').map((part) => part.trim());
  const blockList = new BlockList();
  for (const entry of entries) {
    if (!addEntry(blockList, entry)) {
      throw new Error(
        `Invalid EDGE_TRUST_PROXY entry "${entry}": expected comma-separated IPv4/IPv6 addresses or CIDRs (no "true" or hop count)`,
      );
    }
  }

  const isTrustedPeer = (remoteAddress: string | null | undefined): boolean => {
    if (!remoteAddress) return false;
    const candidate = remoteAddress.trim();
    const v = isIP(candidate);
    if (v === 4) return blockList.check(candidate, 'ipv4');
    if (v === 6) return blockList.check(candidate, 'ipv6');
    return false;
  };

  return {
    enabled: true,
    entries,
    fastifyTrustProxy: (address: string) => isTrustedPeer(address),
    isTrustedPeer,
  };
}

/** Zod validator for `EDGE_TRUST_PROXY` (`env.ts`). Blank/unset is valid (off). */
export function edgeTrustProxyValid(raw: string | undefined): boolean {
  try {
    parseEdgeTrustProxy(raw);
    return true;
  } catch {
    return false;
  }
}

let cachedRaw: string | undefined;
let cachedPolicy: EdgeTrustProxy = DISABLED;

/**
 * Peer check against a live env string (e.g. `process.env.EDGE_TRUST_PROXY`).
 * Fails closed on unset, empty, or invalid values and caches the last compiled
 * `BlockList` so per-request checks do not re-parse unchanged env strings.
 */
export function isTrustedProxyPeerFromEnv(raw: string | undefined, remoteAddress: string | null | undefined): boolean {
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    try {
      cachedPolicy = parseEdgeTrustProxy(raw);
    } catch {
      cachedPolicy = DISABLED;
    }
  }
  return cachedPolicy.isTrustedPeer(remoteAddress);
}
